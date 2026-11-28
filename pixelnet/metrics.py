"""Mirror state tracking, active-cell pixel accuracy, and rolling metrics."""

from __future__ import annotations

import math
import time
from collections import deque
from dataclasses import dataclass, field

from pixelnet.protocol import (
    HEADER_SIZE,
    TCP_HEADER_BYTES,
    UDP_HEADER_BYTES,
    MsgType,
    Packet,
)

ARENA_COLS = 20
ARENA_ROWS = 14
DRAW_COLS = 24
DRAW_ROWS = 18


def _blank_grid() -> list[list[str | None]]:
    return [[None for _ in range(DRAW_COLS)] for _ in range(DRAW_ROWS)]


@dataclass
class MirrorState:
    """Replicated client/server world state for Character Arena and Pixel Drawing."""

    mode: str = "arena"
    epoch: int = 1
    arena_x: float = 9.0
    arena_y: float = 6.0
    arena_dir: str = "down"
    arena_frame: int = 0
    draw_grid: list[list[str | None]] = field(default_factory=_blank_grid)
    video_scene: str = "sunset"
    video_frame_id: int = 0
    video_t: float = 0.0
    video_slices: list[float | None] = field(default_factory=lambda: [None, None, None])

    def reset(self, mode: str | None = None, epoch: int | None = None) -> None:
        """Reset arena position, video stream state, and clear the pixel drawing grid."""
        if mode in ("arena", "draw", "video"):
            self.mode = mode
        if epoch is not None:
            self.epoch = epoch
        self.arena_x = 9.0
        self.arena_y = 6.0
        self.arena_dir = "down"
        self.arena_frame = 0
        self.draw_grid = _blank_grid()
        self.video_frame_id = 0
        self.video_t = 0.0
        self.video_slices = [None, None, None]

    def apply_packet(self, packet: Packet) -> bool:
        """Apply a packet if its epoch is current or newer; returns False if stale."""
        if packet.epoch < self.epoch:
            return False
        if packet.epoch > self.epoch:
            self.epoch = packet.epoch

        mt = packet.msg_type
        p = packet.payload
        if mt == MsgType.ARENA_MOVE:
            x = float(p.get("x", self.arena_x))
            y = float(p.get("y", self.arena_y))
            self.arena_x = max(0.0, min(float(ARENA_COLS - 1), x))
            self.arena_y = max(0.0, min(float(ARENA_ROWS - 1), y))
            direction = p.get("dir")
            if direction in ("up", "down", "left", "right"):
                self.arena_dir = direction
            self.arena_frame = int(p.get("frame", self.arena_frame)) & 1
            return True

        if mt == MsgType.DRAW_PIXEL:
            cx = int(p.get("x", -1))
            cy = int(p.get("y", -1))
            color = p.get("color")
            if color is not None and not isinstance(color, str):
                color = None
            brush = 2 if int(p.get("brush", 1)) == 2 else 1
            for dy in range(brush):
                for dx in range(brush):
                    tx, ty = cx + dx, cy + dy
                    if 0 <= tx < DRAW_COLS and 0 <= ty < DRAW_ROWS:
                        self.draw_grid[ty][tx] = color
            return True

        if mt == MsgType.DRAW_CLEAR:
            self.draw_grid = _blank_grid()
            return True

        if mt == MsgType.MODE_SYNC:
            new_mode = p.get("mode")
            if new_mode in ("arena", "draw", "video"):
                self.mode = new_mode
            if p.get("clear"):
                self.draw_grid = _blank_grid()
            if p.get("reset_pos"):
                self.arena_x = 9.0
                self.arena_y = 6.0
                self.arena_dir = "down"
                self.arena_frame = 0
                self.video_frame_id = 0
                self.video_t = 0.0
                self.video_slices = [None, None, None]
            return True

        if mt == MsgType.VIDEO_FRAME:
            scene = p.get("scene")
            if scene in ("sunset", "lab", "campfire"):
                self.video_scene = scene
            frame_id = int(p.get("frame_id", self.video_frame_id))
            t_val = float(p.get("t", self.video_t))
            slice_idx = int(p.get("slice_idx", -1))
            if frame_id >= self.video_frame_id:
                self.video_frame_id = frame_id
                self.video_t = t_val
            if 0 <= slice_idx < 3:
                self.video_slices[slice_idx] = t_val
            return True

        return False

    def to_dict(self) -> dict:
        """Serialize state for UI hydration and telemetry snapshots."""
        return {
            "mode": self.mode,
            "epoch": self.epoch,
            "arena_x": round(self.arena_x, 3),
            "arena_y": round(self.arena_y, 3),
            "arena_dir": self.arena_dir,
            "arena_frame": self.arena_frame,
            "draw_grid": [row[:] for row in self.draw_grid],
            "video_scene": self.video_scene,
            "video_frame_id": self.video_frame_id,
            "video_t": round(self.video_t, 3),
            "video_slices": list(self.video_slices),
        }


