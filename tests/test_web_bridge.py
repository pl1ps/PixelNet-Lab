import asyncio
import json
import struct
import tempfile
import unittest
from pathlib import Path

from pixelnet.client import DualProtocolClient
from pixelnet.event_bus import EventBus
from pixelnet.fault_relay import FaultRelay
from pixelnet.metrics import MetricsTracker
from pixelnet.tcp_server import TCPServer
from pixelnet.udp_server import UDPServer
from pixelnet.web_bridge import WebBridge, compute_ws_accept


def _pack_masked_text(text: str) -> bytes:
    data = text.encode("utf-8")
    mask = b"\x12\x34\x56\x78"
    n = len(data)
    if n < 126:
        hdr = bytes([0x81, 0x80 | n])
    else:
        hdr = bytes([0x81, 0x80 | 126]) + struct.pack("!H", n)
    masked = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
    return hdr + mask + masked


class TestWebBridge(unittest.IsolatedAsyncioTestCase):
    async def test_ws_accept_rfc6455_vector(self):
        self.assertEqual(
            compute_ws_accept("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=",
        )

    async def test_static_serving_path_traversal_and_ws_extended_frame(self):
        with tempfile.TemporaryDirectory() as tmp:
            web_dir = Path(tmp) / "web"
            web_dir.mkdir()
            (web_dir / "index.html").write_text("<h1>PixelNet</h1>", encoding="utf-8")
            (Path(tmp) / "secret.txt").write_text("TOP_SECRET", encoding="utf-8")

            bus = EventBus()
            metrics = MetricsTracker()
            tcp_srv = TCPServer("127.0.0.1", 0, bus=bus)
            udp_srv = UDPServer("127.0.0.1", 0, bus=bus)
            tp, up = await tcp_srv.start(), await udp_srv.start()
            relay = FaultRelay(
                "127.0.0.1", 0, 0, ("127.0.0.1", tp), ("127.0.0.1", up), bus=bus
            )
            rtp, rup = await relay.start()
            client = DualProtocolClient(("127.0.0.1", rtp), ("127.0.0.1", rup), bus=bus)
            await client.start()
            bridge = WebBridge(
                "127.0.0.1", 0, web_dir, bus, metrics, relay, client, tcp_srv, udp_srv
            )
            wport = await bridge.start()
            try:
                r, w = await asyncio.open_connection("127.0.0.1", wport)
                w.write(b"GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
                await w.drain()
                resp = await r.read()
                w.close()
                self.assertIn(b"200 OK", resp)
                self.assertIn(b"PixelNet", resp)

                r, w = await asyncio.open_connection("127.0.0.1", wport)
                w.write(
                    b"GET /../secret.txt HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"
                )
                await w.drain()
                resp = await r.read()
                w.close()
                self.assertNotIn(b"TOP_SECRET", resp)
                self.assertTrue(b"403" in resp or b"404" in resp)

                r, w = await asyncio.open_connection("127.0.0.1", wport)
                w.write(
                    b"GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\n"
                    b"Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                    b"Sec-WebSocket-Version: 13\r\n\r\n"
                )
                await w.drain()
                hdr = await r.readuntil(b"\r\n\r\n")
                self.assertIn(b"101 Switching Protocols", hdr)
                self.assertIn(b"s3pPLMBiTxaQ9kYGzzhZRbK+xOo=", hdr)

                big_cmd = json.dumps(
                    {
                        "action": "set_relay_config",
                        "loss_pct": 25.0,
                        "latency_ms": 80.0,
                        "jitter_ms": 20.0,
                        "reorder_pct": 10.0,
                        "speed_scale": 0.5,
                        "pad": "x" * 160,
                    }
                )
                self.assertGreater(len(big_cmd), 126)
                w.write(_pack_masked_text(big_cmd))
                await w.drain()
                await asyncio.sleep(0.1)
                self.assertEqual(relay.config.loss_pct, 25.0)
                self.assertEqual(relay.config.speed_scale, 0.5)
                w.close()
            finally:
                await bridge.stop()
                await client.stop()
                await relay.stop()
                await tcp_srv.stop()
                await udp_srv.stop()

    async def test_real_web_assets_and_full_ws_arena_draw_lifecycle(self):
        real_web_dir = Path(__file__).resolve().parent.parent / "web"
        bus = EventBus()
        metrics = MetricsTracker()
        tcp_srv = TCPServer("127.0.0.1", 0, bus=bus)
        udp_srv = UDPServer("127.0.0.1", 0, bus=bus)
        tp, up = await tcp_srv.start(), await udp_srv.start()
        relay = FaultRelay(
            "127.0.0.1", 0, 0, ("127.0.0.1", tp), ("127.0.0.1", up), bus=bus
        )
        rtp, rup = await relay.start()
        client = DualProtocolClient(("127.0.0.1", rtp), ("127.0.0.1", rup), bus=bus)
        await client.start()
        bridge = WebBridge(
            "127.0.0.1", 0, real_web_dir, bus, metrics, relay, client, tcp_srv, udp_srv
        )
        wport = await bridge.start()
        try:
            for asset in ("/", "/styles.css", "/js/app.js", "/js/arena.js", "/js/draw.js", "/js/highway.js", "/js/sprites.js", "/js/sfx.js", "/js/inspector.js", "/js/charts.js", "/js/ws.js"):
                r, w = await asyncio.open_connection("127.0.0.1", wport)
                w.write(f"GET {asset} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n".encode())
                await w.drain()
                resp = await r.read()
                w.close()
                self.assertIn(b"200 OK", resp, f"Asset failed: {asset}")

            r, w = await asyncio.open_connection("127.0.0.1", wport)
            w.write(
                b"GET /ws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\n"
                b"Connection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n"
                b"Sec-WebSocket-Version: 13\r\n\r\n"
            )
            await w.drain()
            await r.readuntil(b"\r\n\r\n")

            # Switch to Draw mode, set 100% loss so UDP drops while TCP recovers 100%
            w.write(_pack_masked_text(json.dumps({"action": "set_mode", "mode": "draw"})))
            w.write(_pack_masked_text(json.dumps({"action": "set_relay_config", "loss_pct": 100.0, "latency_ms": 5.0})))
            w.write(_pack_masked_text(json.dumps({"action": "send_draw_pixel", "x": 4, "y": 5, "color": "#ff5577", "brush": 1})))
            w.write(_pack_masked_text(json.dumps({"action": "zap_tower"})))
            await w.drain()
            await asyncio.sleep(0.75)

            snap = metrics.snapshot()
            self.assertEqual(snap["mode"], "draw")
            self.assertEqual(snap["tcp"]["accuracy_pct"], 100.0)
            self.assertEqual(snap["udp"]["accuracy_pct"], 0.0)
            self.assertGreaterEqual(snap["udp"]["dropped"], 1)
            w.close()
        finally:
            await bridge.stop()
            await client.stop()
            await relay.stop()
            await tcp_srv.stop()
            await udp_srv.stop()
