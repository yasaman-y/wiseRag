#!/usr/bin/env bash
# Bring up the full Wise stack on a server (DBs + Ollama + API + UI).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

COMPOSE=(docker compose -f docker-compose.yml -f docker-compose.server.yml)

if [[ ! -f .env ]]; then
  echo "No .env found — copying .env.example"
  cp .env.example .env
  echo "Edit .env then re-run:"
  echo "  - NEO4J_PASSWORD"
  echo "  - NEXT_PUBLIC_API_URL  (http://YOUR_SERVER_IP:5000)"
  echo "  - FRONTEND_URL         (http://YOUR_SERVER_IP:3000)"
  echo "  - LLM_PROVIDER=ollama (recommended on servers)"
  exit 1
fi

# shellcheck disable=SC1091
set -a
# Load ports for the summary only (ignore parse errors from exotic values)
source .env 2>/dev/null || true
set +a

echo "==> Build images (app + web)"
"${COMPOSE[@]}" build app web

echo "==> Start databases + Ollama"
"${COMPOSE[@]}" up -d falkordb neo4j chroma ollama

echo "==> Pull Graphiti models (LLM + embed) — first time can take a while"
"${COMPOSE[@]}" run --rm ollama-init

echo "==> Start API + UI"
"${COMPOSE[@]}" up -d app web

echo
echo "Wise server is up:"
echo "  UI:       http://localhost:${WEB_PORT:-3000}/"
echo "  API:      http://localhost:${APP_PORT:-5000}/"
echo "  Falkor UI http://localhost:${FALKORDB_UI_PORT:-3001}/"
echo "  Neo4j     http://localhost:${NEO4J_HTTP_PORT:-7474}/"
echo "  Ollama    http://localhost:${OLLAMA_PUBLISH_PORT:-11434}/"
echo
echo "From another machine, set NEXT_PUBLIC_API_URL / FRONTEND_URL to this host's IP and rebuild web."
"${COMPOSE[@]}" ps
