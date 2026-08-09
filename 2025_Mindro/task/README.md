# Mindro GraphRAG Flask App

Flask + FalkorDB knowledge-graph web app:

1. On first start, builds an initial knowledge graph from seed PDFs
2. Upload more PDFs to update the graph
3. Shows node/edge counts
4. Chat / ask against the knowledge graph

## Project layout

```
├── app
│   ├── data
│   │   ├── initial_pdf_resource
│   │   ├── ontology
│   │   ├── text_sources
│   │   └── upload
│   └── src
│       ├── functions.py
│       ├── main.py
│       ├── templates
│       └── tests
├── docker-compose.yml
├── Dockerfile
├── requirements.txt
├── .env.example
└── README.md
```

## 1) Local setup (virtualenv)

```bash
cd /home/yasaman/Documents/project/Rag/2025_Mindro/task

# Create venv
python3 -m venv .venv
source .venv/bin/activate

# Install deps
pip install --upgrade pip
pip install -r requirements.txt
python -m spacy download en_core_web_sm

# Env
cp .env.example .env
# Edit .env and set OPENAI_API_KEY (and paths if needed)
```

Start FalkorDB (Docker) then the app:

```bash
docker compose up -d falkordb
source .venv/bin/activate
python app/src/main.py
```

App: http://localhost:5000  
FalkorDB UI: http://localhost:3000

## 2) Full Docker deploy (recommended for servers)

```bash
cd /home/yasaman/Documents/project/Rag/2025_Mindro/task
cp .env.example .env
# Put your OPENAI_API_KEY in .env

docker compose up --build -d
```

Services:

| Service   | URL / port                          |
|-----------|-------------------------------------|
| Flask app | http://SERVER_IP:5000               |
| FalkorDB  | redis://SERVER_IP:6379              |
| Falkor UI | http://SERVER_IP:3000               |

Useful commands:

```bash
docker compose ps
docker compose logs -f app
docker compose logs -f falkordb
docker compose down          # stop
docker compose down -v       # stop + wipe FalkorDB volume
```

`docker-compose` sets `FALKORDB_HOST=falkordb` so the app talks to the DB container by service name. Data under `./app/data` is bind-mounted for persistence.

## Environment variables

See `.env.example`. Important ones:

- `OPENAI_API_KEY` — required for ontology / GraphRAG
- `DATA_DIR` — must end with `/` (e.g. `./app/data/` or `/app/app/data/`)
- `UPLOAD_FOLDER` — PDF upload directory
- `FALKORDB_HOST` / `FALKORDB_PORT` — `localhost` locally, `falkordb` in Compose
