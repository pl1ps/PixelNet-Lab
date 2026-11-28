/** 60fps Dual TCP/UDP Packet Highway renderer with Click-to-Zap hitboxes. */

export class PacketHighway {
  constructor({ canvas, sprites, onZapPacket, onZapTower }) {
    this.canvas = canvas;
    this.sprites = sprites;
    this.onZapPacket = onZapPacket;
    this.onZapTower = onZapTower;

    this.speedScale = 1.0;
    this.tcpConnected = true;
    this.towerArmed = false;
    this.holDepth = 0;
    this.rtoUntil = 0;

    this.packets = []; // active flying packets
    this.acks = [];
    this.pulses = [];
    this.particles = [];
    this.bolts = [];

    this._hoverTarget = null;
    this._mouse = { x: -1, y: -1 };
    this._bindPointer();
  }

  _coords(ev) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (ev.clientX - rect.left) * (this.canvas.width / rect.width),
      y: (ev.clientY - rect.top) * (this.canvas.height / rect.height),
    };
  }

  _bindPointer() {
    this.canvas.addEventListener("pointermove", (ev) => {
      this._mouse = this._coords(ev);
      this._updateHover();
    });
    this.canvas.addEventListener("pointerleave", () => {
      this._mouse = { x: -1, y: -1 };
      this._hoverTarget = null;
      this.canvas.style.cursor = "default";
    });
    this.canvas.addEventListener("click", (ev) => {
      this._mouse = this._coords(ev);
      this._updateHover();
      if (this._hoverTarget?.kind === "packet") {
        this.onZapPacket(this._hoverTarget.pkt.protocol, this._hoverTarget.pkt.seq);
      } else {
        this.onZapTower();
      }
    });
  }

  _laneY(proto) {
    return proto === "tcp" ? 86 : 308;
  }

  _towerCenter() {
    return { x: 210, y: 198 };
  }

  _packetScreenPos(pkt, now) {
    const t = Math.max(0, Math.min(1, (now - pkt.startMs) / Math.max(80, pkt.durationMs)));
    const x = 36 + t * (384 - 36);
    const y = this._laneY(pkt.protocol) + (pkt.yOffset || 0);
    return { x, y, t };
  }

  _updateHover() {
    const now = performance.now();
    let best = null;
    let bestDist = 22;
    for (const pkt of this.packets) {
      if (pkt.done) continue;
      const p = this._packetScreenPos(pkt, now);
      const d = Math.hypot(p.x - this._mouse.x, p.y - this._mouse.y);
      if (d < bestDist) {
        bestDist = d;
        best = { kind: "packet", pkt, x: p.x, y: p.y };
      }
    }
    if (!best) {
      const tc = this._towerCenter();
      if (Math.hypot(tc.x - this._mouse.x, tc.y - this._mouse.y) <= 42) {
        best = { kind: "tower", x: tc.x, y: tc.y };
      }
    }
    this._hoverTarget = best;
    this.canvas.style.cursor = best ? "crosshair" : "pointer";
  }

  setSpeedScale(scale) {
    this.speedScale = Math.max(0.1, Number(scale) || 1.0);
  }

  setTcpConnected(flag) {
    this.tcpConnected = Boolean(flag);
    if (!this.tcpConnected) {
      this.holDepth = 0;
    }
  }

  setTowerArmed(flag) {
    this.towerArmed = Boolean(flag);
  }

  reset() {
    this.packets = [];
    this.acks = [];
    this.pulses = [];
    this.particles = [];
    this.bolts = [];
    this.holDepth = 0;
    this.rtoUntil = 0;
  }

  onEvent(ev) {
    const now = performance.now();
    const t = ev.type;

    if (t === "packet_sent") {
      const dur = Math.max(140, (Number(ev.sim_transit_ms) || 20) / this.speedScale);
      const laneJitter = ev.protocol === "udp" ? ((ev.seq % 3) - 1) * 10 : 0;
      this.packets.push({
        protocol: ev.protocol,
        seq: ev.seq,
        startMs: now,
        durationMs: dur,
        retry: false,
        yOffset: laneJitter,
        done: false,
      });
    } else if (t === "tcp_retransmit") {
      const dur = Math.max(160, (Number(ev.sim_transit_ms) || 40) / this.speedScale);
      this.packets.push({
        protocol: "tcp",
        seq: ev.seq,
        startMs: now,
        durationMs: dur,
        retry: true,
        yOffset: -10,
        done: false,
      });
    } else if (t === "tcp_ack") {
      this.acks.push({
        seq: ev.seq,
        startMs: now,
        durationMs: Math.max(140, 80 / this.speedScale),
      });
    } else if (t === "packet_dropped") {
      const p = this.packets.find((x) => !x.done && x.protocol === ev.protocol && x.seq === ev.seq);
      if (p) p.done = true;
      const ly = this._laneY(ev.protocol);
      this.bolts.push({ fromY: 198, toY: ly, until: now + 260 });
      const col = ev.reason === "zap" ? "#ff5577" : "#ffb347";
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        this.particles.push({
          x: 210,
          y: ly,
          vx: Math.cos(ang) * (40 + Math.random() * 50),
          vy: Math.sin(ang) * (40 + Math.random() * 50),
          color: i % 2 === 0 ? col : "#fff",
          life: 320,
        });
      }
    } else if (t === "tcp_rto_wait") {
      this.rtoUntil = now + Math.max(240, (Number(ev.rto_ms) || 220) / this.speedScale);
    } else if (t === "tcp_hol_queued") {
      this.holDepth = Number(ev.queue_depth) || 0;
    } else if (t === "relay_delivered") {
      if (ev.protocol === "tcp") {
        this.holDepth = Number(ev.queue_depth) || 0;
      }
    } else if (t === "tcp_handshake" || t === "tcp_teardown") {
      const reverse = ev.phase === "SYN-ACK";
      this.pulses.push({
        label: ev.phase,
        reverse,
        color: t === "tcp_teardown" ? "#ff5577" : ev.phase === "ACK" ? "#50fa7b" : "#38e8ff",
        startMs: now,
        durationMs: Math.max(240, 140 / this.speedScale),
      });
    } else if (t === "tower_zap_armed") {
      this.towerArmed = Boolean(ev.armed);
    }
  }

  tick(dtMs) {
    const now = performance.now();
    this.packets = this.packets.filter((p) => !p.done && now - p.startMs < p.durationMs + 40);
    this.acks = this.acks.filter((a) => now - a.startMs < a.durationMs);
    this.pulses = this.pulses.filter((p) => now - p.startMs < p.durationMs);
    this.bolts = this.bolts.filter((b) => now < b.until);

    const dtSec = dtMs / 1000;
    for (const pt of this.particles) {
      pt.x += pt.vx * dtSec;
      pt.y += pt.vy * dtSec;
      pt.life -= dtMs;
    }
    this.particles = this.particles.filter((pt) => pt.life > 0);
    if (this._mouse.x >= 0) this._updateHover();
    this.render(now);
  }

  render(now) {
    const ctx = this.canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const W = this.canvas.width;
    const H = this.canvas.height;

    // Background grid
    ctx.fillStyle = "#0e0c1d";
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = "rgba(88, 80, 160, 0.14)";
    ctx.lineWidth = 1;
    for (let x = 0; x < W; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y < H; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // TCP Lane Cable
    const tcpY = this._laneY("tcp");
    ctx.fillStyle = this.tcpConnected ? "#153d4f" : "#301624";
    ctx.fillRect(28, tcpY - 7, 364, 14);
    ctx.fillStyle = this.tcpConnected ? "#38e8ff" : "#ff5577";
    ctx.fillRect(28, tcpY - 2, 364, 4);
    ctx.font = "bold 11px monospace";
    ctx.fillText(this.tcpConnected ? "TCP LANE (:9001 -> :9002)" : "TCP LANE (DISCONNECTED)", 32, tcpY - 24);

    // UDP Lane Cable
    const udpY = this._laneY("udp");
    ctx.fillStyle = "#422c14";
    ctx.fillRect(28, udpY - 7, 364, 14);
    ctx.fillStyle = "#ffb347";
    ctx.fillRect(28, udpY - 2, 364, 4);
    ctx.fillText("UDP LANE (:9003 -> :9004)", 32, udpY - 24);

    // Endpoint nodes
    for (const [x, y, col, lbl] of [
      [26, tcpY, "#38e8ff", "CLI"],
      [394, tcpY, "#38e8ff", "TCP"],
      [26, udpY, "#ffb347", "CLI"],
      [394, udpY, "#ffb347", "UDP"],
    ]) {
      ctx.fillStyle = "#191534";
      ctx.fillRect(x - 14, y - 14, 28, 28);
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.strokeRect(x - 14, y - 14, 28, 28);
      ctx.fillStyle = col;
      ctx.font = "bold 10px monospace";
      ctx.fillText(lbl, x - 9, y + 4);
    }

    // Central Router Tower
    const tc = this._towerCenter();
    const towerSprite = this.towerArmed ? this.sprites.routerArmed : this.sprites.routerTower;
    ctx.drawImage(towerSprite, tc.x - 26, tc.y - 26, 52, 52);
    if (this.towerArmed) {
      ctx.strokeStyle = "#ff5577";
      ctx.lineWidth = 2;
      ctx.strokeRect(tc.x - 32, tc.y - 32, 64, 64);
      ctx.fillStyle = "#ff5577";
      ctx.font = "bold 10px monospace";
      ctx.fillText("ZAP NEXT!", tc.x - 28, tc.y + 42);
    } else {
      ctx.fillStyle = "#a9a2d2";
      ctx.font = "bold 10px monospace";
      ctx.fillText("ROUTER TOWER", tc.x - 38, tc.y + 42);
    }

    // Lightning bolts on drop/zap
    for (const b of this.bolts) {
      ctx.strokeStyle = "#ff5577";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(210, b.fromY);
      ctx.lineTo(198, (b.fromY + b.toY) / 2);
      ctx.lineTo(222, (b.fromY + b.toY) / 2);
      ctx.lineTo(210, b.toY);
      ctx.stroke();
    }

    // Handshake / Teardown pulses
    for (const pulse of this.pulses) {
      const t = (now - pulse.startMs) / pulse.durationMs;
      const px = pulse.reverse ? 380 - t * 344 : 36 + t * 344;
      ctx.fillStyle = "#121024";
      ctx.fillRect(px - 28, tcpY - 14, 56, 20);
      ctx.strokeStyle = pulse.color;
      ctx.lineWidth = 2;
      ctx.strokeRect(px - 28, tcpY - 14, 56, 20);
      ctx.fillStyle = pulse.color;
      ctx.font = "bold 10px monospace";
      ctx.fillText(pulse.label, px - 20, tcpY);
    }

    // Returning TCP ACKs
    for (const a of this.acks) {
      const t = (now - a.startMs) / a.durationMs;
      const ax = 380 - t * 344;
      ctx.drawImage(this.sprites.tcpAck, ax - 8, tcpY + 12, 16, 10);
    }

    // Flying TCP & UDP file packets
    for (const pkt of this.packets) {
      const p = this._packetScreenPos(pkt, now);
      const sprite =
        pkt.protocol === "tcp"
          ? pkt.retry
            ? this.sprites.tcpRetry
            : this.sprites.tcpPacket
          : this.sprites.udpPacket;
      const w = sprite.width;
      const h = sprite.height;
      ctx.drawImage(sprite, Math.round(p.x - w / 2), Math.round(p.y - h / 2), w, h);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 9px monospace";
      ctx.fillText(`#${pkt.seq}`, Math.round(p.x - 10), Math.round(p.y - h / 2 - 4));
    }

    // Drop poof particles
    for (const pt of this.particles) {
      ctx.fillStyle = pt.color;
      ctx.fillRect(Math.round(pt.x), Math.round(pt.y), 4, 4);
    }

    // HoL Queue & RTO indicators
    if (this.holDepth > 0) {
      ctx.fillStyle = "#311020";
      ctx.fillRect(290, tcpY - 38, 92, 18);
      ctx.strokeStyle = "#ff5577";
      ctx.lineWidth = 2;
      ctx.strokeRect(290, tcpY - 38, 92, 18);
      ctx.fillStyle = "#ff5577";
      ctx.font = "bold 10px monospace";
      ctx.fillText(`HoL BUF: ${this.holDepth}`, 296, tcpY - 25);
    }
    if (now < this.rtoUntil) {
      ctx.fillStyle = "#332609";
      ctx.fillRect(156, tcpY - 40, 108, 18);
      ctx.strokeStyle = "#ffd166";
      ctx.lineWidth = 2;
      ctx.strokeRect(156, tcpY - 40, 108, 18);
      ctx.fillStyle = "#ffd166";
      ctx.font = "bold 10px monospace";
      ctx.fillText("RTO TIMER...", 168, tcpY - 27);
    }

    // Hover zap reticle
    if (this._hoverTarget) {
      ctx.strokeStyle = "#ff5577";
      ctx.lineWidth = 2;
      ctx.strokeRect(this._hoverTarget.x - 18, this._hoverTarget.y - 18, 36, 36);
    }
  }
}
