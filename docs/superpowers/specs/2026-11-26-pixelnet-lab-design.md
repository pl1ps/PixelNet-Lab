# PixelNet Lab — Interactive Pixel-Art TCP vs UDP Simulation Design

**Date:** 2026-11-26  
**Status:** Approved  
**Target Environment:** Python 3.12+ (Standard Library Only) + Modern Web Browser (Zero-Build HTML5 Canvas)

---

## 1. Intent & Why

This project is a Semester 6 Computer Networks deliverable that must genuinely implement TCP and UDP networking while vividly demonstrating **how both protocols work and when each protocol wins**.

Most textbook socket assignments produce dry terminal logs that fail to show *why* TCP's reliability causes real-time lag spikes (Head-of-Line blocking) or *why* UDP's speed causes visual corruption under packet loss. **PixelNet Lab** pairs genuine OS `SOCK_STREAM` (TCP) and `SOCK_DGRAM` (UDP) socket code with an interactive **Cozy 16-Bit Retro Lab** mirror interface so both the user and their professor can immediately *feel* and *inspect* TCP vs UDP trade-offs in real time.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Genuine OS Sockets**: Send real application traffic over OS TCP (`SOCK_STREAM`) and UDP (`SOCK_DGRAM`) sockets that can be captured and verified in Wireshark without requiring `sudo`.
- **Interactive Mirror Comparison**: Let the user interact on a single **Client CRT** (moving a pixel character or painting pixel art) and simultaneously watch **TCP Server** and **UDP Server** CRT viewports react live across animated packet highways.
- **Show Both Sides of the Trade-Off**:
  - **Character Arena** demonstrates where **UDP wins** (responsive live movement despite drops) while TCP visibly stalls from Head-of-Line (HoL) blocking and snaps forward on retransmission.
  - **Pixel Drawing Canvas** demonstrates where **TCP wins** (100% lossless pixel reconstruction despite drops) while UDP leaves missing/glitched pixel gaps.
- **Hands-On & Demo-Friendly**: Support one-command localhost startup (`python3 main.py`), optional modular CLI flags for multi-terminal or two-laptop LAN demos, one-click Auto-Pilot, Click-to-Zap packet sniping, 1-click Demo Scenarios, Slow-Motion playback, and CSV/JSON metrics export for lab reports.
- **Playful, Uncluttered UX**: Feel like an approachable 16-bit retro lab toy first, with deep networking inspection (Wireshark-lite Packet Inspector + Live Sparkline Graphs) tucked into a collapsible bottom drawer.

### Non-Goals
- Building a custom user-space TCP protocol stack over raw IP/UDP sockets (we use real OS `SOCK_STREAM` and `SOCK_DGRAM` sockets plus a user-space fault-injection relay).
- OS-kernel firewall packet dropping (`pfctl`/`dnctl` or `tc netem`), which requires `sudo` and breaks cross-platform demos.
- Public internet multi-tenant hosting, authentication, TLS termination, or persistent database storage.
- External game engines, Node.js/Vite build pipelines, or third-party Python package installations.

### Anti-Goals (Failure Modes Even If Code Runs)
- **Fake/mocked sockets**: Animating packets purely in JavaScript without real OS TCP and UDP socket transmission.
- **Dry enterprise dashboard feel**: Burying the interactive pixel mirror beneath cluttered tables and walls of numbers on initial load.
- **Fragile demo setup**: Requiring `pip install`, `npm run build`, or admin privileges that could break on a grading laptop or offline classroom Wi-Fi.
- **Deadlocked demos**: Letting high packet loss permanently freeze TCP with infinite dropped retries during a live presentation.

---

## 3. Constraints

- **Backend Runtime**: Pure Python 3.12 standard library only (`socket`, `asyncio`, `struct`, `json`, `hashlib`, `base64`, `argparse`, `unittest`, etc.). Zero third-party `pip` dependencies.
- **Frontend Runtime**: Zero-build static HTML5 Canvas + CSS + Vanilla JavaScript ES Modules served directly by the Python backend.
- **Cross-Platform & Privilege-Free**: Runs cleanly on macOS, Linux, and Windows without `sudo` or OS-specific network drivers.
- **Offline-Safe Visuals & Audio**: All pixel-art sprites are rendered procedurally onto offscreen canvases (`imageSmoothingEnabled = false`), and all 8-bit chiptune SFX are synthesized via the browser Web Audio API. Pixel web fonts (e.g., `Press Start 2P` / `VT323`) may load optionally with crisp monospace/pixel fallbacks so offline demos stay visually sharp.
- **Wireshark Inspectability**: Real TCP and UDP packets travel over dedicated, documented ports on loopback (`127.0.0.1`) or LAN interfaces with human-readable JSON payloads inside compact binary headers.

