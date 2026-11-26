/** Pixel Drawing Canvas (24x18) controller, retro palette toolbar, and Auto-Draw sprite painter. */

import { AUTO_DRAW_PATTERNS, PALETTE } from "./sprites.js";

export const DRAW_COLS = 24;
export const DRAW_ROWS = 18;

function makeBlankGrid() {
  return Array.from({ length: DRAW_ROWS }, () => Array(DRAW_COLS).fill(null));
}

export class DrawController {
  constructor({ clientCanvas, tcpCanvas, udpCanvas, toolbarEl, onPixel, onClear, onAutoDrawDone }) {
    this.clientCanvas = clientCanvas;
    this.tcpCanvas = tcpCanvas;
    this.udpCanvas = udpCanvas;
    this.toolbarEl = toolbarEl;
    this.onPixel = onPixel;
    this.onClear = onClear;
    this.onAutoDrawDone = onAutoDrawDone;

    this.active = false;
    this.autoDraw = false;
    this.patternName = "heart";
    this.speedScale = 1.0;
    this.tcpConnected = true;

    this.selectedColor = PALETTE[0];
    this.eraser = false;
    this.brush = 1;

    this.clientGrid = makeBlankGrid();
    this.tcpGrid = makeBlankGrid();
    this.udpGrid = makeBlankGrid();

    this._painting = false;
    this._lastPaintKey = "";
    this._autoSteps = [];
    this._autoIndex = 0;
    this._autoAccumMs = 0;

    this._buildToolbar();
    this._bindCanvasInput();
  }

  _buildToolbar() {
    this.toolbarEl.innerHTML = "";
    const swatchRow = document.createElement("div");
    swatchRow.className = "swatch-row";

    PALETTE.forEach((color, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch-btn" + (idx === 0 ? " active" : "");
      btn.style.background = color;
      btn.title = color;
      btn.addEventListener("click", () => {
        this.eraser = false;
        this.selectedColor = color;
        this._syncToolbarActive();
      });
      swatchRow.appendChild(btn);
    });

    const controls = document.createElement("div");
    controls.className = "btn-row";

    const eraseBtn = document.createElement("button");
    eraseBtn.type = "button";
    eraseBtn.className = "px-btn";
    eraseBtn.textContent = "ERASE";
    eraseBtn.addEventListener("click", () => {
      this.eraser = true;
      this._syncToolbarActive();
    });

    const brushBtn = document.createElement("button");
    brushBtn.type = "button";
    brushBtn.className = "px-btn";
    brushBtn.textContent = "BRUSH: 1x1";
    brushBtn.addEventListener("click", () => {
      this.brush = this.brush === 1 ? 2 : 1;
      brushBtn.textContent = `BRUSH: ${this.brush}x${this.brush}`;
    });

    const patternSelect = document.createElement("select");
    patternSelect.className = "px-btn";
    patternSelect.setAttribute("aria-label", "Auto-Draw Sprite");
    for (const name of Object.keys(AUTO_DRAW_PATTERNS)) {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = `SPRITE: ${name.toUpperCase()}`;
      patternSelect.appendChild(opt);
    }
    patternSelect.addEventListener("change", () => {
      this.patternName = patternSelect.value;
      if (this.autoDraw) {
        this.setAutoDraw(true, this.patternName);
      }
    });

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "px-btn px-btn-warn";
    clearBtn.textContent = "CLEAR";
    clearBtn.addEventListener("click", () => {
      this.clearAll();
      this.onClear();
    });

    controls.append(eraseBtn, brushBtn, patternSelect, clearBtn);
    this.toolbarEl.append(swatchRow, controls);
    this._eraseBtn = eraseBtn;
    this._patternSelect = patternSelect;
  }

  _syncToolbarActive() {
    const swatches = this.toolbarEl.querySelectorAll(".swatch-btn");
    swatches.forEach((el, idx) => {
      el.classList.toggle("active", !this.eraser && PALETTE[idx] === this.selectedColor);
    });
    if (this._eraseBtn) {
      this._eraseBtn.classList.toggle("active", this.eraser);
    }
  }

  _bindCanvasInput() {
    const paintAt = (ev) => {
      const rect = this.clientCanvas.getBoundingClientRect();
      const sx = (ev.clientX - rect.left) * (this.clientCanvas.width / rect.width);
      const sy = (ev.clientY - rect.top) * (this.clientCanvas.height / rect.height);
      const cellW = this.clientCanvas.width / DRAW_COLS;
      const cellH = this.clientCanvas.height / DRAW_ROWS;
      const cx = Math.max(0, Math.min(DRAW_COLS - 1, Math.floor(sx / cellW)));
      const cy = Math.max(0, Math.min(DRAW_ROWS - 1, Math.floor(sy / cellH)));
      const color = this.eraser ? null : this.selectedColor;
      const key = `${cx},${cy},${color},${this.brush}`;
      if (key === this._lastPaintKey) return;
      this._lastPaintKey = key;
      this.applyCell("client", cx, cy, color, this.brush);
      this.onPixel({ x: cx, y: cy, color, brush: this.brush });
    };

    this.clientCanvas.addEventListener("pointerdown", (ev) => {
      if (!this.active) return;
      this._painting = true;
      this._lastPaintKey = "";
      paintAt(ev);
    });
    window.addEventListener("pointermove", (ev) => {
      if (!this.active || !this._painting) return;
      paintAt(ev);
    });
    window.addEventListener("pointerup", () => {
      this._painting = false;
      this._lastPaintKey = "";
    });
  }

