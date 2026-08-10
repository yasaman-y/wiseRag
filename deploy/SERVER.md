# Server deploy structure for Wise
#
# Quick start on a Linux server:
#   git clone <repo> && cd wise
#   cp .env.example .env          # edit URLs + passwords
#   chmod +x scripts/server-up.sh
#   ./scripts/server-up.sh
#
# Or:
#   docker compose -f docker-compose.yml -f docker-compose.server.yml up -d --build

## Target architecture

```
                    Internet / LAN
                          │
              ┌───────────┴───────────┐
              ▼                       ▼
         web :3000              (optional reverse proxy)
         Next.js UI                   │
              │                       │
              ▼                       ▼
         app :5000  ◄────────── browser also needs
         FastAPI / Graphiti      NEXT_PUBLIC_API_URL → :5000
              │
    ┌─────────┼──────────┬────────────┐
    ▼         ▼          ▼            ▼
 falkordb   neo4j     chroma       ollama
  :6379    :7474      :8000        :11434
           :7687
```

Optional (host or separate compose profile):
- Dots.OCR via `llama-server` on :8111 for scanned PDFs
- Bind-mount GGUFs from `/models/dots.ocr`

## Files

| File | Role |
|------|------|
| `Dockerfile` | FastAPI + Graphiti image |
| `frontend/Dockerfile` | Next.js standalone UI |
| `docker-compose.yml` | Base: DBs + Ollama + ollama-init + app |
| `docker-compose.server.yml` | Overlay: `restart: always`, `web`, longer healthchecks |
| `scripts/server-up.sh` | One-command bring-up |
| `scripts/ollama-pull-graphiti-models.sh` | Pull LLM + `nomic-embed-text` |
| `.env` | Secrets + public URLs (never commit) |

## Server `.env` checklist

```env
LLM_PROVIDER=ollama
GRAPH_ENGINE=graphiti
OLLAMA_MODEL=llama3.2:1b
OLLAMA_EMBED_MODEL=nomic-embed-text

NEO4J_PASSWORD=change-me

# Browser-reachable URLs (use server IP or DNS, not localhost, for remote users)
NEXT_PUBLIC_API_URL=http://YOUR_SERVER_IP:5000
FRONTEND_URL=http://YOUR_SERVER_IP:3000
WEB_PORT=3000
APP_PORT=5000
```

After changing `NEXT_PUBLIC_API_URL`, rebuild the UI:

```bash
docker compose -f docker-compose.yml -f docker-compose.server.yml up -d --build web
```

## Profiles / minimal vs full

**Minimal (Falkor + Ollama + API + UI):**
```bash
docker compose up -d falkordb ollama
docker compose run --rm ollama-init
docker compose -f docker-compose.yml -f docker-compose.server.yml up -d --build app web
```

**Full (as `server-up.sh`):** Falkor + Neo4j + Chroma + Ollama + app + web

## Firewall

Open at least: `3000` (UI), `5000` (API).  
Optional: `3001` Falkor UI, `7474` Neo4j Browser. Keep `6379` / `7687` / `11434` private if possible (compose publishes them; tighten with firewall or remove port mappings on production).

## Data persistence

Docker volumes: `falkordb_data`, `neo4j_data`, `chroma_data`, `ollama_data`  
Bind mounts: `./app/data` (uploads/KB), `./logs`

Backup: volume dump + copy `app/data/`.

## OCR on server (optional)

1. Install/build `llama-server` on the host (or a GPU box).
2. Point `DOTS_OCR_MODEL_DIR` at the dots.ocr GGUFs.
3. `bash scripts/start_dots_ocr_server.sh`
4. In compose, app uses `DOTS_OCR_URL` (default `host.docker.internal:8111` on the server overlay).

## Ops commands

```bash
./scripts/server-up.sh
docker compose -f docker-compose.yml -f docker-compose.server.yml ps
docker compose -f docker-compose.yml -f docker-compose.server.yml logs -f app web
docker compose -f docker-compose.yml -f docker-compose.server.yml down
```
