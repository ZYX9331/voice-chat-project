"""In-memory SSE event bus shared by AD test runtime routes."""

from __future__ import annotations

import asyncio
import json

from sse_starlette.sse import EventSourceResponse


class SseEventBus:
    def __init__(self) -> None:
        self._queues: dict[str, asyncio.Queue] = {}

    async def emit(self, user_id: str, event: dict) -> None:
        queue = self._queues.get(user_id)
        if queue:
            await queue.put(event)

    def response(self, user_id: str) -> EventSourceResponse:
        async def events():
            queue: asyncio.Queue = asyncio.Queue()
            self._queues[user_id] = queue
            try:
                while True:
                    event = await queue.get()
                    yield {"event": event["type"], "data": json.dumps(event, ensure_ascii=False)}
            except asyncio.CancelledError:
                pass
            finally:
                self._queues.pop(user_id, None)

        return EventSourceResponse(events())
