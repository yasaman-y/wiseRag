"""Graphiti knowledge layer over FalkorDB and Neo4j.

One API for index + hybrid search + grounded answers. Backend is selected by
`tool` (falkordb | neo4j). Set GRAPHITI_COMBINE=1 to dual-write and search both.
"""
from __future__ import annotations

import falkordb_compat  # noqa: F401 — redis-py 8.x + FalkorDB async Is_Cluster fix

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
# text-embedding-004 was shut down Jan 2026 — use gemini-embedding-001
DEFAULT_GEMINI_EMBED = os.getenv("GEMINI_EMBED_MODEL", "gemini-embedding-001")
DEFAULT_GEMINI_EMBED_DIM = int(os.getenv("GEMINI_EMBED_DIM", "768"))

# Cache Graphiti clients per (tool, graph, provider, loop id)
# Must not reuse a client after its asyncio loop was closed (asyncio.run ends).
_clients: dict[tuple[str, str, str, int], Any] = {}
_indices_ready: set[tuple[str, str, str, int]] = set()


def _loop_cache_key(tool: str, graph_name: str, provider: str) -> tuple[str, str, str, int]:
    try:
        loop = asyncio.get_running_loop()
        loop_id = id(loop)
    except RuntimeError:
        loop_id = 0
    return (tool, graph_name, provider, loop_id)


def drop_graphiti_clients(graph_name: str | None = None) -> None:
    """Drop cached Graphiti clients (all, or those for one KB graph)."""
    if not graph_name:
        _clients.clear()
        _indices_ready.clear()
        return
    for key in list(_clients.keys()):
        if key[1] == graph_name:
            _clients.pop(key, None)
            _indices_ready.discard(key)


def _prune_closed_loop_clients() -> None:
    """Drop any cached clients whose event loop is closed."""
    dead = []
    for key, client in list(_clients.items()):
        loop_id = key[3]
        # We can't look up the loop by id reliably; drop clients not from
        # the currently running loop when we are inside a loop.
        try:
            current = id(asyncio.get_running_loop())
        except RuntimeError:
            # No running loop — all cached async clients are unsafe
            dead.append(key)
            continue
        if loop_id != current:
            dead.append(key)
    for key in dead:
        _clients.pop(key, None)
        _indices_ready.discard(key)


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
                embedding_dim=DEFAULT_GEMINI_EMBED_DIM,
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

    _prune_closed_loop_clients()
    prov = _resolve_provider(provider)
    key = _loop_cache_key(tool, graph_name, prov)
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
    """Run async Graphiti work from sync FastAPI routes (threadpool-safe).

    Always uses a fresh event loop. Cached Graphiti clients are keyed by loop
    id so a closed loop cannot poison the next upload after cancel/retry.
    """
    _prune_closed_loop_clients()
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro)

    # Already inside a loop — isolate in a fresh thread + loop
    import concurrent.futures

    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(asyncio.run, coro).result()


def rollback_cancelled_document(
    graph_name: str,
    filename: str,
    *,
    tool: GraphTool = "falkordb",
    episode_names: list[str] | None = None,
) -> dict[str, Any]:
    """Remove only this upload's Graphiti episodes (+ orphans); keep other docs."""
    from functions import (
        clear_local_document_files,
        delete_falkor_document_episodes,
        delete_neo4j_document_episodes,
    )

    results: dict[str, Any] = {"filename": filename, "graph": graph_name}
    for backend in _target_tools(tool):
        if backend == "falkordb":
            results["falkordb"] = delete_falkor_document_episodes(
                graph_name, filename, episode_names=episode_names
            )
        elif backend == "neo4j":
            results["neo4j"] = delete_neo4j_document_episodes(
                graph_name, filename, episode_names=episode_names
            )
    results["local_files"] = clear_local_document_files(graph_name, filename)
    return results


def _graphiti_concurrency() -> int:
    try:
        n = int(os.getenv("GRAPHITI_CONCURRENCY", "3"))
    except ValueError:
        n = 3
    return max(1, min(8, n))


def _graphiti_max_chars() -> int:
    try:
        n = int(os.getenv("GRAPHITI_EPISODE_MAX_CHARS", "16000"))
    except ValueError:
        n = 16000
    return max(2000, n)


