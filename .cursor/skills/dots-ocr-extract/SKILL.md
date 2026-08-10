---
name: dots-ocr-extract
description: >-
  Extract text from scanned PDFs and images with local Dots.OCR (llama.cpp)
  GGUFs under ~/llm_models, and ingest PDF/TXT/EPUB/DJVU into Wise. Use when
  uploads fail with "No extractable text", scanned PDFs need OCR, or the user
  asks about dots.ocr / document formats.
---

# Dots.OCR + multi-format document extract (Wise)

## When this applies

- PDF upload returns **No extractable text found** (image-only / scanned PDF)
- User wants OCR from local **dots.ocr** GGUFs in `/home/yasaman/llm_models`
- Adding or debugging **PDF / TXT / EPUB / DJVU** ingest

## Model location (this machine)

```
/home/yasaman/llm_models/hub/models--anthonym21--dots.ocr-GGUF/snapshots/42ab310215a26d05ebe21ccc55f64db6c2bfc6ce/
  Dots.Ocr-1.8B-Q8_0.gguf
  mmproj-Dots.Ocr-F16.gguf
```

Env overrides: `DOTS_OCR_MODEL_DIR`, `DOTS_OCR_GGUF`, `DOTS_OCR_MMPROJ`, `DOTS_OCR_URL` (default `http://127.0.0.1:8111`).

## Run OCR server

Requires `llama-server` built with multimodal / Dots.OCR support:

```bash
bash scripts/start_dots_ocr_server.sh
# or set LLAMA_SERVER_BIN=/path/to/llama-server
```

Wise auto-starts the server on first OCR if `llama-server` is on `PATH` or at `~/llama.cpp/build/bin/llama-server`.

## Code map

| Piece | Path |
|--------|------|
| Dots.OCR client + PDF page render | `app/src/ocr_dots.py` |
| PDF/TXT/EPUB/DJVU extract + OCR fallback | `app/src/document_extract.py` |
| Upload API | `app/src/main.py` → `POST /upload` |
| Start script | `scripts/start_dots_ocr_server.sh` |

Flow for PDF: native `pdfplumber` text → if &lt; ~40 chars → render pages (`pypdfium2`) → Dots.OCR `/v1/chat/completions` with image → chunk → index.

## Other formats

- **TXT**: UTF-8 / latin-1 decode
- **EPUB**: ZIP + BeautifulSoup (no ebooklib required)
- **DJVU**: needs `djvutxt` (`sudo apt install djvulibre-bin`)

## Agent checklist

1. Confirm GGUFs exist at the paths above.
2. Confirm `llama-server` works: `curl http://127.0.0.1:8111/v1/models`
3. Restart Wise API after changing extract/OCR code.
4. Re-upload the scanned PDF; OCR may take minutes for long books (`DOTS_OCR_MAX_PAGES`, default 40).
