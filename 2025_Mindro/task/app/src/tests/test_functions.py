import os
import pytest
from unittest.mock import mock_open, MagicMock
function_dir = os.getenv("FUNCTION_DIR")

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


# Load spaCy model for NLP tasks
nlp = spacy.load("en_core_web_sm")
import warnings
warnings.filterwarnings("ignore")

load_dotenv()
data_dir = os.getenv("DATA_DIR")
initial_pdf_resource = os.getenv("initial_pdf_resource")
file_source = data_dir + "text_sources/text_sources.txt"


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
    db = FalkorDB(host='localhost', port=6379)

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
# ======================================================
# ======================================================
# ======================================================
# ======================================================
# ======================================================
# ======================================================
# Test extract_text_from_pdf
# ======================================================

def test_extract_text_from_pdf(mocker):
    # Mock the partition_pdf function
    mock_partition_pdf = mocker.patch("your_module.partition_pdf")
    mock_partition_pdf.return_value = ["This is page 1.", "This is page 2."]

    # Call the function
    result = extract_text_from_pdf("dummy.pdf")

    # Assert the result
    assert result == "This is page 1.\nThis is page 2.\n"

# ======================================================
# Test clean_text
# ======================================================

def test_clean_text():
    # Input text with noise
    input_text = "This is a TEST! 1234 latexit logitslogitslogits shabaseqzgxdygqtktthtrdlwygaaabxicbvdlssnafjuvvwhegvsenberxulbuvcvrapaeqytcftmlmmjkiiqtatctrecvevdfmltdtpxawogcmxjxcyqrrlrqftfwnzaidmlndwdwstwijcytljiqxqpwignluiqehrjhswudjvftwjxhpbgiacxuhnkmsexzhmdghsjkaeggirhplzpwnlnqlwzpocrxjtauptxwqdwxfphgqgcbyrrzjbspdskdtbulpmsfpyikvchmdosjlpikyqbixmhtdwqikukbuhhhzmlplxujxiruodynnojnimgtybdxbajcgaxrlbwnjsqhhscksslylqdjjmvxydezbdezyacjghnrgcdfaamqafmhgbeajvozeedpejyztgdmxybbrjffpldolatexitlogythank …"

    # Expected cleaned text
    expected_text = "test"

    # Call the function
    result = clean_text(input_text)

    # Assert the result
    assert result == expected_text

# ======================================================
# Test save_text_to_resource
# ======================================================

def test_save_text_to_resource(mocker):
    # Mock the open function
    mock_file = mocker.patch("builtins.open", mock_open())

    # Call the function
    save_text_to_resource("This is a test.", "test.txt")

    # Assert that the file was opened and written to
    mock_file.assert_called_with("test.txt", "w")
    mock_file().write.assert_called_with("This is a test.\n")

# ======================================================
# Test create_ontology_falkor
# ======================================================

def test_create_ontology_falkor(mocker):
    # Mock os.listdir to return a list of files
    mocker.patch("os.listdir", return_value=["file1.txt", "file2.txt"])

    # Mock Source and Ontology.from_sources
    mock_source = mocker.patch("your_module.Source", return_value=MagicMock())
    mock_from_sources = mocker.patch("your_module.Ontology.from_sources", return_value=MagicMock())

    # Call the function
    ontology, list_sources = create_ontology_falkor()

    # Assert the results
    assert ontology is not None
    assert len(list_sources) == 2

# ======================================================
# Test generate_knowledge_graph
# ======================================================

def test_generate_knowledge_graph(mocker):
    # Mock the KnowledgeGraph class
    mock_knowledge_graph = mocker.patch("your_module.KnowledgeGraph", return_value=MagicMock())

    # Call the function
    ontology = MagicMock()
    graph = generate_knowledge_graph(ontology, "test_graph")

    # Assert the result
    assert graph is not None

# ======================================================
# Test initial_graph_generation
# ======================================================

def test_initial_graph_generation(mocker):
    # Mock os.path.exists to return False
    mocker.patch("os.path.exists", return_value=False)

    # Mock FalkorDB and other functions
    mock_falkordb = mocker.patch("your_module.FalkorDB", return_value=MagicMock())
    mock_falkordb.return_value.list_graphs.return_value = []

    mock_create_ontology_falkor = mocker.patch("your_module.create_ontology_falkor", return_value=(MagicMock(), []))
    mock_generate_knowledge_graph = mocker.patch("your_module.generate_knowledge_graph", return_value=MagicMock())

    # Call the function
    name_of_graph, ontology = initial_graph_generation()

    # Assert the results
    assert name_of_graph == "task_graph"
    assert ontology is not None