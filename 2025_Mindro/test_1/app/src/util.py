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


def extract_text_from_pdf(file_name):
    elements = partition_pdf(filename=file_name)
    text_content = ""
    for element in elements:
        # print(element)
        # if element.type == "text":
        text_content += str(element) + "\n"  # Add newlines for separation
    return text_content

# ======================================================

def clean_text(text_content):
    """
    Clean and preprocess the input text.
    """
    # Convert to lowercase
    text = text_content.lower()
    
    # Remove punctuation
    text = text.translate(str.maketrans("", "", string.punctuation))
    
    # Remove numbers
    text = re.sub(r"\d+", "", text)
    
    # Remove extra whitespace
    text = " ".join(text.split())
    
    # Remove stopwords and lemmatize
    doc = nlp(text)
    cleaned_tokens = [token.lemma_ for token in doc if token.text not in STOP_WORDS]
    
    # Join the cleaned tokens back into a single string
    cleaned_text = " ".join(cleaned_tokens)
    
    return cleaned_text

# ======================================================

def save_text_to_resource(text_content, file_name):
    # Check if the file exists
    if os.path.exists(file_name):
        print("File already exists. Appending text.")
        mode = "a"  # Append mode
    else:
        print("Creating a new file.")
        mode = "w"  # Write mode

    # Write or append text to the file
    try:
        with open(file_name, mode) as file:
            file.write(text_content)
            file.write("\n")
        print("Text saved successfully.")
    except IOError as e:
        print(f"An error occurred: {e}")

# ======================================================

def create_ontology_falkor():

    # Data folder.
    src_files = data_dir + "text_sources"
    list_sources = []
    # For each file in the source directory, create a new Source object.
    for file in os.listdir(src_files):
        list_sources.append(Source(os.path.join(src_files, file)))

    # Define the percentage of files that will be used to auto-create the ontology.
    percent = 0.1  # This represents 10%. You can adjust this value (e.g., 0.2 for 20%).
    # boundaries = """    """
    # Randomly select a percentage of files from sources.
    # sampled_sources = random.sample(sources, round(len(sources) * percent))

    ontology = Ontology.from_sources(
        sources=list_sources,
        # sources =sampled_sources 
        # boundaries=boundaries,
        model=OpenAiGenerativeModel(model_name="gpt-4o"),
    )

    # Save the ontology to the disk as a json file.
    with open(data_dir +"ontology/" + "ontology_v1.json", "w", encoding="utf-8") as file:
        file.write(json.dumps(ontology.to_json(), indent=2))

    kg = KnowledgeGraph(
        name='mindro_graph',
        model_config=KnowledgeGraphModelConfig.with_model(OpenAiGenerativeModel(model_name="gpt-4o")),
        ontology=ontology,
    )

    kg.process_sources(list_sources)


    return ontology

# ======================================================
def create_ontology_opensource(text_content):
    # Process the text with spaCy
    doc = nlp(text_content)

    # Extract entities and relationships
    entities = set()
    relationships = defaultdict(list)

    # Define a list of relevant entity labels (e.g., ORG, PERSON, GPE)
    relevant_labels = {"ORG", "PERSON", "GPE"}

    # Extract entities
    for ent in doc.ents:
        if ent.label_ in relevant_labels:
            entities.add((ent.text, ent.label_))

    # Extract relationships (subject-verb-object patterns)
    for sent in doc.sents:
        for token in sent:
            if token.dep_ == "nsubj" and token.head.pos_ == "VERB":
                subject = token.text
                predicate = token.head.text
                obj = None
                for child in token.head.children:
                    if child.dep_ == "dobj" or child.dep_ == "prep":
                        obj = child.text
                        break
                if obj:
                    relationships[(subject, predicate, obj)] = True

    # Map spaCy entity labels to your desired labels
    label_mapping = {
        "PERSON": "Person",
        "ORG": "Entity",
        "GPE": "Location"
    }

    # Prepare the JSON structure
    output = {
        "entities": [],
        "relations": []
    }

    # Add entities to the JSON structure
    for entity_text, entity_label in entities:
        mapped_label = label_mapping.get(entity_label, "Entity")  # Default to "Entity" if label not found
        output["entities"].append({
            "label": mapped_label,
            "attributes": [
                {
                    "name": "name",
                    "type": "string",
                    "unique": True,
                    "required": True
                }
            ],
            "description": ""
        })

    # Add relationships to the JSON structure
    for (subject, predicate, obj), _ in relationships.items():
        # Find the labels for subject and object
        subject_label = None
        obj_label = None
        for entity_text, entity_label in entities:
            if entity_text == subject:
                subject_label = label_mapping.get(entity_label, "Entity")
            if entity_text == obj:
                obj_label = label_mapping.get(entity_label, "Entity")
        
        # Add the relationship to the JSON structure
        if subject_label and obj_label:
            output["relations"].append({
                "label": predicate.upper(),
                "source": {
                    "label": subject_label
                },
                "target": {
                    "label": obj_label
                },
                "attributes": []
            })

    # Save the output to a JSON file
    # with open("ontology.json", "w") as f:
    with open(data_dir + "ontology_v2.json", "w", encoding="utf-8") as file:
        json.dump(output, f, indent=4)
    # Save the ontology to the disk as a json file.
        
    return output

