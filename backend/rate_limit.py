"""Bounded thread-safe in-memory sliding-window rate limiter."""

from __future__ import annotations

import math
import threading
import time
from collections import OrderedDict, deque


class SlidingWindowRateLimiter:
    """Thread-safe sliding-window rate limiter with bounded LRU key storage."""

    def __init__(
        self,
        max_requests: int,
        window_seconds: int,
        max_keys: int = 10_000,
    ) -> None:
        if max_requests < 1:
            raise ValueError("max_requests must be >= 1")
        if window_seconds < 1:
            raise ValueError("window_seconds must be >= 1")
        if max_keys < 1:
            raise ValueError("max_keys must be >= 1")

        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.max_keys = max_keys
        self._lock = threading.Lock()
        self._buckets: OrderedDict[str, deque[float]] = OrderedDict()

    def check(self, key: str) -> tuple[bool, int]:
        """Record an attempt for `key` if allowed.

        Returns `(allowed, retry_after_seconds)`. When allowed, `retry_after_seconds` is `0`.
        """
        now = time.monotonic()
        cutoff = now - self.window_seconds

        with self._lock:
            bucket = self._buckets.get(key)
            if bucket is not None:
                self._buckets.move_to_end(key)
                while bucket and bucket[0] <= cutoff:
                    bucket.popleft()
                if len(bucket) >= self.max_requests:
                    retry_after = max(1, math.ceil((bucket[0] + self.window_seconds) - now))
                    return False, retry_after
                bucket.append(now)
                return True, 0

            self._buckets[key] = deque([now])
            while len(self._buckets) > self.max_keys:
                self._buckets.popitem(last=False)
            return True, 0

    def reset(self) -> None:
        """Clear all tracked rate-limit buckets."""
        with self._lock:
            self._buckets.clear()