def _pack_episodes_enabled() -> bool:
    return os.getenv("GRAPHITI_PACK_EPISODES", "1").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def _pack_episodes(
    planned: list[tuple[str, str]],
    max_chars: int,
) -> list[tuple[str, str]]:
    """Merge small consecutive chunks into fewer, fuller Graphiti episodes."""
    if not _pack_episodes_enabled() or len(planned) <= 1:
        return planned

    packed: list[tuple[str, str]] = []
    buf_parts: list[str] = []
    buf_len = 0
    buf_first = ""

    def flush() -> None:
        nonlocal buf_parts, buf_len, buf_first
        if not buf_parts:
            return
        body = "\n\n".join(buf_parts)
        if len(buf_parts) == 1:
            name = buf_first
        else:
            stem = buf_first.rsplit(".", 1)[0]
            name = f"{stem}__pack_{len(packed):03d}.txt"
        packed.append((name, body))
        buf_parts = []
        buf_len = 0
        buf_first = ""

    for name, body in planned:
        text = (body or "").strip()
        if not text:
            continue
        if len(text) >= int(max_chars * 0.85):
            flush()
            packed.append((name, text))
            continue
        extra = len(text) + (2 if buf_parts else 0)
        if buf_parts and buf_len + extra > max_chars:
            flush()
        if not buf_parts:
            buf_first = name
        buf_parts.append(text)
        buf_len += extra

    flush()
    return packed or planned


async def _add_episode_cancellable(graphiti, graph_name: str, **kwargs) -> Any:
    """Run add_episode but abort quickly when the user hits Stop."""
    from index_progress import (
        IndexingCancelled,
        is_cancelled,
        raise_if_cancelled,
        update_job,
    )

    raise_if_cancelled(graph_name)
    task = asyncio.create_task(graphiti.add_episode(**kwargs))
    try:
        while True:
            done, _ = await asyncio.wait({task}, timeout=0.2)
            if task in done:
                if task.cancelled():
                    raise IndexingCancelled(
                        f"Indexing cancelled for graph '{graph_name}'"
                    )
                exc = task.exception()
                if exc is not None:
                    raise exc
                return task.result()
            if is_cancelled(graph_name):
                update_job(
                    graph_name,
                    message="Stopping current chunk…",
                    log="Stop requested — cancelling in-flight Graphiti chunk…",
                )
                task.cancel()
                try:
                    await asyncio.wait_for(task, timeout=2.0)
                except (asyncio.CancelledError, asyncio.TimeoutError):
                    pass
                except Exception as e:
                    print(f"add_episode cancel cleanup: {e}")
                if not task.done():
                    print(
                        f"add_episode still running after cancel for {graph_name!r} "
                        f"— abandoning task"
                    )
                raise IndexingCancelled(
                    f"Indexing cancelled for graph '{graph_name}'"
                )
    except asyncio.CancelledError:
        if not task.done():
            task.cancel()
            try:
                await asyncio.wait({task}, timeout=1.0)
            except Exception:
                pass
        raise IndexingCancelled(
            f"Indexing cancelled for graph '{graph_name}'"
        ) from None


