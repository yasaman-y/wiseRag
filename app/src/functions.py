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
# Lemmatization only — parser/NER unused and cost ~1GB RAM per 100k chars.
nlp = spacy.load("en_core_web_sm", disable=["parser", "ner"])
# Allow long single-chunk books; clean_text still batches below for safety.
nlp.max_length = 10_000_000
_SPACY_BATCH_CHARS = 400_000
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


def resolve_graph_name(kb_id: str | None = None, graph: str | None = None) -> str:
    """Resolve the FalkorDB graph name for a knowledge base.

    Prefer an explicit `graph` (user-chosen on create). Fall back to kb_<uuid>.
    """
    if graph and graph.strip():
        cleaned = re.sub(r"[^a-zA-Z0-9_]+", "_", graph.strip())
        cleaned = re.sub(r"_+", "_", cleaned).strip("_")
        if not cleaned:
            raise ValueError(
                "Graph name must contain letters or numbers "
                "(e.g. product_research_q3)"
            )
        if cleaned[0].isdigit():
            cleaned = f"g_{cleaned}"
        return cleaned[:80]

    raw = (kb_id or "").strip()
    if not raw:
        raise ValueError("kb_id or graph is required to select a knowledge graph")
    cleaned = re.sub(r"[^a-zA-Z0-9]", "", raw)
    return f"kb_{cleaned}"[:80]


def kb_data_dir(graph_name: str) -> str:
    """Per-KB data root: upload / text_sources / ontology are isolated here."""
    path = os.path.join(data_dir, "kb", graph_name)
    os.makedirs(os.path.join(path, "upload"), exist_ok=True)
    os.makedirs(os.path.join(path, "text_sources"), exist_ok=True)
    os.makedirs(os.path.join(path, "ontology"), exist_ok=True)
    return path


# ======================================================

def extract_text_from_pdf(file_name):
    """Backward-compatible wrapper — OCR fallback for scanned PDFs."""
    from document_extract import extract_text_from_pdf as _extract

    return _extract(file_name, use_ocr=True)

# ======================================================

def _lemmatize_without_stopwords(text: str) -> list[str]:
    """Run spaCy lemmatization in char-safe batches (books exceed nlp.max_length)."""
    if not text:
        return []
    tokens: list[str] = []
    start = 0
    n = len(text)
    while start < n:
        end = min(start + _SPACY_BATCH_CHARS, n)
        if end < n:
            space = text.rfind(" ", start, end)
            if space > start:
                end = space
        piece = text[start:end].strip()
        if piece:
            doc = nlp(piece)
            tokens.extend(
                token.lemma_ for token in doc if token.text not in STOP_WORDS
            )
        start = end if end > start else start + 1
    return tokens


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
    return " ".join(_lemmatize_without_stopwords(text))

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

def _list_text_sources(
    graph_name: str | None = None,
    extra_sources: list | None = None,
) -> list:
    """Collect Source objects from a KB's text_sources (+ optional uploads)."""
    list_sources: list = []
    if graph_name:
        src_files = os.path.join(kb_data_dir(graph_name), "text_sources")
    else:
        src_files = os.path.join(data_dir, "text_sources")
    if os.path.isdir(src_files):
        for file in sorted(os.listdir(src_files)):
            # Skip aggregate dump used only as a concatenated corpus
            if file == "text_sources.txt" or file.startswith("."):
                continue
            path = os.path.join(src_files, file)
            if os.path.isfile(path):
                list_sources.append(Source(path))
    if extra_sources:
        existing = {str(s) for s in list_sources}
        for src in extra_sources:
            key = str(src)
            if key not in existing:
                list_sources.append(src)
    return list_sources


def _ontology_path(graph_name: str | None = None) -> str:
    if graph_name:
        ontology_dir = os.path.join(kb_data_dir(graph_name), "ontology")
    else:
        ontology_dir = os.path.join(data_dir, "ontology")
    os.makedirs(ontology_dir, exist_ok=True)
    return os.path.join(ontology_dir, "ontology_v1.json")


def load_ontology(graph_name: str | None = None):
    with open(_ontology_path(graph_name), "r", encoding="utf-8") as file:
        return Ontology.from_json(json.loads(file.read()))


