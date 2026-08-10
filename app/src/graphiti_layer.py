"""Graphiti knowledge layer over FalkorDB and Neo4j.

One API for index + hybrid search + grounded answers. Backend is selected by
`tool` (falkordb | neo4j). Set GRAPHITI_COMBINE=1 to dual-write and search both.
"""
from __future__ import annotations

import asyncio
import logging
import os
from datetime import datetime, timezone
from typing import Any, Literal

from dotenv import load_dotenv

_PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
load_dotenv(os.path.join(_PROJECT_ROOT, ".env"))
load_dotenv()

logger = logging.getLogger(__name__)

GraphTool = Literal["falkordb", "neo4j"]

FALKORDB_HOST = os.getenv("FALKORDB_HOST", "localhost")
FALKORDB_PORT = int(os.getenv("FALKORDB_PORT", "6379"))
NEO4J_URI = os.getenv("NEO4J_URI", "bolt://localhost:7687")
NEO4J_USER = os.getenv("NEO4J_USER", "neo4j")
NEO4J_PASSWORD = os.getenv("NEO4J_PASSWORD", "wise-neo4j-password")

DEFAULT_OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "llama3.2:1b")
DEFAULT_OLLAMA_HOST = os.getenv("OLLAMA_HOST", "http://localhost:11434").rstrip("/")
DEFAULT_EMBED_MODEL = os.getenv("OLLAMA_EMBED_MODEL", "nomic-embed-text")
DEFAULT_EMBED_DIM = int(os.getenv("OLLAMA_EMBED_DIM", "768"))
DEFAULT_GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
DEFAULT_GEMINI_EMBED = os.getenv("GEMINI_EMBED_MODEL", "text-embedding-004")

# Cache Graphiti clients per (tool, graph, provider)
_clients: dict[tuple[str, str, str], Any] = {}
_indices_ready: set[tuple[str, str, str]] = set()


def graphiti_enabled() -> bool:
    """True when Graphiti is the active graph engine (default)."""
    engine = (os.getenv("GRAPH_ENGINE") or "graphiti").strip().lower()
    return engine in {"graphiti", "zep", "1", "true", "yes"}


def graphiti_combine() -> bool:
    """Dual-write / federated search across FalkorDB and Neo4j."""
    return os.getenv("GRAPHITI_COMBINE", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "both",
    }


def normalize_graph_tool(tool: str | None) -> GraphTool:
    key = (tool or "falkordb").strip().lower()
    if key in {"neo4j", "neo"}:
        return "neo4j"
    return "falkordb"


def _gemini_api_key() -> str:
    key = (os.getenv("GOOGLE_API_KEY") or os.getenv("GEMINI_API_KEY") or "").strip()
    if key.startswith("sk-AQ.") or key.startswith("sk-AIza"):
        key = key[3:]
    if not key:
        raise ValueError(
            "Missing Gemini API key. Set GEMINI_API_KEY or GOOGLE_API_KEY in .env"
        )
    os.environ["GOOGLE_API_KEY"] = key
    return key


def _resolve_provider(provider: str | None) -> str:
    chosen = (
        provider
        or os.getenv("LLM_PROVIDER")
        or os.getenv("LLM_BACKEND")
        or "ollama"
    ).strip().lower()
    if chosen in {"google", "gemini"}:
        return "gemini"
    if chosen in {"ollama", "local", "llama", "llama3"}:
        return "ollama"
    raise ValueError(f"Unsupported LLM provider={chosen!r}. Use 'ollama' or 'gemini'.")


