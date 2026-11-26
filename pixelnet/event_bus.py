"""Bounded asynchronous pub/sub event bus for UI and telemetry fan-out."""

from __future__ import annotations

import asyncio


class EventBus:
    """Non-blocking fan-out bus that drops oldest events for slow subscribers."""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[dict]] = set()

    def subscribe(self, maxsize: int = 512) -> asyncio.Queue[dict]:
        """Register and return a bounded subscriber queue."""
        q: asyncio.Queue[dict] = asyncio.Queue(maxsize=maxsize)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict]) -> None:
        """Remove a subscriber queue."""
        self._subscribers.discard(q)

    def publish(self, event: dict) -> None:
        """Publish an event to all subscribers without blocking producers."""
        for q in tuple(self._subscribers):
            if q.full():
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                pass
