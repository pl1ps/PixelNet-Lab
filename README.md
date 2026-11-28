# PixelNet Lab — TCP vs UDP Packet Transfer Visualizer

**PixelNet Lab** is an interactive pixel-art network simulation built to **visualize real TCP (`SOCK_STREAM`) and UDP (`SOCK_DGRAM`) packet transfer** side-by-side. Every action you make on the Client screen is serialized into real binary packets and transmitted over genuine OS TCP and UDP sockets through a controllable fault-injection relay so you can *see* and *measure* how both protocols behave under packet loss, latency, jitter, and reordering.

---

## Key Features

- **Real OS TCP & UDP Packet Transfer (No `sudo`, Wireshark-Ready):**
  - Uses Python 3.12 standard library `AF_INET` / `SOCK_STREAM` (TCP) and `SOCK_DGRAM` (UDP) sockets with a 24-byte big-endian binary header (`!4sBBIIQH`, magic `PXNL`) plus compact JSON payloads.
  - Zero third-party dependencies — no `pip install`, no Node.js build step, and no kernel firewall hacks.
- **3 Interactive Mirror Modes (`GAME`, `DRAW`, `VIDEO`):**
  - **`GAME` (20×14 Character Arena):** Move the pixel Cat-Bot (`WASD`, Arrow keys, clicking, or `AUTO-PILOT`). Under packet loss/jitter, **UDP stays smooth and responsive** while **TCP visibly stalls** due to Head-of-Line (HoL) blocking and snaps forward after retransmission.
  - **`DRAW` (24×18 Pixel Canvas):** Paint pixel art with a 10-color palette (or `AUTO-PILOT` auto-draw sprites). Under packet loss, **TCP converges to 100% lossless accuracy** while **UDP drops strokes and leaves missing pixels**.
  - **`VIDEO` (3-Slice Pixel Video Stream):** Stream live pixel scenes across 3 channels (`CH1: SUNSET`, `CH2: BOUNCE`, `CH3: CAMPFIRE`) using `STREAM: LIVE / PAUSED`. Under packet loss, **UDP plays continuously with brief pixel-band static glitches**, while **TCP freezes with a `BUFFERING...` banner** waiting for lost slices.
- **Packet Highway & Router Tower:**
  - Watch pixelated **file icons** zoom across the **TCP** (cyan) and **UDP** (amber) lanes along with yellow **RTO Retry** packets, green **ACK** pulses, **HoL buffer** indicators, and **SYN / SYN-ACK / ACK / FIN** animations.
  - **Click-to-Zap:** Click any flying pixel file or the central **Router Tower** to zap it with lightning and watch TCP retransmit while UDP drops and moves on.
- **Prof. Zubair Classroom Guide:**
  - An animated pixel professor standing in front of a classroom whiteboard shares simple, kid-friendly TCP and UDP explanations (rotates every 14 seconds, or click him for the next tip).
- **First-Visit 6-Step Spotlight Tutorial:**
  - Automatically dims surrounding panels on your first visit to walk through the Client CRT, Packet Highway, Router Tower, TCP & UDP Server CRTs, Mode Switcher, and 1-Click Demos (replay anytime from **SETTINGS → TUTORIAL**).
- **Controls, Presets & Lab Drawer:**
  - **Top Bar:** Mode switcher (`GAME` / `DRAW` / `VIDEO`), rotating `SPEED` button (`1x → 0.5x → 0.25x`), and **SETTINGS** dropdown (`WS: LIVE` status, `SFX: ON/OFF` 8-bit chiptune audio, `WIRESHARK FILTER`, `TUTORIAL`, `RESET`).
  - **1-Click Demos:** *TCP Freeze*, *UDP Glitch*, *Video Buffering*, and *Slow-Mo Handshake*.
  - **Network Presets & Chaos Sliders:** *Clean LAN*, *Spotty Wi-Fi*, *Packet Storm*, *High Jitter*, plus live sliders for Packet Loss (`0–60%`), Latency (`0–500ms`), Jitter (`0–250ms`), and Reorder (`0–50%`).
  - **Collapsible Lab Drawer:** Live Wireshark-lite **Packet Inspector** (`ALL`, `TCP`, `UDP`, `DROPS / EVENTS`), 60-second rolling **Live Graphs**, and one-click `pixelnet-report.csv` / `pixelnet-summary.json` export.

---

## Requirements

- **Python 3.12+** (Standard Library only — nothing to `pip install`)
- Any modern web browser (Chrome, Firefox, Safari, Edge)

---

## How to Run

### 1. Quick Start (Single-Command Localhost)

