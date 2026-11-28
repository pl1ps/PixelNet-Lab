/** Main PixelNet Lab frontend controller. */

import { ArenaController } from "./arena.js";
import { SparklineCharts } from "./charts.js";
import { DrawController } from "./draw.js";
import { PacketHighway } from "./highway.js";
import { PacketInspector } from "./inspector.js";
import { RetroSFX } from "./sfx.js";
import { createSpriteSheet, drawClassroomBackground } from "./sprites.js";
import { LabTour } from "./tour.js";
import { VideoController } from "./video.js";
import { LabSocket } from "./ws.js";

const SPEED_STEPS = [1, 0.5, 0.25];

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
  video_buffer: {
    mode: "video",
    autoPilot: true,
    config: { loss_pct: 25, latency_ms: 90, jitter_ms: 25, reorder_pct: 0, speed_scale: 1 },
  },
  slowmo_handshake: {
    mode: null,
    autoPilot: false,
    handshakeReplay: true,
    config: { loss_pct: 0, latency_ms: 120, jitter_ms: 0, reorder_pct: 0, speed_scale: 0.25 },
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

const video = new VideoController({
  clientCanvas: document.getElementById("client-canvas"),
  tcpCanvas: document.getElementById("tcp-canvas"),
  udpCanvas: document.getElementById("udp-canvas"),
  toolbarEl: document.getElementById("video-toolbar"),
  onFrameSlice(frameSlice) {
    socket.send({ action: "send_video_frame", ...frameSlice });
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

const tour = new LabTour({
  onStepSound() {
    sfx.unlock();
    sfx.playToggle();
  },
});

// Unlock Web Audio on first user interaction
for (const evt of ["pointerdown", "keydown"]) {
  window.addEventListener(evt, () => sfx.unlock(), { once: true });
}

function syncAutoPilotBtn() {
  const btn = document.getElementById("btn-autopilot");
  btn.setAttribute("aria-pressed", String(autoPilot));
  btn.classList.toggle("active", autoPilot);
  if (currentMode === "video") {
    btn.textContent = `STREAM: ${autoPilot ? "LIVE" : "PAUSED"}`;
  } else {
    btn.textContent = `AUTO-PILOT: ${autoPilot ? "ON" : "OFF"}`;
  }
}

function syncModeUI(mode) {
  currentMode = mode === "draw" ? "draw" : mode === "video" ? "video" : "arena";
  document.getElementById("mode-arena").classList.toggle("active", currentMode === "arena");
  document.getElementById("mode-draw").classList.toggle("active", currentMode === "draw");
  document.getElementById("mode-video").classList.toggle("active", currentMode === "video");
  document.getElementById("client-hint").textContent =
    currentMode === "arena"
      ? "WASD / Arrows / Click to Move"
      : currentMode === "draw"
      ? "Click & Drag to Paint Pixels"
      : "Live 3-Slice Pixel Video Stream";

  arena.setActive(currentMode === "arena");
  draw.setActive(currentMode === "draw");
  video.setActive(currentMode === "video");
  syncAutoPilotBtn();

  if (currentMode === "arena") {
    draw.setAutoDraw(false);
    video.setStreaming(false);
    arena.setAutoPilot(autoPilot);
    arena.render();
  } else if (currentMode === "draw") {
    arena.setAutoPilot(false);
    video.setStreaming(false);
    draw.setAutoDraw(autoPilot);
    draw.render();
  } else {
    arena.setAutoPilot(false);
    draw.setAutoDraw(false);
    video.setStreaming(autoPilot);
    video.render();
  }
}

function syncTcpConnectedUI(connected) {
  tcpConnected = Boolean(connected);
  arena.setTcpConnected(tcpConnected);
  draw.setTcpConnected(tcpConnected);
  video.setTcpConnected(tcpConnected);
  highway.setTcpConnected(tcpConnected);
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
  const speedBtn = document.getElementById("btn-speed");
  speedBtn.textContent = `SPEED: ${spd}x`;
  speedBtn.classList.toggle("active", spd !== 1);
  arena.setSpeedScale(spd);
  draw.setSpeedScale(spd);
  video.setSpeedScale(spd);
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
  } else if (metrics.mode === "video") {
    document.getElementById("tcp-metric-label").textContent = "LAG";
    document.getElementById("tcp-metric-val").textContent = `${tcp.video_lag_frames ?? 0}f`;
    document.getElementById("udp-metric-label").textContent = "LAG";
    document.getElementById("udp-metric-val").textContent = `${udp.video_lag_frames ?? 0}f`;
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
    video.reset();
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
    video.flashTcpHol(msg.queue_depth);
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
    if (msg.msg_type === 5) {
      video.onServerPacket(msg.protocol, msg.payload, msg.out_of_order);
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

document.getElementById("mode-video").addEventListener("click", () => {
  sfx.playToggle();
  autoPilot = true;
  syncAutoPilotBtn();
  socket.send({ action: "set_mode", mode: "video" });
});

document.getElementById("btn-autopilot").addEventListener("click", () => {
  sfx.playToggle();
  autoPilot = !autoPilot;
  syncAutoPilotBtn();
  if (currentMode === "arena") arena.setAutoPilot(autoPilot);
  else if (currentMode === "draw") draw.setAutoDraw(autoPilot);
  else video.setStreaming(autoPilot);
});

document.getElementById("btn-speed").addEventListener("click", () => {
  sfx.playToggle();
  const current = Number(latestConfig.speed_scale) || 1;
  const idx = SPEED_STEPS.indexOf(current);
  const nextSpeed = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
  sendConfig({ speed_scale: nextSpeed });
});

const settingsBtn = document.getElementById("btn-settings");
const settingsMenu = document.getElementById("settings-menu");

function setSettingsOpen(open) {
  settingsMenu.hidden = !open;
  settingsBtn.setAttribute("aria-expanded", String(open));
  settingsBtn.classList.toggle("active", open);
}

settingsBtn.addEventListener("click", (ev) => {
  ev.stopPropagation();
  sfx.playToggle();
  setSettingsOpen(settingsMenu.hidden);
});

document.addEventListener("click", (ev) => {
  if (!settingsMenu.hidden && !ev.target.closest(".settings-wrap")) {
    setSettingsOpen(false);
  }
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !settingsMenu.hidden) {
    setSettingsOpen(false);
  }
});

document.getElementById("btn-sfx").addEventListener("click", (ev) => {
  sfx.unlock();
  const next = !sfx.enabled;
  sfx.setEnabled(next);
  ev.currentTarget.setAttribute("aria-pressed", String(next));
  ev.currentTarget.textContent = `SFX: ${next ? "ON" : "OFF"}`;
  if (next) sfx.playToggle();
});

document.getElementById("btn-tour").addEventListener("click", () => {
  sfx.playToggle();
  setSettingsOpen(false);
  tour.start();
});

document.getElementById("btn-reset").addEventListener("click", () => {
  sfx.playToggle();
  autoPilot = false;
  syncAutoPilotBtn();
  arena.setAutoPilot(false);
  draw.setAutoDraw(false);
  video.setStreaming(false);
  video.reset();
  inspector.clear();
  socket.send({ action: "reset_session", mode: currentMode });
  setSettingsOpen(false);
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
    } else if (demo.mode === "video") {
      video.setStreaming(autoPilot);
    } else {
      arena.setAutoPilot(autoPilot);
    }
  }

  if (demo.handshakeReplay) {
    autoPilot = false;
    syncAutoPilotBtn();
    arena.setAutoPilot(false);
    draw.setAutoDraw(false);
    video.setStreaming(false);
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

// Main 60fps animation loop & Professor Pixel animated thought cycle
const PROF_THOUGHTS = [
  {
    badge: "TCP",
    badgeClass: "b-tcp",
    text: "TCP is extra careful! It's used for files, chats, and downloads — it checks that every piece arrives safe and in order.",
  },
  {
    badge: "UDP",
    badgeClass: "b-udp",
    text: "UDP is super fast! It's great for games and videos — missing a tiny piece is okay so nothing slows down.",
  },
];

const profStage = document.getElementById("prof-stage");
const classroomCanvas = document.getElementById("classroom-bg");
const profCanvas = document.getElementById("prof-canvas");
const profCtx = profCanvas ? profCanvas.getContext("2d") : null;
drawClassroomBackground(classroomCanvas);
const profThoughtEl = document.getElementById("prof-thought");
const profBadgeEl = document.getElementById("prof-badge");
const profTextEl = document.getElementById("prof-text");

let profState = {
  phase: "show", // "show" | "think" | "idea"
  thoughtIdx: 0,
  phaseStartMs: performance.now(),
};

function applyThoughtUI(phase, thoughtIdx) {
  if (!profThoughtEl || !profBadgeEl || !profTextEl) return;
  if (phase === "think") {
    profThoughtEl.classList.add("thinking");
    profThoughtEl.classList.remove("pop");
    profBadgeEl.className = "badge b-retry";
    profBadgeEl.textContent = "HMM...";
    profTextEl.textContent = "Thinking of another network tip...";
    return;
  }
  const item = PROF_THOUGHTS[thoughtIdx];
  profThoughtEl.classList.remove("thinking");
  profThoughtEl.classList.toggle("pop", phase === "idea");
  profBadgeEl.className = `badge ${item.badgeClass}`;
  profBadgeEl.textContent = item.badge;
  profTextEl.textContent = item.text;
}

if (profStage) {
  profStage.addEventListener("click", () => {
    sfx.playToggle();
    if (profState.phase === "show") {
      profState.phase = "think";
      profState.phaseStartMs = performance.now();
      applyThoughtUI("think", profState.thoughtIdx);
    }
  });
}

function renderProfessor(now) {
  if (!profCtx || !sprites.professor) return;
  const elapsed = now - profState.phaseStartMs;

  if (profState.phase === "show" && elapsed >= 14000) {
    profState.phase = "think";
    profState.phaseStartMs = now;
    applyThoughtUI("think", profState.thoughtIdx);
  } else if (profState.phase === "think" && elapsed >= 1800) {
    profState.thoughtIdx = (profState.thoughtIdx + 1) % PROF_THOUGHTS.length;
    profState.phase = "idea";
    profState.phaseStartMs = now;
    applyThoughtUI("idea", profState.thoughtIdx);
  } else if (profState.phase === "idea" && elapsed >= 900) {
    profState.phase = "show";
    profState.phaseStartMs = now;
    applyThoughtUI("show", profState.thoughtIdx);
  }

  let sprite = sprites.professor.idle;
  let bobY = Math.round(Math.sin(now / 420) * 1);
  if (profState.phase === "think") {
    sprite = sprites.professor.think;
    bobY = 0;
  } else if (profState.phase === "idea") {
    sprite = sprites.professor.idea;
    bobY = -2;
  } else if (now % 3400 < 150) {
    sprite = sprites.professor.blink;
  }

  profCtx.imageSmoothingEnabled = false;
  profCtx.clearRect(0, 0, profCanvas.width, profCanvas.height);

  // Upper-body professor (192x168) anchored at bottom edge
  profCtx.drawImage(sprite, 6, 54 + bobY, 192, 168);

  // Animated thinking dots or glowing lightbulb above head
  if (profState.phase === "think") {
    const dotCount = 1 + (Math.floor(elapsed / 420) % 3);
    for (let i = 0; i < dotCount; i++) {
      const dx = 74 + i * 20;
      const dy = 22 - (i % 2) * 4;
      profCtx.fillStyle = "#121024";
      profCtx.fillRect(dx - 2, dy - 2, 14, 14);
      profCtx.fillStyle = "#f4f1de";
      profCtx.fillRect(dx, dy, 10, 10);
    }
  } else if (profState.phase === "idea" && sprites.lightbulb) {
    const bulbY = Math.max(2, 8 - Math.round(Math.sin((elapsed / 900) * Math.PI) * 5));
    profCtx.drawImage(sprites.lightbulb, 80, bulbY, 45, 45);
    // Pixel sparkle rays
    profCtx.fillStyle = "#ffd166";
    profCtx.fillRect(62, bulbY + 15, 9, 4);
    profCtx.fillRect(133, bulbY + 15, 9, 4);
    profCtx.fillRect(100, Math.max(0, bulbY - 6), 4, 7);
  }
}

let lastFrameMs = performance.now();
function frame(now) {
  const dtMs = Math.min(100, now - lastFrameMs);
  lastFrameMs = now;
  if (currentMode === "arena") arena.tick(dtMs);
  else if (currentMode === "draw") draw.tick(dtMs);
  else video.tick(dtMs);
  highway.tick(dtMs);
  renderProfessor(now);
  requestAnimationFrame(frame);
}

socket.connect();
requestAnimationFrame(frame);
tour.maybeStartFirstVisit();
