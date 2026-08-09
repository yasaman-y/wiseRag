Chroma is in Compose. Here’s the local layout.

### What changed
- `docker-compose.yml` — added `chroma` (`chromadb/chroma:1.5.3` on **:8000**)
- `.env` / `.env.example` — `CHROMA_HOST`, `CHROMA_PORT`
- `requirements.txt` — `chromadb`, `neo4j`
- `README.md` — full local run guide

### Start Chroma
```bash
docker compose up -d chroma
curl http://localhost:8000/api/v2/heartbeat
```

### Full local structure (recommended)

```
Terminal 1 — databases
  docker compose up -d falkordb neo4j chroma

Terminal 2 — API
  source .venv/bin/activate
  pip install -r requirements.txt   # once, for chromadb/neo4j
  python app/src/main.py            # :5000

Terminal 3 — UI
  cd frontend && npm run dev        # :3000
```

| Piece | Where it runs | URL |
|--------|----------------|-----|
| Wise UI | host (Next.js) | http://localhost:3000 |
| FastAPI | host | http://localhost:5000 |
| FalkorDB | Docker | :6379 / UI :3001 |
| Neo4j | Docker | http://localhost:7474 |
| Chroma | Docker | http://localhost:8000 |

DBs in Docker, API + UI on your machine — best for daily development. Backend still uses FalkorDB until we wire Neo4j/Chroma by tool choice.