# ======================================================

def generate_knowledge_graph(ontology, name_of_graph):
    
    graph = KnowledgeGraph(
        name=name_of_graph,
        model_config=KnowledgeGraphModelConfig.with_model(OpenAiGenerativeModel(model_name="gpt-4o")),
        ontology=ontology,
    )
    graph.process_sources(sources)

    return graph

# ======================================================

def initial_graph_generation():
    name_of_graph = "mindro_graph"

    # result = get_all_graph_names()
    
    # result = check_graph_exists(name_of_graph)
    # if("mindro_graph"  not in result):
    result = load_graph_from_falkordb(name_of_graph)
    result = None
    if result == None:
        if os.path.exists(data_dir + "text_sources/" + "text_sources.txt"):
            pass
        else:
            dir_read = data_dir + "initial_pdf_resource/"
            for file in os.listdir(data_dir + "initial_pdf_resource/"):
                # Extract text from PDF
                text = extract_text_from_pdf(dir_read + file)

                text = clean_text(text)

                # save new text to source file 
                save_text_to_resource(text, file_source)


        #create Ontology
        ## approach 1: using falkor
        # if  os.path.exists(data_dir + "ontology/" + "ontology_v1.json"):
        #     ontology = open(data_dir + "ontology/" + "ontology_v1.json", "r")
        # else:
        #     ontology = create_ontology_falkor()  
        ontology = create_ontology_falkor()  

        # ## approach 2: using opensource
        # if  os.path.exists(data_dir + "ontology/" + "ontology_v2.json"):
        #     file_ontology = open(data_dir + "ontology/" + "ontology_v2.json", "r")
        # else:
        #     ontology = create_ontology_opensource(text)  



        # Generate knowledge graph
        # graph = generate_knowledge_graph(ontology, name_of_graph)
        
        # graph.process_sources(sources)

        # Save graph to FalkorDB
        # save_graph_to_falkordb(graph)
    else:
        print("Graph already exists in FalkorDB")
    return name_of_graph

# ======================================================

def get_graph_from_falkordb():
    """
    Fetch the existing graph from FalkorDB.
    """
    redis = Redis(host='localhost', port=6379)
    redis_graph = Graph('knowledge_graph', redis)
    
    # Query to fetch all nodes and edges
    query = """
    MATCH (n)-[r]->(m)
    RETURN n, r, m
    """
    result = redis_graph.query(query)
    
    # Convert result to a graph structure
    graph = {
        "nodes": [node for node in result.result_set],
        "edges": [edge for edge in result.result_set]
    }
    return graph

# ======================================================

def save_graph_to_falkordb(graph):
    """
    Save the updated graph to FalkorDB.
    """
    redis_1 = redis.Redis(host='localhost', port=6379)
    redis_graph = Graph('knowledge_graph', redis_1)
    
    # Clear existing graph (optional, depending on your use case)
    redis_graph.delete()
    
    # Add nodes and edges to the graph
    for node in graph['nodes']:
        redis_graph.add_node(node)
    
    for edge in graph['edges']:
        redis_graph.add_edge(edge)
    
    redis_graph.commit()

# ======================================================

def load_graph_from_falkordb(knowledge_graph_name):
    from falkordb import FalkorDB
    # Connect to FalkorDB
    db = FalkorDB(host='localhost', port=6379)

    # Select the social graph
    g = db.select_graph(knowledge_graph_name)

    return g

