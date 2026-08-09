"""Wise API — FastAPI backend for Next.js UI + GraphRAG."""
from __future__ import annotations

import os
import re
from contextlib import asynccontextmanager
from typing import Any, Optional

import requests
import uvicorn
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from graphrag_sdk import Ontology
from graphrag_sdk.source import Source
from pydantic import BaseModel, Field

from functions import (
    clean_text,
    clear_local_doc_files,
    delete_chroma_collections,
    delete_falkor_graph,
    delete_neo4j_graph,
    extract_text_from_pdf,
    fetch_graph_snapshot,
    generate_knowledge_graph,
    get_knowledge_graph,
    initial_graph_generation,
    load_ontology,
    save_text_to_resource,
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
upload_folder = os.getenv("UPLOAD_FOLDER") or os.path.join(data_dir, "upload")
os.makedirs(upload_folder, exist_ok=True)
os.makedirs(os.path.join(data_dir, "text_sources"), exist_ok=True)
FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:3000")

name_of_graph: str = "task_graph"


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


class ChatBody(BaseModel):
    message: str = Field(..., min_length=1)


class AskBody(BaseModel):
    question: Optional[str] = None
    message: Optional[str] = None


class CrawlBody(BaseModel):
    web_link: str = Field(..., min_length=1)


@asynccontextmanager
async def lifespan(_: FastAPI):
    global name_of_graph
    # Bootstrap / reuse FalkorDB graph once at startup
    name_of_graph = initial_graph_generation()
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
        "graph": name_of_graph,
        "docs": "/docs",
        "endpoints": [
            "/upload",
            "/graph",
            "DELETE /graph",
            "/graph_size",
            "/ask",
            "/chat",
        ],
    }


@app.post("/upload")
async def upload_file(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(status_code=400, detail="No selected file")

    if not file.filename.lower().endswith(".pdf"):
        raise HTTPException(
            status_code=400, detail="Only PDF files are supported right now"
        )

    try:
        filename = secure_filename(file.filename)
        filepath = os.path.join(upload_folder, filename)
        content = await file.read()
        with open(filepath, "wb") as out:
            out.write(content)

        text = extract_text_from_pdf(filepath)
        text = clean_text(text)
        text_path = os.path.join(
            data_dir, "text_sources", filename.replace(".pdf", "") + ".txt"
        )
        save_text_to_resource(text, text_path)

        ontology = load_ontology()
        kg = generate_knowledge_graph(ontology, name_of_graph)
        kg.process_sources([Source(text_path)])

        snapshot = fetch_graph_snapshot()
        return {
            "message": "File processed and indexed into FalkorDB",
            "filename": filename,
            "node_count": snapshot["node_count"],
            "edge_count": snapshot["edge_count"],
        }
    except HTTPException:
        raise
    except Exception as e:
        print("upload error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.get("/graph")
def graph_view():
    try:
        return fetch_graph_snapshot()
    except Exception as e:
        print("graph error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.delete("/graph")
def delete_graph(
    tool: str = "falkordb",
    clear_files: bool = False,
):
    """Wipe knowledge graph data for the selected backend tool."""
    tool_key = (tool or "falkordb").strip().lower()
    cleared: list[str] = []

    try:
        if tool_key == "falkordb":
            cleared.extend(delete_falkor_graph(name_of_graph))
        elif tool_key == "neo4j":
            cleared.extend(delete_neo4j_graph())
        elif tool_key in {"vector", "chroma", "chromadb"}:
            cleared.extend(delete_chroma_collections())
        elif tool_key == "all":
            cleared.extend(delete_falkor_graph(name_of_graph))
            try:
                cleared.extend(delete_neo4j_graph())
            except Exception as neo_err:
                print("neo4j delete skipped:", neo_err)
            try:
                cleared.extend(delete_chroma_collections())
            except Exception as chroma_err:
                print("chroma delete skipped:", chroma_err)
        else:
            raise HTTPException(
                status_code=400,
                detail="tool must be one of: falkordb, neo4j, vector, all",
            )

        if clear_files:
            cleared.extend(clear_local_doc_files())

        return {
            "message": f"Cleared {tool_key} knowledge store",
            "tool": tool_key,
            "cleared": cleared,
        }
    except HTTPException:
        raise
    except Exception as e:
        print("delete graph error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.get("/graph_size")
def graph_size():
    try:
        snapshot = fetch_graph_snapshot(limit_nodes=1, limit_edges=1)
        return {
            "size": f"{snapshot['node_count']} nodes, {snapshot['edge_count']} edges",
            "node_count": snapshot["node_count"],
            "edge_count": snapshot["edge_count"],
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/ask")
def ask_question(body: AskBody):
    question = (body.question or body.message or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="No question provided")

    try:
        kg = get_knowledge_graph(name_of_graph)
        response = kg.ask(question) if hasattr(kg, "ask") else None
        if response is None:
            chat = kg.chat_session()
            response = chat.send_message(question)
        return {"response": _format_chat_response(response)}
    except Exception as e:
        print("ask error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/chat")
def handle_chat(body: ChatBody):
    try:
        kg = get_knowledge_graph(name_of_graph)
        chat = kg.chat_session()
        response = chat.send_message(body.message)
        print(response)
        return {"response": _format_chat_response(response)}
    except Exception as e:
        print("chat error:", e)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/crwlling")
def crwlling(body: CrawlBody):
    try:
        sources = [body.web_link]
        ontology = Ontology.from_sources(
            sources=sources,
            model=get_generative_model(),
        )
        kg = generate_knowledge_graph(ontology, name_of_graph)
        kg.process_sources(sources)
        return {"text": body.web_link}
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
