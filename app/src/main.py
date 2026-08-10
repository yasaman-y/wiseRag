"""Wise API — FastAPI backend for Next.js UI + GraphRAG."""
from __future__ import annotations

import os
import re
from contextlib import asynccontextmanager
from typing import Any, Optional

import requests
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from graphrag_sdk import Ontology
from pydantic import BaseModel, Field

from functions import (
    clean_text,
    clear_local_doc_files,
    delete_all_falkor_kb_graphs,
    delete_chroma_collections,
    delete_falkor_graph,
    delete_neo4j_graph,
    extract_text_from_pdf,
    fetch_graph_snapshot,
    fetch_neo4j_snapshot,
    fetch_vector_snapshot,
    generate_knowledge_graph,
    get_knowledge_graph,
    index_document_into_falkor,
    initial_graph_generation,
    kb_data_dir,
    resolve_graph_name,
    save_text_to_resource,
)
from chunking import (
    chunk_text,
    normalize_strategy,
    strategy_catalog,
)
from llm import get_generative_model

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
    return cleaned or "upload.pdf"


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


class AskBody(BaseModel):
    question: Optional[str] = None
    message: Optional[str] = None
    kb_id: Optional[str] = None
    graph: Optional[str] = None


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


def _save_kb_meta(
    graph_name: str,
    *,
    kb_id: str,
    name: str | None,
    chunking: str,
) -> None:
    import json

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
    import json

    path = _kb_meta_path(graph_name)
    if not os.path.isfile(path):
        return None
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data.get("chunking")
    except Exception:
        return None


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Ping FalkorDB only — each KB creates its own graph on first upload
    try:
        initial_graph_generation()
    except Exception as e:
        print(f"Startup FalkorDB check skipped: {e}")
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


@app.post("/upload")
async def upload_file(
    file: UploadFile = File(...),
    kb_id: Optional[str] = Form(None),
    graph: Optional[str] = Form(None),
    chunking: Optional[str] = Form(None),
):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No selected file")

    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=400, detail="Only PDF files are supported right now"
        )

    graph_name = _require_graph(kb_id=kb_id, graph=graph)
    strategy = normalize_strategy(chunking or _load_kb_chunking(graph_name))

    try:
        kb_root = kb_data_dir(graph_name)
        upload_folder = os.path.join(kb_root, "upload")
        text_sources = os.path.join(kb_root, "text_sources")

        filename = secure_filename(file.filename)
        filepath = os.path.join(upload_folder, filename)
        content = await file.read()
        with open(filepath, "wb") as out:
            out.write(content)

        raw_text = extract_text_from_pdf(filepath)
        result = chunk_text(raw_text, strategy)
        if not result["chunks"]:
            raise HTTPException(
                status_code=400,
                detail="No extractable text found in PDF",
            )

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

        # New KB graph is created here on first upload; later uploads merge in
        index_document_into_falkor(chunk_paths, graph_name)

        snapshot = fetch_graph_snapshot(name_of_graph=graph_name)
        return {
            "message": (
                f"File processed ({result['count']} {strategy} chunk(s)) "
                f"into FalkorDB graph '{graph_name}'"
            ),
            "filename": filename,
            "graph": graph_name,
            "chunking": strategy,
            "chunk_count": len(chunk_paths),
            "node_count": snapshot["node_count"],
            "edge_count": snapshot["edge_count"],
        }
    except HTTPException:
        raise
    except Exception as e:
        print("upload error:", e)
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
            return fetch_neo4j_snapshot()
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
            snapshot = fetch_neo4j_snapshot(limit_nodes=1, limit_edges=1)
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
):
    """Wipe knowledge store for the selected backend tool / KB graph."""
    tool_key = (tool or "falkordb").strip().lower()
    cleared: list[str] = []
    warnings: list[str] = []
    graph_name: str | None = None

    try:
        if tool_key == "falkordb":
            graph_name = _require_graph(kb_id=kb_id, graph=graph)
            cleared.extend(delete_falkor_graph(graph_name))
        elif tool_key == "neo4j":
            items, warns = delete_neo4j_graph()
            cleared.extend(items)
            warnings.extend(warns)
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
        else:
            raise HTTPException(
                status_code=400,
                detail="tool must be one of: falkordb, neo4j, vector, all",
            )

        if clear_files:
            if tool_key == "all":
                cleared.extend(clear_local_doc_files())
            else:
                cleared.extend(clear_local_doc_files(graph_name))

        message = f"Cleared {tool_key} knowledge store"
        if graph_name:
            message = f"Cleared Falkor graph '{graph_name}'"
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


@app.post("/ask")
def ask_question(body: AskBody):
    question = (body.question or body.message or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="No question provided")

    graph_name = _require_graph(kb_id=body.kb_id, graph=body.graph)
    try:
        kg = get_knowledge_graph(graph_name)
        response = kg.ask(question) if hasattr(kg, "ask") else None
        if response is None:
            chat = kg.chat_session()
            response = chat.send_message(question)
        return {"response": _format_chat_response(response), "graph": graph_name}
    except Exception as e:
        print("ask error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/chat")
def handle_chat(body: ChatBody):
    graph_name = _require_graph(kb_id=body.kb_id, graph=body.graph)
    try:
        kg = get_knowledge_graph(graph_name)
        chat = kg.chat_session()
        response = chat.send_message(body.message)
        print(response)
        return {"response": _format_chat_response(response), "graph": graph_name}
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
