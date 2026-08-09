import os
import json
from dotenv import load_dotenv
import re
import string
import spacy
from spacy.lang.en.stop_words import STOP_WORDS

from graphrag_sdk.source import Source
from graphrag_sdk import KnowledgeGraph, Ontology
from graphrag_sdk.model_config import KnowledgeGraphModelConfig
import pdfplumber
from falkordb import FalkorDB
from llm import get_generative_model

from bs4 import BeautifulSoup
# Load spaCy model for NLP tasks
nlp = spacy.load("en_core_web_sm")
import warnings
warnings.filterwarnings("ignore")

_PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
load_dotenv(os.path.join(_PROJECT_ROOT, ".env"))
load_dotenv()  # also allow cwd / process env overrides
data_dir = os.getenv("DATA_DIR", "./app/data/")
if data_dir and not data_dir.endswith(("/", "\\")):
    data_dir = data_dir + "/"
initial_pdf_resource = os.getenv("initial_pdf_resource")
file_source = data_dir + "text_sources/text_sources.txt"
FALKORDB_HOST = os.getenv("FALKORDB_HOST", "localhost")
FALKORDB_PORT = int(os.getenv("FALKORDB_PORT", "6379"))
GRAPH_NAME = os.getenv("GRAPH_NAME", "task_graph")


# ======================================================

def extract_text_from_pdf(file_name):
    text_parts = []
    with pdfplumber.open(file_name) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text() or ""
            if page_text:
                text_parts.append(page_text)
    return "\n".join(text_parts)

# ======================================================

def clean_text(text_content):
    text = text_content.lower()
    text = text.translate(str.maketrans("", "", string.punctuation))
    text = re.sub(r"\d+", "", text)
    text = " ".join(text.split())
    text = re.sub(r'\b\w{20,}\b', '', text)  # Remove words longer than 20 characters
    # Remove specific markers like "latexit" and "logits"
    text = re.sub(r'\b(latexit|logits|logy|logithank|logyand|e u e xinputencoding)\b', '', text, flags=re.IGNORECASE)
    # Remove repeated words like "logitslogitslogits"
    text = re.sub(r'\b(\w+)\1+\b', '', text)  # Remove repeated words
    # Remove non-alphanumeric characters (e.g., special symbols)
    text = re.sub(r'[^a-zA-Z0-9\s]', '', text)
    # Remove extra whitespace
    text = re.sub(r'\s+', ' ', text).strip()
    doc = nlp(text)
    cleaned_tokens = [token.lemma_ for token in doc if token.text not in STOP_WORDS]
    cleaned_text = " ".join(cleaned_tokens)
    
    return cleaned_text

# ======================================================

def save_text_to_resource(text_content, file_name):
    if os.path.exists(file_name):
        print("File already exists. Appending text.")
        mode = "a"  
    else:
        print("Creating a new file.")
        mode = "w" 
    try:
        with open(file_name, mode) as file:
            file.write(text_content)
            file.write("\n")
        print("Text saved successfully.")
    except IOError as e:
        print(f"An error occurred: {e}")


# ======================================================

def create_ontology_falkor():
    try:
        # Data folder.
        src_files = data_dir + "text_sources"
        list_sources = []
        for file in os.listdir(src_files):
            # Skip aggregate dump used only as a concatenated corpus
            if file == "text_sources.txt":
                continue
            list_sources.append(Source(os.path.join(src_files, file)))

        ontology_path = os.path.join(data_dir, "ontology", "ontology_v1.json")

        # Reuse saved ontology when present (avoids re-calling Gemini on every first boot)
        if os.path.exists(ontology_path):
            with open(ontology_path, "r", encoding="utf-8") as file:
                ontology = Ontology.from_json(json.loads(file.read()))
            if ontology.entities:
                print(f"Loaded existing ontology from {ontology_path}")
                return ontology, list_sources

        ontology = Ontology.from_sources(
            sources=list_sources,
            model=get_generative_model(),
        )

        # Save the ontology to the disk as a json file.
        with open(ontology_path, "w", encoding="utf-8") as file:
            file.write(json.dumps(ontology.to_json(), indent=2))

        return ontology, list_sources
    except ValueError as e:
        print(f"ValueError: {e}")
        raise
    except FileNotFoundError as e:
        print(f"FileNotFoundError: {e}")
        raise
    except Exception as e:
        print(f"Unexpected error: {e}")
        raise

