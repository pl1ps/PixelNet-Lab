"""Real OS SOCK_STREAM (TCP) server for PixelNet Lab."""

from __future__ import annotations

import asyncio
import json
import socket

from pixelnet.event_bus import EventBus
from pixelnet.metrics import MirrorState
from pixelnet.protocol import HEADER_SIZE, ProtocolError, recv_tcp_packet
from pixelnet.telemetry import TelemetryPublisher


class TCPServer:
    """Accepts real AF_INET/SOCK_STREAM connections and applies ordered mirror state."""

    def __init__(
        self,
        host: str,
        port: int,
        bus: EventBus | None = None,
        telemetry: TelemetryPublisher | None = None,
    ) -> None:
        self.host = host
        self.port = port
        self.bus = bus
        self.telemetry = telemetry
        self.state = MirrorState()
        self._sock: socket.socket | None = None
        self._accept_task: asyncio.Task | None = None
        self._conn_tasks: set[asyncio.Task] = set()
        self._conn_sockets: set[socket.socket] = set()

    def reset_state(self, mode: str | None = None, epoch: int | None = None) -> None:
        """Reset mirror state and epoch."""
        self.state.reset(mode=mode, epoch=epoch)

    async def start(self) -> int:
        """Bind a real SOCK_STREAM socket and begin accepting connections."""
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((self.host, self.port))
        sock.listen(16)
        sock.setblocking(False)
        self._sock = sock
        self.port = sock.getsockname()[1]
        self._accept_task = asyncio.create_task(self._accept_loop(), name="tcp-server-accept")
        return self.port

    async def _accept_loop(self) -> None:
        loop = asyncio.get_running_loop()
        assert self._sock is not None
        try:
            while True:
                conn, peer = await loop.sock_accept(self._sock)
                conn.setblocking(False)
                self._conn_sockets.add(conn)
                task = asyncio.create_task(
                    self._handle_conn(conn, peer), name=f"tcp-server-conn-{peer}"
                )
                self._conn_tasks.add(task)
                task.add_done_callback(self._conn_tasks.discard)
        except asyncio.CancelledError:
            raise
        except OSError:
            pass

    async def _handle_conn(self, conn: socket.socket, peer: tuple[str, int]) -> None:
        loop = asyncio.get_running_loop()
        try:
            while True:
                pkt = await recv_tcp_packet(loop, conn)
                if pkt is None:
                    break
                if not self.state.apply_packet(pkt):
                    continue
                payload_len = len(json.dumps(pkt.payload, separators=(",", ":")).encode("utf-8"))
                event = {
                    "type": "server_packet_delivered",
                    "protocol": "tcp",
                    "seq": pkt.seq,
                    "epoch": pkt.epoch,
                    "msg_type": int(pkt.msg_type),
                    "payload": pkt.payload,
                    "out_of_order": False,
                    "src_port": peer[1],
                    "dst_port": self.port,
                    "payload_bytes": HEADER_SIZE + payload_len,
                    "state": self.state.to_dict(),
                }
                if self.bus is not None:
                    self.bus.publish(event)
                if self.telemetry is not None:
                    await self.telemetry.send(event)
        except (asyncio.CancelledError, ProtocolError, OSError):
            pass
        finally:
            self._conn_sockets.discard(conn)
            try:
                conn.close()
            except OSError:
                pass

    async def stop(self) -> None:
        """Close listening socket and all active connection tasks."""
        if self._accept_task is not None:
            self._accept_task.cancel()
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None
        for conn in list(self._conn_sockets):
            try:
                conn.close()
            except OSError:
                pass
        for task in list(self._conn_tasks):
            task.cancel()
        tasks = [t for t in ([self._accept_task, *self._conn_tasks]) if t is not None]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._accept_task = None
        self._conn_tasks.clear()
        self._conn_sockets.clear()
