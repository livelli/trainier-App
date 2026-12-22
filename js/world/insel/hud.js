// Anzeige über der Insel-Fahrwelt: Leistung, Tempo, Workout, Karte, Fahrer in der Nähe.
// Bekommt nur fertige Werte und zeichnet sie, rechnet und steuert selbst nichts.

import { powerZone } from '../../zones.js';
import { SIZE, GRID } from './track.js';

const el = (cls, html = '', tag = 'div') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };
const de = (n, k = 0) => (Object.is(Math.round(n * 10 ** k), -0) ? 0 : n).toFixed(k).replace('.', ',').replace('-', '−');
export const clock = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600); const m = Math.floor(s / 60) % 60; const x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const gradeColor = (g) => (g < -0.01 ? '#2f86d6' : g < 0.02 ? '#22a05a' : g < 0.045 ? '#c79a08' : g < 0.07 ? '#e06a1c' : '#d3303a');

export class Hud {
  /** island = geladene Insel; opts: { ftp, kg } */
  constructor(host, island, { ftp, kg }) {
    this.island = island;
    this.ftp = ftp;
    this.kg = kg;
    this.root = el('ih');
    this.root.innerHTML = `<div class="ih-in">
      <div class="ih-l0"><div class="ih-p ih-pow"><div class="ih-w"><b data-k="w">0</b><span>W</span></div><div class="ih-z" data-k="zone"></div>
        <div class="ih-3"><div><b data-k="cad"></b><small>U/min</small></div><div><b data-k="hr"></b><small>Puls</small></div><div><b data-k="wkg"></b><small>W/kg</small></div></div></div>
      <div class="ih-p ih-steps"></div></div>
      <div class="ih-p ih-top"><div class="ih-4"><div><b data-k="kmh"></b><small>km/h</small></div><div><b data-k="km"></b><small>km</small></div><div><b data-k="hm"></b><small>Höhenmeter</small></div><div><b data-k="t"></b><small>Fahrzeit</small></div></div>
        <div class="ih-tgt"><b data-k="goal"></b><b data-k="left"></b><div class="ih-bar"><i></i></div></div></div>
      <div class="ih-r0"><div class="ih-p ih-map"><canvas class="ih-m"></canvas><canvas class="ih-e"></canvas><div class="ih-n"><b class="ih-g" data-k="grade"></b><span data-k="next"></span></div></div>
      <div class="ih-p ih-rid"></div></div>
      <div class="ih-p ih-gr"><canvas></canvas></div></div>`;
    host.append(this.root);
    this.k = {};
    this.root.querySelectorAll('[data-k]').forEach((e) => { this.k[e.dataset.k] = e; });
    const q = (s) => this.root.querySelector(s);
    this.pow = q('.ih-pow'); this.stepsEl = q('.ih-steps'); this.tgt = q('.ih-tgt'); this.bar = q('.ih-bar i');
    this.map = q('.ih-m'); this.elev = q('.ih-e'); this.rid = q('.ih-rid'); this.graph = q('.ih-gr canvas');
    this.hist = [];
    this.paintMap();
  }

  set(k, v) { const e = this.k[k]; if (e.textContent !== v) e.textContent = v; }

