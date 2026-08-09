from flask import Flask, request, jsonify, render_template
from flask import request, jsonify, session
import uuid
from werkzeug.utils import secure_filename
import os
import json
from dotenv import load_dotenv
from functions import *
import requests
from bs4 import BeautifulSoup
# ======================================================================================
_PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
load_dotenv(os.path.join(_PROJECT_ROOT, ".env"))
load_dotenv()  # also allow cwd / process env overrides
# ======================================================================================
data_dir = os.getenv("DATA_DIR", "./app/data/")
if data_dir and not data_dir.endswith(("/", "\\")):
    data_dir = data_dir + "/"
file_source = data_dir + "text_sources/text_sources.txt"
pdf_path = os.path.join(data_dir, "example.pdf")
upload_folder = os.getenv("UPLOAD_FOLDER") or os.path.join(data_dir, "upload")
os.makedirs(upload_folder, exist_ok=True)
FALKORDB_HOST = os.getenv("FALKORDB_HOST", "localhost")
FALKORDB_PORT = int(os.getenv("FALKORDB_PORT", "6379"))
# ======================================================================================

app = Flask(__name__)
app.config['UPLOAD_FOLDER'] = upload_folder
# ======================================================================================
# create graph with first PDFs (skipped if graph already exists)
name_of_graph = initial_graph_generation()


# ======================================================================================
@app.route('/')
def index():
    return render_template('index.html')
# ======================================================================================
@app.route('/upload', methods=['POST'])
def upload_file():
    if 'file' not in request.files:
        return jsonify({"error": "No file part"}), 400
    
    file = request.files['file']
    if file.filename == '':
        return jsonify({"error": "No selected file"}), 400

    if file and file.filename.endswith('.pdf'):
        filename = secure_filename(file.filename)
        filepath = os.path.join(upload_folder, filename)
        file.save(filepath)
        
        text = extract_text_from_pdf(filepath)
        text = clean_text(text)
        save_text_to_resource(text, file_source)

        #create Ontology
        ontology, list_sources = create_ontology_falkor()  
        kg = generate_knowledge_graph(ontology, name_of_graph)
        kg.process_sources(list_sources)
        
        return jsonify({"message": "File processed successfully, kg updated"})
    
    return jsonify({"error": "Invalid file type"}), 400

# ======================================================================================
@app.route('/graph_size', methods=['GET'])
def graph_size():
    # Logic to calculate graph size and extract data
    from redis import Redis
    from redis.commands.graph import Graph
    # Connect to FalkorDB
    client = Redis(host=FALKORDB_HOST, port=FALKORDB_PORT)

    # Specify the graph name
    graph_name = "task_graph"

    # Initialize the graph
    graph = Graph(client, graph_name)

    # Query to count the number of nodes
    node_count_query = "MATCH (n) RETURN COUNT(n) AS node_count"
    node_count_result = graph.query(node_count_query)
    node_count = node_count_result.result_set[0][0]  # Extract the count from the result

    # Query to count the number of edges
    edge_count_query = "MATCH ()-[r]->() RETURN COUNT(r) AS edge_count"
    edge_count_result = graph.query(edge_count_query)
    edge_count = edge_count_result.result_set[0][0]  # Extract the count from the result

    return jsonify({
        "size": f"{node_count} nodes, {edge_count} edges",
        # "extracted_data": "Data extracted from the graph..."
    })
# ======================================================================================

@app.route('/ask', methods=['POST'])
def ask_question():
    try:    
        src_files = data_dir + "text_sources"
        list_sources = []
        # For each file in the source directory, create a new Source object.
        for file in os.listdir(src_files):
            list_sources.append(Source(os.path.join(src_files, file)))

        ontology_file = data_dir +"ontology/ontology.json"
        with open(ontology_file, "r", encoding="utf-8") as file:
            ontology = Ontology.from_json(json.loads(file.read()))

        kg = KnowledgeGraph(
                    name='mindro_graph',
                    model_config=KnowledgeGraphModelConfig.with_model(OpenAiGenerativeModel(model_name="gpt-4o")),
                    ontology=ontology,
                )
        kg.process_sources(list_sources)
        # ======================================================================================
        if not kg:
            return jsonify({"error": "Knowledge graph not initialized"}), 400

        data = request.get_json()
        question = data.get('question', '')
        
        if not question:
            return jsonify({"error": "No question provided"}), 400
            
        response = kg.ask(question)
        return jsonify({"response": str(response)}), 200

    except Exception as e:
        return jsonify({"error": str(e)}), 500

# ======================================================================================

@app.route('/chat', methods=['POST'])
def handle_chat():
    try:
        # Load sources and ontology
        src_files = os.path.join(data_dir, "text_sources")
        list_sources = [Source(os.path.join(src_files, file)) for file in os.listdir(src_files)]

        ontology_file = os.path.join(data_dir, "ontology", "ontology_v1.json")
        with open(ontology_file, "r", encoding="utf-8") as file:
            ontology = Ontology.from_json(json.loads(file.read()))

        # Initialize Knowledge Graph
        kg = KnowledgeGraph(
            name='mindro_graph',
            model_config=KnowledgeGraphModelConfig.with_model(OpenAiGenerativeModel(model_name="gpt-4o")),
            ontology=ontology,
        )
        kg.process_sources(list_sources)

        # Handle chat request
        data = request.get_json()
        message = data.get('message', '')
        session_id = data.get('session_id')

        if not message:
            return jsonify({"error": "No message provided"}), 400
        chat = kg.chat_session()
        response = chat.send_message(message)
        print(response)
        return jsonify({
            "response": str(response),
            # "session_id": session_id
        }), 200

    except Exception as e:
        print(e)
        return jsonify({"error": str(e)}), 500

# ======================================================================================

@app.route('/crwlling', methods=['POST'])
def crwlling():
    print("here")
    data = request.get_json()
    web_link = data.get('web_link')

    if not web_link:
        return jsonify({'error': 'No web link provided'}), 400

    try:
        ## approach 1
        # response = requests.get(web_link)
        # response.raise_for_status()  # Raise an error for bad status codes

        # soup = BeautifulSoup(response.text, 'html.parser')
        # text = soup.get_text(separator='\n').strip()
        # text = clean_text(text)

        ## approach 2
        sources = [web_link]
        #create Ontology
        # Ontology Auto-Detection
        ontology = Ontology.from_sources(
            sources=sources,
            model=OpenAiGenerativeModel(model_name="gpt-4o"),
        )
        kg = generate_knowledge_graph(ontology, "task_graph")
        kg.process_sources(sources)


        return jsonify({'text': web_link})
    except requests.exceptions.RequestException as e:
        return jsonify({'error': f'Failed to crawl the web page: {str(e)}'}), 500
    except Exception as e:
        return jsonify({'error': f'An error occurred: {str(e)}'}), 500



# ======================================================================================


if __name__ == '__main__':
    host = os.getenv("FLASK_HOST", "0.0.0.0")
    port = int(os.getenv("FLASK_PORT", "5000"))
    app.run(host=host, port=port, debug=False)