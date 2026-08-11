"""Compatibility shims for FalkorDB + redis-py + Graphiti.

redis-py 8.x stores async-only pool kwargs such as ``himport_registry``.
FalkorDB's ``Is_Cluster`` copies those kwargs into sync ``redis.Redis(**kwargs)``,
which raises TypeError. Filter unknown kwargs before the probe.
"""
from __future__ import annotations

import inspect
import logging

logger = logging.getLogger(__name__)


def apply_falkordb_redis_compat() -> None:
    """Patch FalkorDB async cluster detection for redis-py 8.x."""
    try:
        import redis as sync_redis
        import redis.asyncio as redis_async
        from falkordb.asyncio import cluster as falkor_async_cluster
        from falkordb.asyncio import falkordb as falkor_async_db
    except ImportError:
        return

    if getattr(falkor_async_cluster, "_wise_compat_patched", False):
        return

    allowed = set(inspect.signature(sync_redis.Redis.__init__).parameters)
    allowed.discard("self")

    def Is_Cluster(conn):  # noqa: N802 — match FalkorDB naming
        pool = conn.connection_pool
        kwargs = {
            k: v for k, v in pool.connection_kwargs.items() if k in allowed
        }
        # SSL is not always kept in connection_kwargs
        kwargs["ssl"] = pool.connection_class is redis_async.SSLConnection
        if pool.connection_class is redis_async.UnixDomainSocketConnection:
            path = pool.connection_kwargs.get("path")
            if path:
                kwargs["unix_socket_path"] = path
            kwargs.pop("path", None)

        info = sync_redis.Redis(**kwargs).info(section="server")
        return "redis_mode" in info and info["redis_mode"] == "cluster"

    falkor_async_cluster.Is_Cluster = Is_Cluster
    # FalkorDB binds Is_Cluster into the asyncio.falkordb module at import time
    falkor_async_db.Is_Cluster = Is_Cluster
    falkor_async_cluster._wise_compat_patched = True
    logger.info("Applied FalkorDB/redis-py Is_Cluster compatibility patch")


# Apply on import so Graphiti FalkorDriver works immediately
apply_falkordb_redis_compat()
