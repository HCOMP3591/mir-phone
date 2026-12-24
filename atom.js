// MIR's atom, as on the PC: dark and still without a line to it, drifting when it is there, racing while MIR works.

const MINT = '79,209,197', PALE = '178,247,238', ASH = '120,132,152';
const TILT = Math.cos(1.18), DEPTH = Math.sin(1.18);
const ORBITS = [{ rot: 0, speed: 1.9, off: 0 }, { rot: 2.094, speed: 1.6, off: 2.1 }, { rot: 4.189, speed: 2.2, off: 4.2 }];
const still = matchMedia('(prefers-reduced-motion: reduce)');

export class Atom {
  constructor(canvas, mode = 'idle') {
    Object.assign(this, { canvas, mode, g: canvas.getContext('2d'), phase: 0, prec: 0, last: 0, t: 0 });
    requestAnimationFrame((now) => this.frame(now));
  }
  set(mode) { this.mode = mode; if (still.matches) this.draw(); }
  frame(now) {
    if (!this.canvas.isConnected) return; // taken off the page
    if (!still.matches) requestAnimationFrame((t) => this.frame(t));
    if (now - this.last < 30 || (!still.matches && !this.canvas.offsetParent)) return;
    const dt = Math.min(0.1, (now - this.last) / 1000), pace = { dark: 0, idle: 0.55, busy: 3.2 }[this.mode];
    this.last = now;
    this.t += dt;
    this.phase += dt * pace;
    this.prec += dt * (this.mode === 'busy' ? 0.6 : this.mode === 'idle' ? 0.12 : 0);
    this.draw();
  }
  at(o, th, R) {
    const x = Math.cos(th) * R, y = Math.sin(th) * R * TILT, rot = o.rot + this.prec;
    return [x * Math.cos(rot) - y * Math.sin(rot), x * Math.sin(rot) + y * Math.cos(rot), Math.sin(th) * DEPTH];
  }
  glow(x, y, r, rgb, a) {
    const { g } = this, c = g.createRadialGradient(x, y, 0, x, y, r);
    c.addColorStop(0, `rgba(255,255,255,${a})`); c.addColorStop(0.2, `rgba(${rgb},${a * 0.9})`); c.addColorStop(0.55, `rgba(${rgb},${a * 0.25})`); c.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = c;
    g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  }
  draw() {
    const { g } = this, W = this.canvas.width, c = W / 2, dark = this.mode === 'dark', rgb = dark ? ASH : MINT, fine = W < 100;
    const breathe = dark ? 0 : Math.sin(this.t * 1.4) * 0.015, R = c * (fine ? 0.78 : 0.62 + breathe), core = c * (fine ? 0.26 : 0.18 + breathe);
    g.clearRect(0, 0, W, W);
    g.globalCompositeOperation = 'lighter';
    if (!fine) this.glow(c, c, c * 0.95, rgb, dark ? 0.05 : 0.16);
    const orbit = (o, front) => {
      g.beginPath();
      for (let i = 0; i <= 36; i++) { // half the way round
        const [x, y] = this.at(o, (i / 36 + (front ? 0 : 1)) * Math.PI, R);
        if (i) g.lineTo(c + x, c + y); else g.moveTo(c + x, c + y);
      }
      g.strokeStyle = `rgba(${dark ? ASH : PALE},${(front ? 0.6 : 0.2) * (dark ? 0.45 : 1)})`;
      g.lineWidth = W * (fine ? 0.03 : 0.006);
      g.stroke();
    };
    const electron = (o, front) => {
      const [x, y, z] = this.at(o, this.phase * o.speed + o.off, R);
      if ((z >= 0) === front) this.glow(c + x, c + y, c * (fine ? 0.24 : 0.13) * (1 + z * 0.3), rgb, dark ? 0.25 : 0.95);
    };
    for (const o of ORBITS) { orbit(o, false); electron(o, false); }
    this.glow(c, c, core * 2.2, rgb, dark ? 0.18 : 0.8);
    if (!dark) this.glow(c, c, core, PALE, 0.95);
    for (const o of ORBITS) { orbit(o, true); electron(o, true); }
  }
}
