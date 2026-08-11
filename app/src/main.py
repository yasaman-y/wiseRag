"""Wise API — FastAPI backend for Next.js UI + GraphRAG / Graphiti."""
from __future__ import annotations

import asyncio
import json
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any, Optional

import requests
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from graphrag_sdk import Ontology
from pydantic import BaseModel, Field

import falkordb_compat  # noqa: F401 — redis-py 8.x + FalkorDB Graphiti fix

from functions import (
    clean_text,
    clear_local_doc_files,
    clear_local_document_files,
    delete_all_falkor_kb_graphs,
    delete_chroma_collections,
    delete_falkor_graph,
    delete_neo4j_graph,
    fetch_graph_snapshot,
    fetch_neo4j_snapshot,
    fetch_vector_snapshot,
    generate_knowledge_graph,
    get_knowledge_graph,
    index_document_into_falkor,
    initial_graph_generation,
    kb_data_dir,
    purge_empty_falkor_graphs,
    resolve_graph_name,
    save_text_to_resource,
)
from document_extract import (
    SUPPORTED_EXTENSIONS,
    extract_text_from_file,
    supported_extensions,
)
from chunking import (
    chunk_text,
    normalize_strategy,
    strategy_catalog,
)
from graphiti_layer import (
    chat_with_graphiti,
    drop_graphiti_clients,
    graphiti_combine,
    graphiti_enabled,
    index_document_with_graphiti_async,
    normalize_graph_tool,
    rollback_cancelled_document,
)
from index_progress import (
    IndexingCancelled,
    await_cancellable,
    cancel_job,
    clear_cancel,
    fail_job,
    get_job,
    raise_if_cancelled,
    request_cancel,
    update_job,
)
from llm import get_generative_model, list_chat_llms

# ======================================================================================
_PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
load_dotenv(os.path.join(_PROJECT_ROOT, ".env"))
load_dotenv()
# ======================================================================================
data_dir = os.getenv("DATA_DIR", "./app/data/")
if data_dir and not data_dir.endswith(("/", "\\")):
    data_dir = data_dir + "/"
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")


def secure_filename(name: str) -> str:
    base = os.path.basename(name or "")
    cleaned = re.sub(r"[^\w.\-]+", "_", base, flags=re.UNICODE).strip("._")
    return cleaned or "upload.bin"


def _format_chat_response(response: Any) -> str:
    if response is None:
        return ""
    if isinstance(response, dict):
        for key in ("answer", "response", "text", "message"):
            if key in response and response[key]:
                return str(response[key])
        return str(response)
    text = getattr(response, "text", None) or getattr(response, "answer", None)
    return str(text if text is not None else response)


def _require_graph(kb_id: str | None = None, graph: str | None = None) -> str:
    try:
        return resolve_graph_name(kb_id=kb_id, graph=graph)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


class ChatBody(BaseModel):
    message: str = Field(..., min_length=1)
    kb_id: Optional[str] = None
    graph: Optional[str] = None
    # Backend store: falkordb | neo4j (Graphiti layer for both)
    tool: Optional[str] = None
    # Which LLM answers: ollama | gemini (aliases: llama, llama3, google)
    llm: Optional[str] = None
    model: Optional[str] = None


class AskBody(BaseModel):
    question: Optional[str] = None
    message: Optional[str] = None
    kb_id: Optional[str] = None
    graph: Optional[str] = None
    tool: Optional[str] = None
    llm: Optional[str] = None
    model: Optional[str] = None


def _normalize_llm_provider(llm: str | None) -> str | None:
    if not llm:
        return None
    key = llm.strip().lower()
    aliases = {
        "ollama": "ollama",
        "local": "ollama",
        "llama": "ollama",
        "llama3": "ollama",
        "gemini": "gemini",
        "google": "gemini",
    }
    if key not in aliases:
        raise HTTPException(
            status_code=400,
            detail="llm must be one of: ollama, gemini (or llama / google)",
        )
    return aliases[key]


class CrawlBody(BaseModel):
    web_link: str = Field(..., min_length=1)
    kb_id: Optional[str] = None
    graph: Optional[str] = None


class CreateKnowledgeBody(BaseModel):
    kb_id: str = Field(..., min_length=1)
    name: Optional[str] = None
    graph: Optional[str] = None
    chunking: Optional[str] = None


def _kb_meta_path(graph_name: str) -> str:
    return os.path.join(kb_data_dir(graph_name), "meta.json")


def _docs_registry_path(graph_name: str) -> str:
    return os.path.join(kb_data_dir(graph_name), "documents.json")


def _save_kb_meta(
    graph_name: str,
    *,
    kb_id: str,
    name: str | None,
    chunking: str,
) -> None:
    path = _kb_meta_path(graph_name)
    payload = {
        "kb_id": kb_id,
        "name": name,
        "graph": graph_name,
        "chunking": chunking,
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)


def _load_kb_chunking(graph_name: str) -> str | None:
    path = _kb_meta_path(graph_name)
    if not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data.get("chunking")
    except Exception:
        return None


