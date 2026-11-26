/** Main PixelNet Lab frontend controller. */

import { ArenaController } from "./arena.js";
import { SparklineCharts } from "./charts.js";
import { DrawController } from "./draw.js";
import { PacketHighway } from "./highway.js";
import { PacketInspector } from "./inspector.js";
import { RetroSFX } from "./sfx.js";
import { createSpriteSheet } from "./sprites.js";
import { LabSocket } from "./ws.js";

const PRESETS = {
  clean_lan: { loss_pct: 0, latency_ms: 10, jitter_ms: 0, reorder_pct: 0 },
  spotty_wifi: { loss_pct: 8, latency_ms: 60, jitter_ms: 30, reorder_pct: 5 },
  packet_storm: { loss_pct: 30, latency_ms: 120, jitter_ms: 50, reorder_pct: 15 },
  high_jitter: { loss_pct: 5, latency_ms: 120, jitter_ms: 110, reorder_pct: 35 },
};

const DEMOS = {
  tcp_freeze: {
    mode: "arena",
    autoPilot: true,
    config: { loss_pct: 25, latency_ms: 100, jitter_ms: 30, reorder_pct: 0, speed_scale: 1 },
  },
  udp_glitch: {
    mode: "draw",
    autoPilot: true,
    pattern: "heart",
    config: { loss_pct: 25, latency_ms: 80, jitter_ms: 20, reorder_pct: 0, speed_scale: 1 },
  },
  slowmo_handshake: {
    mode: null,
    autoPilot: false,
    handshakeReplay: true,
    config: { loss_pct: 0, latency_ms: 120, jitter_ms: 0, reorder_pct: 0, speed_scale: 0.25 },
  },
  reorder_chaos: {
    mode: "arena",
    autoPilot: true,
    config: { loss_pct: 0, latency_ms: 100, jitter_ms: 90, reorder_pct: 40, speed_scale: 1 },
  },
};