---

## 4. Approaches Considered

| Approach | Summary | Trade-Offs |
| --- | --- | --- |
| **Approach 1: Pure Python 3.12 Stdlib (`asyncio` + explicit `socket.socket` + stdlib HTTP/WS bridge)** *(Selected)* | Uses explicit `socket.socket(AF_INET, SOCK_STREAM)` and `socket.socket(AF_INET, SOCK_DGRAM)` via Python 3.12's `asyncio` socket methods, plus a lightweight ~130-line stdlib HTTP & RFC 6455 WebSocket bridge and `unittest` test suite. | **Pros:** Zero dependencies (`python3 main.py` works anywhere offline), textbook-clear socket calls, sub-millisecond bidirectional WebSocket controls, exact single-loop timing for jitter, Click-to-Zap, and slow-motion. **Cons:** ~130 lines of custom HTTP/WebSocket framing in `web_bridge.py`. |
| **Approach 2: Python `.venv` + `aiohttp` Async Backend** | Same explicit `asyncio` TCP/UDP sockets, delegating HTTP static serving and WebSockets to `aiohttp` inside a virtual environment (with `pytest`). | **Pros:** Less WebSocket boilerplate; better suited if later expanded into a public internet web service. **Cons:** Requires `.venv` setup and `pip install` from PyPI on every grading machine. |
| **Approach 3: Multi-Threaded Blocking Sockets (`threading` + HTTP/SSE)** | Classic blocking `socket.socket` loops in Python threads communicating with the browser via Server-Sent Events and HTTP POST. | **Pros:** Matches introductory blocking-thread socket snippets closely. **Cons:** Higher input latency for real-time WASD/drawing via HTTP POST, and messy cross-thread coordination for mid-flight packet cancellation and slow-motion timing. |

**Decision & Why:** The user selected **Approach 1** because it unlocks the highest practical potential for a Computer Networks project — identical 60fps real-time `asyncio` capability as `aiohttp`, zero install friction on any laptop, and full networking transparency from TCP/UDP data sockets up through RFC 6455 WebSockets.

---

## 5. System Architecture & Networking Specification

### 5.1 Topology & Default Ports

```text
Browser Pixel UI  <── WebSocket + HTTP (:8000) ──>  Web Bridge
                                                       │
                          ┌────────────────────────────┼────────────────────────────┐
                          ▼                            ▼                            ▼
                    PixelNet Client ──TCP──> Fault Relay (:9001) ──TCP──> TCP Server (:9002)
                          │          ──UDP──> Fault Relay (:9003) ──UDP──> UDP Server (:9004)
                          └─────────────── EventBus / Optional Telemetry (:9005) ───┘
```

- **Default All-in-One Mode (`python3 main.py`)**: Runs `TCPServer` (`127.0.0.1:9002`), `UDPServer` (`127.0.0.1:9004`), `FaultRelay` (TCP `:9001`, UDP `:9003`), `DualProtocolClient`, and `WebBridge` (`http://127.0.0.1:8000`) inside one `asyncio` event loop while still transmitting all simulation payloads over **real OS loopback TCP and UDP sockets**.
- **Modular CLI Mode (Separate Terminals or Two-Laptop LAN)** *(Our Call — co-located Relay with Client/UI)*:
  - To avoid building an unnecessary separate remote-RPC layer for a third machine while still keeping real TCP (`:9002`) and UDP (`:9004`) traffic crossing separate processes or Wi-Fi/LAN, `FaultRelay` stays co-located with `Client + WebBridge` in `--mode client`, and the servers split cleanly into `--mode server`:
  - **Terminal 1 / Laptop 2 (Servers):** `python3 main.py --mode server --bind 0.0.0.0 --tcp-port 9002 --udp-port 9004 --telemetry-target <CLIENT_IP>:9005` — runs only `TCPServer` and `UDPServer`, forwarding clean applied-state mirror events back to the Web Bridge's out-of-band telemetry listener (`:9005`, unaffected by fault injection) so the browser UI accurately renders what the remote servers received.
  - **Terminal 2 / Laptop 1 (Client + Relay + Web UI):** `python3 main.py --mode client --server-host <SERVER_IP> --tcp-port 9002 --udp-port 9004 --telemetry-port 9005 --web-port 8000` — runs `DualProtocolClient`, `FaultRelay` (forwarding over real LAN sockets to `<SERVER_IP>`), telemetry listener (`:9005`), and `WebBridge` (`:8000`).
  - **Single-Command Localhost (Default):** `python3 main.py --mode all` — runs all modules locally with in-process telemetry and real loopback TCP/UDP sockets.

