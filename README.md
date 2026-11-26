# PixelNet Lab — 16-Bit TCP vs UDP Network Simulation

An interactive, Cozy 16-Bit Retro Lab simulation built for Computer Networks to demonstrate **real OS TCP (`SOCK_STREAM`) and UDP (`SOCK_DGRAM`) sockets** side-by-side through a user-space fault-injection relay.

## Highlights

- **Real OS Sockets (No `sudo`, Wireshark-Ready):** Uses Python 3.12 `AF_INET` / `SOCK_STREAM` and `SOCK_DGRAM` sockets with a 24-byte big-endian binary header (`!4sBBIIQH`, magic `PXNL`) plus compact JSON payloads.
- **Zero Third-Party Dependencies:** Pure Python 3.12 stdlib (`asyncio`, `socket`, `struct`, plus custom HTTP + RFC 6455 WebSocket bridge) and zero-build HTML5 Canvas + Vanilla ES Modules.
- **Two Interactive Mirror Modes:**
  - **Character Arena (`20×14`)** — Move a 16-bit Cat-Bot (`WASD`/Arrows/Click or Auto-Pilot). Under packet loss/jitter, **UDP stays responsive** while **TCP visibly freezes** due to Head-of-Line (HoL) blocking and snaps forward on RTO retransmission.
  - **Pixel Drawing Canvas (`24×18`)** — Paint pixel art (or Auto-Draw built-in sprites). Under packet loss, **TCP converges to 100% lossless reconstruction** while **UDP drops strokes and leaves missing pixels**.
- **Interactive Lab Toys & Grading Tools:**
  - **Click-to-Zap:** Click any packet mid-flight on the Packet Highway or click the central **Router Tower** to zap/drop packets on demand.
  - **1-Click Demo Scenarios:** *TCP Freeze*, *UDP Glitch*, *Slow-Mo Handshake (`0.25x`)*, and *Reorder Chaos*.
  - **Explicit TCP Lifecycle:** Disconnect (`FIN`) and reconnect (`SYN` → `SYN-ACK` → `ACK`) TCP live while UDP keeps firing.
  - **Collapsible Lab Drawer:** Live Wireshark-lite Packet Inspector, 60s rolling TCP vs UDP sparkline graphs, and one-click `pixelnet-report.csv` / `pixelnet-summary.json` export.

---

## Quick Start (Single-Command Localhost)

Requires **Python 3.12+** (no `pip install` or Node.js required):

```bash
python3 main.py
```

This starts all local real-socket components (`TCPServer :9002`, `UDPServer :9004`, `FaultRelay :9001/:9003`, `DualProtocolClient`, `WebBridge :8000`) and opens `http://127.0.0.1:8000` in your browser.

Pass `--no-open` if you want to open the URL manually:

```bash
python3 main.py --no-open --web-port 8000
```

---

## Two-Terminal or Two-Laptop LAN Mode

Run the servers on **Machine B / Terminal 1** and the Client + Fault Relay + Web UI on **Machine A / Terminal 2**:

**Machine B (Servers):**
```bash
python3 main.py --mode server --bind 0.0.0.0 --tcp-port 9002 --udp-port 9004 --telemetry-target <MACHINE_A_IP>:9005
```

**Machine A (Client + Relay + Web UI):**
```bash
python3 main.py --mode client --bind 0.0.0.0 --server-host <MACHINE_B_IP> --tcp-port 9002 --udp-port 9004 --telemetry-port 9005 --web-port 8000
```

---

## Inspecting Real Traffic in Wireshark

1. Capture on **Loopback (`lo0` on macOS / `lo` on Linux)** for localhost mode, or your Wi-Fi interface for LAN mode.
2. Apply the display filter (also copyable via the **WIRESHARK FILTER** button in the header):
   ```text
   tcp.port == 9001 or tcp.port == 9002 or udp.port == 9003 or udp.port == 9004
   ```
3. Inspect payloads starting with ASCII `PXNL` (`0x50 0x58 0x4E 0x4C`), `20B` TCP headers vs `8B` UDP headers, TCP retransmissions/ACKs, and dropped UDP datagrams never reaching `:9004`.

---

## Running the Automated Test Suite

```bash
python3 -m unittest discover -s tests -v
```
