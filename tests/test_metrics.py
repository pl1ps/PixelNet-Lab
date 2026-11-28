import unittest

from pixelnet.metrics import (
    DRAW_COLS,
    MetricsTracker,
    MirrorState,
    compute_active_pixel_accuracy,
    compute_arena_drift,
)
from pixelnet.protocol import MsgType, Packet


class TestMetrics(unittest.TestCase):
    def test_active_pixel_accuracy_empty_and_partial_loss(self):
        c = MirrorState()
        s = MirrorState()
        self.assertEqual(compute_active_pixel_accuracy(c.draw_grid, s.draw_grid), 100.0)
        for i in range(50):
            x, y = i % DRAW_COLS, i // DRAW_COLS
            c.draw_grid[y][x] = "#38e8ff"
            if i < 37:
                s.draw_grid[y][x] = "#38e8ff"
        self.assertAlmostEqual(
            compute_active_pixel_accuracy(c.draw_grid, s.draw_grid), 74.0, places=2
        )

    def test_active_pixel_accuracy_penalizes_missed_erasure_and_wrong_color(self):
        c = MirrorState()
        s = MirrorState()
        c.draw_grid[0][0] = "#ff5577"
        s.draw_grid[0][0] = "#ffb347"
        s.draw_grid[0][1] = "#ff5577"
        self.assertEqual(compute_active_pixel_accuracy(c.draw_grid, s.draw_grid), 0.0)

    def test_arena_drift_and_epoch_guard(self):
        c = MirrorState()
        s = MirrorState()
        c.reset(mode="arena", epoch=2)
        s.reset(mode="arena", epoch=2)
        c.apply_packet(
            Packet(MsgType.ARENA_MOVE, 1, 2, 10, {"x": 6.0, "y": 8.0, "dir": "right", "frame": 1})
        )
        s.apply_packet(
            Packet(MsgType.ARENA_MOVE, 1, 2, 10, {"x": 3.0, "y": 4.0, "dir": "right", "frame": 1})
        )
        self.assertAlmostEqual(compute_arena_drift(c, s), 5.0, places=4)
        applied = s.apply_packet(Packet(MsgType.ARENA_MOVE, 2, 1, 11, {"x": 0.0, "y": 0.0}))
        self.assertFalse(applied)
        self.assertEqual((s.arena_x, s.arena_y), (3.0, 4.0))

    def test_metrics_tracker_overhead_and_virtual_latency_invariance(self):
        m = MetricsTracker()
        m.record_send("tcp", 30)
        m.record_send("udp", 30)
        m.record_delivery("tcp", sim_latency_ms=100.0)
        m.record_delivery("udp", sim_latency_ms=100.0, out_of_order=True)
        pt = m.sample_history(now_s=10.0)
        snap = m.snapshot()
        self.assertEqual(snap["tcp"]["header_bytes_per_pkt"], 20)
        self.assertEqual(snap["udp"]["header_bytes_per_pkt"], 8)
        self.assertEqual(snap["tcp"]["avg_latency_ms"], 100.0)
        self.assertEqual(snap["udp"]["out_of_order"], 1)
        self.assertEqual(snap["tcp"]["delivery_rate_pct"], 100.0)
        self.assertEqual(pt["tcp_latency_ms"], 100.0)

    def test_video_frame_slices_and_lag_frames(self):
        m = MetricsTracker()
        m.reset(mode="video", epoch=2)
        m.client_state.apply_packet(
            Packet(MsgType.VIDEO_FRAME, 1, 2, 100, {"frame_id": 10, "scene": "campfire", "slice_idx": 1, "t": 2.5})
        )
        m.tcp_state.apply_packet(
            Packet(MsgType.VIDEO_FRAME, 1, 2, 100, {"frame_id": 6, "scene": "campfire", "slice_idx": 1, "t": 1.5})
        )
        m.udp_state.apply_packet(
            Packet(MsgType.VIDEO_FRAME, 1, 2, 100, {"frame_id": 10, "scene": "campfire", "slice_idx": 1, "t": 2.5})
        )
        snap = m.snapshot()
        self.assertEqual(m.client_state.video_slices[1], 2.5)
        self.assertEqual(snap["tcp"]["video_lag_frames"], 4)
        self.assertEqual(snap["udp"]["video_lag_frames"], 0)