### 5.2 Wire Protocol & Framing (Wireshark-Friendly)

Every simulation packet sent over both TCP (`SOCK_STREAM`) and UDP (`SOCK_DGRAM`) uses a shared **24-byte big-endian binary header** (`struct` format `!4sBBIIQH`) followed by a compact UTF-8 JSON payload:

| Field | Format | Bytes | Description |
| --- | --- | --- | --- |
| `magic` | `4s` | 4 | ASCII `b"PXNL"` (easy Wireshark filter/visual anchor) |
| `version` | `B` | 1 | Protocol version (`1`) |
| `msg_type` | `B` | 1 | `1=ARENA_MOVE`, `2=DRAW_PIXEL`, `3=DRAW_CLEAR`, `4=MODE_SYNC` |
| `seq` | `I` | 4 | Monotonic per-protocol sequence number (`uint32`) |
| `epoch` | `I` | 4 | Session/mode reset epoch (`uint32`, prevents stale packets leaking across resets) |
| `sent_ms` | `Q` | 8 | Client monotonic/epoch timestamp in milliseconds (`uint64`) |
| `payload_len` | `H` | 2 | Length of UTF-8 JSON payload in bytes (`uint16`, max 65535) |

- **TCP (`SOCK_STREAM`) Framing**: Explicit length-prefixed framing (`recv_exact(24)` then `recv_exact(payload_len)`), highlighting TCP's byte-stream nature where application boundaries must be framed.
- **UDP (`SOCK_DGRAM`) Framing**: One complete `header + payload` sent per `sock_sendto()` call and read atomically per `sock_recvfrom()` call, highlighting UDP's datagram boundaries.
- **Header Overhead Accounting**: Live HUD and Packet Inspector display standard transport header sizes (**20B TCP header** vs **8B UDP header**) alongside application frame bytes (`24B + payload_len`) so students can compare protocol overhead directly.
- **Wireshark Capture Filter**: Documented in UI tooltip & README: `tcp.port == 9001 or tcp.port == 9002 or udp.port == 9003 or udp.port == 9004` on loopback (`lo0` / `lo`) or Wi-Fi interface.

### 5.3 Fault-Injection Relay Semantics

The relay exposes live controls:
- `loss_pct`: `0` to `60` (%)
- `latency_ms`: `0` to `500` (ms one-way base latency)
- `jitter_ms`: `0` to `250` (ms symmetric uniform jitter)
- `reorder_pct`: `0` to `50` (%)
- `speed_scale`: `1.0`, `0.5`, or `0.25` *(Our Call — full simulation pacing & virtual latency clock)*:
  - Scales **both** relay transit/RTO/highway animation delays (`delay / speed_scale`) **and** Auto-Pilot / Auto-Draw emission cadence (`interval / speed_scale`) so slowing down to `0.25x` keeps packet spacing clean and readable rather than flooding the highway. Manual keyboard/mouse actions remain immediately responsive.
  - All reported metrics (`Avg RTT/Latency`, Live Graphs, Packet Inspector latency column, and exported CSV/JSON) report **simulated network time** (normalized by `speed_scale`, i.e., actual simulated transit + RTO delay in ms), so toggling Slow-Mo during a presentation never creates artificial 4× latency spikes in charts or lab reports.

