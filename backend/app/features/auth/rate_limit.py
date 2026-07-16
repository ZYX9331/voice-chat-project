import threading
import time
from collections import deque


class AuthFailureRateLimiter:
    def __init__(self, max_failures: int, window_seconds: int):
        self.max_failures = max_failures
        self.window_seconds = window_seconds
        self._attempts: dict[tuple[str, str], deque[float]] = {}
        self._lock = threading.Lock()

    def _prune(self, key: tuple[str, str], now: float) -> deque[float]:
        attempts = self._attempts.setdefault(key, deque())
        cutoff = now - self.window_seconds
        while attempts and attempts[0] <= cutoff:
            attempts.popleft()
        if not attempts:
            self._attempts.pop(key, None)
            return deque()
        return attempts

    def is_limited(self, key: tuple[str, str], now: float | None = None) -> bool:
        now = time.monotonic() if now is None else now
        with self._lock:
            return len(self._prune(key, now)) >= self.max_failures

    def record_failure(self, key: tuple[str, str], now: float | None = None):
        now = time.monotonic() if now is None else now
        with self._lock:
            attempts = self._prune(key, now)
            if key not in self._attempts:
                attempts = self._attempts.setdefault(key, deque())
            attempts.append(now)

    def reset(self, key: tuple[str, str]):
        with self._lock:
            self._attempts.pop(key, None)
