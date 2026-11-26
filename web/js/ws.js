/** Reconnecting WebSocket client for PixelNet Lab. */

export class LabSocket {
  constructor(url, handlers = {}) {
    this.url = url;
    this.handlers = handlers;
    this.ws = null;
    this.closed = false;
    this._reconnectTimer = null;
  }

  connect() {
    if (this.closed) return;
    this._notifyStatus("connecting");
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.addEventListener("open", () => {
      this._notifyStatus("connected");
      if (this.handlers.onOpen) this.handlers.onOpen();
    });

    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (this.handlers.onMessage) this.handlers.onMessage(msg);
      } catch (_err) {
        // Ignore malformed frames
      }
    });

    ws.addEventListener("close", () => {
      this._notifyStatus("disconnected");
      if (!this.closed) {
        clearTimeout(this._reconnectTimer);
        this._reconnectTimer = setTimeout(() => this.connect(), 1000);
      }
    });

    ws.addEventListener("error", () => {
      ws.close();
    });
  }

  send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  _notifyStatus(state) {
    if (this.handlers.onStatus) this.handlers.onStatus(state);
  }
}
