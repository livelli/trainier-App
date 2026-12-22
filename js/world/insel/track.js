// Die Insel als Daten: Rundkurs, Höhen, Untergrund und Standorte der Bäume.
// Reine Rechnung ohne Grafik, damit sie sich testen lässt. Einheit Meter, x = Ost, z = Süd, y = Höhe.

export const SIZE = 4096; // Kantenlänge der Karte
export const GRID = 1024; // Punkte je Kante
export const CELL = SIZE / GRID;
export const STEP = 2; // Abstand der Streckenpunkte
export const ROAD_HALF = 4; // halbe Fahrbahnbreite

export const VOLCANO = { x: 1010, z: -930, r: 470, h: 330 };
export const SUMMIT = { x: -430, z: -960 };

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- Zufall und Rauschen (immer gleich) ----------
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const PERM = new Uint8Array(512);
{
  const r = rng(4711);
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
}
const GX = [1, -1, 1, -1, 1.414, -1.414, 0, 0];
const GY = [1, 1, -1, -1, 0, 0, 1.414, -1.414];
/** Gradientenrauschen, etwa -1 bis 1. */
export function noise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const X = xi & 255;
  const Y = yi & 255;
  const g = (ix, iy, fx, fy) => { const h = PERM[PERM[(X + ix) & 255] + ((Y + iy) & 255)] & 7; return GX[h] * fx + GY[h] * fy; };
  const a = g(0, 0, xf, yf) + (g(1, 0, xf - 1, yf) - g(0, 0, xf, yf)) * u;
  const b = g(0, 1, xf, yf - 1) + (g(1, 1, xf - 1, yf - 1) - g(0, 1, xf, yf - 1)) * u;
  return a + (b - a) * v;
}
export function fbm(x, y, oct) {
  let s = 0;
  let a = 0.5;
  for (let i = 0; i < oct; i++) { s += a * noise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; }
  return s;
}
function ridged(x, y, oct) {
  let s = 0;
  let a = 0.5;
  let w = 1;
  for (let i = 0; i < oct; i++) {
    const n = 1 - Math.abs(noise(x, y));
    const v = n * n * w;
    s += a * v;
    w = clamp(v * 1.6, 0, 1);
    x = x * 2.07 + 31.3; y = y * 2.07 + 11.9; a *= 0.5;
  }
  return s;
}

// ---------- Rundkurs ----------
// [x, z, Höhe]
const CONTROL = [
  [-330, 1000, 7], [-90, 1040, 7], [150, 1035, 7], [390, 985, 8], [610, 1030, 9], [850, 990, 12], [1060, 860, 19],
  [1230, 700, 25], [1335, 480, 19], [1310, 250, 13], [1270, 40, 12], [1190, -170, 12], [1060, -350, 14], [880, -470, 22],
  [690, -540, 34], [500, -480, 47], [350, -520, 58], [210, -660, 70], [20, -745, 84], [-190, -770, 97], [-345, -735, 106],
  [-365, -655, 112], [-240, -615, 119], [-90, -600, 127], [-35, -540, 133], [-100, -475, 139], [-270, -470, 149],
  [-430, -480, 158], [-510, -420, 164], [-470, -335, 170], [-545, -240, 178], [-700, -170, 184], [-880, -90, 172],
  [-1010, 40, 152], [-1130, 200, 126], [-1120, 380, 104], [-1200, 540, 82], [-1190, 710, 60], [-1050, 820, 41], [-860, 810, 26],
  [-690, 870, 14], [-520, 960, 9],
];