#### UDP Relay Behavior (`:9003 -> :9004`)
1. Receives a real UDP datagram from Client via `loop.sock_recvfrom()` and emits `packet_sent` (`protocol="udp"`).
2. Computes simulated transit delay: `max(0, latency_ms + uniform(-jitter_ms, +jitter_ms))`. If `reorder_pct` triggers, adds an extra reorder penalty (`+100..240ms`) so newer datagrams genuinely overtake it.
3. Registers an active in-flight task keyed by `("udp", seq)` (enabling mid-flight **Click-to-Zap**).
4. Checks for drop (`loss_pct`, manual mid-flight Click-to-Zap, or armed Router Tower zap):
   - If dropped: **discards the datagram without calling `sock_sendto()`**, emits `packet_dropped`, and increments UDP drop stats.
   - If kept: awaits scaled transit time, calls real `loop.sock_sendto()` to UDP Server (`:9004`).
5. **UDP Server** tracks `highest_seq` and `received_count`:
   - If `seq < highest_seq`, marks the packet `out_of_order=True`.
   - Applies the payload immediately (even if out-of-order, so Arena rubber-banding and Draw glitches are visually authentic!) and emits `packet_delivered` + updated server state.

#### TCP Relay Behavior (`:9001 -> :9002`)
1. **Explicit Connection Lifecycle (3-Way Handshake & 4-Way Teardown)**:
   - On startup, Client auto-connects to TCP Relay `:9001`, which opens a real `SOCK_STREAM` socket to TCP Server `:9002` — emitting visual `SYN` → `SYN-ACK` → `ACK` phases (paced by `latency_ms` and `speed_scale`) so the handshake animates right away without blocking play.
   - User can click `DISCONNECT` / `CONNECT` on the TCP lane at any time to genuinely `close()` and reopen the real OS TCP sockets, animating `FIN` → `ACK` → `FIN` → `ACK` teardown and replaying the 3-way handshake on cue.
   - **Disconnected-State Semantics** *(Our Call)*: While TCP is disconnected, outgoing client actions are **rejected on the TCP lane** (flashing a `TCP CLOSED` indicator, matching real `SOCK_STREAM` connection-oriented behavior), while connectionless UDP keeps sending immediately. Reconnecting opens a fresh TCP stream and resumes sending new actions from that point forward.
