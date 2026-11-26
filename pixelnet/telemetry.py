"""Out-of-band JSON-lines telemetry bridge for two-laptop / multi-terminal LAN mode."""

from __future__ import annotations

import asyncio
import json

from pixelnet.event_bus import EventBus


class TelemetryPublisher:
    """Best-effort async TCP JSON-lines sender from remote servers to the WebBridge."""

    def __init__(self, host: str, port: int) -> None:
        self.host = host
        self.port = port
        self._writer: asyncio.StreamWriter | None = None
        self._lock = asyncio.Lock()

    async def send(self, event: dict) -> None:
        """Send a single telemetry event line, dropping safely if collector is offline."""
        line = (json.dumps(event, separators=(",", ":")) + "\n").encode("utf-8")
        async with self._lock:
            for attempt in range(2):
                try:
                    if self._writer is None or self._writer.is_closing():
                        _, self._writer = await asyncio.wait_for(
                            asyncio.open_connection(self.host, self.port),
                            timeout=1.5,
                        )
                    self._writer.write(line)
                    await self._writer.drain()
                    return
                except OSError:
                    if self._writer is not None:
                        try:
                            self._writer.close()
                        except OSError:
                            pass
                        self._writer = None
                    if attempt == 1:
                        return

    async def close(self) -> None:
        """Close the underlying telemetry TCP writer."""
        async with self._lock:
            if self._writer is not None:
                try:
                    self._writer.close()
                    await self._writer.wait_closed()
                except OSError:
                    pass
                self._writer = None


class TelemetryListener:
    """Async TCP JSON-lines receiver publishing remote server events into EventBus."""

    def __init__(self, host: str, port: int, bus: EventBus) -> None:
        self.host = host
        self.port = port
        self.bus = bus
        self._server: asyncio.AbstractServer | None = None
        self._clients: set[asyncio.Task] = set()

    async def start(self) -> int:
        """Bind telemetry TCP listener and return the active port."""
        self._server = await asyncio.start_server(self._handle_client, self.host, self.port)
        sockets = self._server.sockets
        if sockets:
            self.port = sockets[0].getsockname()[1]
        return self.port

    async def _handle_client(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        task = asyncio.current_task()
        if task is not None:
            self._clients.add(task)
        try:
            while True:
                line = await reader.readline()
                if not line:
                    break
                try:
                    event = json.loads(line.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    continue
                if isinstance(event, dict):
                    self.bus.publish(event)
        except asyncio.CancelledError:
            raise
        except OSError:
            pass
        finally:
            if task is not None:
                self._clients.discard(task)
            writer.close()
            try:
                await writer.wait_closed()
            except OSError:
                pass

    async def stop(self) -> None:
        """Stop the telemetry listener and close active client streams."""
        if self._server is not None:
            self._server.close()
            try:
                await self._server.wait_closed()
            except OSError:
                pass
            self._server = None
        for task in list(self._clients):
            task.cancel()
        if self._clients:
            await asyncio.gather(*self._clients, return_exceptions=True)
        self._clients.clear()
