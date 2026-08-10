"""Chunking strategies for Wise knowledge-base document indexing.

Each strategy defines how extracted PDF text is split before GraphRAG /
FalkorDB indexing. The create-page option is stored on the KB and applied
on every upload.
"""
from __future__ import annotations

import re
from typing import TypedDict

# ---------------------------------------------------------------------------
# Catalog (shared meaning with frontend Help tab)
# ---------------------------------------------------------------------------

CHUNKING_STRATEGIES: dict[str, dict[str, str]] = {
    "semantic": {
        "label": "Semantic chunks",
        "summary": "Groups related paragraphs into medium-sized passages.",
        "description": (
            "Splits the document into paragraphs, then packs neighboring "
            "paragraphs into chunks of roughly similar length (about 600–1000 "
            "characters). This keeps related ideas together without cutting "
            "mid-thought as often as fixed windows. Best default for most "
            "knowledge bases and GraphRAG entity extraction."
        ),
        "best_for": "General documents, reports, mixed-length articles",
    },
    "paragraph": {
        "label": "Paragraph by paragraph",
        "summary": "One chunk per paragraph (tiny paragraphs are merged).",
        "description": (
            "Uses blank-line / paragraph breaks as chunk boundaries. Very "
            "short paragraphs are merged with the next one so indexing is not "
            "flooded with tiny fragments. Good when each paragraph is already "
            "a self-contained unit (specs, FAQs, structured notes)."
        ),
        "best_for": "Structured docs, FAQs, policy sections",
    },
    "sentence": {
        "label": "Sentence windows",
        "summary": "Groups a few sentences at a time into each chunk.",
        "description": (
            "Splits text into sentences, then packs about three sentences per "
            "chunk. Finer-grained than paragraphs; useful for dense technical "
            "writing where a single paragraph covers many topics."
        ),
        "best_for": "Dense technical papers, manuals",
    },
    "fixed": {
        "label": "Fixed-size windows",
        "summary": "Equal-sized character windows with a small overlap.",
        "description": (
            "Cuts text into fixed-length windows (default 600 characters) with "
            "a short overlap so ideas that fall on a boundary are less likely "
            "to be lost. Simple and predictable, but can split mid-sentence."
        ),
        "best_for": "Long unstructured text when other splits look messy",
    },
    "whole": {
        "label": "Whole text",
        "summary": "Keeps the entire document as a single chunk.",
        "description": (
            "Does not split the document. The full cleaned text is indexed as "
            "one source. Simple, but large PDFs may overwhelm extraction and "
            "lose local detail. Prefer for short documents only."
        ),
        "best_for": "Short PDFs (a few pages) or single-topic notes",
    },
}

DEFAULT_STRATEGY = "semantic"
VALID_STRATEGIES = frozenset(CHUNKING_STRATEGIES)

# Tuning knobs (characters)
SEMANTIC_TARGET = 800
SEMANTIC_MAX = 1200
FIXED_SIZE = 600
FIXED_OVERLAP = 80
SENTENCE_GROUP = 3
MIN_PARAGRAPH_CHARS = 40


class ChunkResult(TypedDict):
    strategy: str
    chunks: list[str]
    count: int


def normalize_strategy(strategy: str | None) -> str:
    key = (strategy or DEFAULT_STRATEGY).strip().lower()
    return key if key in VALID_STRATEGIES else DEFAULT_STRATEGY


def prepare_text_for_chunking(text: str) -> str:
    """Normalize whitespace while keeping paragraph / sentence structure."""
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _split_paragraphs(text: str) -> list[str]:
    parts = re.split(r"\n\s*\n", text)
    return [p.strip() for p in parts if p.strip()]


def _split_sentences(text: str) -> list[str]:
    # Lightweight sentence splitter (avoids requiring spaCy here)
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"'(\[])", text.strip())
    sentences = [s.strip() for s in parts if s.strip()]
    return sentences or ([text.strip()] if text.strip() else [])