function fmtTime() {
  const d = new Date();
  return d.toTimeString().slice(0, 8) + "." + String(d.getMilliseconds()).padStart(3, "0");
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const sprites = createSpriteSheet();
const sfx = new RetroSFX();

let currentMode = "arena";
let autoPilot = false;
let tcpConnected = true;
let latestMetrics = null;
let latestConfig = { loss_pct: 0, latency_ms: 20, jitter_ms: 0, reorder_pct: 0, speed_scale: 1 };
let wiresharkFilter = "tcp.port == 9001 or tcp.port == 9002 or udp.port == 9003 or udp.port == 9004";

const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
const socket = new LabSocket(wsUrl, {
  onStatus(status) {
    const el = document.getElementById("conn-status");
    el.textContent = status === "connected" ? "WS: LIVE" : status === "connecting" ? "WS: CONNECTING" : "WS: RETRYING";
    el.className = "status-pill " + (status === "connected" ? "status-ok" : "status-connecting");
  },
  onMessage: handleServerMessage,
});

const arena = new ArenaController({
  clientCanvas: document.getElementById("client-canvas"),
  tcpCanvas: document.getElementById("tcp-canvas"),
  udpCanvas: document.getElementById("udp-canvas"),
  sprites,
  onMove(pos) {
    socket.send({ action: "send_arena_move", ...pos });
  },
});

const draw = new DrawController({
  clientCanvas: document.getElementById("client-canvas"),
  tcpCanvas: document.getElementById("tcp-canvas"),
  udpCanvas: document.getElementById("udp-canvas"),
  toolbarEl: document.getElementById("draw-toolbar"),
  onPixel(cell) {
    socket.send({ action: "send_draw_pixel", ...cell });
  },
  onClear() {
    socket.send({ action: "send_draw_clear" });
  },
  onAutoDrawDone() {
    autoPilot = false;
    syncAutoPilotBtn();
  },
});

const highway = new PacketHighway({
  canvas: document.getElementById("highway-canvas"),
  sprites,
  onZapPacket(protocol, seq) {
    sfx.unlock();
    socket.send({ action: "zap_packet", protocol, seq });
  },
  onZapTower() {
    sfx.unlock();
    socket.send({ action: "zap_tower" });
  },
});

const inspector = new PacketInspector({
  bodyEl: document.getElementById("inspector-body"),
  filterEl: document.getElementById("inspector-filters"),
});

const charts = new SparklineCharts({
  latencyCanvas: document.getElementById("chart-latency"),
  deliveryCanvas: document.getElementById("chart-delivery"),
  deliveryTitleEl: document.getElementById("chart-delivery-title"),
});

// Unlock Web Audio on first user interaction
for (const evt of ["pointerdown", "keydown"]) {
  window.addEventListener(evt, () => sfx.unlock(), { once: true });
}

function syncAutoPilotBtn() {
  const btn = document.getElementById("btn-autopilot");
  btn.setAttribute("aria-pressed", String(autoPilot));
  btn.classList.toggle("active", autoPilot);
  btn.textContent = `AUTO-PILOT: ${autoPilot ? "ON" : "OFF"}`;
}

function syncModeUI(mode) {
  currentMode = mode === "draw" ? "draw" : "arena";
  document.getElementById("mode-arena").classList.toggle("active", currentMode === "arena");
  document.getElementById("mode-draw").classList.toggle("active", currentMode === "draw");
  document.getElementById("client-hint").textContent =
    currentMode === "arena" ? "WASD / Arrows / Click to Move" : "Click & Drag to Paint Pixels";

  arena.setActive(currentMode === "arena");
  draw.setActive(currentMode === "draw");
  if (currentMode === "arena") {
    draw.setAutoDraw(false);
    arena.setAutoPilot(autoPilot);
    arena.render();
  } else {
    arena.setAutoPilot(false);
    draw.setAutoDraw(autoPilot);
    draw.render();
  }
}

function syncTcpConnectedUI(connected) {
  tcpConnected = Boolean(connected);
  arena.setTcpConnected(tcpConnected);
  draw.setTcpConnected(tcpConnected);
  highway.setTcpConnected(tcpConnected);
  const btn = document.getElementById("btn-tcp-conn");
  btn.classList.toggle("disconnected", !tcpConnected);
  btn.textContent = tcpConnected ? "TCP: CONNECTED (DISCONNECT)" : "TCP: CLOSED (RECONNECT)";
}

function applyConfigUI(cfg) {
  latestConfig = { ...latestConfig, ...cfg };
  document.getElementById("slider-loss").value = latestConfig.loss_pct;
  document.getElementById("val-loss").textContent = `${Math.round(latestConfig.loss_pct)}%`;
  document.getElementById("slider-latency").value = latestConfig.latency_ms;
  document.getElementById("val-latency").textContent = `${Math.round(latestConfig.latency_ms)}ms`;
  document.getElementById("slider-jitter").value = latestConfig.jitter_ms;
  document.getElementById("val-jitter").textContent = `${Math.round(latestConfig.jitter_ms)}ms`;
  document.getElementById("slider-reorder").value = latestConfig.reorder_pct;
  document.getElementById("val-reorder").textContent = `${Math.round(latestConfig.reorder_pct)}%`;

  const spd = Number(latestConfig.speed_scale) || 1;
  document.querySelectorAll("#speed-group [data-speed]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.speed) === spd);
  });
  arena.setSpeedScale(spd);
  draw.setSpeedScale(spd);
  highway.setSpeedScale(spd);
}

function sendConfig(partial) {
  applyConfigUI(partial);
  socket.send({ action: "set_relay_config", ...latestConfig });
}

function updateHud(metrics) {
  if (!metrics) return;
  latestMetrics = metrics;
  const tcp = metrics.tcp;
  const udp = metrics.udp;

  document.getElementById("tcp-delivery").textContent = `${tcp.delivery_rate_pct.toFixed(1)}%`;
  document.getElementById("tcp-rtt").textContent = `${tcp.avg_latency_ms.toFixed(1)}ms`;
  document.getElementById("tcp-drops").textContent = `${tcp.dropped} / ${tcp.retransmitted}`;
  document.getElementById("tcp-overhead").textContent = `${tcp.header_bytes_per_pkt}B`;

  document.getElementById("udp-delivery").textContent = `${udp.delivery_rate_pct.toFixed(1)}%`;
  document.getElementById("udp-rtt").textContent = `${udp.avg_latency_ms.toFixed(1)}ms`;
  document.getElementById("udp-drops").textContent = `${udp.dropped} / ${udp.out_of_order}`;
  document.getElementById("udp-overhead").textContent = `${udp.header_bytes_per_pkt}B`;

  if (metrics.mode === "draw") {
    document.getElementById("tcp-metric-label").textContent = "ACCURACY";
    document.getElementById("tcp-metric-val").textContent = `${tcp.accuracy_pct.toFixed(1)}%`;
    document.getElementById("udp-metric-label").textContent = "ACCURACY";
    document.getElementById("udp-metric-val").textContent = `${udp.accuracy_pct.toFixed(1)}%`;
  } else {
    document.getElementById("tcp-metric-label").textContent = "DRIFT";
    document.getElementById("tcp-metric-val").textContent = `${tcp.drift_tiles.toFixed(1)}t`;
    document.getElementById("udp-metric-label").textContent = "DRIFT";
    document.getElementById("udp-metric-val").textContent = `${udp.drift_tiles.toFixed(1)}t`;
  }

  charts.update(metrics.history || [], metrics.mode);
}

