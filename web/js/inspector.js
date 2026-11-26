/** Wireshark-lite Live Packet Inspector table with rolling 300-row cap and filters. */

export class PacketInspector {
  constructor({ bodyEl, filterEl, maxRows = 300 }) {
    this.bodyEl = bodyEl;
    this.filterEl = filterEl;
    this.maxRows = maxRows;
    this.filter = "all";
    this.entries = [];
    this._bindFilters();
  }

  _bindFilters() {
    this.filterEl.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-filter]");
      if (!btn) return;
      this.setFilter(btn.dataset.filter);
    });
  }

  setFilter(filter) {
    this.filter = filter || "all";
    this.filterEl.querySelectorAll("[data-filter]").forEach((el) => {
      el.classList.toggle("active", el.dataset.filter === this.filter);
    });
    this._renderAll();
  }

  clear() {
    this.entries = [];
    this.bodyEl.innerHTML = "";
  }

  getEntries() {
    return this.entries.slice();
  }

  addEntry(entry) {
    this.entries.push(entry);
    if (this.entries.length > this.maxRows) {
      this.entries.shift();
    }
    if (this._matches(entry)) {
      const tr = this._buildRow(entry);
      this.bodyEl.prepend(tr);
      while (this.bodyEl.children.length > this.maxRows) {
        this.bodyEl.removeChild(this.bodyEl.lastChild);
      }
    }
  }

  _matches(entry) {
    if (this.filter === "all") return true;
    if (this.filter === "tcp") return entry.protocol === "tcp";
    if (this.filter === "udp") return entry.protocol === "udp";
    if (this.filter === "events") return entry.isEvent === true;
    return true;
  }

  _renderAll() {
    this.bodyEl.innerHTML = "";
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i];
      if (this._matches(e)) {
        this.bodyEl.appendChild(this._buildRow(e));
      }
    }
  }

  _buildRow(e) {
    const tr = document.createElement("tr");

    const tdTime = document.createElement("td");
    tdTime.textContent = e.timestamp;

    const tdProto = document.createElement("td");
    const pSpan = document.createElement("span");
    pSpan.className = `badge ${e.protocol === "tcp" ? "b-tcp" : "b-udp"}`;
    pSpan.textContent = e.protocol.toUpperCase();
    tdProto.appendChild(pSpan);

    const tdSeq = document.createElement("td");
    tdSeq.textContent = e.seq != null ? `#${e.seq}` : "-";

    const tdPorts = document.createElement("td");
    tdPorts.textContent = e.src_port && e.dst_port ? `${e.src_port} -> ${e.dst_port}` : "-";

    const tdBytes = document.createElement("td");
    tdBytes.textContent =
      e.payload_bytes != null ? `${e.header_bytes}B + ${e.payload_bytes}B` : `${e.header_bytes}B`;

    const tdRtt = document.createElement("td");
    tdRtt.textContent = e.sim_latency_ms != null ? `${Number(e.sim_latency_ms).toFixed(1)}ms` : "-";

    const tdStatus = document.createElement("td");
    const sSpan = document.createElement("span");
    sSpan.className = `badge ${e.badgeClass || "b-ok"}`;
    sSpan.textContent = e.status;
    tdStatus.appendChild(sSpan);

    tr.append(tdTime, tdProto, tdSeq, tdPorts, tdBytes, tdRtt, tdStatus);
    return tr;
  }
}
