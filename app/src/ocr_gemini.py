"""OCR via Gemini vision API for scanned / image-only PDFs."""
from __future__ import annotations

import io
import os
from typing import Optional

OCR_PROMPT = (
    "Extract all text from this image and preserve structure in markdown. "
    "Do not explain — only the OCR text."
)


def _env(name: str, default: str = "") -> str:
    return (os.getenv(name) or default).strip()


def _gemini_api_key() -> str:
    key = (_env("GOOGLE_API_KEY") or _env("GEMINI_API_KEY")).strip()
    if key.startswith("sk-AQ.") or key.startswith("sk-AIza"):
        key = key[3:]
    if not key:
        raise ValueError(
            "Missing Gemini API key for OCR. Set GEMINI_API_KEY or GOOGLE_API_KEY in .env"
        )
    os.environ["GOOGLE_API_KEY"] = key
    return key


def _configure_gemini() -> None:
    import warnings

    with warnings.catch_warnings():
        warnings.filterwarnings(
            "ignore",
            message=r".*google\.generativeai.*",
            category=FutureWarning,
        )
        from google.generativeai import configure

    api_key = _gemini_api_key()
    endpoint = _env("GEMINI_API_ENDPOINT", "generativelanguage.googleapis.com")
    endpoint = endpoint.replace("https://", "").replace("http://", "").rstrip("/")
    kwargs = {"api_key": api_key}
    if endpoint:
        kwargs["client_options"] = {"api_endpoint": endpoint}
    configure(**kwargs)


def ocr_pil_image(image) -> str:
    """Run Gemini vision OCR on a PIL image; return extracted text."""
    from google.generativeai import GenerativeModel

    _configure_gemini()
    model_name = _env("GEMINI_OCR_MODEL") or _env("GEMINI_MODEL", "gemini-3.5-flash")
    model = GenerativeModel(model_name)

    rgb = image.convert("RGB")
    # Keep pages reasonably sized for the API
    max_side = int(_env("GEMINI_OCR_MAX_SIDE", "2048") or "2048")
    w, h = rgb.size
    if max(w, h) > max_side:
        scale = max_side / float(max(w, h))
        rgb = rgb.resize((max(1, int(w * scale)), max(1, int(h * scale))))

    buf = io.BytesIO()
    rgb.save(buf, format="PNG")
    blob = {"mime_type": "image/png", "data": buf.getvalue()}

    response = model.generate_content([OCR_PROMPT, blob])
    text = (getattr(response, "text", None) or "").strip()
    if not text:
        # Blocked / empty — surface a clear error
        raise RuntimeError(f"Gemini OCR returned empty text (model={model_name})")
    return text


def ocr_pdf_with_gemini(
    pdf_path: str,
    *,
    max_pages: Optional[int] = None,
) -> str:
    """OCR every page of a scanned PDF via Gemini; return joined text."""
    from ocr_dots import render_pdf_pages

    if max_pages is None:
        raw = _env("DOTS_OCR_MAX_PAGES") or _env("OCR_MAX_PAGES", "40")
        max_pages = int(raw) if raw else 40

    parts: list[str] = []
    for page_no, image in render_pdf_pages(pdf_path, max_pages=max_pages):
        print(
            f"Gemini OCR page {page_no}/{max_pages} of {os.path.basename(pdf_path)}…"
        )
        text = ocr_pil_image(image)
        if text:
            parts.append(f"<!-- page {page_no} -->\n{text}")
    return "\n\n".join(parts).strip()