def ensure_ontology(
    graph_name: str | None = None,
    extra_sources: list | None = None,
):
    """Load saved ontology for a KB, or build it with the configured LLM from its documents."""
    list_sources = _list_text_sources(graph_name, extra_sources)
    ontology_path = _ontology_path(graph_name)

    if os.path.exists(ontology_path):
        with open(ontology_path, "r", encoding="utf-8") as file:
            ontology = Ontology.from_json(json.loads(file.read()))
        if ontology.entities:
            print(f"Loaded existing ontology from {ontology_path}")
            return ontology, list_sources

    if not list_sources:
        raise ValueError(
            "No documents available to build a Falkor ontology. Upload a PDF first."
        )

    print(
        f"Building ontology for graph '{graph_name or GRAPH_NAME}' "
        f"from {len(list_sources)} source(s) via LLM…"
    )
    ontology = Ontology.from_sources(
        sources=list_sources,
        model=get_generative_model(),
    )
    with open(ontology_path, "w", encoding="utf-8") as file:
        file.write(json.dumps(ontology.to_json(), indent=2))
    print(f"Ontology saved to {ontology_path}")
    return ontology, list_sources


def create_ontology_falkor(graph_name: str | None = None):
    try:
        return ensure_ontology(graph_name=graph_name)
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

def generate_knowledge_graph(
    ontology,
    name_of_graph=None,
    *,
    provider: str | None = None,
    model_name: str | None = None,
):
    name = name_of_graph or GRAPH_NAME
    return KnowledgeGraph(
        name=name,
        model_config=KnowledgeGraphModelConfig.with_model(
            get_generative_model(model_name=model_name, provider=provider)
        ),
        ontology=ontology,
        host=FALKORDB_HOST,
        port=FALKORDB_PORT,
    )


def get_knowledge_graph(
    name_of_graph: str,
    *,
    provider: str | None = None,
    model_name: str | None = None,
):
    """Open an existing FalkorDB graph with that KB's ontology (no re-indexing)."""
    ontology, _ = ensure_ontology(graph_name=name_of_graph)
    return generate_knowledge_graph(
        ontology,
        name_of_graph,
        provider=provider,
        model_name=model_name,
    )


def index_document_into_falkor(
    text_paths: str | list[str],
    name_of_graph: str,
):
    """Index one or more chunk text files into a specific FalkorDB graph.

    Creates / reuses that KB's ontology via the configured LLM, then process_sources merges
    entities into the named Falkor graph (incremental within the KB).
    """
    paths = [text_paths] if isinstance(text_paths, str) else list(text_paths)
    if not paths:
        raise ValueError("No text chunks to index")
    sources = [Source(path) for path in paths]
    ontology, _ = ensure_ontology(graph_name=name_of_graph, extra_sources=sources)
    kg = generate_knowledge_graph(ontology, name_of_graph)
    print(
        f"Indexing {len(sources)} chunk(s) into Falkor graph '{name_of_graph}'…"
    )
    kg.process_sources(sources)
    return kg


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


def delete_neo4j_graph(
    name_of_graph: str | None = None,
) -> tuple[list[str], list[str]]:
    """Wipe Neo4j data (all, or one Graphiti group_id / KB graph).

    Returns (cleared, warnings) — never raises if Neo4j is down.
    """
    from neo4j import GraphDatabase

    uri = os.getenv("NEO4J_URI", "bolt://localhost:7687")
    user = os.getenv("NEO4J_USER", "neo4j")
    password = os.getenv("NEO4J_PASSWORD", "wise-neo4j-password")
    try:
        driver = GraphDatabase.driver(uri, auth=(user, password))
        try:
            with driver.session() as session:
                if name_of_graph:
                    session.run(
                        """
                        MATCH (n)
                        WHERE n.group_id = $gid
                        DETACH DELETE n
                        """,
                        gid=name_of_graph,
                    )
                    return [f"neo4j:group:{name_of_graph}"], []
                session.run("MATCH (n) DETACH DELETE n")
            return ["neo4j:all-nodes"], []
        finally:
            driver.close()
    except Exception as e:
        msg = str(e).strip() or type(e).__name__
        return [], [
            f"Neo4j is not reachable ({uri}). Start it with: docker compose up -d neo4j. ({msg})"
        ]


def delete_chroma_collections() -> tuple[list[str], list[str]]:
    """Delete Wise Chroma collections. Returns (cleared, warnings) if Chroma is down."""
    import chromadb

    host = os.getenv("CHROMA_HOST", "localhost")
    port = int(os.getenv("CHROMA_PORT", "8000"))
    try:
        client = chromadb.HttpClient(host=host, port=port)
        # Force a cheap heartbeat so we fail fast when the server is down
        try:
            client.heartbeat()
        except Exception:
            # Older clients may not expose heartbeat — list collections instead
            client.list_collections()
    except Exception as e:
        msg = str(e).strip() or type(e).__name__
        return [], [
            f"Chroma is not running at {host}:{port}. "
            f"Start it with: docker compose up -d chroma. ({msg})"
        ]

    cleared: list[str] = []
    for name in ("wise", "wise_docs", "wise_vector", GRAPH_NAME):
        try:
            client.delete_collection(name)
            cleared.append(f"chroma:{name}")
        except Exception:
            pass
    return cleared, []


