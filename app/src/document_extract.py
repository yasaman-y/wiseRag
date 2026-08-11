"""Extract text from uploaded documents (PDF, TXT, EPUB, DJVU) with OCR fallback."""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Optional

import pdfplumber

SUPPORTED_EXTENSIONS = {".pdf", ".txt", ".epub", ".djvu", ".djv"}


def supported_extensions() -> list[str]:
    return sorted(SUPPORTED_EXTENSIONS)


def _ext(path: str) -> str:
    return Path(path).suffix.lower()


def extract_text_from_txt(path: str) -> str:
    raw = Path(path).read_bytes()
    for enc in ("utf-8", "utf-8-sig", "latin-1", "cp1252"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def extract_text_from_epub(path: str) -> str:
    """Read EPUB as a ZIP of XHTML (no ebooklib required)."""
    import zipfile
    from bs4 import BeautifulSoup

    parts: list[str] = []
    with zipfile.ZipFile(path, "r") as zf:
        names = [
            n
            for n in zf.namelist()
            if n.lower().endswith((".xhtml", ".html", ".htm", ".xml"))
            and "meta-inf" not in n.lower()
        ]
        # Prefer spine order via content.opf if present
        opf = next((n for n in zf.namelist() if n.lower().endswith(".opf")), None)
        ordered: list[str] = []
        if opf:
            try:
                opf_xml = zf.read(opf).decode("utf-8", errors="replace")
                soup = BeautifulSoup(opf_xml, "xml")
                id_to_href = {
                    item.get("id"): item.get("href")
                    for item in soup.find_all("item")
                    if item.get("id") and item.get("href")
                }
                base = str(Path(opf).parent).replace("\\", "/")
                if base == ".":
                    base = ""
                for itemref in soup.find_all("itemref"):
                    href = id_to_href.get(itemref.get("idref") or "")
                    if not href:
                        continue
                    full = f"{base}/{href}" if base else href
                    full = full.lstrip("./")
                    ordered.append(full)
            except Exception:
                ordered = []
        for name in ordered or names:
            # Resolve relative paths that may not match zip names exactly
            candidate = name
            if candidate not in zf.namelist():
                match = next(
                    (n for n in zf.namelist() if n.endswith(Path(name).name)),
                    None,
                )
                if not match:
                    continue
                candidate = match
            try:
                html = zf.read(candidate).decode("utf-8", errors="replace")
            except Exception:
                continue
            text = BeautifulSoup(html, "html.parser").get_text("\n", strip=True)
            if text:
                parts.append(text)
    return "\n\n".join(parts).strip()


def extract_text_from_djvu(path: str) -> str:
    djvutxt = shutil.which("djvutxt")
    if not djvutxt:
        raise RuntimeError(
            "DJVU support needs the `djvutxt` tool "
            "(package: djvulibre-bin). Install it, then re-upload."
        )
    proc = subprocess.run(
        [djvutxt, path],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "").strip()
        raise RuntimeError(f"djvutxt failed: {err or proc.returncode}")
    return (proc.stdout or "").strip()


def extract_text_from_pdf_native(path: str) -> str:
    text_parts: list[str] = []
    with pdfplumber.open(path) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text() or ""
            if page_text:
                text_parts.append(page_text)
    return "\n".join(text_parts).strip()


def _needs_ocr(text: str, *, min_chars: int = 40) -> bool:
    cleaned = " ".join((text or "").split())
    return len(cleaned) < min_chars


def extract_text_from_pdf(path: str, *, use_ocr: bool = True) -> str:
    """Native PDF text first; if empty/scanned, OCR (Gemini or Dots.OCR)."""
    text = extract_text_from_pdf_native(path)
    if not use_ocr or not _needs_ocr(text):
        return text

    provider = (os.getenv("OCR_PROVIDER") or "gemini").strip().lower()
    print(
        f"PDF has little/no text — running OCR ({provider}) on "
        f"{os.path.basename(path)}…"
    )

    ocr_text = ""
    if provider in {"gemini", "google"}:
        from ocr_gemini import ocr_pdf_with_gemini

        ocr_text = ocr_pdf_with_gemini(path)
    elif provider in {"dots", "dots_ocr", "local"}:
        from ocr_dots import ocr_pdf_with_dots

        ocr_text = ocr_pdf_with_dots(path)
    elif provider in {"auto", "fallback"}:
        # Prefer local Dots if up; otherwise Gemini
        try:
            from ocr_dots import ocr_pdf_with_dots, ocr_server_reachable

            if ocr_server_reachable():
                ocr_text = ocr_pdf_with_dots(path, ensure_server=False)
            else:
                raise RuntimeError("Dots.OCR not running")
        except Exception as dots_err:
            print(f"Dots.OCR unavailable ({dots_err}); falling back to Gemini OCR…")
            from ocr_gemini import ocr_pdf_with_gemini

            ocr_text = ocr_pdf_with_gemini(path)
    else:
        raise ValueError(
            f"Unsupported OCR_PROVIDER={provider!r}. Use gemini, dots, or auto."
        )

    if ocr_text:
        return ocr_text
    return text


def extract_text_from_file(path: str, *, use_ocr: bool = True) -> str:
    """Dispatch by extension. Raises ValueError for unsupported types."""
    ext = _ext(path)
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file type '{ext}'. "
            f"Allowed: {', '.join(supported_extensions())}"
        )
    if ext == ".pdf":
        return extract_text_from_pdf(path, use_ocr=use_ocr)
    if ext == ".txt":
        return extract_text_from_txt(path)
    if ext == ".epub":
        return extract_text_from_epub(path)
    if ext in {".djvu", ".djv"}:
        return extract_text_from_djvu(path)
    raise ValueError(f"Unsupported file type '{ext}'")
