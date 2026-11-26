"""Real OS SOCK_DGRAM (UDP) server for PixelNet Lab."""

from __future__ import annotations

import asyncio
import socket

from pixelnet.event_bus import EventBus
from pixelnet.metrics import MirrorState
from pixelnet.protocol import ProtocolError, decode_packet
from pixelnet.telemetry import TelemetryPublisher


class UDPServer:
    """Receives real AF_INET/SOCK_DGRAM datagrams, flags out-of-order arrivals, and updates mirror state."""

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
        self._highest_seq = 0
        self._sock: socket.socket | None = None
        self._recv_task: asyncio.Task | None = None

    def reset_state(self, mode: str | None = None, epoch: int | None = None) -> None:
        """Reset mirror state, epoch, and sequence high-water mark."""
        self.state.reset(mode=mode, epoch=epoch)
        self._highest_seq = 0

    async def start(self) -> int:
        """Bind a real SOCK_DGRAM socket and start reading datagrams."""
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((self.host, self.port))
        sock.setblocking(False)
        self._sock = sock
        self.port = sock.getsockname()[1]
        self._recv_task = asyncio.create_task(self._recv_loop(), name="udp-server-recv")
        return self.port

    async def _recv_loop(self) -> None:
        loop = asyncio.get_running_loop()
        assert self._sock is not None
        try:
            while True:
                raw, peer = await loop.sock_recvfrom(self._sock, 65535)
                try:
                    pkt = decode_packet(raw)
                except ProtocolError:
                    continue

                prev_epoch = self.state.epoch
                if not self.state.apply_packet(pkt):
                    continue
                if pkt.epoch > prev_epoch:
                    self._highest_seq = 0

                out_of_order = pkt.seq < self._highest_seq
                if pkt.seq > self._highest_seq:
                    self._highest_seq = pkt.seq

                event = {
                    "type": "server_packet_delivered",
                    "protocol": "udp",
                    "seq": pkt.seq,
                    "epoch": pkt.epoch,
                    "msg_type": int(pkt.msg_type),
                    "payload": pkt.payload,
                    "out_of_order": out_of_order,
                    "src_port": peer[1],
                    "dst_port": self.port,
                    "payload_bytes": len(raw),
                    "state": self.state.to_dict(),
                }
                if self.bus is not None:
                    self.bus.publish(event)
                if self.telemetry is not None:
                    await self.telemetry.send(event)
        except asyncio.CancelledError:
            raise
        except OSError:
            pass

    async def stop(self) -> None:
        """Close the UDP socket and cancel the receive task."""
        if self._recv_task is not None:
            self._recv_task.cancel()
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None
        if self._recv_task is not None:
            await asyncio.gather(self._recv_task, return_exceptions=True)
            self._recv_task = None