function handleServerMessage(msg) {
  const t = msg.type;
  if (t === "init_state") {
    syncModeUI(msg.mode);
    syncTcpConnectedUI(msg.tcp_connected);
    if (msg.config) applyConfigUI(msg.config);
    if (msg.ports) {
      wiresharkFilter =
        `tcp.port == ${msg.ports.tcp_relay} or tcp.port == ${msg.ports.tcp_server} ` +
        `or udp.port == ${msg.ports.udp_relay} or udp.port == ${msg.ports.udp_server}`;
    }
    arena.setClientPos(msg.client_state);
    arena.setServerState("tcp", msg.tcp_state);
    arena.setServerState("udp", msg.udp_state);
    draw.setGrid("client", msg.client_state?.draw_grid);
    draw.setGrid("tcp", msg.tcp_state?.draw_grid);
    draw.setGrid("udp", msg.udp_state?.draw_grid);
    highway.reset();
    updateHud(msg.metrics);
    return;
  }

  if (t === "metrics_tick") {
    updateHud(msg.metrics);
    return;
  }

  if (t === "relay_config_updated") {
    applyConfigUI(msg.config);
    return;
  }

  if (t === "tcp_state_change") {
    syncTcpConnectedUI(msg.connected);
    return;
  }

  if (t === "tower_zap_armed") {
    highway.setTowerArmed(msg.armed);
    const badge = document.getElementById("tower-status-badge");
    badge.classList.toggle("armed", Boolean(msg.armed));
    badge.textContent = msg.armed ? "TOWER: ZAP ARMED!" : "TOWER: READY";
    return;
  }

  // Highway visual events
  highway.onEvent(msg);

  // Audio & Inspector & Mirror updates
  const hdrBytes = msg.protocol === "tcp" ? 20 : 8;
  if (t === "packet_sent") {
    sfx.playSend(msg.protocol);
  } else if (t === "tcp_ack") {
    sfx.playAck();
  } else if (t === "packet_dropped") {
    sfx.playDrop();
    inspector.addEntry({
      timestamp: fmtTime(),
      protocol: msg.protocol,
      seq: msg.seq,
      src_port: msg.src_port,
      dst_port: msg.dst_port,
      header_bytes: hdrBytes,
      payload_bytes: msg.payload_bytes,
      sim_latency_ms: null,
      status: msg.reason === "zap" ? "ZAPPED" : "DROPPED",
      badgeClass: "b-drop",
      isEvent: true,
    });
  } else if (t === "tcp_retransmit") {
    inspector.addEntry({
      timestamp: fmtTime(),
      protocol: "tcp",
      seq: msg.seq,
      src_port: msg.src_port,
      dst_port: msg.dst_port,
      header_bytes: 20,
      payload_bytes: msg.payload_bytes,
      sim_latency_ms: null,
      status: `RTO RETRY #${msg.retry}`,
      badgeClass: "b-retry",
      isEvent: true,
    });
  } else if (t === "tcp_hol_queued") {
    arena.flashBadge("tcp", "hol", msg.queue_depth);
    inspector.addEntry({
      timestamp: fmtTime(),
      protocol: "tcp",
      seq: msg.seq,
      src_port: null,
      dst_port: null,
      header_bytes: 20,
      payload_bytes: null,
      sim_latency_ms: null,
      status: `HoL QUEUED (Q:${msg.queue_depth})`,
      badgeClass: "b-drop",
      isEvent: true,
    });
  } else if (t === "relay_delivered") {
    inspector.addEntry({
      timestamp: fmtTime(),
      protocol: msg.protocol,
      seq: msg.seq,
      src_port: msg.src_port,
      dst_port: msg.dst_port,
      header_bytes: hdrBytes,
      payload_bytes: msg.payload_bytes,
      sim_latency_ms: msg.sim_latency_ms,
      status: msg.retries > 0 ? `DELIVERED (R:${msg.retries})` : "DELIVERED",
      badgeClass: "b-ok",
      isEvent: false,
    });
  } else if (t === "server_packet_delivered") {
    arena.setServerState(msg.protocol, msg.state);
    if (msg.state?.draw_grid) {
      draw.setGrid(msg.protocol, msg.state.draw_grid);
    }
    if (msg.protocol === "udp" && msg.out_of_order) {
      arena.flashBadge("udp", "ooo");
      inspector.addEntry({
        timestamp: fmtTime(),
        protocol: "udp",
        seq: msg.seq,
        src_port: msg.src_port,
        dst_port: msg.dst_port,
        header_bytes: 8,
        payload_bytes: msg.payload_bytes,
        sim_latency_ms: null,
        status: "OUT-OF-ORDER",
        badgeClass: "b-ooo",
        isEvent: true,
      });
    }
  } else if (t === "tcp_handshake" || t === "tcp_teardown") {
    if (msg.phase === "SYN") sfx.playHandshake();
    inspector.addEntry({
      timestamp: fmtTime(),
      protocol: "tcp",
      seq: null,
      src_port: msg.src_port,
      dst_port: msg.dst_port,
      header_bytes: 20,
      payload_bytes: 0,
      sim_latency_ms: msg.sim_phase_ms ?? null,
      status: msg.phase,
      badgeClass: t === "tcp_teardown" ? "b-drop" : "b-tcp",
      isEvent: true,
    });
  } else if (t === "tcp_rejected") {
    inspector.addEntry({
      timestamp: fmtTime(),
      protocol: "tcp",
      seq: null,
      src_port: null,
      dst_port: null,
      header_bytes: 20,
      payload_bytes: 0,
      sim_latency_ms: null,
      status: "TCP CLOSED",
      badgeClass: "b-drop",
      isEvent: true,
    });
  }
}

