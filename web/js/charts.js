/** Pixel-stepped Canvas sparkline graphs for TCP vs UDP latency & delivery/accuracy. */

export class SparklineCharts {
  constructor({ latencyCanvas, deliveryCanvas, deliveryTitleEl }) {
    this.latencyCanvas = latencyCanvas;
    this.deliveryCanvas = deliveryCanvas;
    this.deliveryTitleEl = deliveryTitleEl;
  }

  update(history = [], mode = "arena") {
    if (this.deliveryTitleEl) {
      this.deliveryTitleEl.textContent =
        mode === "draw"
          ? "PIXEL ACCURACY (%) — 60s ROLLING"
          : "DELIVERY RATE (%) — 60s ROLLING";
    }
    this._drawChart(
      this.latencyCanvas,
      history,
      (p) => p.tcp_latency_ms,
      (p) => p.udp_latency_ms,
      "ms",
      null
    );
    this._drawChart(
      this.deliveryCanvas,
      history,
      (p) => (mode === "draw" ? p.tcp_accuracy_pct : p.tcp_delivery_pct),
      (p) => (mode === "draw" ? p.udp_accuracy_pct : p.udp_delivery_pct),
      "%",
      100
    );
  }

  _drawChart(canvas, history, getTcp, getUdp, unit, fixedMax) {
    const ctx = canvas.getContext("2d");
    const W = canvas.width;
    const H = canvas.height;
    const padL = 42;
    const padR = 10;
    const padT = 22;
    const padB = 14;
    const gw = W - padL - padR;
    const gh = H - padT - padB;

    ctx.fillStyle = "#100e20";
    ctx.fillRect(0, 0, W, H);

    // Gridlines
    ctx.strokeStyle = "rgba(88, 80, 160, 0.25)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 2; i++) {
      const y = padT + (gh * i) / 2;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
    }

    const pts = history.slice(-60);
    let maxVal = fixedMax ?? 100;
    if (fixedMax === null && pts.length > 0) {
      const peak = Math.max(...pts.map((p) => Math.max(getTcp(p) || 0, getUdp(p) || 0)));
      maxVal = Math.max(50, Math.ceil(peak / 50) * 50);
    }

    // Y labels
    ctx.fillStyle = "#a9a2d2";
    ctx.font = "11px monospace";
    ctx.fillText(`${maxVal}${unit}`, 4, padT + 4);
    ctx.fillText(`${Math.round(maxVal / 2)}${unit}`, 4, padT + gh / 2 + 4);
    ctx.fillText(`0${unit}`, 4, padT + gh + 4);

    if (pts.length === 0) {
      ctx.fillStyle = "#6e689c";
      ctx.fillText("Waiting for telemetry samples...", padL + 20, padT + gh / 2);
      return;
    }

    const plotSeries = (getter, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      pts.forEach((p, idx) => {
        const x = padL + (pts.length === 1 ? gw : (idx / (pts.length - 1)) * gw);
        const val = Math.max(0, Math.min(maxVal, Number(getter(p)) || 0));
        const y = padT + gh - (val / maxVal) * gh;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    };

    plotSeries(getTcp, "#38e8ff");
    plotSeries(getUdp, "#ffb347");

    const last = pts[pts.length - 1];
    ctx.font = "bold 11px monospace";
    ctx.fillStyle = "#38e8ff";
    ctx.fillText(`TCP: ${Number(getTcp(last)).toFixed(1)}${unit}`, padL, 14);
    ctx.fillStyle = "#ffb347";
    ctx.fillText(`UDP: ${Number(getUdp(last)).toFixed(1)}${unit}`, padL + 135, 14);
  }
}
