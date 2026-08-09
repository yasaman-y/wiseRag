knowledge_graph_generator/
├── src/
│   ├── main.py          # Main application logic
│   ├── pdf_processor.py  # PDF processing functions (unstructured-io)
│   ├── graph_generator.py # GraphRAG-SDK interaction
│   ├── db_manager.py    # FalkorDB interaction
│   ├── utils.py         # Utility functions (logging, config, etc.)
│   └── __init__.py      # Make src a package
├── tests/
│   ├── test_pdf_processor.py
│   ├── test_graph_generator.py
│   ├── test_db_manager.py
│   └── __init__.py
├── config/
│   └── config.ini      # Configuration file (database credentials, LLM settings, etc.)
├── data/              # Example PDF files for testing
│   └── example.pdf
├── requirements.txt    # Project dependencies
├── Dockerfile           # Docker configuration
├── docker-compose.yml   # For multi-container setup (e.g., FalkorDB)
├── .gitignore           # Files to ignore in Git
├── README.md            # Project documentation
└── pyproject.toml       # For build and packaging (recommended)



steps



source .venv/bin/activate  # Activate it (Linux/macOS)