def compute_active_pixel_accuracy(
    client_grid: list[list[str | None]],
    server_grid: list[list[str | None]],
) -> float:
    """Compare active (non-blank) cells between client and server drawing grids."""
    union = 0
    matching = 0
    for y in range(DRAW_ROWS):
        c_row = client_grid[y]
        s_row = server_grid[y]
        for x in range(DRAW_COLS):
            c_val = c_row[x]
            s_val = s_row[x]
            if c_val is not None or s_val is not None:
                union += 1
                if c_val is not None and c_val == s_val:
                    matching += 1
    if union == 0:
        return 100.0
    return round((matching / union) * 100.0, 2)


def compute_arena_drift(client_state: MirrorState, server_state: MirrorState) -> float:
    """Compute Euclidean distance in arena tile units between client and server sprites."""
    return round(
        math.hypot(
            client_state.arena_x - server_state.arena_x,
            client_state.arena_y - server_state.arena_y,
        ),
        3,
    )


@dataclass
class _ProtoCounters:
    header_bytes_per_pkt: int
    sent: int = 0
    delivered: int = 0
    dropped: int = 0
    retransmitted: int = 0
    out_of_order: int = 0
    hol_stalls: int = 0
    hol_queue_depth: int = 0
    header_bytes_total: int = 0
    payload_bytes_total: int = 0
    latencies_ms: deque[float] = field(default_factory=lambda: deque(maxlen=50))

    def avg_latency_ms(self) -> float:
        if not self.latencies_ms:
            return 0.0
        return round(sum(self.latencies_ms) / len(self.latencies_ms), 1)

    def last_latency_ms(self) -> float:
        if not self.latencies_ms:
            return 0.0
        return round(self.latencies_ms[-1], 1)

    def delivery_rate_pct(self) -> float:
        if self.sent == 0:
            return 100.0
        return round(min(100.0, (self.delivered / self.sent) * 100.0), 1)


