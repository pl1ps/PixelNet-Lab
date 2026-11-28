/** Interactive spotlight onboarding tour for PixelNet Lab. */

const STORAGE_KEY = "pixelnet_tour_done_v1";

const STEPS = [
  {
    selector: ".client-panel",
    place: "right",
    title: "1. YOUR CONTROL SCREEN",
    desc: "This is where YOU play! Move the pixel cat, paint a picture, or stream a pixel video — every move gets sent out from here.",
  },
  {
    selector: ".highway-card",
    place: "right",
    title: "2. THE PACKET HIGHWAY",
    desc: "Watch your little pixel files zoom across two roads! Blue is careful TCP and orange is speedy UDP.",
  },
  {
    selector: "#highway-canvas",
    place: "right",
    title: "3. THE ROUTER TOWER",
    desc: "This little tower sits in the middle of the network! It passes files along — click the tower (or any flying file) to zap it with lightning and see TCP and UDP react!",
    getRect(canvas) {
      const r = canvas.getBoundingClientRect();
      const sx = r.width / canvas.width;
      const sy = r.height / canvas.height;
      return {
        left: r.left + 158 * sx,
        top: r.top + 160 * sy,
        width: 104 * sx,
        height: 92 * sy,
      };
    },
  },
  {
    selector: ".servers-column",
    place: "left",
    title: "4. TCP vs UDP SCREENS",
    desc: "See who gets your stuff! The blue TCP screen makes sure every piece arrives safe and in order. The orange UDP screen stays super fast, even if a tiny piece gets lost!",
  },
  {
    selector: "#mode-group",
    place: "bottom",
    title: "5. PICK HOW TO PLAY",
    desc: "Switch modes anytime up here! Pick GAME to play a game, DRAW to paint pixel art, or VIDEO to watch a live pixel stream!",
  },
  {
    selector: "#demo-group",
    place: "top",
    title: "6. TRY 1-CLICK DEMOS!",
    desc: "Want to see cool tricks right away? Click any button down here to automatically watch TCP freeze, UDP glitch, or a pixel video buffer!",
  },
];

export class LabTour {
  constructor({ onStepSound } = {}) {
    this.onStepSound = onStepSound;
    this.overlay = document.getElementById("tour-overlay");
    this.spotlight = document.getElementById("tour-spotlight");
    this.card = document.getElementById("tour-card");
    this.stepBadge = document.getElementById("tour-step-badge");
    this.titleEl = document.getElementById("tour-title");
    this.descEl = document.getElementById("tour-desc");
    this.backBtn = document.getElementById("tour-back");
    this.nextBtn = document.getElementById("tour-next");
    this.skipBtn = document.getElementById("tour-skip");

    this.idx = 0;
    this.active = false;
    this._bind();
  }

  _bind() {
    if (!this.overlay) return;

    this.backBtn.addEventListener("click", () => {
      if (this.idx > 0) {
        if (this.onStepSound) this.onStepSound();
        this.idx -= 1;
        this._render();
      }
    });

    this.nextBtn.addEventListener("click", () => {
      if (this.onStepSound) this.onStepSound();
      if (this.idx < STEPS.length - 1) {
        this.idx += 1;
        this._render();
      } else {
        this.finish();
      }
    });

    this.skipBtn.addEventListener("click", () => {
      if (this.onStepSound) this.onStepSound();
      this.finish();
    });

    window.addEventListener("resize", () => {
      if (this.active) this._position();
    });
    window.addEventListener("scroll", () => {
      if (this.active) this._position();
    }, true);

    document.addEventListener("keydown", (ev) => {
      if (!this.active) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.finish();
      } else if (ev.key === "ArrowRight" || ev.key === "Enter") {
        ev.preventDefault();
        this.nextBtn.click();
      } else if (ev.key === "ArrowLeft" && this.idx > 0) {
        ev.preventDefault();
        this.backBtn.click();
      }
    });
  }

  maybeStartFirstVisit() {
    try {
      if (localStorage.getItem(STORAGE_KEY) === "1") return;
    } catch {
      return;
    }
    setTimeout(() => this.start(), 350);
  }

  start() {
    if (!this.overlay) return;
    this.idx = 0;
    this.active = true;
    this.overlay.hidden = false;
    this._render();
  }

  finish() {
    this.active = false;
    if (this.overlay) this.overlay.hidden = true;
    try {
      localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  _render() {
    const step = STEPS[this.idx];
    this.stepBadge.textContent = `STEP ${this.idx + 1} / ${STEPS.length}`;
    this.titleEl.textContent = step.title;
    this.descEl.textContent = step.desc;
    this.backBtn.disabled = this.idx === 0;
    this.backBtn.style.opacity = this.idx === 0 ? "0.45" : "1";
    this.nextBtn.textContent = this.idx === STEPS.length - 1 ? "GOT IT!" : "NEXT";

    const target = document.querySelector(step.selector);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
    }
    this._position();
  }

  _position() {
    const step = STEPS[this.idx];
    const target = document.querySelector(step.selector);
    if (!target) return;

    const r = step.getRect ? step.getRect(target) : target.getBoundingClientRect();
    const pad = 6;
    const sLeft = Math.max(4, r.left - pad);
    const sTop = Math.max(4, r.top - pad);
    const sWidth = Math.min(window.innerWidth - sLeft - 4, r.width + pad * 2);
    const sHeight = Math.min(window.innerHeight - sTop - 4, r.height + pad * 2);

    this.spotlight.style.left = `${sLeft}px`;
    this.spotlight.style.top = `${sTop}px`;
    this.spotlight.style.width = `${sWidth}px`;
    this.spotlight.style.height = `${sHeight}px`;

    const cw = this.card.offsetWidth || 340;
    const ch = this.card.offsetHeight || 190;
    const gap = 14;
    let cx = sLeft;
    let cy = sTop + sHeight + gap;

    if (step.place === "right" && sLeft + sWidth + gap + cw <= window.innerWidth - 10) {
      cx = sLeft + sWidth + gap;
      cy = sTop + 24;
    } else if (step.place === "left" && sLeft - gap - cw >= 10) {
      cx = sLeft - gap - cw;
      cy = sTop + 24;
    } else if (step.place === "top" && sTop - ch - gap >= 10) {
      cx = sLeft + sWidth / 2 - cw / 2;
      cy = sTop - ch - gap;
    } else if (sTop + sHeight + gap + ch <= window.innerHeight - 10) {
      cx = sLeft + sWidth / 2 - cw / 2;
      cy = sTop + sHeight + gap;
    } else {
      cx = sLeft + sWidth / 2 - cw / 2;
      cy = Math.max(12, sTop - ch - gap);
    }

    cx = Math.max(12, Math.min(window.innerWidth - cw - 12, cx));
    cy = Math.max(12, Math.min(window.innerHeight - ch - 12, cy));

    this.card.style.left = `${Math.round(cx)}px`;
    this.card.style.top = `${Math.round(cy)}px`;
  }
}