def _build_llm_stack(provider: str, model_name: str | None = None):
    """Return (llm_client, embedder, cross_encoder) for Graphiti."""
    from graphiti_core.cross_encoder.openai_reranker_client import OpenAIRerankerClient
    from graphiti_core.llm_client.config import LLMConfig
    from openai import AsyncOpenAI

    if provider == "gemini":
        from graphiti_core.embedder.gemini import GeminiEmbedder, GeminiEmbedderConfig
        from graphiti_core.llm_client.gemini_client import GeminiClient

        api_key = _gemini_api_key()
        model = model_name or DEFAULT_GEMINI_MODEL
        llm_config = LLMConfig(
            api_key=api_key,
            model=model,
            small_model=model,
        )
        llm_client = GeminiClient(config=llm_config)
        embedder = GeminiEmbedder(
            config=GeminiEmbedderConfig(
                api_key=api_key,
                embedding_model=DEFAULT_GEMINI_EMBED,
            )
        )
        # Reranker needs an OpenAI-compatible client; use Gemini's OpenAI bridge
        rerank_client = AsyncOpenAI(
            api_key=api_key,
            base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
        )
        cross_encoder = OpenAIRerankerClient(config=llm_config, client=rerank_client)
        return llm_client, embedder, cross_encoder

    # Ollama via OpenAI-compatible /v1
    from graphiti_core.embedder.openai import OpenAIEmbedder, OpenAIEmbedderConfig
    from graphiti_core.llm_client.openai_generic_client import OpenAIGenericClient

    model = model_name or DEFAULT_OLLAMA_MODEL
    base_url = f"{DEFAULT_OLLAMA_HOST}/v1"
    llm_config = LLMConfig(
        api_key="ollama",
        model=model,
        small_model=model,
        base_url=base_url,
    )
    llm_client = OpenAIGenericClient(config=llm_config)
    embedder = OpenAIEmbedder(
        config=OpenAIEmbedderConfig(
            api_key="ollama",
            embedding_model=DEFAULT_EMBED_MODEL,
            embedding_dim=DEFAULT_EMBED_DIM,
            base_url=base_url,
        )
    )
    rerank_client = AsyncOpenAI(api_key="ollama", base_url=base_url)
    cross_encoder = OpenAIRerankerClient(config=llm_config, client=rerank_client)
    return llm_client, embedder, cross_encoder


def _make_driver(tool: GraphTool, graph_name: str):
    if tool == "neo4j":
        from graphiti_core.driver.neo4j_driver import Neo4jDriver

        return Neo4jDriver(
            uri=NEO4J_URI,
            user=NEO4J_USER,
            password=NEO4J_PASSWORD,
        )

    from graphiti_core.driver.falkordb_driver import FalkorDriver

    return FalkorDriver(
        host=FALKORDB_HOST,
        port=FALKORDB_PORT,
        database=graph_name,
    )


async def get_graphiti(
    tool: GraphTool,
    graph_name: str,
    *,
    provider: str | None = None,
    model_name: str | None = None,
):
    """Create or reuse a Graphiti client for the given backend + KB graph."""
    from graphiti_core import Graphiti

    prov = _resolve_provider(provider)
    key = (tool, graph_name, prov)
    client = _clients.get(key)
    if client is None:
        llm_client, embedder, cross_encoder = _build_llm_stack(prov, model_name)
        driver = _make_driver(tool, graph_name)
        client = Graphiti(
            graph_driver=driver,
            llm_client=llm_client,
            embedder=embedder,
            cross_encoder=cross_encoder,
        )
        _clients[key] = client

    if key not in _indices_ready:
        await client.build_indices_and_constraints()
        _indices_ready.add(key)
        logger.info(
            "Graphiti indices ready tool=%s graph=%s provider=%s",
            tool,
            graph_name,
            prov,
        )
    return client


def _target_tools(tool: GraphTool) -> list[GraphTool]:
    if graphiti_combine():
        return ["falkordb", "neo4j"]
    return [tool]


