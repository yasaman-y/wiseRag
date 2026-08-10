#!/bin/sh
# Pull LLM + embed models Graphiti needs (runs inside ollama-init container).
set -eu

export OLLAMA_HOST="${OLLAMA_HOST:-http://ollama:11434}"
LLM_MODEL="${OLLAMA_MODEL:-llama3.2:1b}"
EMBED_MODEL="${OLLAMA_EMBED_MODEL:-nomic-embed-text}"

echo "Waiting for Ollama at ${OLLAMA_HOST}…"
i=0
until ollama list >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 90 ]; then
    echo "Ollama did not become ready in time." >&2
    exit 1
  fi
  sleep 2
done

echo "Ollama is up. Pulling Graphiti models…"
echo "  LLM:    ${LLM_MODEL}"
echo "  Embed:  ${EMBED_MODEL}"

ollama pull "${LLM_MODEL}"
echo "Pulled ${LLM_MODEL}"

ollama pull "${EMBED_MODEL}"
echo "Pulled ${EMBED_MODEL}"

echo "Graphiti Ollama models ready:"
ollama list