async def _index_paths_async(
    text_paths: list[str],
    tool: GraphTool,
    graph_name: str,
    *,
    provider: str | None = None,
    model_name: str | None = None,
    source_description: str = "PDF upload",
    filename: str = "",
) -> dict[str, Any]:
    import logging
    import sys

    from graphiti_core.nodes import EpisodeType
    from index_progress import (
        GraphitiProgressLogHandler,
        IndexingCancelled,
        _StdoutProgressTee,
        cancel_job,
        finish_job,
        raise_if_cancelled,
        start_job,
        update_job,
    )

    targets = _target_tools(tool)
    indexed: list[str] = []
    episode_count = 0
    written_names: list[str] = []
    doc_label = filename or (
        os.path.basename(text_paths[0]) if text_paths else "document"
    )
    # Distinctive source so future cleanups can also match by this
    src_desc = (
        f"upload:{doc_label}"
        if not source_description.startswith("upload:")
        else source_description
    )

    # Build episodes, pack small chunks, then index with limited concurrency
    max_chars = _graphiti_max_chars()
    concurrency = _graphiti_concurrency()
    raw_planned: list[tuple[str, str]] = []
    for path in text_paths:
        with open(path, encoding="utf-8", errors="ignore") as f:
            body = f.read().strip()
        if not body:
            continue
        name = os.path.basename(path)
        pieces = [
            body[i : i + max_chars] for i in range(0, len(body), max_chars)
        ] or [body]
        for idx, piece in enumerate(pieces):
            ep_name = name if len(pieces) == 1 else f"{name}#{idx + 1}"
            raw_planned.append((ep_name, piece))

    planned = _pack_episodes(raw_planned, max_chars)
    if len(planned) < len(raw_planned):
        print(
            f"Packed {len(raw_planned)} text chunk(s) → {len(planned)} Graphiti "
            f"episode(s) (max_chars={max_chars})"
        )

    total = max(1, len(planned) * max(1, len(targets)))
    start_job(graph_name, total_chunks=total, filename=doc_label)
    update_job(
        graph_name,
        message=(
            f"Graphiti indexing {len(planned)} episode(s) "
            f"(concurrency={concurrency}) → {'+'.join(targets)}…"
        ),
        log=(
            f"Graphiti indexing {len(planned)} episode(s) "
            f"(from {len(raw_planned)} chunk(s), concurrency={concurrency}) → "
            f"{'+'.join(targets)}"
        ),
    )

    handler = GraphitiProgressLogHandler(graph_name)
    root_loggers = [
        logging.getLogger(),
        logging.getLogger("graphiti_core"),
        logging.getLogger("graphiti"),
    ]
    for lg in root_loggers:
        lg.addHandler(handler)

    real_stdout = sys.stdout
    sys.stdout = _StdoutProgressTee(graph_name, real_stdout)  # type: ignore[assignment]

    try:
        raise_if_cancelled(graph_name)
        progress_lock = asyncio.Lock()
        done_count = 0

        for backend in targets:
            raise_if_cancelled(graph_name)
            update_job(
                graph_name,
                log=f"Connecting Graphiti → {backend}…",
                message=f"Preparing {backend}…",
            )
            graphiti = await get_graphiti(
                backend, graph_name, provider=provider, model_name=model_name
            )
            sem = asyncio.Semaphore(concurrency)

            async def _run_episode(
                ep_name: str,
                piece: str,
                *,
                _graphiti=graphiti,
                _backend=backend,
            ) -> str:
                nonlocal done_count
                async with sem:
                    raise_if_cancelled(graph_name)
                    async with progress_lock:
                        update_job(
                            graph_name,
                            done=done_count,
                            total=total,
                            message=(
                                f"Indexing episode {done_count + 1}/{total}: "
                                f"{ep_name}"
                            ),
                            log=(
                                f"Indexing episode {done_count + 1}/{total} "
                                f"({_backend}): {ep_name}"
                            ),
                        )
                    await _add_episode_cancellable(
                        _graphiti,
                        graph_name,
                        name=ep_name,
                        episode_body=piece,
                        source_description=src_desc,
                        reference_time=datetime.now(timezone.utc),
                        source=EpisodeType.text,
                        group_id=graph_name,
                    )
                    async with progress_lock:
                        done_count += 1
                        update_job(
                            graph_name,
                            done=done_count,
                            total=total,
                            log=f"Finished episode {done_count}/{total}",
                        )
                    return ep_name

            tasks = [
                asyncio.create_task(_run_episode(ep_name, piece))
                for ep_name, piece in planned
            ]
            try:
                results = await asyncio.gather(*tasks, return_exceptions=True)
            except asyncio.CancelledError:
                for t in tasks:
                    if not t.done():
                        t.cancel()
                raise IndexingCancelled(
                    f"Indexing cancelled for graph '{graph_name}'"
                ) from None

            for item in results:
                if isinstance(item, IndexingCancelled) or isinstance(
                    item, asyncio.CancelledError
                ):
                    for t in tasks:
                        if not t.done():
                            t.cancel()
                    raise IndexingCancelled(
                        f"Indexing cancelled for graph '{graph_name}'"
                    ) from (
                        item if isinstance(item, BaseException) else None
                    )
                if isinstance(item, Exception):
                    for t in tasks:
                        if not t.done():
                            t.cancel()
                    update_job(
                        graph_name,
                        done=done_count,
                        total=total,
                        log=f"Episode error: {item}",
                    )
                    raise item
                episode_count += 1
                written_names.append(str(item))
            indexed.append(backend)
        finish_job(
            graph_name,
            message=f"Indexed {episode_count} episode(s) into {'+'.join(indexed)}",
        )
    except IndexingCancelled:
        update_job(
            graph_name,
            message="Removing this upload from the knowledge graph…",
            log="Rolling back cancelled document from graph (keeping older docs)…",
        )
        # Drop clients so a cancelled in-flight HTTP/driver does not poison the loop
        drop_graphiti_clients(graph_name)
        try:
            rollback = rollback_cancelled_document(
                graph_name,
                doc_label,
                tool=tool,
                episode_names=[n for n, _ in planned],
            )
            print(f"Rollback after cancel: {rollback}")
        except Exception as rb_err:
            print(f"Rollback after cancel failed: {rb_err}")
        cancel_job(
            graph_name,
            message=(
                f"Stopped — removed this upload from the graph "
                f"(kept earlier documents). Rolled back {episode_count} chunk(s)."
            ),
        )
        print(
            f"Graphiti indexing cancelled for graph='{graph_name}' "
            f"after {episode_count} chunk(s); document data rolled back"
        )
        raise
    except asyncio.CancelledError:
        # Client disconnected / request cancelled — same rollback as Stop
        update_job(
            graph_name,
            message="Removing this upload from the knowledge graph…",
            log="Request cancelled — rolling back this document…",
        )
        drop_graphiti_clients(graph_name)
        try:
            rollback_cancelled_document(
                graph_name,
                doc_label,
                tool=tool,
                episode_names=[n for n, _ in planned],
            )
        except Exception as rb_err:
            print(f"Rollback after disconnect failed: {rb_err}")
        cancel_job(
            graph_name,
            message="Stopped — removed this upload from the graph (kept earlier documents).",
        )
        raise IndexingCancelled(
            f"Indexing cancelled for graph '{graph_name}'"
        ) from None
    except Exception as e:
        from index_progress import fail_job

        # Stale Graphiti/Falkor clients bound to a previous asyncio.run() loop.
        # Let the caller clear clients and retry once before fail_job.
        if "Event loop is closed" in str(e):
            drop_graphiti_clients(graph_name)
            raise RuntimeError(
                "Event loop is closed — Graphiti client was tied to a finished "
                "request. Clients cleared; retry the upload."
            ) from e

        fail_job(graph_name, message=f"Indexing error: {e}")
        raise
    finally:
        sys.stdout = real_stdout
        for lg in root_loggers:
            lg.removeHandler(handler)

    return {
        "tool": tool,
        "backends": indexed,
        "graph": graph_name,
        "episodes": episode_count,
        "combined": graphiti_combine(),
    }


