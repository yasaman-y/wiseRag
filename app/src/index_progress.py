"""In-memory Graphiti / upload indexing progress for the UI."""
from __future__ import annotations

import logging
import re
import threading
import time
from collections import deque
from typing import Any

_lock = threading.Lock()
# graph_name -> progress payload
_jobs: dict[str, dict[str, Any]] = {}
# Graphs whose indexing should stop after the current chunk
_cancel_flags: set[str] = set()
# Live asyncio.Task running Graphiti index for a graph (main event loop)
_active_tasks: dict[str, Any] = {}
_MAX_LOGS = 40


class IndexingCancelled(Exception):
    """Raised when the user stops an upload/index job."""


def set_active_index_task(graph_name: str, task: Any | None) -> None:
    """Register/clear the asyncio Task that owns Graphiti indexing for a graph."""
    with _lock:
        if task is None:
            _active_tasks.pop(graph_name, None)
        else:
            _active_tasks[graph_name] = task


def get_active_index_task(graph_name: str) -> Any | None:
    with _lock:
        return _active_tasks.get(graph_name)


async def await_cancellable(
    graph_name: str,
    coro,
    *,
    label: str = "work",
):
    """Await a coroutine/task; Stop cancels it within ~250ms (thread work may orphan)."""
    import asyncio

    task = coro if isinstance(coro, asyncio.Task) else asyncio.ensure_future(coro)
    set_active_index_task(graph_name, task)
    try:
        while True:
            done, _ = await asyncio.wait({task}, timeout=0.25)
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
                    message=f"Stopping ({label})…",
                    log=f"Stop requested during {label} — aborting…",
                )
                task.cancel()
                try:
                    await asyncio.wait({task}, timeout=0.5)
                except Exception:
                    pass
                raise IndexingCancelled(
                    f"Indexing cancelled for graph '{graph_name}'"
                )
    except asyncio.CancelledError:
        if not task.done():
            task.cancel()
        raise IndexingCancelled(
            f"Indexing cancelled for graph '{graph_name}'"
        ) from None
    finally:
        with _lock:
            if _active_tasks.get(graph_name) is task:
                _active_tasks.pop(graph_name, None)


def request_cancel(graph_name: str) -> dict[str, Any]:
    """Stop upload/index now: set flag + cancel the live asyncio Task."""
    task = None
    with _lock:
        _cancel_flags.add(graph_name)
        job = _jobs.get(graph_name)
        task = _active_tasks.get(graph_name)
        if job:
            job["status"] = "cancelling"
            job["message"] = "Stopping now…"
            job["logs"].append("Stop requested — cancelling active task…")
            job["updated_at"] = time.time()
            was_running = True
            message = job["message"]
        else:
            was_running = False
            message = "No active indexing job (cancel flag set)"

    cancelled_task = False
    if task is not None and hasattr(task, "done") and not task.done():
        task.cancel()
        cancelled_task = True
        print(f"Cancelled live upload/index task for graph={graph_name!r}")

    return {
        "graph": graph_name,
        "cancelled": True,
        "was_running": was_running or cancelled_task,
        "task_cancelled": cancelled_task,
        "message": message,
    }


def is_cancelled(graph_name: str) -> bool:
    with _lock:
        return graph_name in _cancel_flags


def clear_cancel(graph_name: str) -> None:
    with _lock:
        _cancel_flags.discard(graph_name)


def raise_if_cancelled(graph_name: str) -> None:
    if is_cancelled(graph_name):
        raise IndexingCancelled(f"Indexing cancelled for graph '{graph_name}'")


def _humanize(line: str) -> str:
    """Turn noisy Graphiti internals into calm user-facing status lines."""
    s = (line or "").strip()
    if not s:
        return ""
    low = s.lower()
    if "source entity not found" in low or "target entity not found" in low:
        rel = s.rsplit(":", 1)[-1].strip() or "relation"
        return f"Skipping incomplete relation ({rel}) — still indexing…"
    if "llm returned summary for unknown entity" in low:
        name = s.rsplit(":", 1)[-1].strip()
        return f"Linking entity: {name}" if name else "Linking entities…"
    if "invalid ids" in low or "skipping invalid llm dedupe" in low:
        return "Merging duplicate entities…"
    if "graphiti indexing" in low:
        return s
    # Drop extremely noisy empty relation lines
    if re.search(r"edge relation:\s*$", s):
        return "Skipping incomplete relation — still indexing…"
    return s[:220]


def start_job(graph_name: str, *, total_chunks: int, filename: str = "") -> None:
    with _lock:
        already_cancelled = graph_name in _cancel_flags
        # Keep prior percent floor so the bar does not jump backwards when
        # Graphiti starts after extract/chunk (UI may already be at ~40–50).
        prev = _jobs.get(graph_name) or {}
        floor = int(prev.get("percent") or 40)
        floor = max(35, min(55, floor))
        _jobs[graph_name] = {
            "graph": graph_name,
            "filename": filename,
            "phase": "indexing",
            "status": "cancelling" if already_cancelled else "running",
            "done": 0,
            "total": max(1, int(total_chunks)),
            "percent": floor,
            "message": (
                "Stopping indexing…"
                if already_cancelled
                else f"Starting Graphiti indexing ({total_chunks} episodes)…"
            ),
            "logs": deque(maxlen=_MAX_LOGS),
            "updated_at": time.time(),
        }
        _jobs[graph_name]["logs"].append(_jobs[graph_name]["message"])