function catmull(p, t) {
  // zentripetal, geschlossen
  const [a, b, c, d] = p;
  const out = [0, 0, 0];
  const dt = (u, v) => Math.max(1e-3, Math.sqrt(Math.hypot(v[0] - u[0], v[1] - u[1])));
  const t0 = 0;
  const t1 = t0 + dt(a, b);
  const t2 = t1 + dt(b, c);
  const t3 = t2 + dt(c, d);
  const s = t1 + (t2 - t1) * t;
  for (let k = 0; k < 2; k++) {
    const A1 = (t1 - s) / (t1 - t0) * a[k] + (s - t0) / (t1 - t0) * b[k];
    const A2 = (t2 - s) / (t2 - t1) * b[k] + (s - t1) / (t2 - t1) * c[k];
    const A3 = (t3 - s) / (t3 - t2) * c[k] + (s - t2) / (t3 - t2) * d[k];
    const B1 = (t2 - s) / (t2 - t0) * A1 + (s - t0) / (t2 - t0) * A2;
    const B2 = (t3 - s) / (t3 - t1) * A2 + (s - t1) / (t3 - t1) * A3;
    out[k] = (t2 - s) / (t2 - t1) * B1 + (s - t1) / (t2 - t1) * B2;
  }
  out[2] = lerp(b[2], c[2], t);
  return out;
}

function blur(arr, rad, times) {
  const n = arr.length;
  let a = Float64Array.from(arr);
  for (let k = 0; k < times; k++) {
    const b = new Float64Array(n);
    let sum = 0;
    for (let i = -rad; i <= rad; i++) sum += a[(i + n) % n];
    for (let i = 0; i < n; i++) {
      b[i] = sum / (2 * rad + 1);
      sum += a[(i + rad + 1) % n] - a[(i - rad + n) % n];
    }
    a = b;
  }
  return a;
}

export function buildTrack() {
  const m = CONTROL.length;
  const raw = [];
  for (let i = 0; i < m; i++) {
    const p = [-1, 0, 1, 2].map((k) => CONTROL[(i + k + m) % m]);
    for (let j = 0; j < 40; j++) raw.push(catmull(p, j / 40));
  }
  raw.push(raw[0]);
  const cum = [0];
  for (let i = 1; i < raw.length; i++) cum.push(cum[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
  const n = Math.round(cum[cum.length - 1] / STEP);
  const len = cum[cum.length - 1];
  const x = new Float64Array(n);
  const z = new Float64Array(n);
  const e = new Float64Array(n);
  let j = 1;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * len;
    while (cum[j] < s) j++;
    const f = (s - cum[j - 1]) / (cum[j] - cum[j - 1]);
    x[i] = lerp(raw[j - 1][0], raw[j][0], f);
    z[i] = lerp(raw[j - 1][1], raw[j][1], f);
    e[i] = lerp(raw[j - 1][2], raw[j][2], f);
  }
  // Wellen im Höhenprofil, damit es nicht wie mit dem Lineal gezogen wirkt
  for (let i = 0; i < n; i++) e[i] += Math.sin((i / n) * Math.PI * 2 * 17) * 1.3 + Math.sin((i / n) * Math.PI * 2 * 31 + 1) * 0.55;
  const X = blur(x, 5, 2);
  const Z = blur(z, 5, 2);
  const Y = blur(e, 26, 3);
  const T = { n, step: len / n, length: len, x: X, y: Y, z: Z, tx: new Float64Array(n), tz: new Float64Array(n), grade: new Float64Array(n), curv: new Float64Array(n) };
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n;
    const b = (i + 1) % n;
    const dx = X[b] - X[a];
    const dz = Z[b] - Z[a];
    const l = Math.hypot(dx, dz);
    T.tx[i] = dx / l;
    T.tz[i] = dz / l;
    T.grade[i] = (Y[b] - Y[a]) / l;
  }
  T.grade = blur(T.grade, 5, 2);
  for (let i = 0; i < n; i++) {
    const a = (i + n - 2) % n;
    const b = (i + 2) % n;
    T.curv[i] = (T.tx[a] * T.tz[b] - T.tz[a] * T.tx[b]) / (4 * T.step); // + = Rechtskurve
  }
  T.curv = blur(T.curv, 6, 2);
  let climb = 0;
  for (let i = 0; i < n; i++) climb += Math.max(0, Y[(i + 1) % n] - Y[i]);
  T.climb = Math.round(climb);
  // Brücke: dort, wo die Strecke die Bucht quert
  T.bridge = [nearestIndex(T, 1295, 175), nearestIndex(T, 1085, -318)];
  return T;
}

