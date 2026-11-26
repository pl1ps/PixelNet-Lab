"""Dual-protocol Client sending live actions over independent SOCK_STREAM and SOCK_DGRAM sockets."""

from __future__ import annotations

import asyncio
import socket
import time

from pixelnet.event_bus import EventBus
from pixelnet.protocol import MsgType, Packet, encode_packet


class DualProtocolClient:
    """Sends application actions concurrently over real TCP and UDP sockets."""

    def __init__(
        self,
        tcp_relay_addr: tuple[str, int],
        udp_relay_addr: tuple[str, int],
        bus: EventBus,
    ) -> None:
        self.tcp_relay_addr = tcp_relay_addr
        self.udp_relay_addr = udp_relay_addr
        self.bus = bus

        self.epoch = 1
        self.tcp_connected = False
        self._tcp_seq = 0
        self._udp_seq = 0
        self._tcp_sock: socket.socket | None = None
        self._udp_sock: socket.socket | None = None
        self._tcp_queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=128)
        self._udp_queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=256)
        self._tcp_task: asyncio.Task | None = None
        self._udp_task: asyncio.Task | None = None
        self._running = False

    async def start(self, auto_connect_tcp: bool = True) -> None:
        """Open UDP socket, start independent send workers, and optionally connect TCP."""
        self._running = True
        udp_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        udp_sock.setblocking(False)
        self._udp_sock = udp_sock
        self._tcp_task = asyncio.create_task(self._tcp_worker(), name="client-tcp-worker")
        self._udp_task = asyncio.create_task(self._udp_worker(), name="client-udp-worker")
        if auto_connect_tcp:
            await self.connect_tcp()

    async def connect_tcp(self) -> bool:
        """Open a real SOCK_STREAM connection to the TCP relay."""
        if self.tcp_connected and self._tcp_sock is not None:
            return True
        loop = asyncio.get_running_loop()
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        sock.setblocking(False)
        try:
            await loop.sock_connect(sock, self.tcp_relay_addr)
            self._tcp_sock = sock
            self.tcp_connected = True
            self.bus.publish({"type": "tcp_state_change", "connected": True})
            return True
        except OSError:
            sock.close()
            self.tcp_connected = False
            self.bus.publish({"type": "tcp_state_change", "connected": False})
            return False

    async def disconnect_tcp(self) -> None:
        """Close the SOCK_STREAM connection and drain pending outbound TCP frames."""
        self.tcp_connected = False
        while not self._tcp_queue.empty():
            try:
                self._tcp_queue.get_nowait()
            except asyncio.QueueEmpty:
                break
        if self._tcp_sock is not None:
            try:
                self._tcp_sock.close()
            except OSError:
                pass
            self._tcp_sock = None
        self.bus.publish({"type": "tcp_state_change", "connected": False})

    def bump_epoch(self) -> int:
        """Advance session epoch so stale in-flight packets are ignored."""
        self.epoch += 1
        return self.epoch

    async def send_action(self, msg_type: MsgType, payload: dict) -> dict:
        """Dispatch an application frame over UDP (always) and TCP (when connected)."""
        sent_ms = int(time.time() * 1000)
        self._udp_seq += 1
        udp_pkt = Packet(
            msg_type=int(msg_type),
            seq=self._udp_seq,
            epoch=self.epoch,
            sent_ms=sent_ms,
            payload=payload,
        )
        udp_raw = encode_packet(udp_pkt)
        if self._udp_queue.full():
            try:
                self._udp_queue.get_nowait()
            except asyncio.QueueEmpty:
                pass
        self._udp_queue.put_nowait(udp_raw)

        tcp_seq: int | None = None
        if self.tcp_connected and self._tcp_sock is not None:
            self._tcp_seq += 1
            tcp_seq = self._tcp_seq
            tcp_pkt = Packet(
                msg_type=int(msg_type),
                seq=tcp_seq,
                epoch=self.epoch,
                sent_ms=sent_ms,
                payload=payload,
            )
            tcp_raw = encode_packet(tcp_pkt)
            if self._tcp_queue.full():
                try:
                    self._tcp_queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            self._tcp_queue.put_nowait(tcp_raw)
        else:
            self.bus.publish(
                {
                    "type": "tcp_rejected",
                    "protocol": "tcp",
                    "msg_type": int(msg_type),
                    "reason": "disconnected",
                }
            )

        return {"udp_seq": self._udp_seq, "tcp_seq": tcp_seq, "epoch": self.epoch}

    async def _tcp_worker(self) -> None:
        loop = asyncio.get_running_loop()
        try:
            while self._running:
                raw = await self._tcp_queue.get()
                if not self.tcp_connected or self._tcp_sock is None:
                    continue
                try:
                    await loop.sock_sendall(self._tcp_sock, raw)
                except OSError:
                    await self.disconnect_tcp()
        except asyncio.CancelledError:
            raise

    async def _udp_worker(self) -> None:
        loop = asyncio.get_running_loop()
        try:
            while self._running:
                raw = await self._udp_queue.get()
                if self._udp_sock is None:
                    continue
                try:
                    await loop.sock_sendto(self._udp_sock, raw, self.udp_relay_addr)
                except OSError:
                    pass
        except asyncio.CancelledError:
            raise

    async def stop(self) -> None:
        """Stop worker tasks and close both TCP and UDP sockets."""
        self._running = False
        await self.disconnect_tcp()
        for t in (self._tcp_task, self._udp_task):
            if t is not None:
                t.cancel()
        tasks = [t for t in (self._tcp_task, self._udp_task) if t is not None]
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)
        self._tcp_task = None
        self._udp_task = None
        if self._udp_sock is not None:
            try:
                self._udp_sock.close()
            except OSError:
                pass
            self._udp_sock = None
