import requests
import json
import os
from typing import Optional

class FalkorClient:
    """A simple client for interacting with Falkor knowledge graph API."""
    
    def __init__(self, api_key: Optional[str] = None, base_url: str = "https://api.falkor.ai/v1"):
        """
        Initialize the Falkor client.
        
        Args:
            api_key: Falkor API key. If None, will try to load from FALKOR_API_KEY environment variable.
            base_url: Base URL for the Falkor API.
        """
        self.api_key = api_key or os.environ.get("FALKOR_API_KEY")
        if not self.api_key:
            raise ValueError("API key must be provided or set as FALKOR_API_KEY environment variable")
        
        self.base_url = base_url
        self.headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json"
        }
    
    def check_knowledge_graph_exists(self, graph_name: str) -> bool:
        """
        Check if a knowledge graph with the given name exists.
        
        Args:
            graph_name: The name of the knowledge graph to check.
            
        Returns:
            bool: True if the knowledge graph exists, False otherwise.
        """
        try:
            # Assuming Falkor has an endpoint to list knowledge graphs
            response = requests.get(
                f"{self.base_url}/knowledge-graphs",
                headers=self.headers
            )
            
            if response.status_code != 200:
                print(f"Error retrieving knowledge graphs: {response.text}")
                return False
            
            knowledge_graphs = response.json().get("knowledge_graphs", [])
            
            # Check if any knowledge graph has the matching name
            return any(graph.get("name") == graph_name for graph in knowledge_graphs)
            
        except Exception as e:
            print(f"Error checking knowledge graph existence: {str(e)}")
            return False

# Example usage
def main():
    # Initialize the client
    client = FalkorClient()
    
    # Check if a knowledge graph exists
    graph_name = "mindro_graph"
    exists = client.check_knowledge_graph_exists(graph_name)
    
    if exists:
        print(f"Knowledge graph '{graph_name}' exists.")
    else:
        print(f"Knowledge graph '{graph_name}' does not exist.")

if __name__ == "__main__":
    main()