export function nearestIndex(T, px, pz) {
  let best = 0;
  let bd = Infinity;
  for (let i = 0; i < T.n; i++) { const d = (T.x[i] - px) ** 2 + (T.z[i] - pz) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}

/** Ort auf der Strecke bei Meter d, side = Versatz nach rechts. */
export function sample(T, d, side = 0, out = {}) {
  const p = (((d % T.length) + T.length) % T.length) / T.step;
  const i = Math.floor(p) % T.n;
  const j = (i + 1) % T.n;
  const f = p - Math.floor(p);
  let tx = lerp(T.tx[i], T.tx[j], f);
  let tz = lerp(T.tz[i], T.tz[j], f);
  const l = Math.hypot(tx, tz);
  tx /= l; tz /= l;
  out.tx = tx; out.tz = tz;
  out.x = lerp(T.x[i], T.x[j], f) - tz * side;
  out.z = lerp(T.z[i], T.z[j], f) + tx * side;
  out.y = lerp(T.y[i], T.y[j], f);
  out.grade = lerp(T.grade[i], T.grade[j], f);
  out.curv = lerp(T.curv[i], T.curv[j], f);
  return out;
}

export const inBridge = (T, i) => i >= T.bridge[0] && i <= T.bridge[1];

// ---------- Gelände ----------
function coast(x, z) {
  // > 0 = Land. Ungefähr Abstand zur Küste in Metern.
  const a = Math.atan2(z, x);
  const wob = 70 * noise(Math.cos(a) * 2.2 + 5, Math.sin(a) * 2.2) + 36 * noise(x / 210, z / 210) + 12 * noise(x / 60, z / 60);
  const rx = 1560;
  const rz = 1235;
  const q = Math.hypot(x / rx, z / rz);
  let d = (1 - q) * 1330 + wob;
  // Bucht im Osten, die die Brücke quert
  const b = Math.hypot((x - 1400) / 1.35, z + 95) - 205 + 22 * noise(x / 80, z / 80);
  d = Math.min(d, b);
  // Hafenbecken im Dorf
  d = Math.min(d, Math.hypot(x - 20, (z - 1290) / 0.9) - 165);
  // Kap mit Leuchtturm
  d = Math.max(d, 95 - Math.hypot(x - 1375, z - 735) + 10 * noise(x / 40, z / 40));
  return d;
}

export function baseHeight(x, z) {
  const c = coast(x, z);
  if (c < -260) return -30;
  let h = c < 0 ? c * 0.115 : 3.4 * (1 - Math.exp(-c / 26)) + Math.min(c, 520) * 0.012;
  if (c <= 0) return Math.max(-30, h);
  const inl = smooth(20, 420, c);
  h += inl * (26 + 62 * fbm(x / 520 + 3, z / 520, 4) + 30);
  // Hauptgipfel mit Graten
  const dm = Math.hypot((x - SUMMIT.x) / 1.15, z - SUMMIT.z);
  const mw = smooth(760, 40, dm);
  h += mw * (130 + 520 * ridged(x / 620 + 1.7, z / 620 + 4.2, 6) * (0.35 + 0.65 * mw));
  // Westlicher Rücken
  const dw = Math.hypot((x + 1010) / 0.8, (z + 330) / 1.3);
  const ww = smooth(560, 30, dw);
  h += ww * (60 + 330 * ridged(x / 470 + 9.1, z / 470, 5));
  // Vulkan
  const dv = Math.hypot(x - VOLCANO.x, z - VOLCANO.z);
  if (dv < VOLCANO.r * 1.25) {
    const f = clamp(1 - dv / VOLCANO.r, 0, 1);
    let v = VOLCANO.h * (0.35 * f + 0.65 * f * f) * 1.32;
    const rim = 62 + 9 * noise(x / 30, z / 30);
    if (dv < rim) v = Math.min(v, VOLCANO.h * 0.86 - (rim - dv) * 1.1);
    const ang = Math.atan2(z - VOLCANO.z, x - VOLCANO.x);
    v += f * (1 - f) * 42 * (ridged(Math.cos(ang) * 3.4 + 7, Math.sin(ang) * 3.4 + dv / 900, 3) - 0.5);
    h = lerp(h, Math.max(h * 0.3, 4) + v, smooth(VOLCANO.r * 1.25, VOLCANO.r * 0.8, dv));
  }
  h *= lerp(0.25, 1, smooth(0, 160, c));
  h += inl * 5 * fbm(x / 70, z / 70, 3);
  return h;
}

/** Höhenkarte mit eingeebneter Strecke. dist = Abstand zur Straße (bis 255 m). */
export function buildTerrain(T) {
  const N = GRID;
  const H = new Float32Array(N * N);
  const D = new Float32Array(N * N).fill(1e9);
  const W = new Float64Array(N * N);
  const WH = new Float64Array(N * N);
  const BR = new Float32Array(N * N).fill(1e9); // Abstand zur Brücke
  const half = SIZE / 2;
  const R = 200;
  for (let i = 0; i < T.n; i += 3) {
    const cx = (T.x[i] + half) / CELL;
    const cz = (T.z[i] + half) / CELL;
    const br = inBridge(T, i);
    const r = R / CELL;
    const x0 = Math.max(0, Math.ceil(cx - r));
    const x1 = Math.min(N - 1, Math.floor(cx + r));
    const z0 = Math.max(0, Math.ceil(cz - r));
    const z1 = Math.min(N - 1, Math.floor(cz + r));
    for (let gz = z0; gz <= z1; gz++) {
      for (let gx = x0; gx <= x1; gx++) {
        const d2 = ((gx - cx) ** 2 + (gz - cz) ** 2) * CELL * CELL;
        const k = gz * N + gx;
        const d = Math.sqrt(d2);
        if (br) { if (d < BR[k]) BR[k] = d; continue; }
        if (d < D[k]) D[k] = d;
        const w = 1 / ((d2 + 4) * (d2 + 4));
        W[k] += w;
        WH[k] += w * T.y[i];
      }
    }
  }
  for (let gz = 0; gz < N; gz++) {
    for (let gx = 0; gx < N; gx++) {
      const k = gz * N + gx;
      const x = gx * CELL - half;
      const z = gz * CELL - half;
      let h = baseHeight(x, z);
      if (D[k] < R) {
        const rh = WH[k] / W[k] - 0.12;
        const wid = clamp(Math.abs(h - rh) * 2.1, 26, 170);
        const t = smooth(10, 10 + wid, D[k]);
        h = lerp(rh, h, t);
      }
      if (BR[k] < 40) h = Math.min(h, lerp(-6, h, smooth(14, 40, BR[k] + Math.max(0, 14 - D[k]) * 8)));
      H[k] = h;
      if (D[k] > 1e8) D[k] = 255;
      D[k] = Math.min(D[k], BR[k], 255);
    }
  }
  // Unter der Fahrbahn (auch an den Brückenenden) bleibt das Gelände überall ein Stück tiefer als der Asphalt
  const near = new Map();
  for (let i = 0; i < T.n; i++) {
    const gx = Math.round((T.x[i] + half) / CELL);
    const gz = Math.round((T.z[i] + half) / CELL);
    for (let b = -3; b <= 3; b++) {
      for (let a = -3; a <= 3; a++) {
        const k = (gz + b) * N + gx + a;
        const dx = (gx + a) * CELL - half - T.x[i];
        const dz = (gz + b) * CELL - half - T.z[i];
        const d = Math.hypot(dx, dz);
        if (d > 10 || (near.has(k) && near.get(k).d <= d)) continue;
        near.set(k, { d, y: T.y[i] + T.grade[i] * (dx * T.tx[i] + dz * T.tz[i]) });
      }
    }
  }
  for (const [k, { y }] of near) H[k] = Math.min(H[k], y - 0.15);
  return { H, D };
}

/** Bilineare Höhe an beliebiger Stelle. */
export function heightAt(H, x, z) {
  const N = GRID;
  const fx = clamp((x + SIZE / 2) / CELL, 0, N - 1.001);
  const fz = clamp((z + SIZE / 2) / CELL, 0, N - 1.001);
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const u = fx - i;
  const v = fz - j;
  const k = j * N + i;
  return (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + N] * (1 - u) + H[k + N + 1] * u) * v;
}