// Header controls
document.getElementById("mode-arena").addEventListener("click", () => {
  sfx.playToggle();
  autoPilot = false;
  syncAutoPilotBtn();
  socket.send({ action: "set_mode", mode: "arena" });
});

document.getElementById("mode-draw").addEventListener("click", () => {
  sfx.playToggle();
  autoPilot = false;
  syncAutoPilotBtn();
  socket.send({ action: "set_mode", mode: "draw" });
});

document.getElementById("btn-autopilot").addEventListener("click", () => {
  sfx.playToggle();
  autoPilot = !autoPilot;
  syncAutoPilotBtn();
  if (currentMode === "arena") arena.setAutoPilot(autoPilot);
  else draw.setAutoDraw(autoPilot);
});

document.getElementById("speed-group").addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-speed]");
  if (!btn) return;
  sfx.playToggle();
  sendConfig({ speed_scale: Number(btn.dataset.speed) });
});

document.getElementById("btn-sfx").addEventListener("click", (ev) => {
  sfx.unlock();
  const next = !sfx.enabled;
  sfx.setEnabled(next);
  ev.currentTarget.setAttribute("aria-pressed", String(next));
  ev.currentTarget.textContent = `SFX: ${next ? "ON" : "OFF"}`;
  if (next) sfx.playToggle();
});

document.getElementById("btn-reset").addEventListener("click", () => {
  sfx.playToggle();
  autoPilot = false;
  syncAutoPilotBtn();
  arena.setAutoPilot(false);
  draw.setAutoDraw(false);
  inspector.clear();
  socket.send({ action: "reset_session", mode: currentMode });
});

document.getElementById("btn-wireshark").addEventListener("click", async (ev) => {
  const btn = ev.currentTarget;
  try {
    await navigator.clipboard.writeText(wiresharkFilter);
    btn.textContent = "COPIED FILTER!";
    setTimeout(() => {
      btn.textContent = "WIRESHARK FILTER";
    }, 1600);
  } catch {
    prompt("Copy Wireshark capture filter:", wiresharkFilter);
  }
});

document.getElementById("btn-tcp-conn").addEventListener("click", () => {
  sfx.playToggle();
  socket.send({ action: tcpConnected ? "tcp_disconnect" : "tcp_connect" });
});

// Sliders
for (const [id, key] of [
  ["slider-loss", "loss_pct"],
  ["slider-latency", "latency_ms"],
  ["slider-jitter", "jitter_ms"],
  ["slider-reorder", "reorder_pct"],
]) {
  document.getElementById(id).addEventListener("input", (ev) => {
    document.querySelectorAll("#preset-bar [data-preset]").forEach((b) => b.classList.remove("active"));
    sendConfig({ [key]: Number(ev.target.value) });
  });
}