def clear_local_doc_files(graph_name: str | None = None) -> list[str]:
    """Remove uploaded PDFs / text for one KB, or legacy global folders."""
    import glob as _glob
    import shutil

    cleared: list[str] = []
    if graph_name:
        kb_root = os.path.join(data_dir, "kb", graph_name)
        if os.path.isdir(kb_root):
            try:
                shutil.rmtree(kb_root)
                cleared.append(kb_root)
            except Exception:
                pass
        return cleared

    for pattern in (
        os.path.join(data_dir, "upload", "*"),
        os.path.join(data_dir, "text_sources", "*"),
        os.path.join(data_dir, "kb", "*"),
    ):
        for path in _glob.glob(pattern):
            base = os.path.basename(path)
            if base in {".gitkeep", "ontology_v1.json"}:
                continue
            try:
                if os.path.isfile(path):
                    os.remove(path)
                    cleared.append(path)
                elif os.path.isdir(path):
                    shutil.rmtree(path)
                    cleared.append(path)
            except Exception:
                pass
    return cleared


def _json_safe_props(raw) -> dict:
    """Normalize node/edge property maps for the UI."""
    if raw is None:
        return {}
    if isinstance(raw, dict):
        items = raw.items()
    else:
        try:
            items = dict(raw).items()
        except Exception:
            return {}
    out: dict = {}
    for key, value in items:
        k = str(key)
        if value is None or isinstance(value, (str, int, float, bool)):
            out[k] = value
        else:
            out[k] = str(value)[:240]
    return out


def fetch_neo4j_snapshot(
    limit_nodes: int = 80,
    limit_edges: int = 120,
    name_of_graph: str | None = None,
):
    """Return nodes/edges from Neo4j for the UI canvas.

    When ``name_of_graph`` is set, filter Graphiti nodes by ``group_id``.
    """
    from neo4j import GraphDatabase

    uri = os.getenv("NEO4J_URI", "bolt://localhost:7687")
    user = os.getenv("NEO4J_USER", "neo4j")
    password = os.getenv("NEO4J_PASSWORD", "wise-neo4j-password")
    http_port = os.getenv("NEO4J_HTTP_PORT", "7474")
    browser_ui = os.getenv("NEO4J_BROWSER_URL", f"http://localhost:{http_port}")

    limit_nodes = max(1, int(limit_nodes))
    limit_edges = max(1, int(limit_edges))
    gid = (name_of_graph or "").strip() or None

    driver = GraphDatabase.driver(uri, auth=(user, password))
    try:
        with driver.session() as session:
            if gid:
                node_count = session.run(
                    "MATCH (n) WHERE n.group_id = $gid RETURN count(n) AS c",
                    gid=gid,
                ).single()["c"]
                edge_count = session.run(
                    """
                    MATCH (a)-[r]->(b)
                    WHERE a.group_id = $gid AND b.group_id = $gid
                    RETURN count(r) AS c
                    """,
                    gid=gid,
                ).single()["c"]
                node_rows = session.run(
                    """
                    MATCH (n)
                    WHERE n.group_id = $gid
                    RETURN elementId(n) AS id,
                           coalesce(labels(n)[0], 'Entity') AS label,
                           coalesce(n.name, n.title, n.id, toString(elementId(n))) AS name,
                           properties(n) AS props
                    LIMIT $limit
                    """,
                    gid=gid,
                    limit=limit_nodes,
                )
                edge_rows = session.run(
                    """
                    MATCH (a)-[r]->(b)
                    WHERE a.group_id = $gid AND b.group_id = $gid
                    RETURN elementId(r) AS id,
                           elementId(a) AS source,
                           type(r) AS type,
                           elementId(b) AS target,
                           properties(r) AS props
                    LIMIT $limit
                    """,
                    gid=gid,
                    limit=limit_edges,
                )
            else:
                node_count = session.run("MATCH (n) RETURN count(n) AS c").single()["c"]
                edge_count = session.run(
                    "MATCH ()-[r]->() RETURN count(r) AS c"
                ).single()["c"]
                node_rows = session.run(
                    """
                    MATCH (n)
                    RETURN elementId(n) AS id,
                           coalesce(labels(n)[0], 'Entity') AS label,
                           coalesce(n.name, n.title, n.id, toString(elementId(n))) AS name,
                           properties(n) AS props
                    LIMIT $limit
                    """,
                    limit=limit_nodes,
                )
                edge_rows = session.run(
                    """
                    MATCH (a)-[r]->(b)
                    RETURN elementId(r) AS id,
                           elementId(a) AS source,
                           type(r) AS type,
                           elementId(b) AS target,
                           properties(r) AS props
                    LIMIT $limit
                    """,
                    limit=limit_edges,
                )

            nodes = [
                {
                    "id": str(row["id"]),
                    "label": row["label"] or "Entity",
                    "name": str(row["name"])[:64],
                    "properties": _json_safe_props(row["props"]),
                }
                for row in node_rows
            ]
            edges = [
                {
                    "id": str(row["id"]),
                    "source": str(row["source"]),
                    "type": row["type"] or "RELATED",
                    "target": str(row["target"]),
                    "properties": _json_safe_props(row["props"]),
                }
                for row in edge_rows
            ]
    finally:
        driver.close()

    return {
        "graph": gid or "neo4j",
        "tool": "neo4j",
        "node_count": int(node_count),
        "edge_count": int(edge_count),
        "nodes": nodes,
        "edges": edges,
        "ui": browser_ui,
        "ui_label": "Open Neo4j Browser",
        "engine": "graphiti",
    }


