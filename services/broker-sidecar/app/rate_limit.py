from __future__ import annotations

import os
import threading
import time
from typing import Dict

from app.errors import BrokerError


class TokenBucket:
    def __init__(self, capacity: float, refill_per_sec: float):
        self.capacity = capacity
        self.refill_per_sec = refill_per_sec
        self.tokens = capacity
        self.updated = time.monotonic()
        self.lock = threading.Lock()

    def acquire(self, max_wait_s: float) -> None:
        deadline = time.monotonic() + max_wait_s
        while True:
            with self.lock:
                now = time.monotonic()
                self.tokens = min(self.capacity, self.tokens + (now - self.updated) * self.refill_per_sec)
                self.updated = now
                if self.tokens >= 1:
                    self.tokens -= 1
                    return
                wait = (1 - self.tokens) / self.refill_per_sec
            if time.monotonic() + wait > deadline:
                raise BrokerError("RATE_LIMITED", "Broker rate limit; retry later")
            time.sleep(wait)


class RateLimiter:
    """One bucket per API key, shared by every connection and caller using that key."""

    def __init__(self):
        self.capacity = float(os.getenv("SIDECAR_RATE_CAPACITY", "2"))
        self.refill = float(os.getenv("SIDECAR_RATE_PER_SEC", "1"))
        self.max_wait = float(os.getenv("SIDECAR_RATE_MAX_WAIT_S", "5"))
        self._buckets: Dict[str, TokenBucket] = {}
        self._lock = threading.Lock()

    def acquire(self, key: str) -> None:
        with self._lock:
            bucket = self._buckets.setdefault(key, TokenBucket(self.capacity, self.refill))
        bucket.acquire(self.max_wait)


rate_limiter = RateLimiter()