async def index_document_with_graphiti_async(
    text_paths: str | list[str],
    graph_name: str,
    tool: str = "falkordb",
    *,
    provider: str | None = None,
    model_name: str | None = None,
    filename: str = "",
) -> dict[str, Any]:
    """Async index — run on the FastAPI event loop (no nested asyncio.run)."""
    paths = [text_paths] if isinstance(text_paths, str) else list(text_paths)
    if not paths:
        raise ValueError("No text chunks to index")
    backend = normalize_graph_tool(tool)
    print(
        f"Graphiti indexing {len(paths)} chunk(s) → "
        f"{'+'.join(_target_tools(backend))} graph='{graph_name}'…"
    )
    try:
        return await _index_paths_async(
            paths,
            backend,
            graph_name,
            provider=provider,
            model_name=model_name,
            filename=filename,
        )
    except RuntimeError as e:
        if "Event loop is closed" not in str(e):
            raise
        drop_graphiti_clients(graph_name)
        print("Retrying Graphiti indexing after closed event loop…")
        try:
            return await _index_paths_async(
                paths,
                backend,
                graph_name,
                provider=provider,
                model_name=model_name,
                filename=filename,
            )
        except RuntimeError as retry_err:
            if "Event loop is closed" in str(retry_err):
                from index_progress import fail_job

                fail_job(
                    graph_name,
                    message=(
                        "Indexing interrupted (stale connection). "
                        "Upload the file again to retry."
                    ),
                )
            raise


def index_document_with_graphiti(
    text_paths: str | list[str],
    graph_name: str,
    tool: str = "falkordb",
    *,
    provider: str | None = None,
    model_name: str | None = None,
    filename: str = "",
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
    try:
        return _run(
            _index_paths_async(
                paths,
                backend,
                graph_name,
                provider=provider,
                model_name=model_name,
                filename=filename,
            )
        )
    except RuntimeError as e:
        # One automatic retry after clearing clients bound to a closed loop
        if "Event loop is closed" not in str(e):
            raise
        drop_graphiti_clients(graph_name)
        print("Retrying Graphiti indexing after closed event loop…")
        return _run(
            _index_paths_async(
                paths,
                backend,
                graph_name,
                provider=provider,
                model_name=model_name,
                filename=filename,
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

    # Search must use the same embedder as indexing (usually Ollama / LLM_PROVIDER).
    # Chat LLM selection (e.g. Gemini) only affects answer generation.
    index_provider = _resolve_provider(None)
    answer_provider = _resolve_provider(provider)

    facts = await _search_facts_async(
        question,
        tool,
        graph_name,
        provider=index_provider,
        model_name=None,
    )
    graphiti = await get_graphiti(
        tool,
        graph_name,
        provider=answer_provider,
        model_name=model_name,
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

    if not answer and not facts:
        answer = (
            "I don't have enough indexed context in this knowledge base yet. "
            "Upload and finish indexing documents, then ask again."
        )

    return {
        "response": answer or "(empty response from Graphiti)",
        "facts": facts[:20],
        "fact_count": len(facts),
        "tool": tool,
        "backends": _target_tools(tool),
        "graph": graph_name,
        "engine": "graphiti",
        "combined": graphiti_combine(),
        "search_provider": index_provider,
        "answer_provider": answer_provider,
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
