# Wise — GraphRAG app

**UI:** Next.js (`frontend/`) — http://localhost:3000  
**API:** Flask (`app/`) — http://localhost:5000  

Selectable backends (UI today; API wiring in progress):

| Tool | Engine | Local URL |
|------|--------|-----------|
| `falkordb` | FalkorDB GraphRAG | redis `localhost:6379`, UI `:3001` |
| `neo4j` | Neo4j | http://localhost:7474 , bolt `:7687` |
| `vector` | Chroma | http://localhost:8000 |

## Project layout

```
wise/
├── frontend/            # Next.js UI  → npm run dev  (:3000)
├── app/                 # Flask API + GraphRAG
│   ├── data/            # uploads, ontology, seed docs
│   └── src/             # main.py, functions.py, llm.py
├── docker-compose.yml   # falkordb + neo4j + chroma (+ optional app)
├── Dockerfile
├── requirements.txt
├── .env.example
└── README.md
```

## Local run structure (recommended)

Run **databases in Docker**, **API + UI on the host** (easiest for development).

```
┌───────────────────── your machine ─────────────────────┐
│                                                        │
│  browser ──► Next.js UI (:3000)                        │
│                 │                                      │
│                 ▼                                      │
│              Flask API (:5000)  ◄── python app/src/main.py
│                 │                                      │
│     ┌───────────┼───────────────┐                      │
│     ▼           ▼               ▼                      │
│  FalkorDB    Neo4j           Chroma                    │
│  :6379       :7474/:7687     :8000                     │
│  (docker)    (docker)        (docker)                  │
└────────────────────────────────────────────────────────┘
```

### 0) One-time setup

```bash
cd /home/yasaman/Documents/project/Rag/wise

# Python
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip
pip install -r requirements.txt
python -m spacy download en_core_web_sm

# Env
cp .env.example .env
# Set GEMINI_API_KEY in .env

# Frontend
cd frontend && npm install && cd ..
```

### 1) Start all DBs (Docker)

```bash
# all three backends
docker compose up -d falkordb neo4j chroma

# or only what you need:
# docker compose up -d falkordb
# docker compose up -d neo4j
# docker compose up -d chroma
```

Check:

```bash
docker compose ps
curl -s http://localhost:8000/api/v2/heartbeat   # Chroma
# Neo4j Browser: http://localhost:7474  (neo4j / wise-neo4j-password)
# FalkorDB UI:   http://localhost:3001
```

### 2) Start Flask API (host)

```bash
source .venv/bin/activate
python app/src/main.py
# interactive docs: http://localhost:5000/docs
```

→ http://localhost:5000

### 3) Start Next.js UI (host)

```bash
cd frontend
npm run dev
```

→ http://localhost:3000

### Local URLs

| Service        | URL |
|----------------|-----|
| **Wise UI**    | http://localhost:3000 |
| Flask API      | http://localhost:5000 |
| FalkorDB UI    | http://localhost:3001 |
| Neo4j Browser  | http://localhost:7474 |
| Chroma API     | http://localhost:8000 |

### Chroma only (standalone Docker)

```bash
docker run -d --name mindro-chroma \
  -p 8000:8000 \
  -v chroma_data:/data \
  chromadb/chroma:1.5.3

# heartbeat
curl http://localhost:8000/api/v2/heartbeat
```

Python client (when wired):

```python
import chromadb
client = chromadb.HttpClient(host="localhost", port=8000)
```

## Full Docker deploy (API + DBs)

UI still runs on the host (`npm run dev`) unless you add a frontend service later.

```bash
cd /home/yasaman/Documents/project/Rag/wise
cp .env.example .env   # set GEMINI_API_KEY

docker compose up --build -d
```

| Service   | URL / port |
|-----------|------------|
| Flask API | http://localhost:5000 |
| FalkorDB  | `:6379` / UI `:3001` |
| Neo4j     | `:7474` / bolt `:7687` |
| Chroma    | `:8000` |

```bash
docker compose ps
docker compose logs -f app
docker compose logs -f chroma
docker compose down          # stop
docker compose down -v       # stop + wipe DB volumes
```

Compose overrides for the `app` container:

- `FALKORDB_HOST=falkordb`
- `NEO4J_URI=bolt://neo4j:7687`
- `CHROMA_HOST=chroma`

## Environment variables

See `.env.example`. Important ones:

- `GEMINI_API_KEY` — required for ontology / GraphRAG
- `FALKORDB_HOST` / `FALKORDB_PORT` — `localhost` locally, `falkordb` in Compose
- `NEO4J_URI` / `NEO4J_USER` / `NEO4J_PASSWORD`
- `CHROMA_HOST` / `CHROMA_PORT` — `localhost:8000` locally, `chroma:8000` in Compose
- `DATA_DIR` — must end with `/`
- `UPLOAD_FOLDER` — PDF upload directory
- `FRONTEND_URL` — default `http://localhost:3000`