# ======================================================

def load_ontology():
    ontology_path = os.path.join(data_dir, "ontology", "ontology_v1.json")
    with open(ontology_path, "r", encoding="utf-8") as file:
        return Ontology.from_json(json.loads(file.read()))


def generate_knowledge_graph(ontology, name_of_graph=None):
    name = name_of_graph or GRAPH_NAME
    return KnowledgeGraph(
        name=name,
        model_config=KnowledgeGraphModelConfig.with_model(get_generative_model()),
        ontology=ontology,
        host=FALKORDB_HOST,
        port=FALKORDB_PORT,
    )


def get_knowledge_graph(name_of_graph=None):
    """Open existing FalkorDB graph with saved ontology (no re-indexing)."""
    return generate_knowledge_graph(load_ontology(), name_of_graph)


def delete_falkor_graph(name_of_graph=None) -> list[str]:
    """Delete FalkorDB graph + schema. Returns list of cleared graph names."""
    name = name_of_graph or GRAPH_NAME
    db = FalkorDB(host=FALKORDB_HOST, port=FALKORDB_PORT)
    cleared: list[str] = []
    for gname in (name, f"{{{name}}}", f"{{{name}}}_schema"):
        try:
            g = db.select_graph(gname)
            g.delete()
            cleared.append(gname)
        except Exception:
            # already gone / unknown
            pass
    # Redis key cleanup fallback
    try:
        from redis import Redis

        client = Redis(host=FALKORDB_HOST, port=FALKORDB_PORT)
        for key in (name, f"{{{name}}}", f"{{{name}}}_schema"):
            if client.exists(key):
                client.delete(key)
                if key not in cleared:
                    cleared.append(key)
    except Exception:
        pass
    return cleared


def delete_neo4j_graph() -> list[str]:
    """Wipe all nodes/relationships in the configured Neo4j database."""
    from neo4j import GraphDatabase

    uri = os.getenv("NEO4J_URI", "bolt://localhost:7687")
    user = os.getenv("NEO4J_USER", "neo4j")
    password = os.getenv("NEO4J_PASSWORD", "wise-neo4j-password")
    driver = GraphDatabase.driver(uri, auth=(user, password))
    try:
        with driver.session() as session:
            session.run("MATCH (n) DETACH DELETE n")
        return ["neo4j:all-nodes"]
    finally:
        driver.close()


def delete_chroma_collections() -> list[str]:
    """Delete Wise-related Chroma collections if present."""
    import chromadb

    host = os.getenv("CHROMA_HOST", "localhost")
    port = int(os.getenv("CHROMA_PORT", "8000"))
    client = chromadb.HttpClient(host=host, port=port)
    cleared: list[str] = []
    for name in ("wise", "wise_docs", "wise_vector", GRAPH_NAME):
        try:
            client.delete_collection(name)
            cleared.append(f"chroma:{name}")
        except Exception:
            pass
    return cleared


def clear_local_doc_files() -> list[str]:
    """Remove uploaded PDFs and generated text sources (keeps ontology)."""
    import glob as _glob

    cleared: list[str] = []
    for pattern in (
        os.path.join(data_dir, "upload", "*"),
        os.path.join(data_dir, "text_sources", "*"),
    ):
        for path in _glob.glob(pattern):
            base = os.path.basename(path)
            if base in {".gitkeep", "ontology_v1.json"}:
                continue
            try:
                if os.path.isfile(path):
                    os.remove(path)
                    cleared.append(path)
            except Exception:
                pass
    return cleared


