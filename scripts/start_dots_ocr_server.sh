#!/usr/bin/env bash
# Start local Dots.OCR (llama.cpp server) for scanned PDF OCR in Wise.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODEL_DIR="${DOTS_OCR_MODEL_DIR:-/home/yasaman/llm_models/hub/models--anthonym21--dots.ocr-GGUF/snapshots/42ab310215a26d05ebe21ccc55f64db6c2bfc6ce}"
TEXT_GGUF="${DOTS_OCR_GGUF:-$MODEL_DIR/Dots.Ocr-1.8B-Q8_0.gguf}"
MMPROJ="${DOTS_OCR_MMPROJ:-$MODEL_DIR/mmproj-Dots.Ocr-F16.gguf}"
PORT="${DOTS_OCR_PORT:-8111}"
CTX="${DOTS_OCR_CTX:-8192}"
LLAMA_BIN="${LLAMA_SERVER_BIN:-}"

if [[ -z "$LLAMA_BIN" ]]; then
  for c in \
    "$ROOT/tools/llama-server" \
    "$HOME/llama.cpp/build/bin/llama-server" \
    "$(command -v llama-server || true)"; do
    if [[ -n "$c" && -x "$c" ]]; then
      LLAMA_BIN="$c"
      break
    fi
  done
fi

if [[ -z "${LLAMA_BIN}" ]]; then
  echo "llama-server not found."
  echo "Build llama.cpp with multimodal support, then either:"
  echo "  export LLAMA_SERVER_BIN=/path/to/llama-server"
  echo "  or place the binary at $ROOT/tools/llama-server"
  echo
  echo "Example build:"
  echo "  git clone https://github.com/ggml-org/llama.cpp.git ~/llama.cpp"
  echo "  cmake -S ~/llama.cpp -B ~/llama.cpp/build -DGGML_NATIVE=ON"
  echo "  cmake --build ~/llama.cpp/build --config Release -j --target llama-server"
  exit 1
fi

if [[ ! -f "$TEXT_GGUF" || ! -f "$MMPROJ" ]]; then
  echo "Missing Dots.OCR GGUF files:"
  echo "  $TEXT_GGUF"
  echo "  $MMPROJ"
  exit 1
fi

mkdir -p "$ROOT/logs"
echo "Starting Dots.OCR on http://127.0.0.1:$PORT"
echo "  model:  $TEXT_GGUF"
echo "  mmproj: $MMPROJ"
echo "  bin:    $LLAMA_BIN"

exec "$LLAMA_BIN" \
  -m "$TEXT_GGUF" \
  --mmproj "$MMPROJ" \
  --host 127.0.0.1 \
  --port "$PORT" \
  --ctx-size "$CTX" \
  -n 4096 \
  --temp 0 \
  --jinja \
  --no-mmproj-offload