/** Karte für den Shader: Normale x/z, Bedeckung mit Wald, Wassertiefe. */
export function buildSurface(H, D) {
  const N = GRID;
  const A = new Uint8Array(N * N * 4); // nx, nz, Wald, Tiefe
  const B = new Uint8Array(N * N * 4); // Lava/Asche, Straßennähe, Farbvariation, Mulden-Schatten
  const half = SIZE / 2;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      const l = H[j * N + Math.max(0, i - 1)];
      const r = H[j * N + Math.min(N - 1, i + 1)];
      const o = H[Math.max(0, j - 1) * N + i];
      const u = H[Math.min(N - 1, j + 1) * N + i];
      const nx = (l - r) / (2 * CELL);
      const nz = (o - u) / (2 * CELL);
      const s = 1 / Math.hypot(nx, 1, nz);
      const x = i * CELL - half;
      const z = j * CELL - half;
      A[k * 4] = Math.round((nx * s * 0.5 + 0.5) * 255);
      A[k * 4 + 1] = Math.round((nz * s * 0.5 + 0.5) * 255);
      A[k * 4 + 2] = Math.round(255 * forest(x, z, H[k], s, D[k]));
      A[k * 4 + 3] = Math.round(255 * clamp(-H[k] / 22, 0, 1));
      const dv = Math.hypot(x - VOLCANO.x, z - VOLCANO.z);
      B[k * 4] = Math.round(255 * smooth(VOLCANO.r * 1.12, VOLCANO.r * 0.72, dv + 40 * noise(x / 60, z / 60)));
      B[k * 4 + 1] = Math.round(255 * smooth(16, 4, D[k]));
      B[k * 4 + 2] = Math.round(255 * clamp(0.5 + 0.9 * fbm(x / 170, z / 170, 3), 0, 1));
      const cav = ((l + r + o + u) / 4 - H[k]) / CELL;
      B[k * 4 + 3] = Math.round(255 * clamp(0.78 - cav * 1.7, 0.25, 1));
    }
  }
  return { A, B };
}