  setActive(flag) {
    this.active = Boolean(flag);
    this.toolbarEl.hidden = !this.active;
  }

  setSpeedScale(scale) {
    this.speedScale = Math.max(0.1, Number(scale) || 1.0);
  }

  setTcpConnected(flag) {
    this.tcpConnected = Boolean(flag);
  }

  setAutoDraw(flag, patternName = null) {
    this.autoDraw = Boolean(flag);
    if (patternName && AUTO_DRAW_PATTERNS[patternName]) {
      this.patternName = patternName;
      if (this._patternSelect) this._patternSelect.value = patternName;
    }
    if (this.autoDraw) {
      this._autoSteps = AUTO_DRAW_PATTERNS[this.patternName] || AUTO_DRAW_PATTERNS.heart;
      this._autoIndex = 0;
      this._autoAccumMs = 0;
    }
  }

  clearAll() {
    this.clientGrid = makeBlankGrid();
    this.tcpGrid = makeBlankGrid();
    this.udpGrid = makeBlankGrid();
    this._autoIndex = 0;
    if (this.active) this.render();
  }

  setGrid(target, grid) {
    if (!Array.isArray(grid) || grid.length !== DRAW_ROWS) return;
    const copy = grid.map((r) => r.slice(0, DRAW_COLS));
    if (target === "client") this.clientGrid = copy;
    else if (target === "tcp") this.tcpGrid = copy;
    else if (target === "udp") this.udpGrid = copy;
  }

  applyCell(target, x, y, color, brush = 1) {
    const grid = target === "client" ? this.clientGrid : target === "tcp" ? this.tcpGrid : this.udpGrid;
    const b = brush === 2 ? 2 : 1;
    for (let dy = 0; dy < b; dy++) {
      for (let dx = 0; dx < b; dx++) {
        const tx = x + dx;
        const ty = y + dy;
        if (tx >= 0 && tx < DRAW_COLS && ty >= 0 && ty < DRAW_ROWS) {
          grid[ty][tx] = color;
        }
      }
    }
  }

  tick(dtMs) {
    if (!this.active) return;

    if (this.autoDraw && this._autoSteps.length > 0) {
      this._autoAccumMs += dtMs;
      const stepIntervalMs = 60 / this.speedScale;
      while (this._autoAccumMs >= stepIntervalMs && this._autoIndex < this._autoSteps.length) {
        this._autoAccumMs -= stepIntervalMs;
        const [x, y, color] = this._autoSteps[this._autoIndex++];
        this.applyCell("client", x, y, color, 1);
        this.onPixel({ x, y, color, brush: 1 });
      }
      if (this._autoIndex >= this._autoSteps.length) {
        this.autoDraw = false;
        if (this.onAutoDrawDone) this.onAutoDrawDone();
      }
    }

    this.render();
  }

  render() {
    this._renderGrid(this.clientCanvas, this.clientGrid, "client");
    this._renderGrid(this.tcpCanvas, this.tcpGrid, "tcp");
    this._renderGrid(this.udpCanvas, this.udpGrid, "udp");
  }

  _renderGrid(canvas, grid, role) {
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const W = canvas.width;
    const H = canvas.height;
    const cw = W / DRAW_COLS;
    const ch = H / DRAW_ROWS;

    ctx.fillStyle = "#141129";
    ctx.fillRect(0, 0, W, H);

    for (let y = 0; y < DRAW_ROWS; y++) {
      for (let x = 0; x < DRAW_COLS; x++) {
        const col = grid[y][x];
        if (col) {
          ctx.fillStyle = col;
          ctx.fillRect(x * cw, y * ch, cw, ch);
          ctx.fillStyle = "rgba(255,255,255,0.12)";
          ctx.fillRect(x * cw, y * ch, cw, 2);
        } else {
          ctx.strokeStyle = "rgba(88, 80, 160, 0.22)";
          ctx.lineWidth = 1;
          ctx.strokeRect(x * cw + 0.5, y * ch + 0.5, cw - 1, ch - 1);
        }
      }
    }

    if (role === "tcp" && !this.tcpConnected) {
      ctx.fillStyle = "#311020";
      ctx.fillRect(W / 2 - 58, 10, 116, 20);
      ctx.strokeStyle = "#ff5577";
      ctx.lineWidth = 2;
      ctx.strokeRect(W / 2 - 58, 10, 116, 20);
      ctx.fillStyle = "#ff5577";
      ctx.font = "bold 11px monospace";
      ctx.fillText("TCP CLOSED", W / 2 - 36, 24);
    }
  }
}
