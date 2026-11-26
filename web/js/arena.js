/** Character Arena (20x14) renderer, keyboard/mouse input, and figure-8 Auto-Pilot. */

export const ARENA_COLS = 20;
export const ARENA_ROWS = 14;

export class ArenaController {
  constructor({ clientCanvas, tcpCanvas, udpCanvas, sprites, onMove }) {
    this.clientCanvas = clientCanvas;
    this.tcpCanvas = tcpCanvas;
    this.udpCanvas = udpCanvas;
    this.sprites = sprites;
    this.onMove = onMove;

    this.active = true;
    this.autoPilot = false;
    this.speedScale = 1.0;
    this.tcpConnected = true;

    this.clientPos = { x: 9.0, y: 6.0, dir: "down", frame: 0 };
    this.tcpPos = { x: 9.0, y: 6.0, dir: "down", frame: 0 };
    this.udpPos = { x: 9.0, y: 6.0, dir: "down", frame: 0 };

    this.tcpHolUntil = 0;
    this.tcpHolDepth = 0;
    this.udpOooUntil = 0;

    this._keys = new Set();
    this._pointerTarget = null;
    this._pointerDown = false;
    this._pilotTime = 0;
    this._sendAccumMs = 0;
    this._animAccumMs = 0;
    this._dirtyMove = false;

    this._bindInputs();
  }

  _bindInputs() {
    window.addEventListener("keydown", (e) => {
      if (!this.active) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        e.preventDefault();
        this._keys.add(k);
        this._pointerTarget = null;
      }
    });

    window.addEventListener("keyup", (e) => {
      this._keys.delete(e.key.toLowerCase());
    });

    const updatePointerTarget = (ev) => {
      const rect = this.clientCanvas.getBoundingClientRect();
      const sx = (ev.clientX - rect.left) * (this.clientCanvas.width / rect.width);
      const sy = (ev.clientY - rect.top) * (this.clientCanvas.height / rect.height);
      const tile = this.clientCanvas.width / ARENA_COLS; // 24
      const offsetY = (this.clientCanvas.height - ARENA_ROWS * tile) / 2;
      const tx = Math.max(0, Math.min(ARENA_COLS - 1, sx / tile - 0.5));
      const ty = Math.max(0, Math.min(ARENA_ROWS - 1, (sy - offsetY) / tile - 0.5));
      this._pointerTarget = { x: tx, y: ty };
    };

