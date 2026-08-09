import pdfplumber
import spacy
import graphrag_sdk
# print(dir(graphrag_sdk))
from graphrag_sdk import KnowledgeGraph
# from graphrag_sdk.schema import Schema
# from graphrag_sdk import Schema
from collections import defaultdict
# from graphrag_sdk.ontology import Schema  # If ontology module exists


# Step 1: Extract Text from PDF
def extract_text_from_pdf(pdf_path):
    text = ""
    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            text += page.extract_text()
    return text

# Step 2: Preprocess the Text
def preprocess_text(text):
    # Basic preprocessing (you can add more steps as needed)
    text = text.replace('\n', ' ').replace('\r', '')
    return text

# Step 3: Extract Entities and Relationships
def extract_entities_and_relationships_spacy(text):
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

# Step 4: Create Knowledge Graph
def create_knowledge_graph(entities, relationships):
    kg = KnowledgeGraph(
        name="MyKnowledgeGraph", 
        model_config={"model": "default"})
    
    for entity, label in entities:
        kg.add_node(entity, label=label)
    
    for rel in relationships:
        kg.add_edge(rel[0], rel[2], label=rel[1])
    
    return kg

# Main Function
def main(pdf_path):
    # Step 1: Extract Text from PDF
    text = extract_text_from_pdf(pdf_path)
    
    # Step 2: Preprocess the Text
    text = preprocess_text(text)
    
    # Step 3: Extract Entities and Relationships
    entities, relationships = extract_entities_and_relationships(text)
    

    # Group entities by their labels
    entity_groups = defaultdict(list)
    for entity, label in entities:
        entity_groups[label].append(entity)

    print("Grouped Entities:", dict(entity_groups))


    # Step 4: Create Knowledge Graph
    kg = create_knowledge_graph(entities, relationships)
    
    # Visualize or save the knowledge graph
    kg.visualize()
    # kg.save("knowledge_graph.json")

# Run the main function
if __name__ == "__main__":
    pdf_path = "/home/yasaman/Documents/Mindro/app/data/Arc_ML_Engineer_Assignment.pdf"
    # pdf_path = "/home/yasaman/Documents/Mindro/app/data/10.pdf"
    main(pdf_path)