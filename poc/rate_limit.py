"""Best-effort in-memory sliding-window rate limiting and concurrency guards.

Serverless limitation:
  - On Vercel Hobby (no shared Redis/KV), counters are scoped to a SINGLE warm
    container instance. Cold starts or horizontal scaling reset/split counters.
  - This protects warm instances against tight-loop abuse and accidental bursts,
    but does NOT provide globally strict cross-instance quota guarantees.
"""

import math
import os
import threading
import time
from collections import deque
from contextlib import contextmanager
from typing import Deque, Dict, Iterator, Optional

_MAX_TRACKED_KEYS = 10_000


class RateLimitExceededError(Exception):
    """Raised when a per-IP, per-workspace, or concurrency guard is triggered."""

    def __init__(self, message: str, *, retry_after_seconds: int = 10, code: str = "RATE_LIMIT_EXCEEDED") -> None:
        super().__init__(message)
        self.message = message
        self.retry_after_seconds = max(1, int(retry_after_seconds))
        self.code = code


def _env_int(name: str, default: int, minimum: int = 1) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        return default


def is_rate_limiting_enabled() -> bool:
    raw = os.getenv("RATE_LIMIT_ENABLED", "true").strip().lower()
    return raw not in ("0", "false", "no", "off")


class SlidingWindowLimiter:
    """Thread-safe bounded in-memory sliding-window limiter."""

    def __init__(self, max_keys: int = _MAX_TRACKED_KEYS) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[str, Deque[float]] = {}
        self._max_keys = max_keys

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()

    def _evict_if_needed(self, now: float) -> None:
        if len(self._buckets) < self._max_keys:
            return
        # Drop stale buckets older than 24h first, then oldest inserted keys.
        cutoff = now - 86_400.0
        stale = [k for k, dq in self._buckets.items() if not dq or dq[-1] < cutoff]
        for k in stale:
            self._buckets.pop(k, None)
        while len(self._buckets) >= self._max_keys:
            first_key = next(iter(self._buckets))
            self._buckets.pop(first_key, None)

    def check_and_record(
        self,
        key: str,
        *,
        limit: int,
        window_seconds: float,
        label: str,
        now: Optional[float] = None,
    ) -> None:
        if limit <= 0:
            return
        ts = time.monotonic() if now is None else now
        cutoff = ts - window_seconds
        with self._lock:
            dq = self._buckets.get(key)
            if dq is None:
                self._evict_if_needed(ts)
                dq = deque()
                self._buckets[key] = dq

            while dq and dq[0] <= cutoff:
                dq.popleft()

            if len(dq) >= limit:
                retry_after = max(1, math.ceil((dq[0] + window_seconds) - ts))
                raise RateLimitExceededError(
                    f"Rate limit exceeded for {label}. Please retry in {retry_after} seconds.",
                    retry_after_seconds=retry_after,
                )

            dq.append(ts)


class ConcurrencyGuard:
    """Non-blocking bounded semaphore preventing runaway parallel heavy work."""

    def __init__(self, max_concurrent: int) -> None:
        self._lock = threading.Lock()
        self._active = 0
        self._max_concurrent = max(1, max_concurrent)

    def set_limit(self, max_concurrent: int) -> None:
        with self._lock:
            self._max_concurrent = max(1, max_concurrent)

    @contextmanager
    def acquire(self, label: str) -> Iterator[None]:
        with self._lock:
            if self._active >= self._max_concurrent:
                raise RateLimitExceededError(
                    f"Server is busy handling {label} requests. Please retry shortly.",
                    retry_after_seconds=5,
                    code="CONCURRENCY_LIMIT_EXCEEDED",
                )
            self._active += 1
        try:
            yield
        finally:
            with self._lock:
                self._active = max(0, self._active - 1)


limiter = SlidingWindowLimiter()
_ingest_concurrency = ConcurrencyGuard(max_concurrent=2)
_chat_concurrency = ConcurrencyGuard(max_concurrent=3)


def reset_rate_limiters() -> None:
    """Reset in-memory counters (useful in automated tests / simulated cold starts)."""
    limiter.reset()


def extract_client_ip(headers: Dict[str, str], client_host: Optional[str]) -> str:
    """Return client IP (first X-Forwarded-For hop when behind Vercel proxy)."""
    fwd = headers.get("x-forwarded-for") or headers.get("X-Forwarded-For")
    if fwd:
        first = fwd.split(",", 1)[0].strip()
        if first:
            return first[:64]
    real_ip = headers.get("x-real-ip") or headers.get("X-Real-IP")
    if real_ip and real_ip.strip():
        return real_ip.strip()[:64]
    return (client_host or "unknown")[:64]


def check_endpoint_rate_limit(
    endpoint: str,
    *,
    client_ip: str,
    workspace_id: Optional[str] = None,
) -> None:
    """Apply configured best-effort per-IP and per-workspace sliding-window limits."""
    if not is_rate_limiting_enabled():
        return

    if endpoint == "/api/workspace/token":
        ip_lim = _env_int("RATE_LIMIT_TOKEN_PER_MIN", 20)
        limiter.check_and_record(f"tok:ip:{client_ip}", limit=ip_lim, window_seconds=60.0, label="session creation")
        return

    if endpoint == "/api/ingest":
        ip_lim = _env_int("RATE_LIMIT_INGEST_PER_MIN", 10)
        limiter.check_and_record(f"ing:ip:{client_ip}", limit=ip_lim, window_seconds=60.0, label="document upload")
        if workspace_id:
            limiter.check_and_record(f"ing:ws:{workspace_id}", limit=ip_lim, window_seconds=60.0, label="document upload")
        return

    if endpoint == "/api/chat":
        ip_min = _env_int("RATE_LIMIT_CHAT_PER_MIN", 10)
        ip_day = _env_int("RATE_LIMIT_CHAT_PER_DAY", 60)
        limiter.check_and_record(f"chat:ip:m:{client_ip}", limit=ip_min, window_seconds=60.0, label="chat generation")
        limiter.check_and_record(f"chat:ip:d:{client_ip}", limit=ip_day, window_seconds=86_400.0, label="daily chat quota")
        if workspace_id:
            limiter.check_and_record(f"chat:ws:m:{workspace_id}", limit=ip_min, window_seconds=60.0, label="chat generation")
        return

    if endpoint == "/api/retrieve":
        ip_lim = _env_int("RATE_LIMIT_RETRIEVE_PER_MIN", 30)
        limiter.check_and_record(f"ret:ip:{client_ip}", limit=ip_lim, window_seconds=60.0, label="retrieval")
        if workspace_id:
            limiter.check_and_record(f"ret:ws:{workspace_id}", limit=ip_lim, window_seconds=60.0, label="retrieval")
        return

    if endpoint == "/api/embed":
        ip_lim = _env_int("RATE_LIMIT_EMBED_PER_MIN", 15)
        limiter.check_and_record(f"emb:ip:{client_ip}", limit=ip_lim, window_seconds=60.0, label="embedding")
        if workspace_id:
            limiter.check_and_record(f"emb:ws:{workspace_id}", limit=ip_lim, window_seconds=60.0, label="embedding")


@contextmanager
def ingest_concurrency_slot() -> Iterator[None]:
    _ingest_concurrency.set_limit(_env_int("MAX_CONCURRENT_INGEST", 2))
    with _ingest_concurrency.acquire("document upload"):
        yield


@contextmanager
def chat_concurrency_slot() -> Iterator[None]:
    _chat_concurrency.set_limit(_env_int("MAX_CONCURRENT_CHAT", 3))
    with _chat_concurrency.acquire("chat generation"):
        yield
