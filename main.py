"""Unified CLI launcher for PixelNet Lab (all-in-one localhost or split LAN mode)."""

from __future__ import annotations

import argparse
import asyncio
import signal
import webbrowser
from pathlib import Path

from pixelnet.client import DualProtocolClient
from pixelnet.event_bus import EventBus
from pixelnet.fault_relay import FaultRelay, RelayConfig
from pixelnet.metrics import MetricsTracker
from pixelnet.tcp_server import TCPServer
from pixelnet.telemetry import TelemetryListener, TelemetryPublisher
from pixelnet.udp_server import UDPServer
from pixelnet.web_bridge import WebBridge


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    """Parse CLI arguments for all-in-one or split server/client LAN modes."""
    parser = argparse.ArgumentParser(
        description="PixelNet Lab — Interactive Pixel-Art TCP vs UDP Simulation"
    )
    parser.add_argument(
        "--mode",
        choices=("all", "server", "client"),
        default="all",
        help="Run full local stack (all), standalone servers (server), or client+relay+UI (client).",
    )
    parser.add_argument("--bind", default="127.0.0.1", help="Host interface to bind sockets.")
    parser.add_argument(
        "--server-host",
        default="127.0.0.1",
        help="Remote server IP/host when running in --mode client.",
    )
    parser.add_argument("--tcp-relay-port", type=int, default=9001)
    parser.add_argument("--tcp-port", type=int, default=9002)
    parser.add_argument("--udp-relay-port", type=int, default=9003)
    parser.add_argument("--udp-port", type=int, default=9004)
    parser.add_argument("--telemetry-port", type=int, default=9005)
    parser.add_argument(
        "--telemetry-target",
        default=None,
        help="Remote client IP:PORT (e.g. 192.168.1.10:9005) for --mode server mirror sync.",
    )
    parser.add_argument("--web-port", type=int, default=8000)
    parser.add_argument(
        "--no-open",
        action="store_true",
        help="Do not automatically open the web browser on startup.",
    )
    return parser.parse_args(argv)


async def run_app(args: argparse.Namespace) -> None:
    """Start requested PixelNet Lab components and wait until interrupted."""
    bus = EventBus()
    web_dir = Path(__file__).resolve().parent / "web"
    stop_event = asyncio.Event()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    tcp_srv: TCPServer | None = None
    udp_srv: UDPServer | None = None
    pub: TelemetryPublisher | None = None
    listener: TelemetryListener | None = None
    relay: FaultRelay | None = None
    client: DualProtocolClient | None = None
    bridge: WebBridge | None = None

    try:
        if args.mode in ("all", "server"):
            if args.mode == "server" and args.telemetry_target:
                thost, _, tport_s = args.telemetry_target.rpartition(":")
                if thost and tport_s.isdigit():
                    pub = TelemetryPublisher(thost, int(tport_s))
            tcp_srv = TCPServer(args.bind, args.tcp_port, bus=bus if args.mode == "all" else None, telemetry=pub)
            udp_srv = UDPServer(args.bind, args.udp_port, bus=bus if args.mode == "all" else None, telemetry=pub)
            actual_tcp = await tcp_srv.start()
            actual_udp = await udp_srv.start()
            print(f"[PixelNet] TCP Server listening on {args.bind}:{actual_tcp}")
            print(f"[PixelNet] UDP Server listening on {args.bind}:{actual_udp}")

        if args.mode in ("all", "client"):
            if args.mode == "client":
                listener = TelemetryListener(args.bind, args.telemetry_port, bus)
                actual_tel = await listener.start()
                print(f"[PixelNet] Telemetry Listener on {args.bind}:{actual_tel}")

            target_host = "127.0.0.1" if args.mode == "all" else args.server_host
            relay = FaultRelay(
                args.bind,
                args.tcp_relay_port,
                args.udp_relay_port,
                (target_host, args.tcp_port),
                (target_host, args.udp_port),
                bus=bus,
                config=RelayConfig(loss_pct=0.0, latency_ms=20.0, jitter_ms=0.0, reorder_pct=0.0, speed_scale=1.0),
            )
            rtcp, rudp = await relay.start()
            client = DualProtocolClient((args.bind if args.bind != "0.0.0.0" else "127.0.0.1", rtcp), (args.bind if args.bind != "0.0.0.0" else "127.0.0.1", rudp), bus=bus)
            await client.start(auto_connect_tcp=True)

            metrics = MetricsTracker()
            bridge = WebBridge(
                args.bind,
                args.web_port,
                web_dir,
                bus,
                metrics,
                relay,
                client,
                tcp_server=tcp_srv,
                udp_server=udp_srv,
            )
            wport = await bridge.start()
            url_host = "127.0.0.1" if args.bind in ("0.0.0.0", "127.0.0.1") else args.bind
            url = f"http://{url_host}:{wport}"
            wireshark_filter = (
                f"tcp.port == {rtcp} or tcp.port == {args.tcp_port} "
                f"or udp.port == {rudp} or udp.port == {args.udp_port}"
            )
            print(f"[PixelNet] Relay TCP :{rtcp} -> {target_host}:{args.tcp_port} | UDP :{rudp} -> {target_host}:{args.udp_port}")
            print(f"[PixelNet] Wireshark filter: {wireshark_filter}")
            print(f"[PixelNet] Web UI ready at {url}")
            if not args.no_open:
                webbrowser.open(url)

        await stop_event.wait()
    finally:
        if bridge is not None:
            await bridge.stop()
        if client is not None:
            await client.stop()
        if relay is not None:
            await relay.stop()
        if listener is not None:
            await listener.stop()
        if tcp_srv is not None:
            await tcp_srv.stop()
        if udp_srv is not None:
            await udp_srv.stop()
        if pub is not None:
            await pub.close()


def main(argv: list[str] | None = None) -> None:
    args = parse_args(argv)
    try:
        asyncio.run(run_app(args))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
