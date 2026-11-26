import asyncio
import socket
import struct
import unittest

from pixelnet.event_bus import EventBus
from pixelnet.protocol import (
    HEADER_FMT,
    HEADER_SIZE,
    MAGIC,
    VERSION,
    MsgType,
    Packet,
    ProtocolError,
    decode_packet,
    encode_packet,
    recv_tcp_packet,
)


class TestProtocolAndEventBus(unittest.IsolatedAsyncioTestCase):
    def test_encode_decode_roundtrip_all_types(self):
        for mt in MsgType:
            pkt = Packet(
                msg_type=int(mt),
                seq=42,
                epoch=3,
                sent_ms=1700000000123,
                payload={"k": mt.name},
            )
            raw = encode_packet(pkt)
            self.assertEqual(
                len(raw), HEADER_SIZE + len(b'{"k":"' + mt.name.encode() + b'"}')
            )
            self.assertEqual(decode_packet(raw), pkt)

    def test_decode_rejects_malformed_inputs(self):
        pkt = Packet(MsgType.ARENA_MOVE, 1, 1, 100, {"x": 1})
        good = encode_packet(pkt)
        with self.assertRaises(ProtocolError):
            decode_packet(b"BAD!" + good[4:])
        with self.assertRaises(ProtocolError):
            decode_packet(good[:4] + bytes([99]) + good[5:])
        with self.assertRaises(ProtocolError):
            decode_packet(good[:-1])
        with self.assertRaises(ProtocolError):
            decode_packet(good + b"extra")
        bad_json = (
            struct.pack(HEADER_FMT, MAGIC, VERSION, int(MsgType.DRAW_CLEAR), 1, 1, 1, 3)
            + b"{no"
        )
        with self.assertRaises(ProtocolError):
            decode_packet(bad_json)

    async def test_recv_tcp_packet_one_byte_chunks_and_eof(self):
        loop = asyncio.get_running_loop()
        s1, s2 = socket.socketpair()
        s1.setblocking(False)
        s2.setblocking(False)
        try:
            pkt = Packet(
                MsgType.DRAW_PIXEL, 7, 2, 555, {"x": 4, "y": 9, "color": "#38e8ff"}
            )
            raw = encode_packet(pkt)

            async def trickle():
                for b in raw:
                    await loop.sock_sendall(s1, bytes([b]))
                    await asyncio.sleep(0)
                s1.close()

            sender = asyncio.create_task(trickle())
            got = await recv_tcp_packet(loop, s2)
            eof = await recv_tcp_packet(loop, s2)
            await sender
            self.assertEqual(got, pkt)
            self.assertIsNone(eof)
        finally:
            s1.close()
            s2.close()

    async def test_recv_tcp_packet_truncated_mid_frame_raises(self):
        loop = asyncio.get_running_loop()
        s1, s2 = socket.socketpair()
        s1.setblocking(False)
        s2.setblocking(False)
        try:
            raw = encode_packet(Packet(MsgType.ARENA_MOVE, 1, 1, 1, {"x": 2, "y": 3}))
            await loop.sock_sendall(s1, raw[:-2])
            s1.close()
            with self.assertRaises(ProtocolError):
                await recv_tcp_packet(loop, s2)
        finally:
            s1.close()
            s2.close()

    async def test_event_bus_drops_oldest_for_slow_subscriber(self):
        bus = EventBus()
        q1 = bus.subscribe(maxsize=2)
        q2 = bus.subscribe(maxsize=4)
        bus.publish({"seq": 1})
        bus.publish({"seq": 2})
        bus.publish({"seq": 3})
        self.assertEqual(q1.get_nowait()["seq"], 2)
        self.assertEqual(q1.get_nowait()["seq"], 3)
        self.assertEqual(q2.qsize(), 3)
        bus.unsubscribe(q1)
        bus.unsubscribe(q2)