2. **Pipelined Sliding Window, Ordered HoL Reassembly Buffer & RTO Retransmission** *(Our Call)*:
   - Rather than stop-and-wait (which would throttle throughput below the 15–20 Hz Arena rate even at 0% loss), the TCP relay runs a **pipelined sliding window** (`MAX_TCP_WINDOW = 64` un-delivered segments) with concurrent in-flight transit tasks experiencing the exact same `latency_ms`, `jitter_ms`, and `reorder_pct` as UDP.
   - At the receiver side of the relay (before forwarding to TCP Server `:9002`), an **ordered Head-of-Line (HoL) reassembly buffer** tracks `next_expected_seq`:
     - **0% Loss, High Latency**: Multiple segments pipeline smoothly in flight and arrive in order at full 15–20 Hz throughput.
     - **Out-of-Order Arrival (`Reorder Chaos`)**: If `seq=6, 7` overtake a delayed `seq=5`, the relay holds `seq=6, 7` in the HoL reassembly buffer (emitting `tcp_hol_queued` with queue depth) and forwards `5, 6, 7` via `loop.sock_sendall()` to `:9002` in strict sequence order the instant `seq=5` arrives — visually contrasting TCP's ordered reassembly against UDP's out-of-order jitter.
     - **Simulated Loss (`loss_pct`, Click-to-Zap, or armed Tower Zap)**: When an in-flight segment `seq=k` is dropped at the Router Tower, it emits `packet_dropped` and enters a per-segment **RTO (Retransmission Timeout)** countdown (`max(220ms, 2 * latency_ms + 120ms)` simulated time, scaled by `speed_scale`, emitting `tcp_rto_wait`). Newer segments `k+1, k+2, ...` that arrive while `seq=k` is missing stack visibly in the HoL reassembly buffer and **cannot be forwarded to `:9002`** — causing the real TCP Server mascot to visibly freeze!
     - On RTO expiry, the relay emits `tcp_retransmit` (yellow armored retry packet). To prevent infinite stalls during a 40–60% packet storm demo *(our call)*, each segment caps consecutive simulated retry drops at 2 (the 3rd attempt succeeds cleanly).
     - Upon delivery of `seq=k`, the relay calls real `loop.sock_sendall()` for `seq=k` and immediately drains all contiguous buffered successors (`k+1, k+2, ...`) to TCP Server `:9002` in strict order, emitting green `tcp_ack` pulses back to Client (producing TCP's signature "freeze then fast-forward snap" in Arena mode and 100% lossless strokes in Draw mode).
   - **Bounded Backpressure Decoupled from UDP**: If `MAX_TCP_WINDOW` (64) un-delivered segments fill up under sustained 40–60% loss, the TCP relay pauses reading from the Client's TCP socket (`SOCK_STREAM` flow-control backpressure). Because `DualProtocolClient` dispatches TCP and UDP via independent async tasks/queues, TCP backpressure **never stalls the UDP lane**.

#### Click-to-Zap Semantics *(Our Call for Zero-Latency Reliability)*
- Clicking any flying packet on the Packet Highway sends `{action: "zap_packet", protocol, seq}`. If that packet is currently in-flight inside the relay's delay queue, it is immediately zapped (UDP drops it; TCP triggers drop → RTO → HoL stall → retransmit).
- Clicking the central **Router Tower** either zaps the nearest currently in-flight packet OR arms a single-shot `"ZAP NEXT"` lightning trap that automatically zaps the very next packet entering the tower — guaranteeing Click-to-Zap works effortlessly even when `latency_ms == 0`.

---

## 6. Interactive Mirror Modes & Controls

### 6.1 Mode 1: Character Arena (Highlights UDP Responsiveness vs TCP HoL Blocking)
- **World**: Crisp `20 × 14` tiled Cozy Pixel Lab floor rendered on pixel-perfect HTML5 Canvases (Client CRT, TCP Server CRT, UDP Server CRT).
- **Mascot**: Animated 16×16 pixel Lab Cat-Bot sprite with 4 directional walk cycles, idle blink, and subtle floor shadow.
- **Controls**: `WASD`, Arrow keys, or click/drag destination directly inside the Client CRT.
- **Transmission Rate**: Client sends `ARENA_MOVE` packets over both real TCP and real UDP sockets at up to **15–20 Hz** while moving (keeps packets individually readable on the highway and smooth in the arena).
- **Visual Comparison Indicators**:
  - Subtle translucent ghost outline on TCP/UDP Server CRTs (toggleable or subtle) or live **Drift (px)** readout showing exact distance from Client mascot.
  - Red `HoL STALL` pixel badge flashes on the TCP Server CRT whenever TCP delivery is blocked waiting for a retransmission.
  - Amber `OOO` micro-spark flashes on the UDP Server CRT when an out-of-order position packet arrives.
- **Auto-Pilot**: Moves the mascot smoothly around a figure-8 lab patrol path touching glowing floor waypoints so the user can adjust chaos sliders hands-free.

### 6.2 Mode 2: Pixel Drawing Canvas (Highlights TCP Lossless Integrity vs UDP Gaps)
- **Canvas**: Crisp `24 × 18` pixel-art grid across Client, TCP Server, and UDP Server CRTs.
- **Tools**: Curated 10-color 16-bit retro palette, Eraser, Brush size (`1×1` or `2×2`), `CLEAR` button, and **Auto-Pilot / Auto-Draw** toggle that paints charming built-in pixel sprites (e.g., Pixel Heart, Retro Space Invader, Pixel Server) stroke-by-stroke over real TCP and UDP sockets.
- **Comparison Metric** *(Our Call — Active/Union Pixel Accuracy)*: Live **Pixel Accuracy %** is calculated over **active (non-blank) cells** between Client and Server: `matching_non_blank_cells / union_of_non_blank_cells * 100` (defined as `100.0%` when both canvases are completely blank). This avoids empty background cells inflating UDP's score to ~97% on a 50-pixel sprite — under 25% UDP loss, UDP reports a clear ~75% accuracy while TCP converges to `100.0%` for all strokes sent while connected (and missed erasures are penalized accurately too).

### 6.3 1-Click Demo Scenarios & Network Presets

**Demo Scenarios** (configure mode, Auto-Pilot, chaos sliders, and speed in one click for instant presentations):
1. **`TCP Freeze Demo`**: Switches to Arena, enables Auto-Pilot, sets `25% Loss / 100ms Latency / 30ms Jitter / 1x Speed` → visibly freezes TCP while UDP tracks smoothly.
2. **`UDP Glitch Demo`**: Switches to Draw, clears & starts Auto-Draw sprite, sets `25% Loss / 80ms Latency / 20ms Jitter / 1x Speed` → TCP completes 100% intact while UDP shows clear pixel gaps.
3. **`Slow-Mo Handshake`**: Switches to `0.25x Speed`, `120ms Latency`, triggers TCP disconnect then reconnect → lets the presenter walk through `SYN` → `SYN-ACK` → `ACK` step-by-step.
4. **`Reorder Chaos`**: Switches to Arena, enables Auto-Pilot, sets `0% Loss / 100ms Latency / 90ms Jitter / 40% Reorder` → shows UDP packets physically overtaking each other while TCP preserves strict ordering.

**Network Presets** (adjust chaos sliders only, keeping current mode untouched):
- **`Clean LAN`**: `0% Loss, 10ms Latency, 0ms Jitter, 0% Reorder`
- **`Spotty Wi-Fi`**: `8% Loss, 60ms Latency, 30ms Jitter, 5% Reorder`
- **`Packet Storm`**: `30% Loss, 120ms Latency, 50ms Jitter, 15% Reorder`
- **`High Jitter`**: `5% Loss, 120ms Latency, 110ms Jitter, 35% Reorder`

---

## 7. Cozy 16-Bit Retro Lab Visual Design & Audio

- **Visual Theme**: Cozy 16-Bit Retro Lab (SNES/GBA-inspired). Deep twilight indigo lab backdrop (`#131126` / `#1d1a38`), chunky stepped pixel-bevel CRT frames, warm off-white pixel typography, distinct protocol identities:
  - **TCP**: Cyan (`#38e8ff`) armored shield packets, green (`#50fa7b`) ACK return pulses, yellow (`#ffd166`) RTO retry packets, coral (`#ff5577`) HoL stall indicators.
  - **UDP**: Amber (`#ffb347`) winged express packets, magenta/orange (`#ff79c6`) out-of-order sparks, white/orange pixel poof explosions on drop.
  - **Central Router Tower**: Animated pixel server tower with blinking LEDs, rotating/pulsing antenna dish, clickable `"ZAP"` hitbox, and pixel lightning bolt VFX on drops/zaps.
- **Layout Hierarchy**:
  - **Header Bar**: Logo (`PIXELNET LAB`), Mode toggle (`ARENA` / `DRAW`), `AUTO-PILOT`, Speed (`1x / 0.5x / 0.25x`), `SFX` toggle, `RESET`, and Wireshark Filter quick-copy badge.
  - **Hero Stage (~70% viewport)**: Left Client CRT → Center Dual Packet Highway + Router Tower → Right Stacked TCP Server CRT & UDP Server CRT with compact per-protocol HUD pills (`Delivery %`, `Avg RTT/Latency`, `Drops / Retries`, `Drift or Accuracy %`, `20B vs 8B Hdr`).
  - **Compact Control Deck**: 1-click Demo Scenarios, Network Presets, and 4 tactile pixel sliders (`Loss`, `Latency`, `Jitter`, `Reorder`).
  - **Collapsible Bottom Lab Drawer** (collapsed by default):
    - **Packet Inspector Tab**: Live Wireshark-lite table with filter pills (`ALL`, `TCP`, `UDP`, `EVENTS/DROPS`), showing time, protocol, `SEQ`, `SRC→DST`, header+payload size, and status badge (rolling cap e.g. 300 rows for smooth DOM performance).
    - **Live Graphs Tab**: Pixel-styled HTML5 Canvas sparklines comparing TCP vs UDP **Effective Latency (ms)** and **Delivery / Accuracy (%)** over a rolling 60-second window.
    - **Export Action**: One-click download of `pixelnet-report.csv` (packet-level log) and `pixelnet-summary.json` (session metrics + config + time series) directly from browser state.
- **8-Bit Chiptune SFX (`web/js/sfx.js`)**: Pure Web Audio API square/triangle/noise synthesizer (soft low-volume send blips, ACK chime, drop lightning crunch, 3-note TCP handshake fanfare). Unlocks cleanly on first user gesture and can be muted/unmuted anytime from the header.

---

## 8. Proposed Project Structure

```text
Project/
├── main.py                      # Unified CLI entrypoint (--mode all|server|client)
├── README.md                    # Setup, LAN multi-machine guide, Wireshark capture guide
├── docs/superpowers/specs/      # Approved design specification
├── pixelnet/
│   ├── __init__.py
│   ├── protocol.py              # Binary header (!4sBBIIQH), encode/decode, TCP stream framing
│   ├── event_bus.py             # Async pub/sub bus connecting sockets, relay, and web bridge
│   ├── metrics.py               # Rolling TCP vs UDP telemetry aggregator & accuracy/drift stats
│   ├── tcp_server.py            # Real AF_INET/SOCK_STREAM server applying ordered mirror state
│   ├── udp_server.py            # Real AF_INET/SOCK_DGRAM server tracking OOO/gaps & mirror state
│   ├── fault_relay.py           # Real TCP & UDP proxy with loss, latency, jitter, reorder, HoL, Zap
│   ├── client.py                # Dual-socket Client sending live Arena/Draw packets over TCP & UDP
│   └── web_bridge.py            # Stdlib asyncio HTTP static server + RFC 6455 WebSocket server
├── web/
│   ├── index.html               # Single-page Cozy 16-Bit Retro Lab layout
│   ├── styles.css               # Chunky pixel borders, CRT monitors, responsive lab layout
│   └── js/
│       ├── app.js               # Main controller, mode switching, presets, demo scenarios, export
│       ├── ws.js                # Reconnecting WebSocket client
│       ├── sprites.js           # Procedural 16-bit pixel sprite sheets (mascot, packets, tower, icons)
│       ├── arena.js             # 20x14 Character Arena renderer, input handler, and Auto-Pilot
│       ├── draw.js              # 24x18 Pixel Drawing Canvas, palette, and Auto-Draw sprites
│       ├── highway.js           # Dual TCP/UDP Packet Highway canvas, animations, Click-to-Zap hitboxes
│       ├── inspector.js         # Collapsible Live Packet Inspector table & filters
│       ├── charts.js            # Pixel-styled Canvas sparkline graphs (latency & delivery/accuracy)
│       └── sfx.js               # Pure Web Audio API 8-bit chiptune synthesizer
└── tests/
    ├── test_protocol.py         # Binary packing, TCP partial-read framing, malformed packet guards
    ├── test_sockets_e2e.py      # Real SOCK_STREAM/SOCK_DGRAM tests: UDP drop/reorder, TCP HoL/RTO/FIN
    └── test_web_bridge.py       # RFC 6455 WebSocket handshake, masking, framing, static HTTP serving
```

---

## 9. Decisions Left to the Builder

The builder is free to settle the following implementation details without further sign-off:
- Exact internal Python class method signatures, asyncio task cleanup mechanics, and ephemeral port allocation in unit tests.
- Exact pixel bitmap matrices for the 16×16 mascot frames, packet icons, Router Tower, and Auto-Draw sprites (matching the Cozy 16-Bit Retro Lab palette).
- Exact WebSocket heartbeat/reconnect intervals, inspector rolling buffer size, and chart sampling cadence (e.g., 2–4 samples/sec).
- Exact Auto-Pilot path coordinates and Auto-Draw pixel-stroke cadence.

---

## 10. Verification Plan (High-Level)

- Automated `python3 -m unittest discover -s tests` covering:
  - Binary header encode/decode and partial-chunk TCP stream reassembly.
  - Real `SOCK_DGRAM` packet drop, latency/jitter, and genuine out-of-order delivery through `FaultRelay`.
  - Real `SOCK_STREAM` 3-way connection, simulated loss → Head-of-Line queue stall → RTO retransmission → ordered flush, and `FIN` disconnect/reconnect lifecycle.
  - Click-to-Zap cancellation on an in-flight packet and armed Router Tower next-packet trap.
  - RFC 6455 WebSocket upgrade handshake, masked client frame parsing, and static file serving.
- Live browser verification (via Chrome DevTools / interactive testing) verifying both Character Arena and Pixel Drawing modes, all 4 Demo Scenarios, Click-to-Zap, Slow-Mo, Packet Inspector, Live Graphs, and CSV/JSON export.
