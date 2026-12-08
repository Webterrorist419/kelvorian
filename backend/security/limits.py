import hashlib
import time
from collections import OrderedDict

class RateLimiter:
    """Fixed-window, bounded-memory counters; never persisted or logged."""
    def __init__(self, limit: int = 30, window: int = 60, capacity: int = 10000):
        self.limit, self.window, self.capacity = limit, window, capacity
        self.entries = OrderedDict()

    def allow(self, address: str, now: float | None = None) -> bool:
        now = time.monotonic() if now is None else now
        key = hashlib.sha256(address.encode()).digest()[:16]
        while self.entries and next(iter(self.entries.values()))[0] + self.window <= now:
            self.entries.popitem(last=False)
        start, count = self.entries.get(key, (now, 0))
        if now >= start + self.window:
            start, count = now, 0
        if key not in self.entries and len(self.entries) >= self.capacity:
            # Fail closed under a flood instead of evicting active limits.
            return False
        self.entries[key] = (start, count + 1)
        return count < self.limit
