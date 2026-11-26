import asyncio
import random
import unittest

from pixelnet.client import DualProtocolClient
from pixelnet.event_bus import EventBus
from pixelnet.fault_relay import MAX_TCP_WINDOW, FaultRelay, RelayConfig
from pixelnet.protocol import MsgType
from pixelnet.tcp_server import TCPServer
from pixelnet.udp_server import UDPServer


class TestSocketsE2E(unittest.IsolatedAsyncioTestCase):
    async def _boot_stack(self, config: RelayConfig, seed: int = 1):
        bus = EventBus()
        tcp_srv = TCPServer("127.0.0.1", 0, bus=bus)
        udp_srv = UDPServer("127.0.0.1", 0, bus=bus)
        tcp_port = await tcp_srv.start()
        udp_port = await udp_srv.start()
        relay = FaultRelay(
            "127.0.0.1",
            0,
            0,
            ("127.0.0.1", tcp_port),
            ("127.0.0.1", udp_port),
            bus=bus,
            config=config,
            rng=random.Random(seed),
        )
        rtcp, rudp = await relay.start()
        client = DualProtocolClient(("127.0.0.1", rtcp), ("127.0.0.1", rudp), bus=bus)
        await client.start(auto_connect_tcp=True)
        return bus, tcp_srv, udp_srv, relay, client

    async def test_udp_100pct_loss_and_reorder(self):
        bus, tcp_srv, udp_srv, relay, client = await self._boot_stack(
            RelayConfig(loss_pct=100.0, latency_ms=5.0)
        )
        try:
            for i in range(5):
                await client.send_action(
                    MsgType.DRAW_PIXEL, {"x": i, "y": 0, "color": "#fff"}
                )
            await asyncio.sleep(0.15)
            self.assertIsNone(udp_srv.state.draw_grid[0][0])

            relay.update_config(
                loss_pct=0.0, latency_ms=10.0, jitter_ms=0.0, reorder_pct=50.0
            )
            q = bus.subscribe()
            for i in range(10):
                await client.send_action(
                    MsgType.ARENA_MOVE,
                    {"x": float(i), "y": 1.0, "dir": "right", "frame": 0},
                )
                await asyncio.sleep(0.015)
            await asyncio.sleep(0.45)
            udp_events = []
            while not q.empty():
                ev = q.get_nowait()
                if ev.get("type") == "server_packet_delivered" and ev.get("protocol") == "udp":
                    udp_events.append(ev)
            self.assertTrue(any(e["out_of_order"] for e in udp_events))
        finally:
            await client.stop()
            await relay.stop()
            await tcp_srv.stop()
            await udp_srv.stop()

    async def test_tcp_pipelined_hol_rto_and_retry_cap(self):
        bus, tcp_srv, udp_srv, relay, client = await self._boot_stack(
            RelayConfig(loss_pct=0.0, latency_ms=40.0, speed_scale=1.0)
        )
        q = bus.subscribe()
        try:
            relay.zap_tower()
            for x in [1.0, 2.0, 3.0]:
                await client.send_action(
                    MsgType.ARENA_MOVE,
                    {"x": x, "y": 2.0, "dir": "right", "frame": 0},
                )
                await asyncio.sleep(0.01)
            await asyncio.sleep(0.55)
            delivered_seqs = []
            saw_hol = False
            saw_retry = False
            while not q.empty():
                ev = q.get_nowait()
                if ev.get("type") == "tcp_hol_queued":
                    saw_hol = True
                elif ev.get("type") == "tcp_retransmit":
                    saw_retry = True
                elif ev.get("type") == "server_packet_delivered" and ev.get("protocol") == "tcp":
                    delivered_seqs.append(ev["seq"])
            self.assertTrue(saw_hol)
            self.assertTrue(saw_retry)
            self.assertEqual(delivered_seqs, [1, 2, 3])
            self.assertEqual(tcp_srv.state.arena_x, 3.0)
        finally:
            await client.stop()
            await relay.stop()
            await tcp_srv.stop()
            await udp_srv.stop()

    async def test_tcp_disconnect_rejects_while_udp_continues_and_slowmo_sim_latency(self):
        bus, tcp_srv, udp_srv, relay, client = await self._boot_stack(
            RelayConfig(loss_pct=0.0, latency_ms=40.0, speed_scale=0.5)
        )
        q = bus.subscribe()
        try:
            await client.disconnect_tcp()
            await client.send_action(
                MsgType.ARENA_MOVE, {"x": 15.0, "y": 5.0, "dir": "up", "frame": 0}
            )
            await asyncio.sleep(0.15)
            self.assertEqual(udp_srv.state.arena_x, 15.0)
            self.assertNotEqual(tcp_srv.state.arena_x, 15.0)

            await client.connect_tcp()
            await client.send_action(
                MsgType.ARENA_MOVE, {"x": 11.0, "y": 5.0, "dir": "up", "frame": 0}
            )
            await asyncio.sleep(0.25)
            latencies = []
            saw_rejected = False
            while not q.empty():
                ev = q.get_nowait()
                if ev.get("type") == "tcp_rejected":
                    saw_rejected = True
                if ev.get("type") == "relay_delivered" and ev.get("protocol") == "tcp":
                    latencies.append(ev["sim_latency_ms"])
            self.assertTrue(saw_rejected)
            self.assertTrue(latencies and latencies[-1] < 60.0)
        finally:
            await client.stop()
            await relay.stop()
            await tcp_srv.stop()
            await udp_srv.stop()

    async def test_zero_latency_tower_zap_and_tcp_backpressure_does_not_stall_udp(self):
        bus, tcp_srv, udp_srv, relay, client = await self._boot_stack(
            RelayConfig(loss_pct=0.0, latency_ms=0.0)
        )
        try:
            res = relay.zap_tower()
            self.assertEqual(res["action"], "armed")
            await client.send_action(
                MsgType.DRAW_PIXEL, {"x": 3, "y": 3, "color": "#38e8ff"}
            )
            await asyncio.sleep(0.35)
            self.assertEqual(tcp_srv.state.draw_grid[3][3], "#38e8ff")

            relay.update_config(loss_pct=60.0, latency_ms=20.0)
            for i in range(MAX_TCP_WINDOW + 10):
                await client.send_action(
                    MsgType.ARENA_MOVE,
                    {"x": float(i % 20), "y": 3.0, "dir": "right", "frame": 0},
                )
            await asyncio.sleep(0.15)
            self.assertEqual(udp_srv.state.arena_y, 3.0)
        finally:
            await client.stop()
            await relay.stop()
            await tcp_srv.stop()
            await udp_srv.stop()
