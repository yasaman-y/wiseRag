# Wise — GraphRAG / Graphiti app

**UI:** Next.js (`frontend/`) — http://localhost:3000  
**API:** FastAPI (`app/`) — http://localhost:5000  

Selectable backends:

| Tool | Engine | Local URL |
|------|--------|-----------|
| `falkordb` | FalkorDB + Graphiti | redis `localhost:6379`, UI `:3001` |
| `neo4j` | Neo4j + Graphiti | http://localhost:7474 , bolt `:7687` |
| `vector` | Chroma | http://localhost:8000 |

## Project layout

```
wise/
├── frontend/                 # Next.js UI
│   └── Dockerfile            # production UI image
├── app/                      # FastAPI + Graphiti / GraphRAG
│   ├── data/                 # uploads, KB graphs, text sources
│   └── src/                  # main.py, functions, llm, OCR…
├── deploy/
│   └── SERVER.md             # server architecture + ops
├── scripts/
│   ├── server-up.sh          # one-command server bring-up
│   ├── ollama-pull-graphiti-models.sh
│   └── start_dots_ocr_server.sh
├── docker-compose.yml        # base: DBs + Ollama + app
├── docker-compose.server.yml # overlay: web UI + always-restart
├── Dockerfile                # API image
├── requirements.txt
├── .env.example
└── README.md
```

## Local development (recommended)

DBs in Docker; API + UI on the host.

```bash
cp .env.example .env
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt && python -m spacy download en_core_web_sm

docker compose up -d falkordb neo4j chroma ollama
# optional: docker compose run --rm ollama-init

python app/src/main.py          # :5000
cd frontend && npm install && npm run dev   # :3000
```

| Service | URL |
|---------|-----|
| Wise UI | http://localhost:3000 |
| API | http://localhost:5000 |
| FalkorDB UI | http://localhost:3001 |
| Neo4j | http://localhost:7474 |
| Chroma | http://localhost:8000 |
| Ollama | http://localhost:11434 |

## Move to a server (Docker Compose)

Full guide: **[deploy/SERVER.md](deploy/SERVER.md)**

```bash
git clone <this-repo> && cd wise
cp .env.example .env
# Set NEO4J_PASSWORD, NEXT_PUBLIC_API_URL=http://SERVER_IP:5000,
#     FRONTEND_URL=http://SERVER_IP:3000, LLM_PROVIDER=ollama

chmod +x scripts/server-up.sh
./scripts/server-up.sh
```

Equivalent:

```bash
docker compose -f docker-compose.yml -f docker-compose.server.yml up -d --build
```

| Container | Role | Port |
|-----------|------|------|
| `mindro-web` | Next.js UI | 3000 |
| `mindro-app` | FastAPI / Graphiti | 5000 |
| `mindro-falkordb` | graph store | 6379 / UI 3001 |
| `mindro-neo4j` | graph store | 7474 / 7687 |
| `mindro-chroma` | vectors | 8000 |
| `mindro-ollama` | local LLM + embeds | 11434 |

```bash
docker compose -f docker-compose.yml -f docker-compose.server.yml logs -f app web
docker compose -f docker-compose.yml -f docker-compose.server.yml down
```

## Environment

See `.env.example`. Important for servers:

- `LLM_PROVIDER=ollama` — no Gemini quota on the server
- `NEXT_PUBLIC_API_URL` — public API URL for the browser (rebuild `web` after change)
- `FRONTEND_URL` — CORS / links back to the UI
- `OLLAMA_MODEL` / `OLLAMA_EMBED_MODEL` — pulled by `ollama-init`
- `DOTS_OCR_*` — optional scanned-PDF OCR via host `llama-server`