def fetch_vector_snapshot():
    """Chroma has no graph — return an empty tool-aware snapshot."""
    host = os.getenv("CHROMA_HOST", "localhost")
    port = os.getenv("CHROMA_PORT", "8000")
    return {
        "graph": "chroma",
        "tool": "vector",
        "node_count": 0,
        "edge_count": 0,
        "nodes": [],
        "edges": [],
        "ui": f"http://{host}:{port}",
        "ui_label": "Open Chroma",
        "message": "Vector stores have no knowledge graph view.",
    }


def fetch_graph_snapshot(
    name_of_graph: str | None = None,
    limit_nodes: int = 80,
    limit_edges: int = 120,
):
    """Return nodes/edges from a specific FalkorDB graph for the UI canvas."""
    graph_name = name_of_graph or GRAPH_NAME
    db = FalkorDB(host=FALKORDB_HOST, port=FALKORDB_PORT)
    graphs = set(db.list_graphs() or [])
    aliases = {graph_name, f"{{{graph_name}}}", f"{{{graph_name}}}_schema"}
    if not (graphs & aliases):
        return {
            "graph": graph_name,
            "tool": "falkordb",
            "node_count": 0,
            "edge_count": 0,
            "nodes": [],
            "edges": [],
            "ui": f"http://localhost:{os.getenv('FALKORDB_UI_PORT', '3001')}",
            "ui_label": "Open Falkor UI",
            "message": "Graph not created yet — upload a PDF to build it.",
        }

    graph = db.select_graph(graph_name)

    node_count = graph.query("MATCH (n) RETURN count(n)").result_set[0][0]
    edge_count = graph.query("MATCH ()-[r]->() RETURN count(r)").result_set[0][0]

    limit_nodes = max(1, int(limit_nodes))
    limit_edges = max(1, int(limit_edges))

    # Prefer a display name when present; include properties for the inspector
    try:
        node_rows = graph.query(
            f"""
            MATCH (n)
            RETURN id(n) AS id,
                   labels(n)[0] AS label,
                   coalesce(n.name, n.title, toString(id(n))) AS name,
                   properties(n) AS props
            LIMIT {limit_nodes}
            """
        ).result_set
    except Exception:
        node_rows = graph.query(
            f"""
            MATCH (n)
            RETURN id(n) AS id,
                   labels(n)[0] AS label,
                   coalesce(n.name, n.title, toString(id(n))) AS name
            LIMIT {limit_nodes}
            """
        ).result_set

    try:
        edge_rows = graph.query(
            f"""
            MATCH (a)-[r]->(b)
            RETURN id(r) AS id,
                   id(a) AS source,
                   type(r) AS type,
                   id(b) AS target,
                   properties(r) AS props
            LIMIT {limit_edges}
            """
        ).result_set
    except Exception:
        edge_rows = graph.query(
            f"""
            MATCH (a)-[r]->(b)
            RETURN id(a) AS source, type(r) AS type, id(b) AS target
            LIMIT {limit_edges}
            """
        ).result_set

    nodes = []
    for row in node_rows:
        props = _json_safe_props(row[3]) if len(row) > 3 else {}
        name = str(row[2]) if row[2] is not None else str(row[0])
        nodes.append(
            {
                "id": str(row[0]),
                "label": row[1] or "Entity",
                "name": name[:64],
                "properties": props,
            }
        )

    edges = []
    for i, row in enumerate(edge_rows):
        if len(row) >= 5:
            edge_id, source, etype, target, props = (
                row[0],
                row[1],
                row[2],
                row[3],
                row[4],
            )
        else:
            edge_id, source, etype, target, props = (
                f"e{i}",
                row[0],
                row[1],
                row[2],
                {},
            )
        edges.append(
            {
                "id": str(edge_id),
                "source": str(source),
                "type": etype or "RELATED",
                "target": str(target),
                "properties": _json_safe_props(props),
            }
        )

    return {
        "graph": graph_name,
        "tool": "falkordb",
        "node_count": int(node_count),
        "edge_count": int(edge_count),
        "nodes": nodes,
        "edges": edges,
        "ui": f"http://localhost:{os.getenv('FALKORDB_UI_PORT', '3001')}",
        "ui_label": "Open Falkor UI",
    }