  /** Karte der Insel einmal aus den Höhendaten malen. */
  paintMap() {
    const { T, H, surf } = this.island;
    let x0 = 1e9; let x1 = -1e9; let z0 = 1e9; let z1 = -1e9;
    for (let i = 0; i < T.n; i++) { x0 = Math.min(x0, T.x[i]); x1 = Math.max(x1, T.x[i]); z0 = Math.min(z0, T.z[i]); z1 = Math.max(z1, T.z[i]); }
    const asp = 17 / 9.6;
    const need = Math.max((x1 - x0 + 380) / asp, z1 - z0 + 380);
    this.box = { x: (x0 + x1) / 2 - (need * asp) / 2, z: (z0 + z1) / 2 - need / 2, w: need * asp, h: need };
    const W = 510;
    const Hh = Math.round(W / asp);
    const c = document.createElement('canvas');
    c.width = W; c.height = Hh;
    const g = c.getContext('2d');
    const im = g.createImageData(W, Hh);
    for (let y = 0; y < Hh; y++) {
      for (let x = 0; x < W; x++) {
        const wx = this.box.x + ((x + 0.5) / W) * this.box.w;
        const wz = this.box.z + ((y + 0.5) / Hh) * this.box.h;
        const gx = Math.round(((wx + SIZE / 2) / SIZE) * GRID);
        const gz = Math.round(((wz + SIZE / 2) / SIZE) * GRID);
        const out = gx < 1 || gz < 1 || gx >= GRID - 1 || gz >= GRID - 1;
        const k = gz * GRID + gx;
        const h = out ? -20 : H[k];
        let r; let gr; let b;
        if (h < 0.4) { const t = Math.min(1, -h / 12); r = 60 - 34 * t; gr = 160 - 60 * t; b = 190 - 40 * t; } else {
          const sh = 1 + Math.max(-0.35, Math.min(0.35, (H[k] - H[k + 1] + H[k] - H[k + GRID]) * 0.09));
          const f = surf.A[k * 4 + 2] / 255;
          const v = surf.B[k * 4] / 255;
          [r, gr, b] = h < 3.2 ? [232, 212, 160] : [120 - 40 * f, 176 - 40 * f, 78 - 14 * f];
          const hi = Math.min(1, Math.max(0, (h - 150) / 200));
          r += (170 - r) * hi; gr += (165 - gr) * hi; b += (155 - b) * hi;
          r += (92 - r) * v; gr += (66 - gr) * v; b += (62 - b) * v;
          r *= sh; gr *= sh; b *= sh;
        }
        const o = (y * W + x) * 4;
        im.data[o] = r; im.data[o + 1] = gr; im.data[o + 2] = b; im.data[o + 3] = 255;
      }
    }
    g.putImageData(im, 0, 0);
    const line = (w, col) => {
      g.beginPath();
      for (let i = 0; i <= T.n; i += 3) { const [x, y] = this.xy(T.x[i % T.n], T.z[i % T.n], W, Hh); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.closePath(); g.lineWidth = w; g.strokeStyle = col; g.lineJoin = 'round'; g.stroke();
    };
    line(11, 'rgba(12,24,36,0.75)');
    line(6, '#ffffff');
    this.base = c;
  }

  xy(x, z, W, Hh) { return [((x - this.box.x) / this.box.w) * W, ((z - this.box.z) / this.box.h) * Hh]; }

  fit(c) {
    const r = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * r);
    const h = Math.round(c.clientHeight * r);
    if (!w || !h) return null;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return [c.getContext('2d'), w, h, r];
  }

  drawMap(d) {
    const f = this.fit(this.map);
    if (!f) return;
    const [g, w, h] = f;
    g.drawImage(this.base, 0, 0, w, h);
    const { T, bots, props } = this.island;
    const dot = (m, r, col, ring) => {
      const i = Math.floor(((((m % T.length) + T.length) % T.length) / T.step)) % T.n;
      const [x, y] = this.xy(T.x[i], T.z[i], w, h);
      g.beginPath(); g.arc(x, y, r * w / 340, 0, 7); g.fillStyle = col; g.fill();
      if (ring) { g.lineWidth = (3 * w) / 340; g.strokeStyle = ring; g.stroke(); }
    };
    dot(props.startD, 5, '#101a26', '#fff');
    dot(props.sprint, 5, '#1fa35b', '#fff');
    dot(props.kom, 5, '#e02f45', '#fff');
    for (const b of bots) if (!b.oncoming) dot(d + b.rel, 4, '#2a7fc4');
    dot(d, 7.5, '#ff5a1f', '#fff');
  }

  drawElev(d) {
    const f = this.fit(this.elev);
    if (!f) return;
    const [g, w, h, r] = f;
    const { T, props } = this.island;
    if (!this.elevBase || this.elevBase.width !== w || this.elevBase.height !== h) {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const x = c.getContext('2d');
      const top = Math.max(...T.y);
      const N = Math.ceil(w / 2);
      for (let i = 0; i < N; i++) {
        const m = props.startD + (i / N) * T.length;
        const k = Math.floor((m % T.length) / T.step) % T.n;
        const hh = h * (0.12 + 0.74 * Math.max(0, T.y[k] / top));
        x.fillStyle = gradeColor(T.grade[k]);
        x.fillRect(i * 2, h - hh, 2.5, hh);
      }
      this.elevBase = c;
    }
    g.clearRect(0, 0, w, h);
    g.drawImage(this.elevBase, 0, 0);
    const p = (((d - props.startD) % T.length) + T.length) % T.length / T.length;
    g.fillStyle = 'rgba(14,24,36,0.55)';
    g.fillRect(0, 0, p * w, h);
    g.fillStyle = '#fff';
    g.fillRect(p * w - r, 0, 2 * r, h);
  }

