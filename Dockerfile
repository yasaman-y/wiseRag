FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# System deps for PDF / OCR / unstructured + Graphiti networking
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    curl \
    poppler-utils \
    tesseract-ocr \
    libmagic1 \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
# graphiti-core[falkordb] + neo4j driver come from requirements.txt
RUN pip install --upgrade pip \
    && pip install -r requirements.txt \
    && python -m spacy download en_core_web_sm \
    && python -c "import graphiti_core; from graphiti_core.driver.falkordb_driver import FalkorDriver; from graphiti_core.driver.neo4j_driver import Neo4jDriver; print('Graphiti OK')"

COPY . .

# Defaults for container networking (compose overrides as needed)
ENV DATA_DIR=/app/app/data/ \
    UPLOAD_FOLDER=/app/app/data/upload \
    FALKORDB_HOST=falkordb \
    FALKORDB_PORT=6379 \
    NEO4J_URI=bolt://neo4j:7687 \
    OLLAMA_HOST=http://ollama:11434 \
    GRAPH_ENGINE=graphiti \
    GRAPHITI_COMBINE=0 \
    OLLAMA_EMBED_MODEL=nomic-embed-text \
    OLLAMA_EMBED_DIM=768 \
    API_HOST=0.0.0.0 \
    API_PORT=5000

RUN mkdir -p /app/app/data/upload \
    /app/app/data/text_sources \
    /app/app/data/ontology \
    /app/app/data/initial_pdf_resource \
    /app/app/data/kb \
    /app/logs \
    && chmod +x /app/scripts/ollama-pull-graphiti-models.sh || true

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=3 \
    CMD curl -f http://localhost:5000/ || exit 1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "5000", "--app-dir", "app/src", "--timeout-keep-alive", "300"]
