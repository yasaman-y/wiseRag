import os
import json
from dotenv import load_dotenv
import re
import string
import spacy
from spacy.lang.en.stop_words import STOP_WORDS

from graphrag_sdk.source import Source
from graphrag_sdk import KnowledgeGraph, Ontology
from graphrag_sdk.models.openai import OpenAiGenerativeModel
from graphrag_sdk.model_config import KnowledgeGraphModelConfig
from unstructured.partition.pdf import partition_pdf
from falkordb import FalkorDB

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


# ======================================================

def extract_text_from_pdf(file_name):
    elements = partition_pdf(filename=file_name)
    text_content = ""
    for element in elements:
        text_content += str(element) + "\n"  
    return text_content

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
            list_sources.append(Source(os.path.join(src_files, file)))

        # Define the percentage of files that will be used to auto-create the ontology.
        percent = 0.1  # This represents 10%. You can adjust this value (e.g., 0.2 for 20%).
        # boundaries = """    """
        # Randomly select a percentage of files from sources.
        # sampled_sources = random.sample(sources, round(len(sources) * percent))

        ontology = Ontology.from_sources(
            sources=list_sources,
            model=OpenAiGenerativeModel(model_name="gpt-4o"),
        )

        # Save the ontology to the disk as a json file.
        with open(data_dir +"ontology/" + "ontology_v1.json", "w", encoding="utf-8") as file:
            file.write(json.dumps(ontology.to_json(), indent=2))

        # kg = KnowledgeGraph(
        #     name='mindro_graph',
        #     model_config=KnowledgeGraphModelConfig.with_model(OpenAiGenerativeModel(model_name="gpt-4o")),
        #     ontology=ontology,
        # )

        # kg.process_sources(list_sources)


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

def generate_knowledge_graph(ontology, name_of_graph):
    
    graph = KnowledgeGraph(
        name=name_of_graph,
        model_config=KnowledgeGraphModelConfig.with_model(OpenAiGenerativeModel(model_name="gpt-4o")),
        ontology=ontology,
    )
    # graph.process_sources(sources)

    return graph

# ======================================================
def initial_graph_generation():
    name_of_graph = "task_graph"
    db = FalkorDB(host=FALKORDB_HOST, port=FALKORDB_PORT)
    
    result = name_of_graph in db.list_graphs()
    if result == False:
        if os.path.exists(data_dir + "text_sources/" + "text_sources.txt"):
            pass
        else:
            dir_read = data_dir + "initial_pdf_resource/"
            for file in os.listdir(data_dir + "initial_pdf_resource/"):
                text = extract_text_from_pdf(dir_read + file)
                text = clean_text(text)
                save_text_to_resource(text, data_dir + "text_sources/" + file.replace(".pdf", "") + ".txt")
        ontology, list_sources = create_ontology_falkor() 
        kg = generate_knowledge_graph(ontology, name_of_graph)
        kg.process_sources(list_sources)
        

    else:
        print("Graph already exists in FalkorDB")
    
    return name_of_graph

# ======================================================

def edite_crawling_data(text):
    pass


# ======================================================

def create_ontology_falkor_for_url():
    pass