class MetricsTracker:
    """Aggregates TCP vs UDP delivery, overhead, virtual latency, and mirror accuracy."""

    def __init__(self) -> None:
        self.client_state = MirrorState()
        self.tcp_state = MirrorState()
        self.udp_state = MirrorState()
        self._protos = {
            "tcp": _ProtoCounters(header_bytes_per_pkt=TCP_HEADER_BYTES),
            "udp": _ProtoCounters(header_bytes_per_pkt=UDP_HEADER_BYTES),
        }
        self.history: list[dict] = []

    def reset(self, mode: str | None = None, epoch: int | None = None) -> None:
        """Reset mirror states, counters, and rolling history."""
        self.client_state.reset(mode=mode, epoch=epoch)
        self.tcp_state.reset(mode=mode, epoch=epoch)
        self.udp_state.reset(mode=mode, epoch=epoch)
        self._protos = {
            "tcp": _ProtoCounters(header_bytes_per_pkt=TCP_HEADER_BYTES),
            "udp": _ProtoCounters(header_bytes_per_pkt=UDP_HEADER_BYTES),
        }
        self.history.clear()

    def record_send(self, protocol: str, payload_bytes: int) -> None:
        c = self._protos[protocol]
        c.sent += 1
        c.header_bytes_total += c.header_bytes_per_pkt
        c.payload_bytes_total += max(0, payload_bytes)

    def record_delivery(
        self, protocol: str, sim_latency_ms: float, out_of_order: bool = False
    ) -> None:
        c = self._protos[protocol]
        c.delivered += 1
        c.latencies_ms.append(max(0.0, float(sim_latency_ms)))
        if out_of_order:
            c.out_of_order += 1

    def record_drop(self, protocol: str) -> None:
        self._protos[protocol].dropped += 1

    def record_retransmit(self, protocol: str) -> None:
        c = self._protos[protocol]
        c.retransmitted += 1
        c.header_bytes_total += c.header_bytes_per_pkt

    def record_hol_stall(self, queue_depth: int) -> None:
        c = self._protos["tcp"]
        c.hol_stalls += 1
        c.hol_queue_depth = max(0, queue_depth)

    def set_hol_queue_depth(self, queue_depth: int) -> None:
        self._protos["tcp"].hol_queue_depth = max(0, queue_depth)

    def _proto_snapshot(self, protocol: str) -> dict:
        c = self._protos[protocol]
        srv_state = self.tcp_state if protocol == "tcp" else self.udp_state
        accuracy = compute_active_pixel_accuracy(
            self.client_state.draw_grid, srv_state.draw_grid
        )
        drift = compute_arena_drift(self.client_state, srv_state)
        video_lag = max(0, self.client_state.video_frame_id - srv_state.video_frame_id)
        return {
            "sent": c.sent,
            "delivered": c.delivered,
            "dropped": c.dropped,
            "retransmitted": c.retransmitted,
            "out_of_order": c.out_of_order,
            "hol_stalls": c.hol_stalls,
            "hol_queue_depth": c.hol_queue_depth,
            "delivery_rate_pct": c.delivery_rate_pct(),
            "avg_latency_ms": c.avg_latency_ms(),
            "last_latency_ms": c.last_latency_ms(),
            "header_bytes_per_pkt": c.header_bytes_per_pkt,
            "wire_frame_overhead_bytes": HEADER_SIZE,
            "header_bytes_total": c.header_bytes_total,
            "payload_bytes_total": c.payload_bytes_total,
            "accuracy_pct": accuracy,
            "drift_tiles": drift,
            "video_lag_frames": video_lag,
        }

    def sample_history(self, now_s: float | None = None) -> dict:
        """Record a rolling 60-second snapshot point for sparkline graphs."""
        ts = time.monotonic() if now_s is None else now_s
        tcp_snap = self._proto_snapshot("tcp")
        udp_snap = self._proto_snapshot("udp")
        mode = self.client_state.mode
        point = {
            "t": round(ts, 2),
            "tcp_latency_ms": tcp_snap["avg_latency_ms"],
            "udp_latency_ms": udp_snap["avg_latency_ms"],
            "tcp_delivery_pct": tcp_snap["delivery_rate_pct"],
            "udp_delivery_pct": udp_snap["delivery_rate_pct"],
            "tcp_accuracy_pct": tcp_snap["accuracy_pct"] if mode == "draw" else tcp_snap["delivery_rate_pct"],
            "udp_accuracy_pct": udp_snap["accuracy_pct"] if mode == "draw" else udp_snap["delivery_rate_pct"],
        }
        self.history.append(point)
        cutoff = ts - 60.0
        while self.history and self.history[0]["t"] < cutoff:
            self.history.pop(0)
        return point

    def snapshot(self) -> dict:
        """Return full current metrics snapshot for both protocols."""
        return {
            "mode": self.client_state.mode,
            "epoch": self.client_state.epoch,
            "tcp": self._proto_snapshot("tcp"),
            "udp": self._proto_snapshot("udp"),
            "history": self.history[-120:],
        }
