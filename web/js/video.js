/** Pixel Video Stream (3-slice frame streaming) highlighting UDP live glitches vs TCP buffering stalls. */

const SCENES = [
  { id: "sunset", label: "CH1: SUNSET" },
  { id: "lab", label: "CH2: BOUNCE" },
  { id: "campfire", label: "CH3: CAMPFIRE" },
];

export class VideoController {
  constructor({ clientCanvas, tcpCanvas, udpCanvas, toolbarEl, onFrameSlice }) {
    this.clientCanvas = clientCanvas;
    this.tcpCanvas = tcpCanvas;
    this.udpCanvas = udpCanvas;
    this.toolbarEl = toolbarEl;
    this.onFrameSlice = onFrameSlice;

    this.active = false;
    this.streaming = false;
    this.speedScale = 1.0;
    this.tcpConnected = true;

    this.scene = "sunset";
    this.liveT = 0;
    this.frameId = 0;
    this._emitAccumMs = 0;

    this.tcpState = { scene: "sunset", frameId: 0, t: 0, slices: [0, 0, 0], sliceFrames: [0, 0, 0] };
    this.udpState = { scene: "sunset", frameId: 0, t: 0, slices: [0, 0, 0], sliceFrames: [0, 0, 0] };

    this.tcpHolUntil = 0;
    this.tcpHolDepth = 0;
    this.udpOooUntil = 0;

    this._buildToolbar();
  }

  _buildToolbar() {
    this.toolbarEl.innerHTML = "";
    const label = document.createElement("span");
    label.className = "deck-label";
    label.textContent = "CHANNEL:";

    const row = document.createElement("div");
    row.className = "btn-row";
    for (const sc of SCENES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "px-btn" + (sc.id === this.scene ? " active" : "");
      btn.dataset.scene = sc.id;
      btn.textContent = sc.label;
      btn.addEventListener("click", () => {
        this.scene = sc.id;
        this._syncToolbar();
      });
      row.appendChild(btn);
    }
    this.toolbarEl.append(label, row);
  }

  _syncToolbar() {
    this.toolbarEl.querySelectorAll("[data-scene]").forEach((el) => {
      el.classList.toggle("active", el.dataset.scene === this.scene);
    });
  }

  setActive(flag) {
    this.active = Boolean(flag);
    this.toolbarEl.hidden = !this.active;
  }

  setStreaming(flag) {
    this.streaming = Boolean(flag);
  }

  setSpeedScale(scale) {
    this.speedScale = Math.max(0.1, Number(scale) || 1.0);
  }

  setTcpConnected(flag) {
    this.tcpConnected = Boolean(flag);
  }

  reset() {
    this.liveT = 0;
    this.frameId = 0;
    this._emitAccumMs = 0;
    this.tcpState = { scene: this.scene, frameId: 0, t: 0, slices: [0, 0, 0], sliceFrames: [0, 0, 0] };
    this.udpState = { scene: this.scene, frameId: 0, t: 0, slices: [0, 0, 0], sliceFrames: [0, 0, 0] };
    this.tcpHolUntil = 0;
    this.tcpHolDepth = 0;
    this.udpOooUntil = 0;
  }

  onServerPacket(proto, payload, outOfOrder = false) {
    const target = proto === "tcp" ? this.tcpState : this.udpState;
    if (!payload) return;
    if (payload.scene) target.scene = payload.scene;
    const fid = Number(payload.frame_id ?? target.frameId);
    const tVal = Number(payload.t ?? target.t);
    const sliceIdx = Number(payload.slice_idx ?? -1);
    if (fid >= target.frameId) {
      target.frameId = fid;
      target.t = tVal;
    }
    if (sliceIdx >= 0 && sliceIdx < 3) {
      target.slices[sliceIdx] = tVal;
      target.sliceFrames[sliceIdx] = fid;
    }
    if (proto === "udp" && outOfOrder) {
      this.udpOooUntil = performance.now() + 650;
    }
  }

  flashTcpHol(depth = 0) {
    this.tcpHolUntil = performance.now() + 850;
    this.tcpHolDepth = depth;
  }

  tick(dtMs) {
    if (!this.active) return;

    if (this.streaming) {
      const dtSec = Math.min(dtMs, 100) / 1000;
      this.liveT += dtSec * this.speedScale;
      this._emitAccumMs += dtMs;
      const frameIntervalMs = 200 / this.speedScale; // 5 fps * 3 slices = 15 pkt/s
      if (this._emitAccumMs >= frameIntervalMs) {
        this._emitAccumMs = 0;
        this.frameId += 1;
        const tVal = Number(this.liveT.toFixed(3));
        for (let sliceIdx = 0; sliceIdx < 3; sliceIdx++) {
          this.onFrameSlice({
            frame_id: this.frameId,
            scene: this.scene,
            slice_idx: sliceIdx,
            t: tVal,
          });
        }
      }
    }

    this.render();
  }

  render() {
    const now = performance.now();
    this._renderClient(now);
    this._renderTcp(now);
    this._renderUdp(now);
  }

