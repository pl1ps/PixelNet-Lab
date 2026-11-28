"""Binary wire protocol framing for PixelNet Lab TCP and UDP packets."""

from __future__ import annotations

import asyncio
import json
import socket
import struct
from dataclasses import dataclass
from enum import IntEnum

MAGIC = b"PXNL"
VERSION = 1
HEADER_FMT = "!4sBBIIQH"
HEADER_SIZE = struct.calcsize(HEADER_FMT)  # 24 bytes
TCP_HEADER_BYTES = 20
UDP_HEADER_BYTES = 8
MAX_PAYLOAD_LEN = 65535


class MsgType(IntEnum):
    """Application message types carried inside PixelNet packets."""

    ARENA_MOVE = 1
    DRAW_PIXEL = 2
    DRAW_CLEAR = 3
    MODE_SYNC = 4
    VIDEO_FRAME = 5


class ProtocolError(ValueError):
    """Raised when a wire packet fails header, framing, or JSON validation."""


@dataclass(frozen=True)
class Packet:
    """Decoded PixelNet wire packet."""

    msg_type: int
    seq: int
    epoch: int
    sent_ms: int
    payload: dict


def _validate_header(magic: bytes, version: int, msg_type: int) -> None:
    if magic != MAGIC:
        raise ProtocolError(f"Invalid magic bytes: {magic!r}")
    if version != VERSION:
        raise ProtocolError(f"Unsupported protocol version: {version}")
    try:
        MsgType(msg_type)
    except ValueError as exc:
        raise ProtocolError(f"Unknown message type: {msg_type}") from exc


def encode_packet(packet: Packet) -> bytes:
    """Serialize a Packet into a 24-byte big-endian header plus compact UTF-8 JSON."""
    try:
        msg_type = int(MsgType(packet.msg_type))
    except ValueError as exc:
        raise ProtocolError(f"Unknown message type: {packet.msg_type}") from exc

    if not isinstance(packet.payload, dict):
        raise ProtocolError("Packet payload must be a dict")

    body = json.dumps(packet.payload, separators=(",", ":")).encode("utf-8")
    if len(body) > MAX_PAYLOAD_LEN:
        raise ProtocolError(f"Payload too large: {len(body)} > {MAX_PAYLOAD_LEN}")

    header = struct.pack(
        HEADER_FMT,
        MAGIC,
        VERSION,
        msg_type,
        packet.seq & 0xFFFFFFFF,
        packet.epoch & 0xFFFFFFFF,
        packet.sent_ms & 0xFFFFFFFFFFFFFFFF,
        len(body),
    )
    return header + body


def decode_packet(raw: bytes) -> Packet:
    """Parse and validate a complete PixelNet wire packet."""
    if len(raw) < HEADER_SIZE:
        raise ProtocolError(f"Packet shorter than header: {len(raw)} < {HEADER_SIZE}")

    magic, version, msg_type, seq, epoch, sent_ms, payload_len = struct.unpack(
        HEADER_FMT, raw[:HEADER_SIZE]
    )
    _validate_header(magic, version, msg_type)

    expected_len = HEADER_SIZE + payload_len
    if len(raw) != expected_len:
        raise ProtocolError(f"Packet length mismatch: got {len(raw)}, expected {expected_len}")

    body = raw[HEADER_SIZE:]
    try:
        payload = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ProtocolError("Malformed JSON payload") from exc

    if not isinstance(payload, dict):
        raise ProtocolError("Packet JSON payload must be an object")

    return Packet(
        msg_type=msg_type,
        seq=seq,
        epoch=epoch,
        sent_ms=sent_ms,
        payload=payload,
    )


async def _recv_exact(
    loop: asyncio.AbstractEventLoop,
    sock: socket.socket,
    num_bytes: int,
    *,
    allow_clean_eof: bool = False,
) -> bytes | None:
    chunks: list[bytes] = []
    received = 0
    while received < num_bytes:
        chunk = await loop.sock_recv(sock, num_bytes - received)
        if not chunk:
            if allow_clean_eof and received == 0:
                return None
            raise ProtocolError("Unexpected EOF while reading TCP packet frame")
        chunks.append(chunk)
        received += len(chunk)
    return b"".join(chunks)


async def recv_tcp_packet(loop: asyncio.AbstractEventLoop, sock: socket.socket) -> Packet | None:
    """Read one length-prefixed Packet from a non-blocking TCP socket, or None on clean EOF."""
    header = await _recv_exact(loop, sock, HEADER_SIZE, allow_clean_eof=True)
    if header is None:
        return None

    magic, version, msg_type, _, _, _, payload_len = struct.unpack(HEADER_FMT, header)
    _validate_header(magic, version, msg_type)

    body = b""
    if payload_len > 0:
        body_bytes = await _recv_exact(loop, sock, payload_len, allow_clean_eof=False)
        assert body_bytes is not None
        body = body_bytes

    return decode_packet(header + body)
