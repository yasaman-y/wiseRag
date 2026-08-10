"""OCR via local Dots.OCR (llama.cpp server) for scanned / image-only PDFs.

Uses GGUFs under DOTS_OCR_MODEL_DIR (default: ~/llm_models/.../dots.ocr-GGUF).
Talks to an OpenAI-compatible llama-server at DOTS_OCR_URL (default :8111).
"""
from __future__ import annotations

import base64
import io
import os
import shutil
import subprocess
import time
from pathlib import Path
from typing import Optional

import requests

DEFAULT_MODEL_DIR = os.path.expanduser(
    "/home/yasaman/llm_models/hub/models--anthonym21--dots.ocr-GGUF/"
    "snapshots/42ab310215a26d05ebe21ccc55f64db6c2bfc6ce"
)
DEFAULT_OCR_URL = "http://127.0.0.1:8111"
OCR_PROMPT = (
    "Extract all text from this image and preserve structure in markdown. "
    "Do not explain — only the OCR text."
)


def _env(name: str, default: str = "") -> str:
    return (os.getenv(name) or default).strip()


def dots_model_paths() -> tuple[str, str]:
    """Return (text_gguf, mmproj_gguf) paths."""
    root = Path(_env("DOTS_OCR_MODEL_DIR", DEFAULT_MODEL_DIR))
    text = _env("DOTS_OCR_GGUF") or str(root / "Dots.Ocr-1.8B-Q8_0.gguf")
    mmproj = _env("DOTS_OCR_MMPROJ") or str(root / "mmproj-Dots.Ocr-F16.gguf")
    return text, mmproj


def ocr_base_url() -> str:
    return _env("DOTS_OCR_URL", DEFAULT_OCR_URL).rstrip("/")


def ocr_server_reachable(timeout: float = 2.0) -> bool:
    try:
        r = requests.get(f"{ocr_base_url()}/v1/models", timeout=timeout)
        return r.status_code < 500
    except Exception:
        return False


def find_llama_server() -> Optional[str]:
    explicit = _env("LLAMA_SERVER_BIN")
    if explicit and os.path.isfile(explicit) and os.access(explicit, os.X_OK):
        return explicit
    for name in ("llama-server", "llama-server.exe"):
        found = shutil.which(name)
        if found:
            return found
    candidates = [
        os.path.expanduser("~/llama.cpp/build/bin/llama-server"),
        os.path.expanduser("~/llama.cpp/llama-server"),
        "/usr/local/bin/llama-server",
        str(Path(__file__).resolve().parents[2] / "tools" / "llama-server"),
    ]
    for path in candidates:
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


def ensure_ocr_server(timeout_sec: float = 90.0) -> None:
    """If server is down and llama-server + GGUFs exist, start it in background."""
    if ocr_server_reachable():
        return
    binary = find_llama_server()
    text, mmproj = dots_model_paths()
    if not binary:
        raise RuntimeError(
            "Dots.OCR server is not running and llama-server was not found. "
            "Start it with: bash scripts/start_dots_ocr_server.sh"
        )
    if not os.path.isfile(text) or not os.path.isfile(mmproj):
        raise RuntimeError(
            f"Dots.OCR GGUF files missing.\n  text: {text}\n  mmproj: {mmproj}"
        )

    ctx = _env("DOTS_OCR_CTX", "8192")
    port = ocr_base_url().rsplit(":", 1)[-1]
    cmd = [
        binary,
        "-m",
        text,
        "--mmproj",
        mmproj,
        "--host",
        "127.0.0.1",
        "--port",
        port,
        "--ctx-size",
        ctx,
        "-n",
        "4096",
        "--temp",
        "0",
        "--jinja",
        "--no-mmproj-offload",
    ]
    log_path = os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(__file__))),
        "logs",
        "dots_ocr_server.log",
    )
    os.makedirs(os.path.dirname(log_path), exist_ok=True)
    with open(log_path, "ab") as log:
        subprocess.Popen(
            cmd,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )

    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        if ocr_server_reachable():
            return
        time.sleep(1.5)
    raise RuntimeError(
        f"Started llama-server but Dots.OCR did not become ready at {ocr_base_url()} "
        f"(see {log_path})"
    )


def _pil_to_png_b64(image) -> str:
    buf = io.BytesIO()
    image.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def ocr_pil_image(image, *, ensure_server: bool = True) -> str:
    """Run Dots.OCR on a PIL image; return extracted text."""
    if ensure_server:
        ensure_ocr_server()
    elif not ocr_server_reachable():
        raise RuntimeError(
            f"Dots.OCR server not reachable at {ocr_base_url()}. "
            "Run: bash scripts/start_dots_ocr_server.sh"
        )

    b64 = _pil_to_png_b64(image.convert("RGB"))
    payload = {
        "model": _env("DOTS_OCR_MODEL_NAME", "dots-ocr"),
        "temperature": 0,
        "max_tokens": int(_env("DOTS_OCR_MAX_TOKENS", "4096") or "4096"),
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": OCR_PROMPT},
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/png;base64,{b64}"},
                    },
                ],
            }
        ],
    }
    r = requests.post(
        f"{ocr_base_url()}/v1/chat/completions",
        json=payload,
        timeout=float(_env("DOTS_OCR_TIMEOUT", "600") or "600"),
    )
    if r.status_code >= 400:
        raise RuntimeError(f"Dots.OCR request failed ({r.status_code}): {r.text[:500]}")
    data = r.json()
    try:
        return str(data["choices"][0]["message"]["content"] or "").strip()
    except (KeyError, IndexError, TypeError) as e:
        raise RuntimeError(f"Unexpected Dots.OCR response: {data!r}") from e


def render_pdf_pages(pdf_path: str, *, max_pages: Optional[int] = None, scale: float = 2.0):
    """Yield (page_index_1based, PIL.Image) for each PDF page."""
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(pdf_path)
    try:
        n = len(doc)
        limit = n if max_pages is None else min(n, max_pages)
        for i in range(limit):
            page = doc[i]
            bitmap = page.render(scale=scale)
            yield i + 1, bitmap.to_pil()
    finally:
        doc.close()


def ocr_pdf_with_dots(
    pdf_path: str,
    *,
    max_pages: Optional[int] = None,
    ensure_server: bool = True,
) -> str:
    """OCR every page of a scanned PDF via Dots.OCR; return joined text."""
    if max_pages is None:
        raw = _env("DOTS_OCR_MAX_PAGES", "40")
        max_pages = int(raw) if raw else 40

    parts: list[str] = []
    for page_no, image in render_pdf_pages(pdf_path, max_pages=max_pages):
        print(f"Dots.OCR page {page_no}/{max_pages} of {os.path.basename(pdf_path)}…")
        text = ocr_pil_image(image, ensure_server=ensure_server and page_no == 1)
        if text:
            parts.append(f"<!-- page {page_no} -->\n{text}")
    return "\n\n".join(parts).strip()