  _renderClient(now) {
    const ctx = this.clientCanvas.getContext("2d");
    const W = this.clientCanvas.width;
    const H = this.clientCanvas.height;
    this._drawScene(ctx, W, H, this.scene, this.liveT);
    this._drawOverlay(
      ctx,
      W,
      this.streaming ? `LIVE F#${this.frameId}` : `PAUSED F#${this.frameId}`,
      this.streaming ? "#50fa7b" : "#ffd166",
      "#121024",
      this.streaming && Math.floor(now / 450) % 2 === 0
    );
  }

  _renderTcp(now) {
    const ctx = this.tcpCanvas.getContext("2d");
    const W = this.tcpCanvas.width;
    const H = this.tcpCanvas.height;
    this._drawScene(ctx, W, H, this.tcpState.scene, this.tcpState.t);

    if (!this.tcpConnected) {
      this._drawCenterBanner(ctx, W, H, "TCP CLOSED", "#ff5577", "#311020");
    } else if (now < this.tcpHolUntil) {
      const dots = ".".repeat(1 + (Math.floor(now / 200) % 3));
      this._drawCenterBanner(ctx, W, H, `BUFFERING${dots}`, "#ffd166", "#291e07");
    }
    this._drawOverlay(ctx, W, `TCP F#${this.tcpState.frameId}`, "#38e8ff", "#121024", false);
  }

  _renderUdp(now) {
    const ctx = this.udpCanvas.getContext("2d");
    const W = this.udpCanvas.width;
    const H = this.udpCanvas.height;
    const bandH = Math.ceil(H / 3);

    for (let s = 0; s < 3; s++) {
      const y0 = s * bandH;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y0, W, bandH);
      ctx.clip();
      const sliceT = this.udpState.slices[s] ?? this.udpState.t;
      this._drawScene(ctx, W, H, this.udpState.scene, sliceT);

      // Show retro pixel static bars on bands missing the latest frame
      const lag = this.udpState.frameId - (this.udpState.sliceFrames[s] || 0);
      if (lag > 0) {
        const seed = Math.floor(now / 90) + s * 17;
        for (let i = 0; i < 6; i++) {
          const gx = ((seed * 37 + i * 73) % Math.max(40, W - 40));
          const gy = y0 + ((seed * 19 + i * 29) % Math.max(10, bandH - 8));
          ctx.fillStyle = i % 2 === 0 ? "rgba(255, 121, 198, 0.55)" : "rgba(255, 179, 71, 0.55)";
          ctx.fillRect(gx, gy, 24 + (i % 3) * 14, 6);
        }
      }
      ctx.restore();
    }