def fetch_tool_graph_snapshot(
    tool: str = "falkordb",
    limit_nodes: int = 60,
    limit_edges: int = 80,
    name_of_graph: str | None = None,
    ):
    """Dispatch graph snapshot by selected RAG tool."""
    key = (tool or "falkordb").strip().lower()
    if key == "neo4j":
        return fetch_neo4j_snapshot(
            limit_nodes=limit_nodes,
            limit_edges=limit_edges,
            name_of_graph=name_of_graph,
        )
    if key in {"vector", "chroma", "chromadb"}:
        return fetch_vector_snapshot()
    return fetch_graph_snapshot(
        name_of_graph=name_of_graph,
        limit_nodes=limit_nodes,
        limit_edges=limit_edges,
    )

# ======================================================
def _graph_already_built(db: FalkorDB, name_of_graph: str) -> bool:
    """True if FalkorDB already has this graph with data (skip LLM re-processing)."""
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
    if not (graphs & aliases):
        # Redis key fallback (list_graphs can omit the main graph name)
        try:
            from redis import Redis

            client = Redis(host=FALKORDB_HOST, port=FALKORDB_PORT)
            if not any(client.exists(key) for key in aliases | {name_of_graph}):
                return False
        except Exception:
            return False

    # Empty shell graphs (0 nodes) should not block indexing on startup / upload
    try:
        g = db.select_graph(name_of_graph)
        count = g.query("MATCH (n) RETURN count(n)").result_set[0][0]
        if int(count) == 0:
            print(f"Graph '{name_of_graph}' exists but is empty — will (re)process sources")
            return False
    except Exception:
        pass

    return True


def initial_graph_generation():
    """Connect to FalkorDB at startup. Per-KB graphs are created on upload."""
    db = FalkorDB(host=FALKORDB_HOST, port=FALKORDB_PORT)
    try:
        graphs = db.list_graphs() or []
        print(
            f"FalkorDB ready at {FALKORDB_HOST}:{FALKORDB_PORT} "
            f"({len(graphs)} existing graph key(s)). "
            "Each knowledge base gets its own graph on first PDF upload."
        )
    except Exception as e:
        print(f"FalkorDB not ready at {FALKORDB_HOST}:{FALKORDB_PORT}: {e}")
        raise
    return GRAPH_NAME


def delete_all_falkor_kb_graphs() -> list[str]:
    """Delete Falkor graphs for all knowledge bases (clear-all library)."""
    db = FalkorDB(host=FALKORDB_HOST, port=FALKORDB_PORT)
    targets: set[str] = {GRAPH_NAME}
    kb_root = os.path.join(data_dir, "kb")
    if os.path.isdir(kb_root):
        targets.update(
            name
            for name in os.listdir(kb_root)
            if os.path.isdir(os.path.join(kb_root, name))
        )
    for gname in list(db.list_graphs() or []):
        bare = gname.strip("{}").removesuffix("_schema")
        if bare.startswith("kb_") or bare in targets:
            targets.add(bare)

    cleared: list[str] = []
    for name in sorted(targets):
        cleared.extend(delete_falkor_graph(name))
    return cleared

# ======================================================

def edite_crawling_data(text):
    pass


# ======================================================

def create_ontology_falkor_for_url():
    pass