def _load_docs_registry(graph_name: str) -> list[dict]:
    path = _docs_registry_path(graph_name)
    if not os.path.isfile(path):
        return []
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except Exception:
        return []


def _save_docs_registry(graph_name: str, rows: list[dict]) -> None:
    path = _docs_registry_path(graph_name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rows, f, indent=2)


def _format_size(num_bytes: int) -> str:
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f} MB"
    if num_bytes >= 1024:
        return f"{max(1, round(num_bytes / 1024))} KB"
    return f"{num_bytes} B"


def _normalize_doc_name(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", (name or "").strip())
    cleaned = re.sub(r"_+", "_", cleaned).strip("_")
    return cleaned.lower()


def _new_event_id() -> str:
    import uuid

    return uuid.uuid4().hex[:12]


_ACTION_LABELS = {
    "upload_started": "Upload started",
    "upload_indexed": "Indexed successfully",
    "upload_stopped": "Upload stopped",
    "upload_failed": "Upload failed",
    "upload_interrupted": "Interrupted (app stopped)",
}


def record_indexed_document(
    graph_name: str,
    *,
    filename: str,
    size_bytes: int,
    chunking: str,
    chunk_count: int | None = None,
    node_count: int | None = None,
    edge_count: int | None = None,
    status: str = "indexed",
    error: str | None = None,
    action: str | None = None,
    event_id: str | None = None,
) -> dict:
    """Append one action to the per-KB document history (never overwrites prior attempts)."""
    now = datetime.now(timezone.utc).isoformat()
    rows = _load_docs_registry(graph_name)

    if not action:
        if status in {"cancelled"}:
            action = "upload_stopped"
        elif status in {"error"}:
            action = "upload_failed"
        elif status in {"indexing", "uploading", "processing"}:
            action = "upload_started"
        elif status in {"interrupted"}:
            action = "upload_interrupted"
        else:
            action = "upload_indexed"

    entry = {
        "id": event_id or _new_event_id(),
        "name": filename,
        "size_bytes": int(size_bytes),
        "size_label": _format_size(int(size_bytes)),
        "indexed_at": now,
        "chunking": chunking,
        "chunk_count": int(chunk_count) if chunk_count is not None else None,
        "node_count": node_count,
        "edge_count": edge_count,
        "status": status,
        "action": action,
        "action_label": _ACTION_LABELS.get(action, action),
        "error": error,
    }
    # Append-only history — each upload / stop / crash is its own row
    rows.insert(0, entry)
    # Cap history so the registry cannot grow forever
    if len(rows) > 500:
        rows = rows[:500]
    _save_docs_registry(graph_name, rows)
    return entry


def close_open_document_events(
    graph_name: str | None = None,
    *,
    reason: str = "App or API stopped while this upload was in progress",
) -> int:
    """Mark leftover in-progress history rows as interrupted (crash / restart)."""
    import glob as _glob

    closed = 0
    roots: list[str] = []
    if graph_name:
        roots.append(graph_name)
    else:
        kb_root = os.path.join(data_dir, "kb")
        if os.path.isdir(kb_root):
            for path in _glob.glob(os.path.join(kb_root, "*")):
                if os.path.isdir(path):
                    roots.append(os.path.basename(path))

    open_statuses = {"indexing", "uploading", "processing", "queued"}
    now = datetime.now(timezone.utc).isoformat()
    for gname in roots:
        rows = _load_docs_registry(gname)
        changed = False
        for row in rows:
            if str(row.get("status") or "") not in open_statuses:
                continue
            row["status"] = "interrupted"
            row["action"] = "upload_interrupted"
            row["action_label"] = _ACTION_LABELS["upload_interrupted"]
            row["error"] = reason
            row["closed_at"] = now
            changed = True
            closed += 1
        if changed:
            _save_docs_registry(gname, rows)
    return closed


def list_indexed_documents(graph_name: str) -> list[dict]:
    """Return full document action history for the Indexed table (newest first)."""
    rows = _load_docs_registry(graph_name)
    # Fallback for older KBs with no registry: only include uploads that
    # actually produced extracted text (failed OCR/index stays out / error-only).
    if not rows:
        kb_root = kb_data_dir(graph_name)
        upload_dir = os.path.join(kb_root, "upload")
        text_dir = os.path.join(kb_root, "text_sources")
        text_stems: set[str] = set()
        if os.path.isdir(text_dir):
            for name in os.listdir(text_dir):
                if name.startswith(".") or not name.endswith(".txt"):
                    continue
                stem = name[: -len(".txt")]
                # chunk files: stem__chunk_000
                if "__chunk_" in stem:
                    stem = stem.split("__chunk_", 1)[0]
                text_stems.add(stem.lower())
        if os.path.isdir(upload_dir):
            for name in sorted(os.listdir(upload_dir)):
                path = os.path.join(upload_dir, name)
                if not os.path.isfile(path) or name.startswith("."):
                    continue
                stem = name.rsplit(".", 1)[0].lower()
                if stem not in text_stems:
                    continue
                try:
                    st = os.stat(path)
                    rows.append(
                        {
                            "id": f"legacy-{_normalize_doc_name(name)}",
                            "name": name,
                            "size_bytes": st.st_size,
                            "size_label": _format_size(st.st_size),
                            "indexed_at": datetime.fromtimestamp(
                                st.st_mtime, tz=timezone.utc
                            ).isoformat(),
                            "chunking": _load_kb_chunking(graph_name),
                            "chunk_count": None,
                            "status": "indexed",
                            "action": "upload_indexed",
                            "action_label": _ACTION_LABELS["upload_indexed"],
                        }
                    )
                except Exception:
                    continue

    # Normalize older rows that lack action/id
    normalized: list[dict] = []
    for row in rows:
        name = str(row.get("name") or "").strip()
        if not name:
            continue
        item = dict(row)
        if not item.get("id"):
            item["id"] = _new_event_id()
        status = str(item.get("status") or "indexed")
        if not item.get("action"):
            if status == "cancelled":
                item["action"] = "upload_stopped"
            elif status == "error":
                item["action"] = "upload_failed"
            elif status == "interrupted":
                item["action"] = "upload_interrupted"
            elif status in {"indexing", "uploading", "processing"}:
                item["action"] = "upload_started"
            else:
                item["action"] = "upload_indexed"
        item["action_label"] = item.get("action_label") or _ACTION_LABELS.get(
            str(item["action"]), str(item["action"])
        )
        item["status"] = status
        normalized.append(item)

    return sorted(
        normalized,
        key=lambda r: str(r.get("indexed_at") or ""),
        reverse=True,
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Ping FalkorDB only — each KB creates its own graph on first upload
    try:
        initial_graph_generation()
    except Exception as e:
        print(f"Startup FalkorDB check skipped: {e}")
    # Any in-progress upload rows left from a previous crash become history
    try:
        n = close_open_document_events()
        if n:
            print(f"Marked {n} interrupted upload history row(s) after restart")
    except Exception as e:
        print(f"Document history recovery skipped: {e}")
    yield


app = FastAPI(
    title="Wise API",
    description="GraphRAG API for the Wise Next.js UI",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_URL, "http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def index():
    """API-only backend — UI is the Next.js app in /frontend."""
    return {
        "service": "wise-api",
        "framework": "fastapi",
        "ui": FRONTEND_URL,
        "docs": "/docs",
        "endpoints": [
            "POST /knowledge",
            "GET /documents",
            "GET /index/progress",
            "POST /upload/cancel",
            "/upload",
            "/graph",
            "DELETE /graph",
            "/graph_size",
            "/ask",
            "/chat",
        ],
    }


@app.post("/knowledge")
def create_knowledge(body: CreateKnowledgeBody):
    """Register a new knowledge base (creates empty per-KB data dirs)."""
    graph_name = _require_graph(kb_id=body.kb_id, graph=body.graph)
    chunking = normalize_strategy(body.chunking)
    root = kb_data_dir(graph_name)
    _save_kb_meta(
        graph_name,
        kb_id=body.kb_id,
        name=body.name,
        chunking=chunking,
    )
    return {
        "message": "Knowledge base registered",
        "kb_id": body.kb_id,
        "name": body.name,
        "graph": graph_name,
        "chunking": chunking,
        "data_dir": root,
    }


@app.get("/help/chunking")
def help_chunking():
    """Public catalog of chunking strategies for the Help UI."""
    return {
        "default": "semantic",
        "strategies": strategy_catalog(),
    }


@app.post("/upload/cancel")
async def cancel_upload(
    graph: Optional[str] = None,
    kb_id: Optional[str] = None,
):
    """Stop Graphiti indexing; indexer rolls back only this upload's graph data."""
    graph_name = _require_graph(kb_id=kb_id, graph=graph)
    result = request_cancel(graph_name)
    job = get_job(graph_name) or {}
    filename = (job.get("filename") or "").strip()
    print(
        f"Upload/index cancel requested for graph='{graph_name}' "
        f"file={filename!r} task_cancelled={result.get('task_cancelled')}"
    )
    return {
        **result,
        "filename": filename,
    }


@app.get("/index/progress")
async def index_progress(graph: Optional[str] = None, kb_id: Optional[str] = None):
    """Live Graphiti indexing status for the upload UI (poll while POST /upload runs)."""
    try:
        graph_name = _require_graph(kb_id=kb_id, graph=graph)
    except HTTPException:
        return {
            "graph": graph or "",
            "status": "idle",
            "phase": "idle",
            "percent": 0,
            "done": 0,
            "total": 0,
            "message": "",
            "logs": [],
        }
    job = get_job(graph_name)
    if not job:
        return {
            "graph": graph_name,
            "status": "idle",
            "phase": "idle",
            "percent": 0,
            "done": 0,
            "total": 0,
            "message": "",
            "logs": [],
        }
    return job


@app.get("/documents")
def documents_table(
    kb_id: Optional[str] = None,
    graph: Optional[str] = None,
):
    """Table of documents indexed into this knowledge graph."""
    graph_name = _require_graph(kb_id=kb_id, graph=graph)
    docs = list_indexed_documents(graph_name)
    return {
        "graph": graph_name,
        "count": len(docs),
        "documents": docs,
    }


def _async_graph_index_enabled() -> bool:
    """When true (default), upload returns after extract/chunk; Graphiti runs in bg."""
    return os.getenv("GRAPHITI_ASYNC_INDEX", "1").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


async def _background_graph_index(
    *,
    chunk_paths: list[str],
    graph_name: str,
    graph_tool: str,
    filename: str,
    strategy: str,
    size_bytes: int,
    chunk_count: int,
) -> None:
    """Slow path: Graphiti (or legacy Falkor) after text is already on disk."""
    try:
        engine = "graphiti"
        if graphiti_enabled() or graph_tool == "neo4j":
            index_meta = await await_cancellable(
                graph_name,
                index_document_with_graphiti_async(
                    chunk_paths,
                    graph_name,
                    tool=graph_tool,
                    filename=filename,
                ),
                label="Graphiti",
            )
            backends = index_meta.get("backends") or [graph_tool]
        else:
            await await_cancellable(
                graph_name,
                asyncio.to_thread(
                    index_document_into_falkor, chunk_paths, graph_name
                ),
                label="Falkor index",
            )
            backends = ["falkordb"]
            engine = "graphrag_sdk"

        if graph_tool == "neo4j" and not graphiti_combine():
            snapshot = fetch_neo4j_snapshot(name_of_graph=graph_name)
        elif graphiti_combine():
            snapshot = fetch_graph_snapshot(name_of_graph=graph_name)
            if snapshot["node_count"] == 0:
                snapshot = fetch_neo4j_snapshot(name_of_graph=graph_name)
        else:
            snapshot = fetch_graph_snapshot(name_of_graph=graph_name)

        record_indexed_document(
            graph_name,
            filename=filename,
            size_bytes=size_bytes,
            chunking=strategy,
            chunk_count=chunk_count,
            node_count=snapshot["node_count"],
            edge_count=snapshot["edge_count"],
            status="indexed",
            action="upload_indexed",
        )
        print(
            f"Background index done graph='{graph_name}' file='{filename}' "
            f"engine={engine} backends={backends} "
            f"nodes={snapshot['node_count']} edges={snapshot['edge_count']}"
        )
    except IndexingCancelled:
        print(f"Background index cancelled graph='{graph_name}' file='{filename}'")
        try:
            await asyncio.to_thread(
                lambda: rollback_cancelled_document(
                    graph_name, filename, tool=graph_tool
                )
            )
        except Exception as rb_err:
            print(f"background cancel rollback: {rb_err}")
        drop_graphiti_clients(graph_name)
        try:
            record_indexed_document(
                graph_name,
                filename=filename,
                size_bytes=size_bytes,
                chunking=strategy,
                chunk_count=None,
                status="cancelled",
                action="upload_stopped",
                error="Upload stopped — this document was removed from the graph",
            )
        except Exception as record_err:
            print(f"Failed to record cancelled bg index: {record_err}")
        cancel_job(
            graph_name,
            message="Upload stopped — this document was removed from the graph.",
        )
    except Exception as e:
        print(f"Background index error graph='{graph_name}' file='{filename}': {e}")
        drop_graphiti_clients(graph_name)
        detail = str(e)
        if "Event loop is closed" in detail:
            detail = (
                "Indexing interrupted (stale connection). "
                "Upload the file again to retry."
            )
        fail_job(graph_name, message=detail)
        try:
            record_indexed_document(
                graph_name,
                filename=filename,
                size_bytes=size_bytes,
                chunking=strategy,
                chunk_count=None,
                status="error",
                action="upload_failed",
                error=detail,
            )
        except Exception as record_err:
            print(f"Failed to record bg index error: {record_err}")


@app.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    kb_id: Optional[str] = Form(None),
    graph: Optional[str] = Form(None),
    chunking: Optional[str] = Form(None),
    tool: Optional[str] = Form(None),
):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No selected file")

    suffix = "." + file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if suffix not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Unsupported file type '{suffix or 'unknown'}'. "
                f"Allowed: {', '.join(supported_extensions())}"
            ),
        )

    graph_name = _require_graph(kb_id=kb_id, graph=graph)
    strategy = normalize_strategy(chunking or _load_kb_chunking(graph_name))
    tool_key = (tool or "falkordb").strip().lower()
    if tool_key in {"vector", "chroma", "chromadb"}:
        raise HTTPException(
            status_code=400,
            detail="Vector upload is not wired yet — choose FalkorDB or Neo4j (Graphiti).",
        )
    graph_tool = normalize_graph_tool(tool_key)

    filename = secure_filename(file.filename)
    # Fresh upload — clear any prior stop flag for this graph
    clear_cancel(graph_name)
    update_job(
        graph_name,
        phase="extract",
        status="running",
        filename=filename,
        message=f"Extracting text from {filename}…",
        log=f"Extracting text from {filename}…",
    )
    content = b""
    try:
        kb_root = kb_data_dir(graph_name)
        upload_folder = os.path.join(kb_root, "upload")
        text_sources = os.path.join(kb_root, "text_sources")

        filepath = os.path.join(upload_folder, filename)
        content = await file.read()
        with open(filepath, "wb") as out:
            out.write(content)

        # History: every attempt starts a new row (kept even if later stopped/crashed)
        record_indexed_document(
            graph_name,
            filename=filename,
            size_bytes=len(content),
            chunking=strategy,
            status="indexing",
            action="upload_started",
        )

        try:
            update_job(
                graph_name,
                message="Running OCR / text extraction…",
                log="Running OCR / text extraction…",
            )
            raise_if_cancelled(graph_name)
            # Cancellable: Stop abandons OCR wait immediately (thread may finish in bg)
            raw_text = await await_cancellable(
                graph_name,
                asyncio.to_thread(
                    lambda: extract_text_from_file(filepath, use_ocr=True)
                ),
                label="OCR/extract",
            )
        except IndexingCancelled:
            raise
        except RuntimeError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e

        raise_if_cancelled(graph_name)
        update_job(
            graph_name,
            message=f"Chunking with '{strategy}'…",
            log=f"Chunking with '{strategy}'…",
        )
        result = await await_cancellable(
            graph_name,
            asyncio.to_thread(chunk_text, raw_text, strategy),
            label="chunking",
        )
        if not result["chunks"]:
            raise HTTPException(
                status_code=400,
                detail=(
                    "No extractable text found. For scanned PDFs, set "
                    "OCR_PROVIDER=gemini (needs GEMINI_API_KEY) or start Dots.OCR "
                    "(bash scripts/start_dots_ocr_server.sh) and try again."
                ),
            )

        raise_if_cancelled(graph_name)
        stem = filename.rsplit(".", 1)[0]
        chunk_paths: list[str] = []
        for i, chunk in enumerate(result["chunks"]):
            cleaned = clean_text(chunk)
            if not cleaned.strip():
                continue
            if result["count"] == 1:
                text_path = os.path.join(text_sources, f"{stem}.txt")
            else:
                text_path = os.path.join(
                    text_sources, f"{stem}__chunk_{i:03d}.txt"
                )
            save_text_to_resource(cleaned, text_path)
            chunk_paths.append(text_path)

        if not chunk_paths:
            raise HTTPException(
                status_code=400,
                detail="Text was empty after cleaning — nothing to index",
            )

        raise_if_cancelled(graph_name)
        engine = (
            "graphiti"
            if (graphiti_enabled() or graph_tool == "neo4j")
            else "graphrag_sdk"
        )
        backends = (
            ["neo4j"]
            if graph_tool == "neo4j" and not graphiti_combine()
            else (
                ["falkordb", "neo4j"]
                if graphiti_combine()
                else [graph_tool if engine == "graphiti" else "falkordb"]
            )
        )

        # Fast path: text is ready. Slow path (Graphiti) runs in background by default
        # so the HTTP upload does not block on hundreds of LLM episode calls.
        if _async_graph_index_enabled():
            update_job(
                graph_name,
                phase="indexing",
                status="running",
                filename=filename,
                message=(
                    f"Text ready ({len(chunk_paths)} chunk(s)) — "
                    f"Graphiti indexing in background…"
                ),
                log=(
                    f"Prepared {len(chunk_paths)} chunk(s) — "
                    f"starting Graphiti in background…"
                ),
            )
            asyncio.create_task(
                _background_graph_index(
                    chunk_paths=chunk_paths,
                    graph_name=graph_name,
                    graph_tool=graph_tool,
                    filename=filename,
                    strategy=strategy,
                    size_bytes=len(content),
                    chunk_count=len(chunk_paths),
                )
            )
            return {
                "message": (
                    f"Text extracted ({len(chunk_paths)} {strategy} chunk(s)). "
                    f"Graphiti is indexing into '{graph_name}' in the background."
                ),
                "filename": filename,
                "graph": graph_name,
                "tool": graph_tool,
                "backends": backends,
                "engine": engine,
                "combined": graphiti_combine(),
                "chunking": strategy,
                "chunk_count": len(chunk_paths),
                "node_count": 0,
                "edge_count": 0,
                "status": "indexing",
                "async_indexing": True,
                "size_label": _format_size(len(content)),
            }

        update_job(
            graph_name,
            message=f"Prepared {len(chunk_paths)} chunk(s) — starting Graphiti…",
            log=f"Prepared {len(chunk_paths)} chunk(s) — starting Graphiti…",
        )

        if graphiti_enabled() or graph_tool == "neo4j":
            index_meta = await await_cancellable(
                graph_name,
                index_document_with_graphiti_async(
                    chunk_paths,
                    graph_name,
                    tool=graph_tool,
                    filename=filename,
                ),
                label="Graphiti",
            )
            backends = index_meta.get("backends") or [graph_tool]
        else:
            await await_cancellable(
                graph_name,
                asyncio.to_thread(
                    index_document_into_falkor, chunk_paths, graph_name
                ),
                label="Falkor index",
            )
            backends = ["falkordb"]
            engine = "graphrag_sdk"

        if graph_tool == "neo4j" and not graphiti_combine():
            snapshot = fetch_neo4j_snapshot(name_of_graph=graph_name)
        elif graphiti_combine():
            snapshot = fetch_graph_snapshot(name_of_graph=graph_name)
            if snapshot["node_count"] == 0:
                snapshot = fetch_neo4j_snapshot(name_of_graph=graph_name)
        else:
            snapshot = fetch_graph_snapshot(name_of_graph=graph_name)

        record = record_indexed_document(
            graph_name,
            filename=filename,
            size_bytes=len(content),
            chunking=strategy,
            chunk_count=len(chunk_paths),
            node_count=snapshot["node_count"],
            edge_count=snapshot["edge_count"],
            status="indexed",
            action="upload_indexed",
        )
        backend_label = "+".join(backends)
        return {
            "message": (
                f"File processed ({result['count']} {strategy} chunk(s)) "
                f"via {engine} into {backend_label} graph '{graph_name}'"
            ),
            "filename": filename,
            "graph": graph_name,
            "tool": graph_tool,
            "backends": backends,
            "engine": engine,
            "combined": graphiti_combine(),
            "chunking": strategy,
            "chunk_count": len(chunk_paths),
            "node_count": snapshot["node_count"],
            "edge_count": snapshot["edge_count"],
            "indexed_at": record["indexed_at"],
            "size_label": record["size_label"],
            "status": "indexed",
            "async_indexing": False,
        }
    except IndexingCancelled:
        print(f"Upload cancelled for graph='{graph_name}' file='{filename}'")
        try:
            # If cancel happened before/during Graphiti, still drop this file's data
            await asyncio.to_thread(
                lambda: rollback_cancelled_document(
                    graph_name, filename, tool=graph_tool
                )
            )
        except Exception as rb_err:
            print(f"cancel rollback in upload handler: {rb_err}")
            try:
                clear_local_document_files(graph_name, filename)
            except Exception:
                pass
        drop_graphiti_clients(graph_name)
        try:
            record_indexed_document(
                graph_name,
                filename=filename,
                size_bytes=len(content),
                chunking=strategy,
                chunk_count=None,
                status="cancelled",
                action="upload_stopped",
                error="Upload stopped — this document was removed from the graph",
            )
        except Exception as record_err:
            print(f"Failed to record cancelled upload for {filename}: {record_err}")
        raise HTTPException(
            status_code=499,
            detail="Upload stopped — this document was removed from the knowledge graph",
        ) from None
    except asyncio.CancelledError:
        print(f"Upload request cancelled for graph='{graph_name}' file='{filename}'")
        request_cancel(graph_name)
        drop_graphiti_clients(graph_name)
        try:
            await asyncio.to_thread(
                lambda: rollback_cancelled_document(
                    graph_name, filename, tool=graph_tool
                )
            )
        except Exception as rb_err:
            print(f"disconnect rollback: {rb_err}")
        try:
            record_indexed_document(
                graph_name,
                filename=filename,
                size_bytes=len(content),
                chunking=strategy,
                chunk_count=None,
                status="cancelled",
                action="upload_stopped",
                error="Upload stopped — this document was removed from the graph",
            )
        except Exception:
            pass
        raise
    except HTTPException as e:
        detail = e.detail if isinstance(e.detail, str) else str(e.detail)
        try:
            record_indexed_document(
                graph_name,
                filename=filename,
                size_bytes=len(content),
                chunking=strategy,
                chunk_count=None,
                status="error",
                action="upload_failed",
                error=detail,
            )
        except Exception as record_err:
            print(f"Failed to record upload error for {filename}: {record_err}")
        raise
    except Exception as e:
        if isinstance(e, IndexingCancelled) or "Indexing cancelled" in str(e):
            print(f"Upload cancelled for graph='{graph_name}' file='{filename}' ({e})")
            drop_graphiti_clients(graph_name)
            try:
                await asyncio.to_thread(
                    lambda: rollback_cancelled_document(
                        graph_name, filename, tool=graph_tool
                    )
                )
            except Exception as rb_err:
                print(f"cancel rollback: {rb_err}")
            try:
                record_indexed_document(
                    graph_name,
                    filename=filename,
                    size_bytes=len(content),
                    chunking=strategy,
                    chunk_count=None,
                    status="cancelled",
                    action="upload_stopped",
                    error="Upload stopped — this document was removed from the graph",
                )
            except Exception as record_err:
                print(f"Failed to record cancelled upload for {filename}: {record_err}")
            raise HTTPException(
                status_code=499,
                detail="Upload stopped — this document was removed from the knowledge graph",
            ) from None
        if "Event loop is closed" in str(e):
            # Stale Graphiti/Falkor async client after Stop / prior asyncio.run()
            print(f"Stale event loop on upload graph='{graph_name}' file='{filename}'")
            drop_graphiti_clients(graph_name)
            detail = (
                "Indexing interrupted (stale connection). "
                "Upload the file again to retry."
            )
            try:
                record_indexed_document(
                    graph_name,
                    filename=filename,
                    size_bytes=len(content),
                    chunking=strategy,
                    chunk_count=None,
                    status="error",
                    action="upload_failed",
                    error=detail,
                )
            except Exception as record_err:
                print(f"Failed to record upload error for {filename}: {record_err}")
            raise HTTPException(status_code=500, detail=detail) from e
        print("upload error:", e)
        try:
            record_indexed_document(
                graph_name,
                filename=filename,
                size_bytes=len(content),
                chunking=strategy,
                chunk_count=None,
                status="error",
                action="upload_failed",
                error=str(e),
            )
        except Exception as record_err:
            print(f"Failed to record upload error for {filename}: {record_err}")
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.get("/graph")
def graph_view(
    tool: str = "falkordb",
    kb_id: Optional[str] = None,
    graph: Optional[str] = None,
):
    """Return a graph snapshot for the selected RAG tool / knowledge base."""
    tool_key = (tool or "falkordb").strip().lower()
    try:
        if tool_key == "neo4j":
            graph_name = None
            if kb_id or graph:
                graph_name = _require_graph(kb_id=kb_id, graph=graph)
            return fetch_neo4j_snapshot(name_of_graph=graph_name)
        if tool_key in {"vector", "chroma", "chromadb"}:
            return fetch_vector_snapshot()
        graph_name = _require_graph(kb_id=kb_id, graph=graph)
        return fetch_graph_snapshot(name_of_graph=graph_name)
    except HTTPException:
        raise
    except Exception as e:
        print("graph error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.get("/graph_size")
def graph_size(
    tool: str = "falkordb",
    kb_id: Optional[str] = None,
    graph: Optional[str] = None,
):
    tool_key = (tool or "falkordb").strip().lower()
    try:
        if tool_key == "neo4j":
            graph_name = None
            if kb_id or graph:
                graph_name = _require_graph(kb_id=kb_id, graph=graph)
            snapshot = fetch_neo4j_snapshot(
                limit_nodes=1, limit_edges=1, name_of_graph=graph_name
            )
        elif tool_key in {"vector", "chroma", "chromadb"}:
            snapshot = fetch_vector_snapshot()
        else:
            graph_name = _require_graph(kb_id=kb_id, graph=graph)
            snapshot = fetch_graph_snapshot(
                name_of_graph=graph_name, limit_nodes=1, limit_edges=1
            )
        return {
            "size": f"{snapshot['node_count']} nodes, {snapshot['edge_count']} edges",
            "node_count": snapshot["node_count"],
            "edge_count": snapshot["edge_count"],
            "tool": snapshot.get("tool", tool_key),
            "graph": snapshot.get("graph"),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.delete("/graph")
def delete_graph(
    tool: str = "falkordb",
    clear_files: bool = False,
    kb_id: Optional[str] = None,
    graph: Optional[str] = None,
    purge_empty: bool = False,
):
    """Wipe knowledge store for the selected backend tool / KB graph.

    Set purge_empty=1 to also drop any Falkor graphs that have 0 nodes
    (orphan names left in Falkor Browser).
    """
    tool_key = (tool or "falkordb").strip().lower()
    cleared: list[str] = []
    warnings: list[str] = []
    graph_name: str | None = None

    try:
        if tool_key == "falkordb":
            graph_name = _require_graph(kb_id=kb_id, graph=graph)
            cleared.extend(delete_falkor_graph(graph_name))
            if graphiti_combine():
                items, warns = delete_neo4j_graph(graph_name)
                cleared.extend(items)
                warnings.extend(warns)
        elif tool_key == "neo4j":
            graph_name = None
            if kb_id or graph:
                graph_name = _require_graph(kb_id=kb_id, graph=graph)
            items, warns = delete_neo4j_graph(graph_name)
            cleared.extend(items)
            warnings.extend(warns)
            if graphiti_combine() and graph_name:
                cleared.extend(delete_falkor_graph(graph_name))
        elif tool_key in {"vector", "chroma", "chromadb"}:
            items, warns = delete_chroma_collections()
            cleared.extend(items)
            warnings.extend(warns)
        elif tool_key == "all":
            cleared.extend(delete_all_falkor_kb_graphs())
            items, warns = delete_neo4j_graph()
            cleared.extend(items)
            warnings.extend(warns)
            items, warns = delete_chroma_collections()
            cleared.extend(items)
            warnings.extend(warns)
            cleared.extend(purge_empty_falkor_graphs())
        else:
            raise HTTPException(
                status_code=400,
                detail="tool must be one of: falkordb, neo4j, vector, all",
            )

        if purge_empty and tool_key != "all":
            cleared.extend(purge_empty_falkor_graphs())

        if clear_files:
            if tool_key == "all":
                cleared.extend(clear_local_doc_files())
            else:
                cleared.extend(clear_local_doc_files(graph_name))

        # Drop cached Graphiti clients so the next KB doesn't reuse a dead graph
        if tool_key == "all":
            drop_graphiti_clients()
        elif graph_name:
            drop_graphiti_clients(graph_name)

        message = f"Cleared {tool_key} knowledge store"
        if graph_name:
            message = f"Cleared graph '{graph_name}' on {tool_key}"
        if warnings and not cleared:
            message = f"{tool_key} store unreachable — nothing wiped on server"
        elif warnings:
            message = f"Partially cleared {tool_key} knowledge store"

        return {
            "message": message,
            "tool": tool_key,
            "graph": graph_name,
            "cleared": cleared,
            "warnings": warnings,
        }
    except HTTPException:
        raise
    except Exception as e:
        print("delete graph error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/graph/purge-empty")
def purge_empty_graphs():
    """Drop FalkorDB graphs that still appear in the Browser but have 0 nodes."""
    cleared = purge_empty_falkor_graphs()
    return {
        "message": f"Purged {len(cleared)} empty graph key(s)",
        "cleared": cleared,
    }


@app.get("/llms")
def list_llms():
    """Chat LLM choices for the UI selector."""
    items = list_chat_llms()
    default = next((i["id"] for i in items if i.get("default")), items[0]["id"])
    return {"llms": items, "default": default}


@app.post("/ask")
def ask_question(body: AskBody):
    question = (body.question or body.message or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="No question provided")

    graph_name = _require_graph(kb_id=body.kb_id, graph=body.graph)
    provider = _normalize_llm_provider(body.llm)
    tool_key = normalize_graph_tool(body.tool)
    used = provider or (os.getenv("LLM_PROVIDER") or "ollama").strip().lower()
    try:
        if graphiti_enabled() or tool_key == "neo4j":
            result = chat_with_graphiti(
                question,
                graph_name,
                tool=tool_key,
                provider=provider,
                model_name=body.model,
            )
            return {
                "response": result["response"],
                "graph": graph_name,
                "tool": tool_key,
                "backends": result.get("backends"),
                "engine": "graphiti",
                "fact_count": result.get("fact_count", 0),
                "llm": used,
            }

        kg = get_knowledge_graph(
            graph_name,
            provider=provider,
            model_name=body.model,
        )
        response = kg.ask(question) if hasattr(kg, "ask") else None
        if response is None:
            chat = kg.chat_session()
            response = chat.send_message(question)
        return {
            "response": _format_chat_response(response),
            "graph": graph_name,
            "tool": "falkordb",
            "engine": "graphrag_sdk",
            "llm": used,
        }
    except Exception as e:
        print("ask error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/chat")
def handle_chat(body: ChatBody):
    graph_name = _require_graph(kb_id=body.kb_id, graph=body.graph)
    provider = _normalize_llm_provider(body.llm)
    tool_key = normalize_graph_tool(body.tool)
    used = provider or (os.getenv("LLM_PROVIDER") or "ollama").strip().lower()
    try:
        if graphiti_enabled() or tool_key == "neo4j":
            result = chat_with_graphiti(
                body.message,
                graph_name,
                tool=tool_key,
                provider=provider,
                model_name=body.model,
            )
            return {
                "response": result["response"],
                "graph": graph_name,
                "tool": tool_key,
                "backends": result.get("backends"),
                "engine": "graphiti",
                "fact_count": result.get("fact_count", 0),
                "llm": used,
            }

        kg = get_knowledge_graph(
            graph_name,
            provider=provider,
            model_name=body.model,
        )
        chat = kg.chat_session()
        response = chat.send_message(body.message)
        print(response)
        return {
            "response": _format_chat_response(response),
            "graph": graph_name,
            "tool": "falkordb",
            "engine": "graphrag_sdk",
            "llm": used,
        }
    except Exception as e:
        print("chat error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/crwlling")
def crwlling(body: CrawlBody):
    graph_name = _require_graph(kb_id=body.kb_id, graph=body.graph)
    try:
        sources = [body.web_link]
        ontology = Ontology.from_sources(
            sources=sources,
            model=get_generative_model(),
        )
        kg = generate_knowledge_graph(ontology, graph_name)
        kg.process_sources(sources)
        return {"text": body.web_link, "graph": graph_name}
    except requests.exceptions.RequestException as e:
        raise HTTPException(
            status_code=500, detail=f"Failed to crawl the web page: {e}"
        ) from e
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e)) from e


# Frontend expects `{ error: "..." }` on failures — normalize FastAPI errors
@app.exception_handler(HTTPException)
async def http_exception_handler(_, exc: HTTPException):
    from fastapi.responses import JSONResponse

    return JSONResponse(
        status_code=exc.status_code,
        content={"error": exc.detail if isinstance(exc.detail, str) else str(exc.detail)},
    )


if __name__ == "__main__":
    host = os.getenv("API_HOST") or os.getenv("FLASK_HOST", "0.0.0.0")
    port = int(os.getenv("API_PORT") or os.getenv("FLASK_PORT", "5000"))
    uvicorn.run("main:app", host=host, port=port, reload=False)