def _run(coro):
    """Run async Graphiti work from sync FastAPI routes (threadpool-safe)."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)

    # Already inside a loop — isolate in a fresh thread + loop
    import concurrent.futures

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result()


async def _index_paths_async(
    text_paths: list[str],
    tool: GraphTool,
    graph_name: str,
    *,
    provider: str | None = None,
    model_name: str | None = None,
    source_description: str = "PDF upload",
) -> dict[str, Any]:
    from graphiti_core.nodes import EpisodeType

    targets = _target_tools(tool)
    indexed: list[str] = []
    episode_count = 0

    for backend in targets:
        graphiti = await get_graphiti(
            backend, graph_name, provider=provider, model_name=model_name
        )
        for path in text_paths:
            with open(path, encoding="utf-8", errors="ignore") as f:
                body = f.read().strip()
            if not body:
                continue
            name = os.path.basename(path)
            # Cap episode size — Graphiti LLM extraction struggles on huge blobs
            max_chars = int(os.getenv("GRAPHITI_EPISODE_MAX_CHARS", "12000"))
            chunks = [
                body[i : i + max_chars] for i in range(0, len(body), max_chars)
            ] or [body]
            for idx, piece in enumerate(chunks):
                ep_name = name if len(chunks) == 1 else f"{name}#{idx + 1}"
                await graphiti.add_episode(
                    name=ep_name,
                    episode_body=piece,
                    source_description=source_description,
                    reference_time=datetime.now(timezone.utc),
                    source=EpisodeType.text,
                    group_id=graph_name,
                )
                episode_count += 1
        indexed.append(backend)

    return {
        "tool": tool,
        "backends": indexed,
        "graph": graph_name,
        "episodes": episode_count,
        "combined": graphiti_combine(),
    }


def index_document_with_graphiti(
    text_paths: str | list[str],
    graph_name: str,
    tool: str = "falkordb",
    *,
    provider: str | None = None,
    model_name: str | None = None,
) -> dict[str, Any]:
    """Index chunk text files as Graphiti episodes into Falkor and/or Neo4j."""
    paths = [text_paths] if isinstance(text_paths, str) else list(text_paths)
    if not paths:
        raise ValueError("No text chunks to index")
    backend = normalize_graph_tool(tool)
    print(
        f"Graphiti indexing {len(paths)} chunk(s) → "
        f"{'+'.join(_target_tools(backend))} graph='{graph_name}'…"
    )
    return _run(
        _index_paths_async(
            paths,
            backend,
            graph_name,
            provider=provider,
            model_name=model_name,
        )
    )


async def _search_facts_async(
    question: str,
    tool: GraphTool,
    graph_name: str,
    *,
    provider: str | None = None,
    model_name: str | None = None,
    num_results: int = 12,
) -> list[str]:
    facts: list[str] = []
    seen: set[str] = set()
    for backend in _target_tools(tool):
        graphiti = await get_graphiti(
            backend, graph_name, provider=provider, model_name=model_name
        )
        edges = await graphiti.search(
            query=question,
            group_ids=[graph_name],
            num_results=num_results,
        )
        for edge in edges:
            fact = (getattr(edge, "fact", None) or "").strip()
            if fact and fact not in seen:
                seen.add(fact)
                facts.append(fact)
    return facts


async def _answer_async(
    question: str,
    tool: GraphTool,
    graph_name: str,
    *,
    provider: str | None = None,
    model_name: str | None = None,
) -> dict[str, Any]:
    from graphiti_core.prompts.models import Message

    facts = await _search_facts_async(
        question,
        tool,
        graph_name,
        provider=provider,
        model_name=model_name,
    )
    graphiti = await get_graphiti(
        tool, graph_name, provider=provider, model_name=model_name
    )

    if not facts:
        context = (
            "No relevant facts were found in the knowledge graph yet. "
            "Say you don't have enough indexed context and suggest uploading documents."
        )
    else:
        context = "\n".join(f"- {f}" for f in facts[:20])

    prompt = (
        "You are a knowledge-graph assistant. Answer using ONLY the facts below. "
        "If the facts are insufficient, say what is missing. Be concise.\n\n"
        f"Facts from the graph ({'+'.join(_target_tools(tool))}):\n{context}\n\n"
        f"Question: {question}"
    )
    result = await graphiti.llm_client.generate_response(
        [Message(role="user", content=prompt)],
        response_model=None,
        group_id=graph_name,
    )

    answer = ""
    if isinstance(result, dict):
        answer = str(
            result.get("content")
            or result.get("answer")
            or result.get("response")
            or ""
        ).strip()
        if not answer:
            # Some clients return free-form key/value — flatten short strings
            parts = [str(v) for v in result.values() if isinstance(v, str) and v.strip()]
            answer = "\n".join(parts).strip()
    else:
        answer = str(result).strip()

    return {
        "response": answer or "(empty response from Graphiti)",
        "facts": facts[:20],
        "fact_count": len(facts),
        "tool": tool,
        "backends": _target_tools(tool),
        "graph": graph_name,
        "engine": "graphiti",
        "combined": graphiti_combine(),
    }


def chat_with_graphiti(
    question: str,
    graph_name: str,
    tool: str = "falkordb",
    *,
    provider: str | None = None,
    model_name: str | None = None,
) -> dict[str, Any]:
    """Hybrid search + LLM answer grounded in Graphiti facts."""
    backend = normalize_graph_tool(tool)
    return _run(
        _answer_async(
            question,
            backend,
            graph_name,
            provider=provider,
            model_name=model_name,
        )
    )


async def close_graphiti_clients() -> None:
    for client in list(_clients.values()):
        try:
            await client.close()
        except Exception:
            pass
    _clients.clear()
    _indices_ready.clear()
