/** Pure Web Audio API 8-bit chiptune synthesizer (no external audio assets). */

export class RetroSFX {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this._lastSendMs = 0;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
  }

  unlock() {
    if (!this.ctx && typeof window !== "undefined") {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  _tone(freq, duration, type = "square", gainVal = 0.04, delay = 0) {
    if (!this.enabled || !this.ctx || this.ctx.state !== "running") return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(gainVal, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.01);
  }

  playSend(proto) {
    const now = performance.now();
    if (now - this._lastSendMs < 95) return;
    this._lastSendMs = now;
    this._tone(proto === "tcp" ? 520 : 660, 0.045, "square", 0.025);
  }

  playAck() {
    this._tone(880, 0.055, "triangle", 0.03);
  }

  playDrop() {
    this._tone(210, 0.08, "sawtooth", 0.05, 0);
    this._tone(125, 0.11, "sawtooth", 0.04, 0.04);
  }

  playHandshake() {
    this._tone(523.25, 0.07, "square", 0.035, 0);
    this._tone(659.25, 0.07, "square", 0.035, 0.06);
    this._tone(783.99, 0.11, "square", 0.04, 0.12);
  }

  playToggle() {
    this._tone(440, 0.05, "square", 0.03);
  }
}