From the project root directory, run:

```bash
python3 main.py
```

This starts all local real-socket components inside one process (`TCPServer :9002`, `UDPServer :9004`, `FaultRelay :9001/:9003`, `DualProtocolClient`, and `WebBridge :8000`) and automatically opens `http://127.0.0.1:8000` in your browser.

**Useful options:**
- Open the URL manually instead of auto-launching a browser tab:
  ```bash
  python3 main.py --no-open
  ```
- Use a different web port if `:8000` is busy:
  ```bash
  python3 main.py --web-port 8080
  ```
- Stop the server anytime with **`Ctrl + C`** in your terminal. *(If you pull or edit Python backend files, restart `python3 main.py` and refresh your browser tab.)*

---

### 2. Two-Terminal or Two-Laptop LAN Mode

You can split the **Servers** and the **Client + Relay + Web UI** across two terminals or two computers on the same Wi-Fi/LAN so real TCP/UDP traffic crosses the network:

**Terminal / Machine B (Servers):**
```bash
python3 main.py --mode server --bind 0.0.0.0 --tcp-port 9002 --udp-port 9004 --telemetry-target <MACHINE_A_IP>:9005
```

**Terminal / Machine A (Client + Fault Relay + Web UI):**
```bash
python3 main.py --mode client --bind 0.0.0.0 --server-host <MACHINE_B_IP> --tcp-port 9002 --udp-port 9004 --telemetry-port 9005 --web-port 8000
```

Then open `http://127.0.0.1:8000` on Machine A.

---

## Inspecting Real TCP & UDP Traffic in Wireshark

1. Start a Wireshark capture on **Loopback** (`lo0` on macOS / `lo` on Linux) for localhost mode, or your Wi-Fi/Ethernet interface for LAN mode.
2. Open **SETTINGS → WIRESHARK FILTER** in the web UI to copy the active filter, or paste:
   ```text
   tcp.port == 9001 or tcp.port == 9002 or udp.port == 9003 or udp.port == 9004
   ```
3. Observe real packet payloads starting with ASCII `PXNL` (`0x50 0x58 0x4E 0x4C`), `20B` TCP headers vs `8B` UDP headers, TCP retransmissions/ACKs, and dropped UDP datagrams never reaching `:9004`.

---

## Running the Automated Test Suite

Run all Python unit, real-socket E2E, and WebSocket/static-asset tests:

```bash
python3 -m unittest discover -s tests -v
```

---

## Project Structure

```text
Project/
├── main.py                      # Unified CLI launcher (--mode all|server|client)
├── pixelnet/
│   ├── protocol.py              # 24-byte binary header (!4sBBIIQH), MsgType, TCP framing
│   ├── event_bus.py             # Bounded async pub/sub event bus
│   ├── metrics.py               # MirrorState, active-cell accuracy, drift, video lag, stats
│   ├── telemetry.py             # Out-of-band LAN mirror telemetry (:9005)
│   ├── tcp_server.py            # Real AF_INET/SOCK_STREAM server
│   ├── udp_server.py            # Real AF_INET/SOCK_DGRAM server
│   ├── fault_relay.py           # User-space TCP/UDP fault relay (loss, latency, jitter, HoL, Zap)
│   ├── client.py                # Dual-socket TCP & UDP Client
│   └── web_bridge.py            # Stdlib HTTP static server + RFC 6455 WebSocket bridge
├── web/
│   ├── index.html               # Single-page Cozy Pixel Lab UI
│   ├── styles.css               # Pixel-art styling, classroom stage, spotlight tour
│   └── js/
│       ├── app.js               # Main controller, Prof. Zubair animation, presets, exports
│       ├── arena.js             # GAME mode (20x14 Character Arena & Auto-Pilot)
│       ├── draw.js              # DRAW mode (24x18 Pixel Canvas & Auto-Draw)
│       ├── video.js             # VIDEO mode (3-slice live pixel video stream)
│       ├── highway.js           # 60fps Packet Highway & Click-to-Zap Router Tower
│       ├── sprites.js           # Procedural pixel sprites, Prof. Zubair & classroom whiteboard
│       ├── tour.js              # 6-step first-visit spotlight tutorial
│       ├── inspector.js         # Wireshark-lite Packet Inspector table
│       ├── charts.js            # 60s rolling TCP vs UDP sparkline graphs
│       ├── sfx.js               # Web Audio 8-bit chiptune SFX
│       └── ws.js                # Reconnecting WebSocket client
└── tests/                       # Unit, real-socket E2E, and WebBridge tests
```