  drawGraph(goal) {
    const f = this.fit(this.graph);
    if (!f) return;
    const [g, w, h, r] = f;
    g.clearRect(0, 0, w, h);
    const n = 180;
    const max = this.ftp * 1.55;
    const s = this.hist.slice(-n);
    const bw = w / n;
    s.forEach((p, i) => {
      const x = w - (s.length - i) * bw;
      const y = Math.min(1, p / max) * h * 0.95;
      g.fillStyle = powerZone(p, this.ftp).color;
      g.fillRect(x, h - y, bw + 0.6, y);
    });
    if (goal) {
      const y = h - Math.min(1, goal / max) * h * 0.95;
      g.strokeStyle = '#fff'; g.lineWidth = 1.5 * r; g.setLineDash([6 * r, 4 * r]);
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); g.setLineDash([]);
    }
  }

  /** Einmal je Sekunde: Leistung für den Verlauf merken. */
  sample(watts) { this.hist.push(watts || 0); if (this.hist.length > 400) this.hist.splice(0, 200); }

  /**
   * Werte zeigen, etwa viermal je Sekunde aufrufen.
   * s: { watts, cad, hr, v (m/s), dist (m), climb (m), time (s), d (Ort auf der Strecke), grade,
   *      step: { name, goal, left, total } | null, steps: [{ label, dur, goal }], stepIndex }
   * Fehlende Messwerte als null: Dann steht ein Strich da, keine Null.
   */
  update(s) {
    const num = (v, k = 0) => (v === null || v === undefined || Number.isNaN(v) ? '–' : de(v, k));
    const z = powerZone(s.watts || 0, this.ftp);
    this.set('w', num(s.watts));
    this.set('zone', s.watts ? `Zone ${z.zone} · ${z.name}` : 'Los geht’s');
    this.pow.style.setProperty('--z', z.color);
    this.set('cad', num(s.cad)); this.set('hr', num(s.hr)); this.set('wkg', s.watts === null ? '–' : num(s.watts / this.kg, 1));
    this.set('kmh', num(s.v * 3.6, 1)); this.set('km', num(s.dist / 1000, 2)); this.set('hm', num(s.climb)); this.set('t', clock(s.time));
    this.tgt.style.display = s.step ? '' : 'none';
    if (s.step) {
      this.set('goal', `${s.step.name} · Ziel ${Math.round(s.step.goal)} W`);
      this.set('left', clock(s.step.left));
      this.bar.style.transform = `scaleX(${1 - s.step.left / s.step.total})`;
      this.tgt.style.setProperty('--t', powerZone(s.step.goal, this.ftp).color);
    }
    this.set('grade', `${de(s.grade * 100, 0)} %`);
    this.k.grade.style.setProperty('--g', gradeColor(s.grade));
    this.set('next', this.ahead(s.d));
    this.paintSteps(s);
    this.paintRiders(s);
    this.drawMap(s.d);
    this.drawElev(s.d);
    this.drawGraph(s.step && s.step.goal);
  }

  ahead(d) {
    const { T, props } = this.island;
    const l = [['Sprint', props.sprint], ['Bergwertung', props.kom], ['Ziel der Runde', props.startD]]
      .map(([n, m]) => [n, (((m - d) % T.length) + T.length) % T.length]).sort((a, b) => a[1] - b[1])[0];
    return `${l[0]} in ${l[1] < 1000 ? `${Math.ceil(l[1] / 10) * 10} m` : `${de(l[1] / 1000, 1)} km`}`;
  }

  paintSteps(s) {
    const list = s.steps || [];
    this.stepsEl.style.display = list.length ? '' : 'none';
    if (this.stepKey === s.stepIndex && this.stepRef === list) return;
    this.stepKey = s.stepIndex; this.stepRef = list;
    const a = Math.max(0, Math.min(s.stepIndex - 1, list.length - 7));
    this.stepsEl.replaceChildren(...list.slice(a, a + 7).map((p, i) => {
      const r = el(a + i < s.stepIndex ? 'done' : a + i === s.stepIndex ? 'now' : '');
      const c = el('', '', 'i');
      c.style.setProperty('--c', powerZone(p.goal, this.ftp).color);
      const n = el('', '', 'span'); n.textContent = p.label;
      const w = el('', '', 'span'); w.textContent = `${clock(p.dur)} · ${Math.round(p.goal)} W`;
      r.append(c, n, w);
      return r;
    }));
  }

  paintRiders(s) {
    const me = { name: 'Du', gap: 0, wkg: (s.watts || 0) / this.kg, me: true };
    const all = [...this.island.nearby(), me].sort((a, b) => b.gap - a.gap);
    const i = all.indexOf(me);
    const a = Math.max(0, Math.min(i - 3, all.length - 7));
    const head = el('ih-l'); head.textContent = 'In der Nähe (vom Computer gesteuert)';
    this.rid.replaceChildren(head, ...all.slice(a, a + 7).map((p) => {
      const r = el(p.me ? 'me' : '');
      const sec = p.gap / Math.max(3, s.v);
      for (const t of [p.name, p.me ? '' : `${sec >= 0 ? '+' : '−'}${clock(Math.abs(sec))}`, `${de(p.wkg, 1)} W/kg`]) { const x = el('', '', 'span'); x.textContent = t; r.append(x); }
      return r;
    }));
  }

  dispose() { this.root.remove(); }
}