// Presets
document.getElementById("preset-bar").addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-preset]");
  if (!btn) return;
  const preset = PRESETS[btn.dataset.preset];
  if (!preset) return;
  sfx.playToggle();
  document.querySelectorAll("#preset-bar [data-preset]").forEach((b) => b.classList.remove("active"));
  btn.classList.add("active");
  sendConfig(preset);
});

// 1-Click Demo Scenarios
document.getElementById("demo-bar").addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-demo]");
  if (!btn) return;
  const demo = DEMOS[btn.dataset.demo];
  if (!demo) return;
  sfx.playToggle();
  document.querySelectorAll("#preset-bar [data-preset]").forEach((b) => b.classList.remove("active"));
  sendConfig(demo.config);

  if (demo.mode) {
    autoPilot = Boolean(demo.autoPilot);
    syncAutoPilotBtn();
    socket.send({ action: "set_mode", mode: demo.mode });
    if (demo.mode === "draw") {
      setTimeout(() => {
        draw.setAutoDraw(true, demo.pattern || "heart");
      }, 120);
    } else {
      arena.setAutoPilot(autoPilot);
    }
  }

  if (demo.handshakeReplay) {
    autoPilot = false;
    syncAutoPilotBtn();
    arena.setAutoPilot(false);
    draw.setAutoDraw(false);
    socket.send({ action: "tcp_disconnect" });
    setTimeout(() => {
      socket.send({ action: "tcp_connect" });
    }, 360);
  }
});

// Collapsible Bottom Lab Drawer
const drawerToggle = document.getElementById("drawer-toggle");
const drawerBody = document.getElementById("drawer-body");
drawerToggle.addEventListener("click", () => {
  const expanded = drawerToggle.getAttribute("aria-expanded") === "true";
  const next = !expanded;
  drawerToggle.setAttribute("aria-expanded", String(next));
  drawerBody.hidden = !next;
  drawerToggle.textContent = `${next ? "\u25BC" : "\u25B6"} LAB DRAWER: PACKET INSPECTOR & LIVE GRAPHS`;
});

document.getElementById("tab-inspector").addEventListener("click", () => {
  document.getElementById("tab-inspector").classList.add("active");
  document.getElementById("tab-graphs").classList.remove("active");
  document.getElementById("panel-inspector").hidden = false;
  document.getElementById("panel-graphs").hidden = true;
});

document.getElementById("tab-graphs").addEventListener("click", () => {
  document.getElementById("tab-graphs").classList.add("active");
  document.getElementById("tab-inspector").classList.remove("active");
  document.getElementById("panel-graphs").hidden = false;
  document.getElementById("panel-inspector").hidden = true;
  if (latestMetrics) charts.update(latestMetrics.history || [], latestMetrics.mode);
});

// Exports
document.getElementById("btn-export-csv").addEventListener("click", () => {
  const rows = inspector.getEntries();
  const header = "timestamp,protocol,seq,status,src_port,dst_port,header_bytes,payload_bytes,sim_latency_ms";
  const lines = rows.map((r) =>
    [
      r.timestamp,
      r.protocol,
      r.seq ?? "",
      `"${String(r.status).replaceAll('"', '""')}"`,
      r.src_port ?? "",
      r.dst_port ?? "",
      r.header_bytes ?? "",
      r.payload_bytes ?? "",
      r.sim_latency_ms ?? "",
    ].join(",")
  );
  downloadFile("pixelnet-report.csv", [header, ...lines].join("\n"), "text/csv;charset=utf-8");
});

document.getElementById("btn-export-json").addEventListener("click", () => {
  const payload = {
    exported_at: new Date().toISOString(),
    mode: currentMode,
    config: latestConfig,
    metrics: latestMetrics,
    packets: inspector.getEntries(),
  };
  downloadFile("pixelnet-summary.json", JSON.stringify(payload, null, 2), "application/json");
});

// Main 60fps animation loop
let lastFrameMs = performance.now();
function frame(now) {
  const dtMs = Math.min(100, now - lastFrameMs);
  lastFrameMs = now;
  if (currentMode === "arena") arena.tick(dtMs);
  else draw.tick(dtMs);
  highway.tick(dtMs);
  requestAnimationFrame(frame);
}

socket.connect();
requestAnimationFrame(frame);
