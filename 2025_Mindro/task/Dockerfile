FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# System deps for PDF / OCR / unstructured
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
RUN pip install --upgrade pip \
    && pip install -r requirements.txt \
    && python -m spacy download en_core_web_sm

COPY . .

# Default paths inside the container (override via compose / .env)
ENV DATA_DIR=/app/app/data/ \
    UPLOAD_FOLDER=/app/app/data/upload \
    FALKORDB_HOST=falkordb \
    FALKORDB_PORT=6379 \
    FLASK_HOST=0.0.0.0 \
    FLASK_PORT=5000

RUN mkdir -p /app/app/data/upload \
    /app/app/data/text_sources \
    /app/app/data/ontology \
    /app/app/data/initial_pdf_resource \
    /app/logs

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD curl -f http://localhost:5000/ || exit 1

CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "1", "--threads", "2", "--timeout", "300", "--chdir", "app/src", "main:app"]