    this.clientCanvas.addEventListener("pointerdown", (ev) => {
      if (!this.active) return;
      this._pointerDown = true;
      updatePointerTarget(ev);
    });
    window.addEventListener("pointermove", (ev) => {
      if (!this.active || !this._pointerDown) return;
      updatePointerTarget(ev);
    });
    window.addEventListener("pointerup", () => {
      this._pointerDown = false;
    });
  }

  setActive(flag) {
    this.active = Boolean(flag);
    if (!this.active) {
      this._keys.clear();
      this._pointerTarget = null;
    }
  }

  setAutoPilot(flag) {
    this.autoPilot = Boolean(flag);
    this._pointerTarget = null;
  }

  setSpeedScale(scale) {
    this.speedScale = Math.max(0.1, Number(scale) || 1.0);
  }

  setTcpConnected(flag) {
    this.tcpConnected = Boolean(flag);
  }

  setClientPos(pos) {
    if (!pos) return;
    this.clientPos = {
      x: Number(pos.arena_x ?? pos.x ?? 9),
      y: Number(pos.arena_y ?? pos.y ?? 6),
      dir: pos.arena_dir ?? pos.dir ?? "down",
      frame: Number(pos.arena_frame ?? pos.frame ?? 0) & 1,
    };
  }

  setServerState(proto, state) {
    if (!state) return;
    const next = {
      x: Number(state.arena_x ?? 9),
      y: Number(state.arena_y ?? 6),
      dir: state.arena_dir ?? "down",
      frame: Number(state.arena_frame ?? 0) & 1,
    };
    if (proto === "tcp") this.tcpPos = next;
    else this.udpPos = next;
  }

  flashBadge(proto, kind, depth = 0) {
    const now = performance.now();
    if (proto === "tcp" && kind === "hol") {
      this.tcpHolUntil = now + 700;
      this.tcpHolDepth = depth;
    } else if (proto === "udp" && kind === "ooo") {
      this.udpOooUntil = now + 650;
    }
  }

  tick(dtMs) {
    if (!this.active) return;

    const dtSec = Math.min(dtMs, 100) / 1000;
    let moved = false;
    let dx = 0;
    let dy = 0;

    if (this.autoPilot) {
      this._pilotTime += dtSec * this.speedScale * 1.35;
      const nx = 9.5 + Math.sin(this._pilotTime) * 6.5;
      const ny = 6.5 + Math.sin(this._pilotTime * 2) * 4.0;
      dx = nx - this.clientPos.x;
      dy = ny - this.clientPos.y;
      this.clientPos.x = nx;
      this.clientPos.y = ny;
      moved = true;
    } else {
      const speed = 6.8; // tiles/sec
      if (this._keys.has("w") || this._keys.has("arrowup")) dy -= 1;
      if (this._keys.has("s") || this._keys.has("arrowdown")) dy += 1;
      if (this._keys.has("a") || this._keys.has("arrowleft")) dx -= 1;
      if (this._keys.has("d") || this._keys.has("arrowright")) dx += 1;

      if (dx !== 0 || dy !== 0) {
        const len = Math.hypot(dx, dy);
        this.clientPos.x = Math.max(0, Math.min(ARENA_COLS - 1, this.clientPos.x + (dx / len) * speed * dtSec));
        this.clientPos.y = Math.max(0, Math.min(ARENA_ROWS - 1, this.clientPos.y + (dy / len) * speed * dtSec));
        moved = true;
      } else if (this._pointerTarget) {
        const tx = this._pointerTarget.x - this.clientPos.x;
        const ty = this._pointerTarget.y - this.clientPos.y;
        const dist = Math.hypot(tx, ty);
        if (dist > 0.12) {
          const step = Math.min(dist, speed * dtSec);
          dx = tx;
          dy = ty;
          this.clientPos.x += (tx / dist) * step;
          this.clientPos.y += (ty / dist) * step;
          moved = true;
        } else {
          this._pointerTarget = null;
        }
      }
    }

    if (moved) {
      if (Math.abs(dx) > Math.abs(dy)) {
        this.clientPos.dir = dx >= 0 ? "right" : "left";
      } else if (Math.abs(dy) > 0.001) {
        this.clientPos.dir = dy >= 0 ? "down" : "up";
      }
      this._animAccumMs += dtMs * (this.autoPilot ? this.speedScale : 1);
      if (this._animAccumMs >= 140) {
        this._animAccumMs = 0;
        this.clientPos.frame ^= 1;
      }
      this._dirtyMove = true;
    }

    const sendIntervalMs = this.autoPilot ? 58 / this.speedScale : 55;
    this._sendAccumMs += dtMs;
    if (this._dirtyMove && this._sendAccumMs >= sendIntervalMs) {
      this._sendAccumMs = 0;
      this._dirtyMove = false;
      this.onMove({
        x: Number(this.clientPos.x.toFixed(2)),
        y: Number(this.clientPos.y.toFixed(2)),
        dir: this.clientPos.dir,
        frame: this.clientPos.frame,
      });
    }

    this.render();
  }

  render() {
    this._renderOne(this.clientCanvas, this.clientPos, "client");
    this._renderOne(this.tcpCanvas, this.tcpPos, "tcp");
    this._renderOne(this.udpCanvas, this.udpPos, "udp");
  }

  _renderOne(canvas, pos, role) {
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const W = canvas.width;
    const H = canvas.height;
    const tile = W / ARENA_COLS;
    const offsetY = (H - ARENA_ROWS * tile) / 2;

    // Cozy 16-bit lab wall trim
    ctx.fillStyle = "#16132b";
    ctx.fillRect(0, 0, W, H);

    // Checkerboard floor
    for (let r = 0; r < ARENA_ROWS; r++) {
      for (let c = 0; c < ARENA_COLS; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#1f1b3d" : "#25214a";
        ctx.fillRect(c * tile, offsetY + r * tile, tile, tile);
      }
    }

    // Subtle figure-8 guide dots during Auto-Pilot
    if (this.autoPilot && role === "client") {
      ctx.fillStyle = "rgba(56, 232, 255, 0.25)";
      for (let i = 0; i < 16; i++) {
        const t = (i / 16) * Math.PI * 2;
        const bx = (9.5 + Math.sin(t) * 6.5 + 0.5) * tile;
        const by = offsetY + (6.5 + Math.sin(t * 2) * 4.0 + 0.5) * tile;
        ctx.fillRect(Math.round(bx) - 2, Math.round(by) - 2, 4, 4);
      }
    }

    // Faint Client ghost outline on Server CRTs when drifting
    if (role !== "client") {
      const drift = Math.hypot(this.clientPos.x - pos.x, this.clientPos.y - pos.y);
      if (drift > 0.3) {
        const gx = Math.round((this.clientPos.x + 0.5) * tile);
        const gy = Math.round(offsetY + (this.clientPos.y + 0.5) * tile);
        ctx.strokeStyle = "rgba(244, 241, 222, 0.45)";
        ctx.lineWidth = 2;
        ctx.strokeRect(gx - tile * 0.4, gy - tile * 0.4, tile * 0.8, tile * 0.8);
      }
    }

    // Shadow & Cat-Bot sprite
    const px = Math.round(pos.x * tile);
    const py = Math.round(offsetY + pos.y * tile);
    ctx.fillStyle = "rgba(0, 0, 0, 0.45)";
    ctx.fillRect(px + Math.round(tile * 0.18), py + Math.round(tile * 0.78), Math.round(tile * 0.64), Math.max(3, Math.round(tile * 0.16)));

    const sprite = this.sprites.mascot[pos.dir]?.[pos.frame] || this.sprites.mascot.down[0];
    const spriteSize = Math.round(tile * 1.15);
    const sx = px + Math.round((tile - spriteSize) / 2);
    const sy = py + Math.round(tile - spriteSize);
    ctx.drawImage(sprite, sx, sy, spriteSize, spriteSize);

    // Status overlays
    const now = performance.now();
    if (role === "tcp") {
      if (!this.tcpConnected) {
        this._drawBadge(ctx, W, "TCP CLOSED", "#ff5577", "#311020");
      } else if (now < this.tcpHolUntil) {
        this._drawBadge(ctx, W, `HoL STALL (Q:${this.tcpHolDepth})`, "#ff5577", "#311020");
      }
    } else if (role === "udp" && now < this.udpOooUntil) {
      this._drawBadge(ctx, W, "OUT OF ORDER!", "#ff79c6", "#2a1233");
    }
  }

  _drawBadge(ctx, canvasW, label, fg, bg) {
    ctx.font = "bold 11px monospace";
    const pad = 8;
    const tw = ctx.measureText(label).width;
    const bw = tw + pad * 2;
    const bx = Math.round((canvasW - bw) / 2);
    ctx.fillStyle = bg;
    ctx.fillRect(bx, 12, bw, 20);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 2;
    ctx.strokeRect(bx, 12, bw, 20);
    ctx.fillStyle = fg;
    ctx.fillText(label, bx + pad, 26);
  }
}
