"""Zero-dependency asyncio HTTP static server and RFC 6455 WebSocket bridge."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import struct
import time
from dataclasses import asdict
from pathlib import Path

from pixelnet.client import DualProtocolClient
from pixelnet.event_bus import EventBus
from pixelnet.fault_relay import FaultRelay
from pixelnet.metrics import MetricsTracker
from pixelnet.protocol import MsgType, Packet
from pixelnet.tcp_server import TCPServer
from pixelnet.udp_server import UDPServer

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

_MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}


def compute_ws_accept(sec_key: str) -> str:
    """Compute the RFC 6455 Sec-WebSocket-Accept response header value."""
    digest = hashlib.sha1((sec_key.strip() + WS_GUID).encode("ascii")).digest()
    return base64.b64encode(digest).decode("ascii")


def encode_ws_text(text: str) -> bytes:
    """Encode a UTF-8 string into an unmasked server-to-client RFC 6455 text frame."""
    data = text.encode("utf-8")
    n = len(data)
    if n < 126:
        header = bytes([0x81, n])
    elif n < 65536:
        header = bytes([0x81, 126]) + struct.pack("!H", n)
    else:
        header = bytes([0x81, 127]) + struct.pack("!Q", n)
    return header + data


def _encode_ws_pong(payload: bytes) -> bytes:
    n = min(len(payload), 125)
    return bytes([0x8A, n]) + payload[:n]


async def read_ws_frame(reader: asyncio.StreamReader) -> tuple[int, bytes] | None:
    """Read one RFC 6455 WebSocket frame (supporting 7/16/64-bit masked payloads)."""
    try:
        head = await reader.readexactly(2)
    except (asyncio.IncompleteReadError, OSError):
        return None

    b1, b2 = head[0], head[1]
    opcode = b1 & 0x0F
    masked = bool(b2 & 0x80)
    length = b2 & 0x7F

    try:
        if length == 126:
            length = struct.unpack("!H", await reader.readexactly(2))[0]
        elif length == 127:
            length = struct.unpack("!Q", await reader.readexactly(8))[0]

        mask = await reader.readexactly(4) if masked else b""
        payload = await reader.readexactly(length) if length > 0 else b""
    except (asyncio.IncompleteReadError, OSError):
        return None

    if masked and payload:
        payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    return opcode, payload


class WebBridge:
    """Serves the PixelNet web UI and bridges EventBus + commands over WebSockets."""

    def __init__(
        self,
        host: str,
        port: int,
        web_dir: Path,
        bus: EventBus,
        metrics: MetricsTracker,
        relay: FaultRelay,
        client: DualProtocolClient,
        tcp_server: TCPServer | None = None,
        udp_server: UDPServer | None = None,
    ) -> None:
        self.host = host
        self.port = port
        self.web_dir = web_dir.resolve()
        self.bus = bus
        self.metrics = metrics
        self.relay = relay
        self.client = client
        self.tcp_server = tcp_server
        self.udp_server = udp_server

        self._server: asyncio.AbstractServer | None = None
        self._ws_writers: set[asyncio.StreamWriter] = set()
        self._conn_tasks: set[asyncio.Task] = set()
        self._bus_task: asyncio.Task | None = None
        self._tick_task: asyncio.Task | None = None
        self._bus_queue: asyncio.Queue[dict] | None = None

    async def start(self) -> int:
        """Start HTTP/WebSocket server and telemetry fan-out tasks."""
        self._bus_queue = self.bus.subscribe(maxsize=1024)
        self._bus_task = asyncio.create_task(self._bus_loop(), name="web-bridge-bus")
        self._tick_task = asyncio.create_task(self._tick_loop(), name="web-bridge-tick")
        self._server = await asyncio.start_server(self._handle_conn, self.host, self.port)
        sockets = self._server.sockets
        if sockets:
            self.port = sockets[0].getsockname()[1]
        return self.port

    def _init_payload(self) -> dict:
        return {
            "type": "init_state",
            "mode": self.metrics.client_state.mode,
            "epoch": self.client.epoch,
            "tcp_connected": self.client.tcp_connected,
            "config": asdict(self.relay.config),
            "ports": {
                "web": self.port,
                "tcp_relay": self.relay.tcp_listen_port,
                "tcp_server": self.relay.tcp_target[1],
                "udp_relay": self.relay.udp_listen_port,
                "udp_server": self.relay.udp_target[1],
            },
            "client_state": self.metrics.client_state.to_dict(),
            "tcp_state": self.metrics.tcp_state.to_dict(),
            "udp_state": self.metrics.udp_state.to_dict(),
            "metrics": self.metrics.snapshot(),
        }

    def _broadcast(self, payload: dict) -> None:
        if not self._ws_writers:
            return
        frame = encode_ws_text(json.dumps(payload, separators=(",", ":")))
        dead: list[asyncio.StreamWriter] = []
        for w in tuple(self._ws_writers):
            if w.is_closing():
                dead.append(w)
                continue
            try:
                w.write(frame)
            except OSError:
                dead.append(w)
        for w in dead:
            self._ws_writers.discard(w)

    def _apply_server_state_dict(self, protocol: str, state_dict: dict) -> None:
        target = self.metrics.tcp_state if protocol == "tcp" else self.metrics.udp_state
        epoch = int(state_dict.get("epoch", target.epoch))
        if epoch < target.epoch:
            return
        target.epoch = epoch
        target.mode = state_dict.get("mode", target.mode)
        target.arena_x = float(state_dict.get("arena_x", target.arena_x))
        target.arena_y = float(state_dict.get("arena_y", target.arena_y))
        target.arena_dir = state_dict.get("arena_dir", target.arena_dir)
        target.arena_frame = int(state_dict.get("arena_frame", target.arena_frame))
        if "draw_grid" in state_dict:
            target.draw_grid = state_dict["draw_grid"]
        if "video_scene" in state_dict:
            target.video_scene = state_dict["video_scene"]
        if "video_frame_id" in state_dict:
            target.video_frame_id = int(state_dict["video_frame_id"])
        if "video_t" in state_dict:
            target.video_t = float(state_dict["video_t"])
        if "video_slices" in state_dict:
            target.video_slices = list(state_dict["video_slices"])

    async def _bus_loop(self) -> None:
        assert self._bus_queue is not None
        try:
            while True:
                ev = await self._bus_queue.get()
                etype = ev.get("type")
                proto = ev.get("protocol")
                if etype == "packet_sent" and proto in ("tcp", "udp"):
                    self.metrics.record_send(proto, int(ev.get("payload_bytes", 0)))
                elif etype == "packet_dropped" and proto in ("tcp", "udp"):
                    self.metrics.record_drop(proto)
                elif etype == "tcp_retransmit":
                    self.metrics.record_retransmit("tcp")
                elif etype == "tcp_hol_queued":
                    self.metrics.record_hol_stall(int(ev.get("queue_depth", 0)))
                elif etype == "relay_delivered" and proto in ("tcp", "udp"):
                    self.metrics.record_delivery(proto, float(ev.get("sim_latency_ms", 0.0)))
                    if proto == "tcp":
                        self.metrics.set_hol_queue_depth(int(ev.get("queue_depth", 0)))
                elif etype == "server_packet_delivered" and proto in ("tcp", "udp"):
                    if proto == "udp" and ev.get("out_of_order"):
                        self.metrics._protos["udp"].out_of_order += 1
                    state_dict = ev.get("state")
                    if isinstance(state_dict, dict):
                        self._apply_server_state_dict(proto, state_dict)

                self._broadcast(ev)
        except asyncio.CancelledError:
            raise

    async def _tick_loop(self) -> None:
        try:
            while True:
                await asyncio.sleep(0.5)
                self.metrics.sample_history()
                self._broadcast({"type": "metrics_tick", "metrics": self.metrics.snapshot()})
        except asyncio.CancelledError:
            raise

    async def _handle_conn(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        task = asyncio.current_task()
        if task is not None:
            self._conn_tasks.add(task)
        try:
            raw_head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=5.0)
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, TimeoutError, OSError):
            writer.close()
            if task is not None:
                self._conn_tasks.discard(task)
            return

        try:
            head_text = raw_head.decode("latin-1")
            lines = head_text.split("\r\n")
            parts = lines[0].split(" ")
            if len(parts) < 2:
                await self._send_http(writer, 400, "Bad Request", b"Bad Request", "text/plain")
                return
            method, raw_target = parts[0].upper(), parts[1]
            headers: dict[str, str] = {}
            for line in lines[1:]:
                if ":" in line:
                    k, v = line.split(":", 1)
                    headers[k.strip().lower()] = v.strip()

            path = raw_target.split("?", 1)[0]
            if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
                await self._handle_ws(reader, writer, headers)
                return

            if method not in ("GET", "HEAD"):
                await self._send_http(
                    writer, 405, "Method Not Allowed", b"Method Not Allowed", "text/plain"
                )
                return

            await self._serve_static(writer, path, head_only=(method == "HEAD"))
        except asyncio.CancelledError:
            raise
        except OSError:
            pass
        finally:
            self._ws_writers.discard(writer)
            if not writer.is_closing():
                writer.close()
            try:
                await writer.wait_closed()
            except OSError:
                pass
            if task is not None:
                self._conn_tasks.discard(task)

    async def _send_http(
        self,
        writer: asyncio.StreamWriter,
        status: int,
        reason: str,
        body: bytes,
        content_type: str,
        *,
        head_only: bool = False,
    ) -> None:
        header = (
            f"HTTP/1.1 {status} {reason}\r\n"
            f"Content-Type: {content_type}\r\n"
            f"Content-Length: {len(body)}\r\n"
            f"Cache-Control: no-store\r\n"
            f"Connection: close\r\n\r\n"
        ).encode("ascii")
        writer.write(header if head_only else header + body)
        await writer.drain()

    async def _serve_static(
        self, writer: asyncio.StreamWriter, req_path: str, *, head_only: bool
    ) -> None:
        rel = "index.html" if req_path == "/" else req_path.lstrip("/")
        try:
            candidate = (self.web_dir / rel).resolve()
        except OSError:
            await self._send_http(writer, 400, "Bad Request", b"Bad Path", "text/plain")
            return

        if not candidate.is_relative_to(self.web_dir):
            await self._send_http(writer, 403, "Forbidden", b"Forbidden", "text/plain")
            return
        if not candidate.is_file():
            await self._send_http(writer, 404, "Not Found", b"Not Found", "text/plain")
            return

        mime = _MIME_TYPES.get(candidate.suffix.lower(), "application/octet-stream")
        body = candidate.read_bytes()
        await self._send_http(writer, 200, "OK", body, mime, head_only=head_only)

    async def _handle_ws(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
        headers: dict[str, str],
    ) -> None:
        key = headers.get("sec-websocket-key")
        if not key:
            await self._send_http(writer, 400, "Bad Request", b"Missing WS Key", "text/plain")
            return

        accept = compute_ws_accept(key)
        handshake = (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode("ascii")
        writer.write(handshake)
        await writer.drain()

        self._ws_writers.add(writer)
        writer.write(encode_ws_text(json.dumps(self._init_payload(), separators=(",", ":"))))
        await writer.drain()

        while True:
            frame = await read_ws_frame(reader)
            if frame is None:
                break
            opcode, payload = frame
            if opcode == 0x8:  # Close
                break
            if opcode == 0x9:  # Ping
                writer.write(_encode_ws_pong(payload))
                await writer.drain()
                continue
            if opcode == 0x1:  # Text
                try:
                    cmd = json.loads(payload.decode("utf-8"))
                except (UnicodeDecodeError, json.JSONDecodeError):
                    continue
                if isinstance(cmd, dict):
                    await self._handle_command(cmd)

    async def _handle_command(self, cmd: dict) -> None:
        action = cmd.get("action")
        now_ms = int(time.time() * 1000)

        if action == "send_arena_move":
            payload = {
                "x": float(cmd.get("x", self.metrics.client_state.arena_x)),
                "y": float(cmd.get("y", self.metrics.client_state.arena_y)),
                "dir": cmd.get("dir", self.metrics.client_state.arena_dir),
                "frame": int(cmd.get("frame", 0)),
            }
            self.metrics.client_state.apply_packet(
                Packet(MsgType.ARENA_MOVE, 0, self.client.epoch, now_ms, payload)
            )
            await self.client.send_action(MsgType.ARENA_MOVE, payload)
            return

        if action == "send_draw_pixel":
            payload = {
                "x": int(cmd.get("x", 0)),
                "y": int(cmd.get("y", 0)),
                "color": cmd.get("color"),
                "brush": int(cmd.get("brush", 1)),
            }
            self.metrics.client_state.apply_packet(
                Packet(MsgType.DRAW_PIXEL, 0, self.client.epoch, now_ms, payload)
            )
            await self.client.send_action(MsgType.DRAW_PIXEL, payload)
            return

        if action == "send_draw_clear":
            epoch = self.client.bump_epoch()
            self.relay.reset_epoch(epoch)
            self.metrics.client_state.reset(mode=self.metrics.client_state.mode, epoch=epoch)
            self.metrics.tcp_state.reset(mode=self.metrics.tcp_state.mode, epoch=epoch)
            self.metrics.udp_state.reset(mode=self.metrics.udp_state.mode, epoch=epoch)
            if self.tcp_server is not None:
                self.tcp_server.reset_state(mode=self.metrics.client_state.mode, epoch=epoch)
            if self.udp_server is not None:
                self.udp_server.reset_state(mode=self.metrics.client_state.mode, epoch=epoch)
            await self.client.send_action(MsgType.DRAW_CLEAR, {"clear": True})
            self._broadcast(self._init_payload())
            return

        if action == "send_video_frame":
            payload = {
                "frame_id": int(cmd.get("frame_id", 0)),
                "scene": cmd.get("scene", "sunset"),
                "slice_idx": int(cmd.get("slice_idx", 0)),
                "t": float(cmd.get("t", 0.0)),
            }
            self.metrics.client_state.apply_packet(
                Packet(MsgType.VIDEO_FRAME, 0, self.client.epoch, now_ms, payload)
            )
            await self.client.send_action(MsgType.VIDEO_FRAME, payload)
            return

        if action in ("set_mode", "reset_session"):
            mode = cmd.get("mode", self.metrics.client_state.mode)
            if mode not in ("arena", "draw", "video"):
                mode = self.metrics.client_state.mode
            epoch = self.client.bump_epoch()
            self.relay.reset_epoch(epoch)
            self.metrics.reset(mode=mode, epoch=epoch)
            if self.tcp_server is not None:
                self.tcp_server.reset_state(mode=mode, epoch=epoch)
            if self.udp_server is not None:
                self.udp_server.reset_state(mode=mode, epoch=epoch)
            await self.client.send_action(
                MsgType.MODE_SYNC, {"mode": mode, "clear": True, "reset_pos": True}
            )
            self._broadcast(self._init_payload())
            return

        if action == "set_relay_config":
            cfg = self.relay.update_config(**cmd)
            self._broadcast({"type": "relay_config_updated", "config": asdict(cfg)})
            return

        if action == "tcp_connect":
            await self.client.connect_tcp()
            return

        if action == "tcp_disconnect":
            await self.client.disconnect_tcp()
            return

        if action == "zap_packet":
            proto = str(cmd.get("protocol", ""))
            seq = int(cmd.get("seq", -1))
            if proto in ("tcp", "udp") and seq >= 0:
                self.relay.zap_packet(proto, seq)
            return

        if action == "zap_tower":
            self.relay.zap_tower()
            return

    async def stop(self) -> None:
        """Stop HTTP/WS server, close WebSockets, and cancel background tasks."""
        if self._server is not None:
            self._server.close()
            try:
                await self._server.wait_closed()
            except OSError:
                pass
            self._server = None
        for w in list(self._ws_writers):
            if not w.is_closing():
                w.close()
        self._ws_writers.clear()
        if self._bus_queue is not None:
            self.bus.unsubscribe(self._bus_queue)
            self._bus_queue = None
        for t in (self._bus_task, self._tick_task, *self._conn_tasks):
            if t is not None:
                t.cancel()
        tasks = [t for t in (self._bus_task, self._tick_task, *self._conn_tasks) if t is not None]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._bus_task = None
        self._tick_task = None
        self._conn_tasks.clear()