def _chunk_whole(text: str) -> list[str]:
    return [text] if text.strip() else []


def _chunk_paragraph(text: str) -> list[str]:
    paragraphs = _split_paragraphs(text)
    if not paragraphs:
        return _chunk_whole(text)

    chunks: list[str] = []
    buf = ""
    for para in paragraphs:
        if not buf:
            buf = para
            continue
        if len(buf) < MIN_PARAGRAPH_CHARS:
            buf = f"{buf}\n\n{para}"
        else:
            chunks.append(buf)
            buf = para
    if buf:
        chunks.append(buf)
    return chunks


def _chunk_sentence(text: str) -> list[str]:
    sentences = _split_sentences(text)
    if not sentences:
        return []
    chunks: list[str] = []
    for i in range(0, len(sentences), SENTENCE_GROUP):
        group = " ".join(sentences[i : i + SENTENCE_GROUP]).strip()
        if group:
            chunks.append(group)
    return chunks


def _chunk_fixed(text: str) -> list[str]:
    flat = re.sub(r"\s+", " ", text).strip()
    if not flat:
        return []
    if len(flat) <= FIXED_SIZE:
        return [flat]

    chunks: list[str] = []
    start = 0
    n = len(flat)
    step = max(1, FIXED_SIZE - FIXED_OVERLAP)
    while start < n:
        end = min(n, start + FIXED_SIZE)
        piece = flat[start:end].strip()
        if piece:
            chunks.append(piece)
        if end >= n:
            break
        start += step
    return chunks


def _chunk_semantic(text: str) -> list[str]:
    paragraphs = _split_paragraphs(text)
    if not paragraphs:
        return _chunk_fixed(text)

    chunks: list[str] = []
    current = ""

    def flush() -> None:
        nonlocal current
        if current.strip():
            chunks.append(current.strip())
        current = ""

    for para in paragraphs:
        # Oversized paragraph → sentence-pack into semantic-sized pieces
        if len(para) > SEMANTIC_MAX:
            flush()
            sent_chunks = _chunk_sentence(para)
            buf = ""
            for sent in sent_chunks:
                candidate = f"{buf} {sent}".strip() if buf else sent
                if len(candidate) <= SEMANTIC_TARGET:
                    buf = candidate
                else:
                    if buf:
                        chunks.append(buf)
                    buf = sent
            if buf:
                chunks.append(buf)
            continue

        candidate = f"{current}\n\n{para}".strip() if current else para
        if len(candidate) <= SEMANTIC_TARGET:
            current = candidate
        elif len(current) >= MIN_PARAGRAPH_CHARS:
            flush()
            current = para
        else:
            # current is tiny — allow grow up to SEMANTIC_MAX
            if len(candidate) <= SEMANTIC_MAX:
                current = candidate
            else:
                flush()
                current = para

    flush()
    return chunks or _chunk_whole(text)


def chunk_text(text: str, strategy: str | None = None) -> ChunkResult:
    """Split document text according to the selected strategy."""
    key = normalize_strategy(strategy)
    prepared = prepare_text_for_chunking(text)
    if not prepared:
        return {"strategy": key, "chunks": [], "count": 0}

    if key == "whole":
        chunks = _chunk_whole(prepared)
    elif key == "paragraph":
        chunks = _chunk_paragraph(prepared)
    elif key == "sentence":
        chunks = _chunk_sentence(prepared)
    elif key == "fixed":
        chunks = _chunk_fixed(prepared)
    else:
        chunks = _chunk_semantic(prepared)

    # Drop empties / duplicates of whitespace-only
    chunks = [c.strip() for c in chunks if c and c.strip()]
    return {"strategy": key, "chunks": chunks, "count": len(chunks)}


def strategy_catalog() -> list[dict[str, str]]:
    """Serializable catalog for Help / API consumers."""
    return [
        {"id": key, **meta}
        for key, meta in CHUNKING_STRATEGIES.items()
    ]
