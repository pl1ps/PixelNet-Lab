"""User-space TCP & UDP fault-injection relay with HoL blocking, RTO, reorder, and Click-to-Zap."""

from __future__ import annotations

import asyncio
import random
import socket
import time
from dataclasses import dataclass

from pixelnet.event_bus import EventBus
from pixelnet.protocol import Packet, decode_packet, recv_tcp_packet

MAX_TCP_WINDOW = 64
MAX_RETRY_DROPS = 2


@dataclass
class RelayConfig:
    """Live fault-injection parameters controlled by the UI."""

    loss_pct: float = 0.0
    latency_ms: float = 10.0
    jitter_ms: float = 0.0
    reorder_pct: float = 0.0
    speed_scale: float = 1.0


@dataclass
class _InFlightPacket:
    protocol: str
    seq: int
    started_at: float
    duration_s: float
    zap_event: asyncio.Event
    zapped: bool = False


class FaultRelay:
    """Relays real SOCK_STREAM and SOCK_DGRAM traffic with controllable faults."""

    def __init__(
        self,
        bind_host: str,
        tcp_listen_port: int,
        udp_listen_port: int,
        tcp_target: tuple[str, int],
        udp_target: tuple[str, int],
        bus: EventBus,
        config: RelayConfig | None = None,
        rng: random.Random | None = None,
    ) -> None:
        self.bind_host = bind_host
        self.tcp_listen_port = tcp_listen_port
        self.udp_listen_port = udp_listen_port
        self.tcp_target = tcp_target
        self.udp_target = udp_target
        self.bus = bus
        self.config = config or RelayConfig()
        self.rng = rng or random.Random()

        self._tcp_listen_sock: socket.socket | None = None
        self._udp_listen_sock: socket.socket | None = None
        self._udp_out_sock: socket.socket | None = None
        self._tasks: set[asyncio.Task] = set()
        self._accept_task: asyncio.Task | None = None
        self._udp_task: asyncio.Task | None = None
        self._in_flight: dict[tuple[str, int], _InFlightPacket] = {}
        self._tower_zap_armed = False
        self._current_epoch = 1
        self._active_conns: list[dict] = []

    def update_config(self, **kwargs) -> RelayConfig:
        """Update relay parameters with safe bounds."""
        if "loss_pct" in kwargs:
            self.config.loss_pct = max(0.0, min(100.0, float(kwargs["loss_pct"])))
        if "latency_ms" in kwargs:
            self.config.latency_ms = max(0.0, min(2000.0, float(kwargs["latency_ms"])))
        if "jitter_ms" in kwargs:
            self.config.jitter_ms = max(0.0, min(1000.0, float(kwargs["jitter_ms"])))
        if "reorder_pct" in kwargs:
            self.config.reorder_pct = max(0.0, min(100.0, float(kwargs["reorder_pct"])))
        if "speed_scale" in kwargs:
            self.config.speed_scale = max(0.1, min(4.0, float(kwargs["speed_scale"])))
        return self.config

    def reset_epoch(self, epoch: int) -> None:
        """Invalidate older epochs, clear HoL buffers, and wake any stalled TCP window."""
        self._current_epoch = epoch
        for key, entry in list(self._in_flight.items()):
            entry.zap_event.set()
            self._in_flight.pop(key, None)
        for conn_state in self._active_conns:
            conn_state["hol_buffer"].clear()
            conn_state["next_expected_seq"] = None
            conn_state["window_open"].set()

    def zap_packet(self, protocol: str, seq: int) -> bool:
        """Immediately zap a specific in-flight packet if still in transit."""
        entry = self._in_flight.get((protocol, int(seq)))
        if entry is None or entry.zapped:
            return False
        entry.zapped = True
        entry.zap_event.set()
        return True

    def zap_tower(self) -> dict:
        """Zap the nearest in-flight packet, or arm a single-shot next-packet zap trap."""
        if self._in_flight:
            now = time.monotonic()

            def _score(item: _InFlightPacket) -> float:
                elapsed = max(0.0, now - item.started_at)
                progress = elapsed / max(item.duration_s, 0.001)
                return abs(progress - 0.5)

            target = min(self._in_flight.values(), key=_score)
            target.zapped = True
            target.zap_event.set()
            return {"action": "zapped", "protocol": target.protocol, "seq": target.seq}

        self._tower_zap_armed = True
        self.bus.publish({"type": "tower_zap_armed", "armed": True})
        return {"action": "armed"}

    def _consume_tower_zap(self) -> bool:
        if not self._tower_zap_armed:
            return False
        self._tower_zap_armed = False
        self.bus.publish({"type": "tower_zap_armed", "armed": False})
        return True

    def _compute_transit_ms(self) -> tuple[float, bool]:
        base = self.config.latency_ms
        jitter = self.config.jitter_ms
        delay = max(0.0, base + (self.rng.uniform(-jitter, jitter) if jitter > 0 else 0.0))
        reordered = False
        if self.config.reorder_pct > 0 and self.rng.random() * 100.0 < self.config.reorder_pct:
            delay += self.rng.uniform(100.0, 240.0)
            reordered = True
        return delay, reordered

    async def _wait_transit(self, protocol: str, seq: int, sim_ms: float) -> bool:
        """Wait for scaled transit duration; returns True if manually zapped mid-flight."""
        duration_s = max(0.0, (sim_ms / self.config.speed_scale) / 1000.0)
        zap_ev = asyncio.Event()
        entry = _InFlightPacket(
            protocol=protocol,
            seq=seq,
            started_at=time.monotonic(),
            duration_s=duration_s,
            zap_event=zap_ev,
        )
        key = (protocol, seq)
        self._in_flight[key] = entry
        try:
            if duration_s <= 0.0:
                await asyncio.sleep(0)
            else:
                try:
                    await asyncio.wait_for(zap_ev.wait(), timeout=duration_s)
                except TimeoutError:
                    pass
            return entry.zapped
        finally:
            if self._in_flight.get(key) is entry:
                self._in_flight.pop(key, None)

    def _spawn(self, coro, name: str) -> asyncio.Task:
        task = asyncio.create_task(coro, name=name)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return task

    async def start(self) -> tuple[int, int]:
        """Bind real TCP and UDP relay sockets and start forwarding loops."""
        tcp_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        tcp_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        tcp_sock.bind((self.bind_host, self.tcp_listen_port))
        tcp_sock.listen(16)
        tcp_sock.setblocking(False)
        self._tcp_listen_sock = tcp_sock
        self.tcp_listen_port = tcp_sock.getsockname()[1]

        udp_sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        udp_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        udp_sock.bind((self.bind_host, self.udp_listen_port))
        udp_sock.setblocking(False)
        self._udp_listen_sock = udp_sock
        self.udp_listen_port = udp_sock.getsockname()[1]

        udp_out = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        udp_out.setblocking(False)
        self._udp_out_sock = udp_out

        self._accept_task = asyncio.create_task(self._tcp_accept_loop(), name="relay-tcp-accept")
        self._udp_task = asyncio.create_task(self._udp_recv_loop(), name="relay-udp-recv")
        return self.tcp_listen_port, self.udp_listen_port

    async def _tcp_accept_loop(self) -> None:
        loop = asyncio.get_running_loop()
        assert self._tcp_listen_sock is not None
        try:
            while True:
                conn, peer = await loop.sock_accept(self._tcp_listen_sock)
                conn.setblocking(False)
                self._spawn(self._handle_tcp_client(conn, peer), f"relay-tcp-conn-{peer}")
        except asyncio.CancelledError:
            raise
        except OSError:
            pass

    async def _emit_handshake(self, peer_port: int) -> None:
        step_s = max(0.015, min(0.14, (self.config.latency_ms * 0.5) / 1000.0)) / self.config.speed_scale
        for phase in ("SYN", "SYN-ACK", "ACK"):
            self.bus.publish(
                {
                    "type": "tcp_handshake",
                    "protocol": "tcp",
                    "phase": phase,
                    "src_port": peer_port,
                    "dst_port": self.tcp_target[1],
                    "sim_phase_ms": round(step_s * self.config.speed_scale * 1000.0, 1),
                }
            )
            await asyncio.sleep(step_s)

    async def _handle_tcp_client(
        self, client_sock: socket.socket, peer: tuple[str, int]
    ) -> None:
        loop = asyncio.get_running_loop()
        upstream = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        upstream.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        upstream.setblocking(False)

        conn_state = {
            "next_expected_seq": None,
            "hol_buffer": {},
            "in_flight": 0,
            "window_open": asyncio.Event(),
            "drain_lock": asyncio.Lock(),
            "closed": False,
        }
        conn_state["window_open"].set()
        self._active_conns.append(conn_state)
        seg_tasks: set[asyncio.Task] = set()

        try:
            await loop.sock_connect(upstream, self.tcp_target)
            self._spawn(self._emit_handshake(peer[1]), "relay-tcp-handshake")

            while True:
                if conn_state["in_flight"] + len(conn_state["hol_buffer"]) >= MAX_TCP_WINDOW:
                    conn_state["window_open"].clear()
                    await conn_state["window_open"].wait()

                pkt = await recv_tcp_packet(loop, client_sock)
                if pkt is None:
                    break
                if pkt.epoch < self._current_epoch:
                    continue

                from pixelnet.protocol import encode_packet

                raw = encode_packet(pkt)
                if conn_state["next_expected_seq"] is None:
                    conn_state["next_expected_seq"] = pkt.seq

                conn_state["in_flight"] += 1
                t = self._spawn(
                    self._tcp_segment_task(conn_state, upstream, raw, pkt, peer[1]),
                    f"relay-tcp-seg-{pkt.seq}",
                )
                seg_tasks.add(t)
                t.add_done_callback(seg_tasks.discard)
        except (asyncio.CancelledError, OSError):
            pass
        except Exception:
            pass
        finally:
            conn_state["closed"] = True
            conn_state["window_open"].set()
            if conn_state in self._active_conns:
                self._active_conns.remove(conn_state)
            for t in list(seg_tasks):
                t.cancel()
            if seg_tasks:
                await asyncio.gather(*seg_tasks, return_exceptions=True)
            for s in (client_sock, upstream):
                try:
                    s.close()
                except OSError:
                    pass
            self.bus.publish(
                {
                    "type": "tcp_teardown",
                    "protocol": "tcp",
                    "phase": "FIN",
                    "src_port": peer[1],
                    "dst_port": self.tcp_target[1],
                }
            )

    def _release_window_if_ready(self, conn_state: dict) -> None:
        if conn_state["in_flight"] + len(conn_state["hol_buffer"]) < MAX_TCP_WINDOW:
            conn_state["window_open"].set()

    async def _tcp_segment_task(
        self,
        conn_state: dict,
        upstream: socket.socket,
        raw: bytes,
        pkt: Packet,
        src_port: int,
    ) -> None:
        loop = asyncio.get_running_loop()
        total_sim_ms = 0.0
        retries = 0
        try:
            sim_transit_ms, _ = self._compute_transit_ms()
            self.bus.publish(
                {
                    "type": "packet_sent",
                    "protocol": "tcp",
                    "seq": pkt.seq,
                    "epoch": pkt.epoch,
                    "msg_type": int(pkt.msg_type),
                    "src_port": src_port,
                    "dst_port": self.tcp_target[1],
                    "payload_bytes": len(raw),
                    "sim_transit_ms": round(sim_transit_ms, 1),
                }
            )

            while True:
                if conn_state["closed"] or pkt.epoch < self._current_epoch:
                    return

                armed_zap = self._consume_tower_zap()
                prob_drop = (
                    not armed_zap
                    and retries < MAX_RETRY_DROPS
                    and self.config.loss_pct > 0
                    and (self.rng.random() * 100.0 < self.config.loss_pct)
                )

                if armed_zap or prob_drop:
                    half_ms = max(4.0, sim_transit_ms * 0.5)
                    await asyncio.sleep((half_ms / self.config.speed_scale) / 1000.0)
                    reason = "zap" if armed_zap else "loss"
                    total_sim_ms += half_ms
                else:
                    was_zapped = await self._wait_transit("tcp", pkt.seq, sim_transit_ms)
                    if not was_zapped:
                        total_sim_ms += sim_transit_ms
                        break
                    reason = "zap"
                    total_sim_ms += sim_transit_ms * 0.5

                if conn_state["closed"] or pkt.epoch < self._current_epoch:
                    return

                self.bus.publish(
                    {
                        "type": "packet_dropped",
                        "protocol": "tcp",
                        "seq": pkt.seq,
                        "epoch": pkt.epoch,
                        "reason": reason,
                        "src_port": src_port,
                        "dst_port": self.tcp_target[1],
                        "payload_bytes": len(raw),
                    }
                )

                rto_ms = max(220.0, 2.0 * self.config.latency_ms + 120.0)
                self.bus.publish(
                    {
                        "type": "tcp_rto_wait",
                        "protocol": "tcp",
                        "seq": pkt.seq,
                        "epoch": pkt.epoch,
                        "rto_ms": round(rto_ms, 1),
                        "retry": retries + 1,
                    }
                )
                await asyncio.sleep((rto_ms / self.config.speed_scale) / 1000.0)
                if conn_state["closed"] or pkt.epoch < self._current_epoch:
                    return

                total_sim_ms += rto_ms
                retries += 1
                sim_transit_ms, _ = self._compute_transit_ms()
                self.bus.publish(
                    {
                        "type": "tcp_retransmit",
                        "protocol": "tcp",
                        "seq": pkt.seq,
                        "epoch": pkt.epoch,
                        "retry": retries,
                        "src_port": src_port,
                        "dst_port": self.tcp_target[1],
                        "payload_bytes": len(raw),
                        "sim_transit_ms": round(sim_transit_ms, 1),
                    }
                )

            if conn_state["closed"] or pkt.epoch < self._current_epoch:
                return

            conn_state["hol_buffer"][pkt.seq] = (raw, pkt, total_sim_ms, retries, src_port)
            nxt = conn_state["next_expected_seq"]
            if nxt is not None and pkt.seq > nxt:
                self.bus.publish(
                    {
                        "type": "tcp_hol_queued",
                        "protocol": "tcp",
                        "seq": pkt.seq,
                        "epoch": pkt.epoch,
                        "waiting_for": nxt,
                        "queue_depth": len(conn_state["hol_buffer"]),
                    }
                )

            async with conn_state["drain_lock"]:
                while (
                    not conn_state["closed"]
                    and conn_state["next_expected_seq"] is not None
                    and conn_state["next_expected_seq"] in conn_state["hol_buffer"]
                ):
                    seq_now = conn_state["next_expected_seq"]
                    f_raw, f_pkt, f_sim_ms, f_retries, f_src = conn_state["hol_buffer"].pop(
                        seq_now
                    )
                    conn_state["next_expected_seq"] = seq_now + 1
                    await loop.sock_sendall(upstream, f_raw)
                    self.bus.publish(
                        {
                            "type": "relay_delivered",
                            "protocol": "tcp",
                            "seq": f_pkt.seq,
                            "epoch": f_pkt.epoch,
                            "msg_type": int(f_pkt.msg_type),
                            "sim_latency_ms": round(f_sim_ms, 2),
                            "retries": f_retries,
                            "src_port": f_src,
                            "dst_port": self.tcp_target[1],
                            "payload_bytes": len(f_raw),
                            "queue_depth": len(conn_state["hol_buffer"]),
                        }
                    )
                    self.bus.publish(
                        {
                            "type": "tcp_ack",
                            "protocol": "tcp",
                            "seq": f_pkt.seq,
                            "epoch": f_pkt.epoch,
                            "src_port": self.tcp_target[1],
                            "dst_port": f_src,
                        }
                    )
        except (asyncio.CancelledError, OSError):
            pass
        finally:
            conn_state["in_flight"] = max(0, conn_state["in_flight"] - 1)
            self._release_window_if_ready(conn_state)

    async def _udp_recv_loop(self) -> None:
        loop = asyncio.get_running_loop()
        assert self._udp_listen_sock is not None
        try:
            while True:
                raw, peer = await loop.sock_recvfrom(self._udp_listen_sock, 65535)
                try:
                    pkt = decode_packet(raw)
                except Exception:
                    continue
                if pkt.epoch < self._current_epoch:
                    continue
                self._spawn(
                    self._udp_datagram_task(raw, pkt, peer[1]),
                    f"relay-udp-pkt-{pkt.seq}",
                )
        except asyncio.CancelledError:
            raise
        except OSError:
            pass

    async def _udp_datagram_task(self, raw: bytes, pkt: Packet, src_port: int) -> None:
        loop = asyncio.get_running_loop()
        assert self._udp_out_sock is not None
        try:
            sim_transit_ms, reordered = self._compute_transit_ms()
            self.bus.publish(
                {
                    "type": "packet_sent",
                    "protocol": "udp",
                    "seq": pkt.seq,
                    "epoch": pkt.epoch,
                    "msg_type": int(pkt.msg_type),
                    "src_port": src_port,
                    "dst_port": self.udp_target[1],
                    "payload_bytes": len(raw),
                    "sim_transit_ms": round(sim_transit_ms, 1),
                    "reordered": reordered,
                }
            )

            armed_zap = self._consume_tower_zap()
            prob_drop = (
                not armed_zap
                and self.config.loss_pct > 0
                and (self.rng.random() * 100.0 < self.config.loss_pct)
            )
            if armed_zap or prob_drop:
                half_ms = max(4.0, sim_transit_ms * 0.5)
                await asyncio.sleep((half_ms / self.config.speed_scale) / 1000.0)
                if pkt.epoch < self._current_epoch:
                    return
                self.bus.publish(
                    {
                        "type": "packet_dropped",
                        "protocol": "udp",
                        "seq": pkt.seq,
                        "epoch": pkt.epoch,
                        "reason": "zap" if armed_zap else "loss",
                        "src_port": src_port,
                        "dst_port": self.udp_target[1],
                        "payload_bytes": len(raw),
                    }
                )
                return

            was_zapped = await self._wait_transit("udp", pkt.seq, sim_transit_ms)
            if pkt.epoch < self._current_epoch:
                return
            if was_zapped:
                self.bus.publish(
                    {
                        "type": "packet_dropped",
                        "protocol": "udp",
                        "seq": pkt.seq,
                        "epoch": pkt.epoch,
                        "reason": "zap",
                        "src_port": src_port,
                        "dst_port": self.udp_target[1],
                        "payload_bytes": len(raw),
                    }
                )
                return

            await loop.sock_sendto(self._udp_out_sock, raw, self.udp_target)
            self.bus.publish(
                {
                    "type": "relay_delivered",
                    "protocol": "udp",
                    "seq": pkt.seq,
                    "epoch": pkt.epoch,
                    "msg_type": int(pkt.msg_type),
                    "sim_latency_ms": round(sim_transit_ms, 2),
                    "retries": 0,
                    "src_port": src_port,
                    "dst_port": self.udp_target[1],
                    "payload_bytes": len(raw),
                }
            )
        except (asyncio.CancelledError, OSError):
            pass

    async def stop(self) -> None:
        """Cancel relay tasks and close all TCP/UDP relay sockets."""
        for t in (self._accept_task, self._udp_task):
            if t is not None:
                t.cancel()
        for t in list(self._tasks):
            t.cancel()
        for s in (self._tcp_listen_sock, self._udp_listen_sock, self._udp_out_sock):
            if s is not None:
                try:
                    s.close()
                except OSError:
                    pass
        self._tcp_listen_sock = None
        self._udp_listen_sock = None
        self._udp_out_sock = None
        all_tasks = [t for t in (self._accept_task, self._udp_task, *self._tasks) if t is not None]
        if all_tasks:
            await asyncio.gather(*all_tasks, return_exceptions=True)
        self._accept_task = None
        self._udp_task = None
        self._tasks.clear()
        self._in_flight.clear()
