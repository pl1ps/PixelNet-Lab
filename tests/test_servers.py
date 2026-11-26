import asyncio
import socket
import unittest

from pixelnet.event_bus import EventBus
from pixelnet.protocol import MsgType, Packet, encode_packet
from pixelnet.tcp_server import TCPServer
from pixelnet.telemetry import TelemetryListener, TelemetryPublisher
from pixelnet.udp_server import UDPServer


class TestRealServers(unittest.IsolatedAsyncioTestCase):
    async def test_tcp_server_real_socket_and_reconnect(self):
        bus = EventBus()
        q = bus.subscribe()
        srv = TCPServer("127.0.0.1", 0, bus=bus)
        port = await srv.start()
        loop = asyncio.get_running_loop()
        try:
            for seq, x in [(1, 5.0), (2, 8.0)]:
                sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                sock.setblocking(False)
                await loop.sock_connect(sock, ("127.0.0.1", port))
                await loop.sock_sendall(
                    sock,
                    encode_packet(
                        Packet(
                            MsgType.ARENA_MOVE,
                            seq,
                            1,
                            100,
                            {"x": x, "y": 4.0, "dir": "right", "frame": 0},
                        )
                    ),
                )
                sock.close()
                ev = await asyncio.wait_for(q.get(), timeout=1.0)
                self.assertEqual(ev["type"], "server_packet_delivered")
                self.assertEqual(ev["protocol"], "tcp")
                self.assertEqual(ev["seq"], seq)
            self.assertEqual(srv.state.arena_x, 8.0)
        finally:
            await srv.stop()

    async def test_udp_server_detects_out_of_order_and_ignores_malformed(self):
        bus = EventBus()
        q = bus.subscribe()
        srv = UDPServer("127.0.0.1", 0, bus=bus)
        port = await srv.start()
        loop = asyncio.get_running_loop()
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setblocking(False)
        try:
            await loop.sock_sendto(sock, b"NOT_A_PACKET", ("127.0.0.1", port))
            for seq, x in [(1, 2.0), (3, 6.0), (2, 4.0)]:
                await loop.sock_sendto(
                    sock,
                    encode_packet(
                        Packet(
                            MsgType.ARENA_MOVE,
                            seq,
                            1,
                            100,
                            {"x": x, "y": 2.0, "dir": "left", "frame": 0},
                        )
                    ),
                    ("127.0.0.1", port),
                )
            events = [await asyncio.wait_for(q.get(), timeout=1.0) for _ in range(3)]
            self.assertFalse(events[0]["out_of_order"])
            self.assertFalse(events[1]["out_of_order"])
            self.assertTrue(events[2]["out_of_order"])
            self.assertEqual(srv.state.arena_x, 4.0)
        finally:
            sock.close()
            await srv.stop()

    async def test_stale_epoch_ignored_and_telemetry_uplink(self):
        bus = EventBus()
        q = bus.subscribe()
        listener = TelemetryListener("127.0.0.1", 0, bus)
        tport = await listener.start()
        pub = TelemetryPublisher("127.0.0.1", tport)
        srv = UDPServer("127.0.0.1", 0, telemetry=pub)
        uport = await srv.start()
        srv.reset_state(mode="draw", epoch=3)
        loop = asyncio.get_running_loop()
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.setblocking(False)
        try:
            await loop.sock_sendto(
                sock,
                encode_packet(
                    Packet(MsgType.DRAW_PIXEL, 1, 2, 10, {"x": 1, "y": 1, "color": "#fff"})
                ),
                ("127.0.0.1", uport),
            )
            await loop.sock_sendto(
                sock,
                encode_packet(
                    Packet(MsgType.DRAW_PIXEL, 2, 3, 20, {"x": 2, "y": 2, "color": "#38e8ff"})
                ),
                ("127.0.0.1", uport),
            )
            ev = await asyncio.wait_for(q.get(), timeout=1.0)
            self.assertEqual(ev["seq"], 2)
            self.assertIsNone(srv.state.draw_grid[1][1])
            self.assertEqual(srv.state.draw_grid[2][2], "#38e8ff")
        finally:
            sock.close()
            await srv.stop()
            await pub.close()
            await listener.stop()
