import os
import json
import random
from dotenv import load_dotenv
from graphrag_sdk.source import Source
from graphrag_sdk import KnowledgeGraph, Ontology
from graphrag_sdk.models.openai import OpenAiGenerativeModel
from graphrag_sdk.model_config import KnowledgeGraphModelConfig
from unstructured.partition.pdf import partition_pdf
import re
import string
import spacy
from spacy.lang.en.stop_words import STOP_WORDS
from falkordb import FalkorDB
import redis
# from falkor import FalkorClient
# from redis import Redis
# from redisgraph import Graph


# Load spaCy model for NLP tasks
nlp = spacy.load("en_core_web_sm")
import warnings
warnings.filterwarnings("ignore")

load_dotenv()
data_dir = os.getenv("DATA_DIR")
initial_pdf_resource = os.getenv("initial_pdf_resource")
file_source = data_dir + "text_sources/text_sources.txt"
# file_source = os.getenv("SOURCE_DATA_TEXT_FILE") 

# ======================================================
def parse_pdf_unstructured(file_path):
    elements = partition_pdf(file_path)
    structured_data = []
    for element in elements:
        structured_data.append({
            "type": element.__class__.__name__,
            "text": element.text,
            "metadata": element.metadata
        })
    return structured_data
# ======================================================
def parse_pdf_PyPDF2(file_path):
    elements = partition_pdf(file_path)
    structured_data = []
    for element in elements:
        structured_data.append({
            "type": element.__class__.__name__,
            "text": element.text,
            "metadata": element.metadata
        })

    with open(file_name, "rb") as file:
        reader = PyPDF2.PdfReader(file)
        
        # Loop through all pages and extract text
        for page_num in range(len(reader.pages)):
            page = reader.pages[page_num]
            text = page.extract_text()
            print(f"Page {page_num + 1}:\n{text}\n")
    return structured_data
# ======================================================
def parse_pdf_fitz(file_path):
    # Open the PDF file
    pdf_document = file_name
    doc = fitz.open(pdf_document)

    # Loop through all pages
    for page_num in range(len(doc)):
        page = doc.load_page(page_num)
        text = page.get_text()
        print(f"Page {page_num + 1}:\n{text}\n")
# ======================================================
def parse_pdf_pdfplumber(pdf_path):
    import pdfplumber
    with pdfplumber.open(pdf_path) as pdf:
        for page_num, page in enumerate(pdf.pages):
            print(f"Page {page_num + 1}:\n")
            
            # Extract text
            text = page.extract_text()
            print("Text:", text)
            
            # Extract tables
            tables = page.extract_tables()
            for table in tables:
                print("Table:", table)
# ========================================================

# ======================================================

def update_graph_v1(graph, sources):
    graph.process_sources(sources)
    return graph

# ======================================================

def update_graph_v2(graph, entities, relationships):

    for entity, label in entities:
        graph.add_node(entity, label=label)

    for rel in relationships:
        graph.add_edge(rel[0], rel[2], label=rel[1])

    return graphs

# ======================================================

def update_ontology(ontology, entities, relationships):
    for entity, label in entities:
        ontology.add_entity(entity, label)

    for rel in relationships:
        ontology.add_relationship(rel[0], rel[2], rel[1])
    return ontology
# ======================================================

def check_graph_exists(name_of_graph):
    # db = FalkorDB(host='localhost', port=6379)
    # g = db.select_graph(name_of_graph)
    # if g is not None:
    #     return True
    # else:
    #     return False
    # ======================================================

    # Check if the graph exists
    import redis
    r = redis.Redis(host='localhost', port=6379, db=0)
    try:
        # Use the `GRAPH.QUERY` command to check if the graph exists
        result = r.execute_command("GRAPH.QUERY", name_of_graph, "MATCH (n) RETURN COUNT(n)")
        # If the graph exists, the command will return a result
        print(f"Graph '{name_of_graph}' exists.")
        return True
    except redis.exceptions.ResponseError as e:
        # If the graph does not exist, FalkorDB will raise an error
        if "Graph does not exist" in str(e):
            print(f"Graph '{name_of_graph}' does not exist.")
            return False
        else:
            # Handle other errors
            print(f"An error occurred: {e}")
            return False

# ======================================================

def get_all_graph_names():
    
    r = redis.Redis(host='localhost', port=6379, db=0)
    graph_name = []
    graph_names_key = "graph_names"
    graph_names = r.smembers(graph_names_key)
    if graph_names:
        # print("Graph names in FalkorDB:")
        for name in graph_names:
            # print(name.decode('utf-8'))
            graph_name.append(name.decode('utf-8'))
    else:
        print("No graphs found.")
    return graph_name

def extract_entities_and_relationships_spacy(text):
    import spacy
    nlp = spacy.load("en_core_web_sm")
    doc = nlp(text)
    
    entities = []
    relationships = []
    
    for ent in doc.ents:
        entities.append((ent.text, ent.label_))
    
    for sent in doc.sents:
        for token in sent:
            if token.dep_ in ("nsubj", "dobj"):
                subject = [w for w in token.head.lefts if w.dep_ == "nsubj"]
                if subject:
                    subject = subject[0]
                    relationships.append((subject.text, token.text, token.head.text))
    
    return entities, relationships
# ==========================================================================================================
# ==========================================================================================================
# ==========================================================================================================