def cancel_job(graph_name: str, *, message: str = "Indexing stopped by user") -> None:
    with _lock:
        _cancel_flags.discard(graph_name)
        job = _jobs.get(graph_name)
        if not job:
            return
        job["status"] = "cancelled"
        job["phase"] = "cancelled"
        job["message"] = message
        job["logs"].append(message)
        job["updated_at"] = time.time()


def update_job(
    graph_name: str,
    *,
    done: int | None = None,
    total: int | None = None,
    message: str | None = None,
    log: str | None = None,
    status: str | None = None,
    phase: str | None = None,
    filename: str | None = None,
) -> None:
    with _lock:
        job = _jobs.get(graph_name)
        if not job:
            job = {
                "graph": graph_name,
                "filename": filename or "",
                "phase": "indexing",
                "status": "running",
                "done": 0,
                "total": 1,
                "percent": 35,
                "message": "Indexing…",
                "logs": deque(maxlen=_MAX_LOGS),
                "updated_at": time.time(),
            }
            _jobs[graph_name] = job

        if filename:
            job["filename"] = filename
        if total is not None:
            job["total"] = max(1, int(total))
        if done is not None:
            job["done"] = max(0, int(done))
        if phase:
            job["phase"] = phase
        if status:
            job["status"] = status

        # Map episode progress into the UI's indexing band (35–95).
        # Never move the bar backwards (soft UI creep / job restarts).
        frac = min(1.0, float(job["done"]) / float(job["total"]))
        mapped = int(35 + frac * 60)
        prev = int(job.get("percent") or 0)
        job["percent"] = max(prev, mapped)

        if message:
            job["message"] = _humanize(message) or message
        if log:
            nice = _humanize(log)
            if nice:
                job["logs"].append(nice)
                # Keep message fresh so UI doesn't look frozen
                job["message"] = nice
        job["updated_at"] = time.time()


def finish_job(graph_name: str, *, message: str = "Indexing complete") -> None:
    with _lock:
        job = _jobs.get(graph_name)
        if not job:
            return
        job["done"] = job["total"]
        job["percent"] = 100
        job["phase"] = "done"
        job["status"] = "done"
        job["message"] = message
        job["logs"].append(message)
        job["updated_at"] = time.time()


def fail_job(graph_name: str, *, message: str) -> None:
    with _lock:
        job = _jobs.get(graph_name)
        if not job:
            return
        job["status"] = "error"
        job["phase"] = "indexing"
        job["message"] = message
        job["logs"].append(message)
        job["updated_at"] = time.time()


def get_job(graph_name: str) -> dict[str, Any] | None:
    with _lock:
        job = _jobs.get(graph_name)
        if not job:
            return None
        logs = list(job.get("logs") or [])
        return {
            "graph": job["graph"],
            "filename": job.get("filename") or "",
            "phase": job.get("phase") or "indexing",
            "status": job.get("status") or "running",
            "done": int(job.get("done") or 0),
            "total": int(job.get("total") or 1),
            "percent": int(job.get("percent") or 0),
            "message": job.get("message") or "",
            "logs": logs[-12:],
            "updated_at": job.get("updated_at"),
        }


class GraphitiProgressLogHandler(logging.Handler):
    """Capture Graphiti logger output into the active graph job."""

    def __init__(self, graph_name: str):
        super().__init__(level=logging.INFO)
        self.graph_name = graph_name

    def emit(self, record: logging.LogRecord) -> None:
        try:
            msg = record.getMessage()
        except Exception:
            return
        if not msg:
            return
        # Only forward useful / noisy-but-alive lines
        low = msg.lower()
        if any(
            k in low
            for k in (
                "entity not found",
                "unknown entity",
                "invalid id",
                "dedupe",
                "episode",
                "extract",
                "edge relation",
            )
        ):
            update_job(self.graph_name, log=msg)


class _StdoutProgressTee:
    """Capture print()-style Graphiti warnings while still writing to the real stdout."""

    def __init__(self, graph_name: str, real):
        self.graph_name = graph_name
        self.real = real
        self._buf = ""

    def write(self, s: str) -> int:
        if not isinstance(s, str):
            s = str(s)
        self.real.write(s)
        self._buf += s
        while "\n" in self._buf:
            line, self._buf = self._buf.split("\n", 1)
            line = line.strip()
            if not line:
                continue
            low = line.lower()
            if any(
                k in low
                for k in (
                    "entity not found",
                    "unknown entity",
                    "invalid id",
                    "dedupe",
                    "edge relation",
                    "graphiti indexing",
                    "skipping invalid",
                )
            ):
                update_job(self.graph_name, log=line)
        return len(s)

    def flush(self) -> None:
        self.real.flush()

    def isatty(self) -> bool:
        return bool(getattr(self.real, "isatty", lambda: False)())