/** Walddichte 0..1. ny = senkrechter Anteil der Normalen. */
function forest(x, z, h, ny, d) {
  if (h < 5 || ny < 0.72) return 0;
  let f = smooth(-0.12, 0.16, fbm(x / 260 + 40, z / 260 + 12, 3) + 0.05);
  f *= smooth(5, 16, h) * smooth(400, 300, h) * smooth(0.72, 0.84, ny);
  f *= smooth(VOLCANO.r * 0.8, VOLCANO.r * 1.1, Math.hypot(x - VOLCANO.x, z - VOLCANO.z));
  f *= smooth(330, 440, Math.hypot(x - 10, (z - 1010) * 1.3)); // Platz für das Dorf
  // Nordwald entlang des Anstiegs dichter
  f = Math.max(f, smooth(300, 180, Math.hypot(x - 330, z + 560)) * smooth(0.75, 0.85, ny));
  return clamp(f, 0, 1) * smooth(6, 12, d);
}

/** Baumarten, Reihenfolge fest: die Grafik benutzt den Index. */
export const TREES = ['oak', 'oak2', 'ash', 'ash2', 'birke', 'tanne', 'tanne2', 'palme', 'palme2'];

/** Alle Bäume der Insel: Float32 je Baum x, y, z, Größe, Drehung, Farbton, Art. */
export function plantTrees(T, H, D, A) {
  const r = rng(99);
  const out = [];
  const N = GRID;
  const half = SIZE / 2;
  const put = (x, z, kind, s) => { out.push(x, heightAt(H, x, z) - 0.05, z, s, r() * 6.283, r(), kind); };
  const cell = 9.5;
  for (let z = -half + 300; z < half - 300; z += cell) {
    for (let x = -half + 200; x < half - 200; x += cell) {
      const px = x + (r() - 0.5) * cell * 0.95;
      const pz = z + (r() - 0.5) * cell * 0.95;
      const q = r();
      const kind = r();
      const sz = r();
      const k = Math.round((pz + half) / CELL) * N + Math.round((px + half) / CELL);
      const h = H[k];
      const d = D[k];
      if (h < 2.2 || d < 9.5) continue;
      const f = A[k * 4 + 2] / 255;
      const ny = Math.sqrt(Math.max(0, 1 - (A[k * 4] / 127.5 - 1) ** 2 - (A[k * 4 + 1] / 127.5 - 1) ** 2));
      if (ny < 0.7) continue;
      const nearV = Math.hypot(px - VOLCANO.x, pz - VOLCANO.z) < VOLCANO.r * 0.85;
      const village = Math.abs(px - 10) < 420 && pz > 915;
      // Palmen am Strand
      if (h < 9 && !nearV && !village) {
        if (q < (d < 40 ? 0.42 : 0.2)) put(px, pz, kind < 0.6 ? 7 : 8, 0.75 + sz * 0.5);
        continue;
      }
      if (village || nearV) continue;
      // weit weg von der Straße etwas lichter, das sieht man nicht
      const thin = d > 180 ? 0.62 : 1;
      if (q < f * 0.8 * thin) {
        const conifer = smooth(60, 170, h + 45 * noise(px / 120, pz / 120));
        if (kind < conifer) put(px, pz, sz < 0.55 ? 5 : 6, 0.72 + r() * 0.5);
        else put(px, pz, [0, 1, 2, 3, 4][Math.floor(r() * 4.99)], 0.8 + sz * 0.5);
      } else if (q > 0.985 && h < 330) {
        put(px, pz, h > 130 ? 5 : Math.floor(kind * 4), 0.8 + sz * 0.4); // einzelne Bäume in der Wiese
      }
    }
  }
  // Allee: Palmen direkt an der Küstenstraße, Zypressen gibt es keine, dafür Birken im Hügelland
  for (let i = 0; i < T.n; i += 9) {
    if (inBridge(T, i) || inBridge(T, (i + 25) % T.n) || inBridge(T, (i - 25 + T.n) % T.n)) continue;
    const y = T.y[i];
    for (const s of [-1, 1]) {
      const off = s * (7.6 + r() * 1.2);
      const x = T.x[i] - T.tz[i] * off;
      const z = T.z[i] + T.tx[i] * off;
      const vil = Math.abs(x - 10) < 330 && z > 900;
      const g = Math.sin((i / T.n) * Math.PI * 2 * 9 + s) > 0.1;
      const k = Math.round((z + half) / CELL) * N + Math.round((x + half) / CELL);
      if (D[k] < 5.5) continue;
      if (y < 15 && !vil && g) put(x, z, r() < 0.5 ? 7 : 8, 0.85 + r() * 0.35);
    }
  }
  return new Float32Array(out);
}