    this._drawOverlay(
      ctx,
      W,
      now < this.udpOooUntil ? `UDP F#${this.udpState.frameId} OOO!` : `UDP F#${this.udpState.frameId}`,
      now < this.udpOooUntil ? "#ff79c6" : "#ffb347",
      "#121024",
      false
    );
  }

  _drawOverlay(ctx, W, text, fg, bg, recDot) {
    ctx.font = "bold 11px monospace";
    const pad = 8;
    const tw = ctx.measureText(text).width + (recDot ? 12 : 0);
    ctx.fillStyle = bg;
    ctx.fillRect(8, 8, tw + pad * 2, 20);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, tw + pad * 2, 20);
    if (recDot) {
      ctx.fillStyle = "#ff5577";
      ctx.fillRect(14, 14, 7, 7);
    }
    ctx.fillStyle = fg;
    ctx.fillText(text, recDot ? 25 : 15, 22);
  }

  _drawCenterBanner(ctx, W, H, text, fg, bg) {
    ctx.fillStyle = "rgba(12, 10, 24, 0.45)";
    ctx.fillRect(0, 0, W, H);
    ctx.font = "bold 13px monospace";
    const tw = ctx.measureText(text).width;
    const bw = tw + 24;
    const bx = Math.round((W - bw) / 2);
    const by = Math.round(H / 2 - 14);
    ctx.fillStyle = bg;
    ctx.fillRect(bx, by, bw, 28);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, by, bw, 28);
    ctx.fillStyle = fg;
    ctx.fillText(text, bx + 12, by + 18);
  }

  _drawScene(ctx, W, H, scene, t) {
    ctx.imageSmoothingEnabled = false;
    const px = Math.max(4, Math.round(W / 60));

    if (scene === "lab") {
      ctx.fillStyle = "#121024";
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = "rgba(56, 232, 255, 0.16)";
      ctx.lineWidth = 1;
      for (let x = 0; x < W; x += px * 4) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = 0; y < H; y += px * 4) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      // Sweeping scanner line
      const scanX = Math.round(((t * 95) % W) / px) * px;
      ctx.fillStyle = "rgba(56, 232, 255, 0.25)";
      ctx.fillRect(scanX, 0, px, H);

      // 3 bouncing pixel balls
      const balls = [
        { fx: 1.3, fy: 1.9, col: "#38e8ff", r: px * 2.5 },
        { fx: 1.9, fy: 1.4, col: "#ffb347", r: px * 2 },
        { fx: 2.3, fy: 2.2, col: "#ff5577", r: px * 1.8 },
      ];
      for (const b of balls) {
        const bx = Math.round((0.5 + 0.4 * Math.sin(t * b.fx)) * W / px) * px;
        const by = Math.round((0.5 + 0.36 * Math.cos(t * b.fy)) * H / px) * px;
        ctx.fillStyle = b.col;
        ctx.fillRect(bx - b.r, by - b.r, b.r * 2, b.r * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(bx - b.r + px * 0.4, by - b.r + px * 0.4, px, px);
      }
      return;
    }

    if (scene === "campfire") {
      ctx.fillStyle = "#0e0c1f";
      ctx.fillRect(0, 0, W, H);
      // Twinkling stars
      for (let i = 0; i < 14; i++) {
        const sx = ((i * 53 + 17) % (W - px * 2));
        const sy = ((i * 29 + 11) % Math.round(H * 0.55));
        ctx.fillStyle = (Math.floor(t * 3 + i) % 3 === 0) ? "#ffd166" : "#a9a2d2";
        ctx.fillRect(Math.round(sx / px) * px, Math.round(sy / px) * px, px, px);
      }
      // Moon
      ctx.fillStyle = "#f4f1de";
      ctx.fillRect(W - px * 10, px * 4, px * 5, px * 5);
      // Ground & logs
      const floorY = Math.round((H * 0.72) / px) * px;
      ctx.fillStyle = "#1d2d27";
      ctx.fillRect(0, floorY, W, H - floorY);
      const cx = Math.round((W / 2) / px) * px;
      ctx.fillStyle = "#6e4730";
      ctx.fillRect(cx - px * 6, floorY - px, px * 12, px * 2);
      // Crackling pixel flame
      const flicker = Math.round(Math.sin(t * 10) * px);
      ctx.fillStyle = "#ff5577";
      ctx.fillRect(cx - px * 4, floorY - px * 6, px * 8, px * 5);
      ctx.fillRect(cx - px * 2, floorY - px * 9 + flicker, px * 4, px * 4);
      ctx.fillStyle = "#ffb347";
      ctx.fillRect(cx - px * 3, floorY - px * 5, px * 6, px * 4);
      ctx.fillRect(cx - px, floorY - px * 7 + flicker, px * 2, px * 3);
      ctx.fillStyle = "#ffd166";
      ctx.fillRect(cx - px * 1.5, floorY - px * 3, px * 3, px * 2);
      // Rising embers
      for (let e = 0; e < 5; e++) {
        const prog = (t * 0.7 + e * 0.21) % 1;
        const ex = cx + Math.round(Math.sin(t * 4 + e * 2) * px * 4 / px) * px;
        const ey = floorY - px * 8 - Math.round((prog * H * 0.45) / px) * px;
        ctx.fillStyle = e % 2 === 0 ? "#ffd166" : "#ffb347";
        ctx.fillRect(ex, ey, px, px);
      }
      return;
    }

    // Default: "sunset"
    const skyColors = ["#1e1445", "#47216b", "#9b3a72", "#e26d5c", "#ffb347"];
    const skyH = Math.round((H * 0.62) / skyColors.length);
    skyColors.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(0, i * skyH, W, skyH + 2);
    });

    // Sun on horizon
    const sunY = Math.round((H * 0.62) / px) * px;
    const sunX = Math.round((W * 0.5) / px) * px;
    ctx.fillStyle = "#ffd166";
    ctx.fillRect(sunX - px * 6, sunY - px * 6, px * 12, px * 6);
    ctx.fillStyle = "#fff5c0";
    ctx.fillRect(sunX - px * 4, sunY - px * 5, px * 8, px * 2);

    // Drifting pixel clouds
    for (let c = 0; c < 3; c++) {
      const cx = Math.round((((t * (18 + c * 7) + c * 150) % (W + 80)) - 40) / px) * px;
      const cy = px * (4 + c * 4);
      ctx.fillStyle = "rgba(244, 241, 222, 0.75)";
      ctx.fillRect(cx, cy, px * 7, px * 2);
      ctx.fillRect(cx + px, cy - px, px * 4, px);
    }

    // Ocean & animated wave shimmers
    ctx.fillStyle = "#152b54";
    ctx.fillRect(0, sunY, W, H - sunY);
    for (let r = 0; r < 6; r++) {
      const wy = sunY + px * (1 + r * 2);
      const shift = Math.round((Math.sin(t * 3 + r) * px * 3) / px) * px;
      ctx.fillStyle = r < 2 ? "#ffd166" : "#38e8ff";
      ctx.fillRect(sunX - px * (5 - Math.min(3, r)) + shift, wy, px * (10 - r), px);
    }

    // Flying pixel bird
    const birdX = Math.round(((t * 65) % (W + 40) - 20) / px) * px;
    const birdY = px * 7 + Math.round(Math.sin(t * 4) * px * 2);
    const wing = Math.floor(t * 6) % 2 === 0 ? -px : px;
    ctx.fillStyle = "#121024";
    ctx.fillRect(birdX, birdY, px * 3, px);
    ctx.fillRect(birdX - px, birdY + wing, px, px);
    ctx.fillRect(birdX + px * 3, birdY + wing, px, px);
  }
}