def fetch_graph_snapshot(limit_nodes: int = 60, limit_edges: int = 80):
    """Return nodes/edges from FalkorDB for the UI canvas."""
    db = FalkorDB(host=FALKORDB_HOST, port=FALKORDB_PORT)
    graph = db.select_graph(GRAPH_NAME)

    node_count = graph.query("MATCH (n) RETURN count(n)").result_set[0][0]
    edge_count = graph.query("MATCH ()-[r]->() RETURN count(r)").result_set[0][0]

    limit_nodes = max(1, int(limit_nodes))
    limit_edges = max(1, int(limit_edges))

    # Prefer a display name when present
    node_rows = graph.query(
        f"""
        MATCH (n)
        RETURN id(n) AS id,
               labels(n)[0] AS label,
               coalesce(n.name, n.title, toString(id(n))) AS name
        LIMIT {limit_nodes}
        """
    ).result_set

    edge_rows = graph.query(
        f"""
        MATCH (a)-[r]->(b)
        RETURN id(a) AS source, type(r) AS type, id(b) AS target
        LIMIT {limit_edges}
        """
    ).result_set

    nodes = [
        {"id": str(row[0]), "label": row[1] or "Entity", "name": str(row[2])[:48]}
        for row in node_rows
    ]
    edges = [
        {"source": str(row[0]), "type": row[1] or "RELATED", "target": str(row[2])}
        for row in edge_rows
    ]
    return {
        "graph": GRAPH_NAME,
        "node_count": int(node_count),
        "edge_count": int(edge_count),
        "nodes": nodes,
        "edges": edges,
        "ui": f"http://localhost:{os.getenv('FALKORDB_UI_PORT', '3001')}",
    }

# ======================================================
def _graph_already_built(db: FalkorDB, name_of_graph: str) -> bool:
    """True if FalkorDB already has this graph (skip Gemini re-processing)."""
    force = os.getenv("FORCE_REBUILD_GRAPH", "").strip().lower() in {"1", "true", "yes"}
    if force:
        print("FORCE_REBUILD_GRAPH set — rebuilding knowledge graph")
        return False

    graphs = set(db.list_graphs() or [])
    # FalkorDB / GraphRAG may register as name, {name}, or {name}_schema
    aliases = {
        name_of_graph,
        f"{{{name_of_graph}}}",
        f"{{{name_of_graph}}}_schema",
    }
    if graphs & aliases:
        return True

    # Redis key fallback (list_graphs can omit the main graph name)
    try:
        from redis import Redis

        client = Redis(host=FALKORDB_HOST, port=FALKORDB_PORT)
        if any(client.exists(key) for key in aliases | {name_of_graph}):
            return True
    except Exception:
        pass

    return False


def initial_graph_generation():
    name_of_graph = GRAPH_NAME
    db = FalkorDB(host=FALKORDB_HOST, port=FALKORDB_PORT)

    if _graph_already_built(db, name_of_graph):
        print(f"Graph '{name_of_graph}' already exists — skipping document processing")
        return name_of_graph

    # One-time bootstrap: extract PDF text if needed, build ontology + graph
    text_sources_dir = os.path.join(data_dir, "text_sources")
    seed_marker = os.path.join(text_sources_dir, "text_sources.txt")
    if not os.path.exists(seed_marker):
        dir_read = os.path.join(data_dir, "initial_pdf_resource")
        if os.path.isdir(dir_read):
            for file in os.listdir(dir_read):
                if not file.lower().endswith(".pdf"):
                    continue
                text = extract_text_from_pdf(os.path.join(dir_read, file))
                text = clean_text(text)
                save_text_to_resource(
                    text,
                    os.path.join(text_sources_dir, file.replace(".pdf", "") + ".txt"),
                )

    ontology, list_sources = create_ontology_falkor()
    kg = generate_knowledge_graph(ontology, name_of_graph)
    kg.process_sources(list_sources)
    print(f"Graph '{name_of_graph}' built and stored in FalkorDB")

    return name_of_graph

# ======================================================

def edite_crawling_data(text):
    pass


# ======================================================

def create_ontology_falkor_for_url():
    pass