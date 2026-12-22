// Alles Gebaute auf der Insel: Dorf, Brücke, Torbögen, Leuchtturm, Boote, Ballone, Leitplanken.
// Jedes Teil bekommt seine Farbe über die Ecken, so wird alles in wenigen Zeichenaufrufen gemalt.

import * as THREE from '../../vendor/three/three.module.min.js';
import { NOISE } from './grass.js';
import { sample, heightAt, rng, nearestIndex, inBridge, VOLCANO } from './track.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const C = new THREE.Color();

/** Sammelt Formen mit Farben und macht daraus eine einzige Geometrie. */
export class Batch {
  constructor() { this.p = []; this.n = []; this.c = []; this.k = []; this.i = []; }

  add(geo, matrix, color, shade = 0) {
    const g = geo;
    const pos = g.attributes.position;
    const nor = g.attributes.normal;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    const base = this.p.length / 3;
    const v = V();
    C.set(color);
    const kind = KIND[color] || 0;
    g.computeBoundingBox();
    const y0 = g.boundingBox.min.y;
    const hy = Math.max(1e-3, g.boundingBox.max.y - y0);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const s = 1 - shade * (1 - (v.y - y0) / hy);
      v.applyMatrix4(matrix);
      this.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      this.n.push(v.x, v.y, v.z);
      this.c.push(C.r * s, C.g * s, C.b * s);
      this.k.push(kind);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.i.push(base + g.index.getX(i));
    else for (let i = 0; i < pos.count; i++) this.i.push(base + i);
    return this;
  }

  box(m, x, y, z, w, h, d, color, shade = 0, ry = 0) {
    const t = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y + h / 2, z).scale(V(w, h, d));
    return this.add(BOX, t.premultiply(m), color, shade);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('kind', new THREE.Float32BufferAttribute(this.k, 1));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}
const BOX = new THREE.BoxGeometry(1, 1, 1);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 14);
const CYL6 = new THREE.CylinderGeometry(1, 1, 1, 6);
const CONE = new THREE.ConeGeometry(1, 1, 14);
const DOME = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2);

function roof(w, d, h, hip) {
  // Walm- oder Satteldach mit etwas Überstand
  const a = w / 2 + 0.45;
  const b = d / 2 + 0.45;
  const r = hip ? Math.max(0.1, a - b) : a;
  const p = [[-a, 0, -b], [a, 0, -b], [a, 0, b], [-a, 0, b], [-r, h, 0], [r, h, 0]];
  const f = [[3, 2, 5], [3, 5, 4], [1, 0, 4], [1, 4, 5], [0, 3, 4], [2, 1, 5], [0, 1, 2], [0, 2, 3]];
  const pos = f.flat().flatMap((i) => p[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

const WALLS = ['#fdf6e8', '#fbe9cf', '#f7d9b0', '#f4c6a0', '#ffffff', '#f3d6c2', '#e9efe9', '#f8e2a4', '#f2b8a0'];
const TILES = ['#c4623c', '#b8552f', '#cf7044', '#a94a2c'];
/** Oberfläche je Farbe: 1 Putz, 2 Dachziegel, 3 Pflaster, 4 Glas, sonst lackiert. */
const KIND = { '#fffaf0': 1, '#d6cbb8': 3, '#efe9dd': 3, '#cfc3b0': 3, '#b9ab97': 3, '#d8cbb8': 3, '#d9dee3': 1, '#3b5b72': 4, '#35505f': 4, '#33424f': 4 };
for (const c of WALLS) KIND[c] = 1;
for (const c of TILES) KIND[c] = 2;

/** Gebaute Flächen: echter Putz, Ziegel und Pflaster, aufgetragen nach der Richtung der Fläche. */
function builtMaterial(tex, opts = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, ...opts });
  m.userData.key = 'gebaut';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tPu: { value: tex.putz }, tPuN: { value: tex.putz_n }, tZi: { value: tex.ziegel }, tZiN: { value: tex.ziegel_n }, tPf: { value: tex.pflaster }, tPfN: { value: tex.pflaster_n } });
    sh.vertexShader = `attribute float kind; varying float vK; varying vec3 vP; varying vec3 vNw;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvK = kind; vP = position; vNw = normal;');
    sh.fragmentShader = `varying float vK; varying vec3 vP; varying vec3 vNw; uniform sampler2D tPu, tPuN, tZi, tZiN, tPf, tPfN; vec3 bN; float bR;
      ${NOISE}
      ${sh.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec3 n = normalize(vNw); vec3 t = abs(n.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), n)); vec3 b = cross(n, t);
          vec2 uv = vec2(dot(vP, t), dot(vP, b)); vec3 c = diffuseColor.rgb; bN = n; bR = 0.55; vec2 q = vec2(0.0);
          float grime = vnoise(uv * vec2(0.9, 0.22)) * 0.6 + vnoise(uv * vec2(4.0, 0.7)) * 0.4;
          if (vK < 0.5) { c *= 0.82 * (0.9 + 0.14 * grime); }
          else if (vK < 1.5) { float p = texture2D(tPu, uv * 0.42).r * 0.55 + texture2D(tPu, uv * 0.09 + 0.3).r * 0.45; c *= 0.74 * mix(0.62, 1.38, p) * mix(0.80, 1.04, smoothstep(0.15, 0.6, grime)); q = texture2D(tPuN, uv * 0.42).xy * 2.0 - 1.0; bR = 0.92; }
          else if (vK < 2.5) { vec3 z = texture2D(tZi, uv * 0.42).rgb; c = z * (0.55 + c * vec3(0.9, 2.0, 4.0)) * (0.72 + 0.5 * vnoise(uv * 0.7)); q = (texture2D(tZiN, uv * 0.42).xy * 2.0 - 1.0) * 1.3; bR = 0.85; }
          else if (vK < 3.5) { vec3 z = texture2D(tPf, uv * 0.38).rgb; c = z * (0.45 + 0.75 * c) * (0.8 + 0.35 * vnoise(uv * 0.5)); q = texture2D(tPfN, uv * 0.38).xy * 2.0 - 1.0; bR = 0.88; }
          else { c = vec3(0.012, 0.016, 0.02) + c * 0.12; bR = 0.06; q = (vec2(vnoise(uv * 1.3), vnoise(uv * 1.3 + 9.0)) - 0.5) * 0.05; }
          bN = normalize(n + t * q.x + b * q.y); diffuseColor.rgb = c; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = bR;')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(mat3(uObj) * bN, 0.0)).xyz); vec3 nonPerturbedNormal = normal;');
    sh.fragmentShader = sh.fragmentShader.replaceAll('mat3(uObj) * bN', 'normalize(vMo * bN)').replace('varying float vK;', 'varying float vK; varying mat3 vMo;');
    sh.vertexShader = sh.vertexShader.replace('varying float vK;', 'varying float vK; varying mat3 vMo;').replace('vK = kind;', 'vK = kind; vMo = mat3(modelMatrix);');
  };
  return m;
}
const SHUT = ['#2f7d8c', '#3c8f5e', '#2d5fa3', '#7a4a34', '#4f8fb0'];
const AWN = ['#e4483c', '#2a7fc4', '#f0b32e', '#2f9a68'];

function house(b, m, r, w, d, floors, lit = b) {
  const wall = WALLS[Math.floor(r() * WALLS.length)];
  const tile = TILES[Math.floor(r() * TILES.length)];
  const sh = SHUT[Math.floor(r() * SHUT.length)];
  const fh = 3;
  const H = floors * fh + 0.5;
  b.box(m, 0, -2.5, 0, w, H + 2.5, d, wall, 0.12);
  b.box(m, 0, -2.5, 0, w + 0.16, 3.1, d + 0.16, '#b9ab97', 0.2);
  b.box(m, 0, H - 0.18, 0, w + 0.34, 0.26, d + 0.34, '#f5eee2');
  const flat = r() < 0.18;
  if (flat) {
    b.box(m, 0, H, 0, w, 0.2, d, '#d8cbb8');
    for (const s of [-1, 1]) { b.box(m, 0, H, s * (d / 2 - 0.12), w, 0.95, 0.22, wall); b.box(m, s * (w / 2 - 0.12), H, 0, 0.22, 0.95, d, wall); }
  } else {
    b.add(roof(w, d, 1.5 + d * 0.13, r() < 0.45), new THREE.Matrix4().makeTranslation(0, H, 0).premultiply(m), tile);
    if (r() < 0.7) { b.box(m, w * 0.27, H + 0.4, d * 0.16, 0.7, 2.1, 0.7, wall); b.box(m, w * 0.27, H + 2.4, d * 0.16, 0.9, 0.2, 0.9, tile); }
  }
  // Fenster mit Läden an Vorder- (+z), Rück- und Seitenfronten
  const win = (x, y, z, ry, balcony) => {
    const mm = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z).premultiply(m);
    b.box(mm, 0, 0, 0.02, 1.16, 1.56, 0.1, '#f7f2e9');
    (r() < 0.5 ? lit : b).box(mm, 0, 0.08, 0.05, 0.96, 1.4, 0.08, '#3b5b72');
    b.box(mm, 0, 0.08, 0.075, 0.05, 1.4, 0.06, '#f7f2e9');
    b.box(mm, 0, 0.8, 0.075, 0.96, 0.05, 0.06, '#f7f2e9');
    b.box(mm, -0.86, 0.02, 0.05, 0.5, 1.5, 0.08, sh);
    b.box(mm, 0.86, 0.02, 0.05, 0.5, 1.5, 0.08, sh);
    if (balcony) {
      b.box(mm, 0, -0.35, 0.55, 2.5, 0.14, 1.1, '#efe6d6');
      for (let k = -1.2; k <= 1.21; k += 0.24) b.box(mm, k, -0.21, 1.05, 0.04, 0.85, 0.04, '#2f3338');
      b.box(mm, 0, 0.62, 1.05, 2.5, 0.06, 0.07, '#2f3338');
    } else if (r() < 0.35) {
      b.box(mm, 0, -0.18, 0.2, 1.2, 0.2, 0.28, '#a8583a');
      b.box(mm, 0, 0.0, 0.22, 1.16, 0.2, 0.3, ['#d93f6f', '#e8582f', '#f3f0f5', '#b04bd0'][Math.floor(r() * 4)]);
    }
  };
  const nx = Math.max(2, Math.floor(w / 2.9));
  const nd = Math.max(1, Math.floor(d / 3.4));
  const bal = r() < 0.4;
  for (let f = 0; f < floors; f++) {
    const y = 0.95 + f * fh;
    for (let i = 0; i < nx; i++) {
      const x = ((i + 0.5) / nx - 0.5) * (w - 0.6);
      if (f > 0) win(x, y, d / 2, 0, bal && i % 2 === 0);
      win(x, y, -d / 2, Math.PI, false);
    }
    for (let i = 0; i < nd; i++) {
      const z = ((i + 0.5) / nd - 0.5) * (d - 0.6);
      win(w / 2, y, z, Math.PI / 2, false);
      win(-w / 2, y, z, -Math.PI / 2, false);
    }
  }
  // Erdgeschoss: Laden mit Markise oder Tür mit Fenstern
  if (r() < 0.55) {
    const a = AWN[Math.floor(r() * AWN.length)];
    lit.box(m, 0, 0.15, d / 2 + 0.03, w * 0.74, 2.2, 0.12, '#35505f');
    for (let i = 0; i <= 4; i++) b.box(m, (i / 4 - 0.5) * w * 0.74, 0.15, d / 2 + 0.09, 0.12, 2.2, 0.1, '#f7f2e9');
    const k = 8;
    for (let i = 0; i < k; i++) {
      const g = new THREE.Matrix4().makeRotationX(0.42).setPosition(((i + 0.5) / k - 0.5) * w * 0.82, 2.55, d / 2 + 0.75);
      g.scale(V((w * 0.82) / k, 0.07, 1.6));
      b.add(BOX, g.premultiply(m), i % 2 ? '#fbf7ee' : a);
    }
  } else {
    b.box(m, 0, 0, d / 2 + 0.03, 1.3, 2.3, 0.12, sh);
    b.box(m, 0, -0.15, d / 2 + 0.5, 1.8, 0.2, 1, '#cfc3b0');
    if (nx > 2) { win(-w * 0.33, 0.95, d / 2, 0, false); win(w * 0.33, 0.95, d / 2, 0, false); }
  }
}

function textTexture(lines, bg, fg, w = 1024, h = 160) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = bg;
  x.fillRect(0, 0, w, h);
  x.fillStyle = fg;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = `italic 800 ${Math.round(h * 0.7)}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
  x.fillText(lines, w / 2, h * 0.53, w * 0.94);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Ausrichtung an der Strecke: +z des Teils zeigt in Fahrtrichtung, +x nach links. */
function onRoad(T, d, side = 0, y = null) {
  const s = sample(T, d, side);
  return new THREE.Matrix4().makeRotationY(Math.atan2(s.tx, s.tz)).setPosition(s.x, y ?? s.y, s.z);
}

/** Wie onRoad, aber mit der Steigung geneigt: für lange Teile, die sonst Treppen bilden. */
function along(T, d, side = 0) {
  const s = sample(T, d, side);
  return new THREE.Matrix4().makeRotationX(-Math.atan(s.grade)).premultiply(new THREE.Matrix4().makeRotationY(Math.atan2(s.tx, s.tz))).setPosition(s.x, s.y, s.z);
}

/** Baut alles und hängt es in die Szene. Gibt bewegliche Teile zurück. */
export function buildProps(scene, T, H, D, { shadows, tex }) {
  const out = { boats: [], balloons: [], flags: [], lights: [] };
  const paint = builtMaterial(tex);
  out.glow = new THREE.MeshBasicMaterial({ color: '#ffe2a8' });
  const { glow } = out;
  const r = rng(2024);
  const put = (batch, mat = paint, cast = true) => {
    const m = new THREE.Mesh(batch.geometry(), mat);
    m.castShadow = cast && shadows;
    m.receiveShadow = shadows;
    m.matrixAutoUpdate = false;
    scene.add(m);
    return m;
  };
  const free = (x, z, rad) => { // genug Abstand zur Straße?
    for (let a = 0; a < 6.28; a += 0.78) {
      const k = Math.round((z + Math.sin(a) * rad + 2048) / 4) * 1024 + Math.round((x + Math.cos(a) * rad + 2048) / 4);
      if (D[k] < 6.6) return false;
    }
    return true;
  };

  // ---------- Dorf ----------
  const start = T.step * nearestIndex(T, 10, 1040);
  out.startD = start;
  const vil = new Batch();
  const lit = new Batch();
  const taken = [];
  const inHouse = ([hx, hz, , ry, w, d], x, z) => {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    return Math.abs((x - hx) * c - (z - hz) * s) < w / 2 && Math.abs((x - hx) * s + (z - hz) * c) < d / 2;
  };
  const tryHouse = (x, z, ry, w, d, fl) => {
    if (heightAt(H, x, z) < 3 || !free(x, z, Math.max(w, d) * 0.62)) return;
    if (taken.some((t) => Math.hypot(t[0] - x, t[1] - z) < (t[2] + Math.max(w, d)) * 0.56)) return;
    taken.push([x, z, Math.max(w, d), ry, w, d]);
    const m = new THREE.Matrix4().makeRotationY(ry).setPosition(x, Math.min(heightAt(H, x + 4, z), heightAt(H, x - 4, z), heightAt(H, x, z + 4), heightAt(H, x, z - 4), heightAt(H, x, z)) + 0.15, z);
    house(vil, m, r, w, d, fl, lit);
  };
  for (let d = start - 330; d < start + 330; d += 13.6) {
    for (const s of [-1, 1]) {
      if (s === 1 && Math.abs(d - start) < 70) continue; // Hafenseite am Start bleibt offen
      const w = 9.5 + r() * 3;
      const dep = 8 + r() * 2.5;
      const p = sample(T, d + r() * 2, s * (9.4 + dep / 2 + r() * 1.6));
      tryHouse(p.x, p.z, Math.atan2(p.tz * s, -p.tx * s), w, dep, 2 + Math.floor(r() * 2.3));
    }
  }
  for (let row = 1; row < 5; row++) {
    for (let d = start - 300 + row * 26; d < start + 300 - row * 26; d += 16.5) {
      const p = sample(T, d + r() * 7, -(11 + row * 19 + r() * 5));
      tryHouse(p.x, p.z, Math.atan2(-p.tz, p.tx) + (r() - 0.5) * 0.4, 8.5 + r() * 3, 8 + r() * 2, 2 + Math.floor(r() * 2));
    }
  }
  // Kirche am Hang
  {
    const p = sample(T, start + 40, -118);
    const m = new THREE.Matrix4().makeRotationY(0.1).setPosition(p.x, heightAt(H, p.x, p.z) + 0.2, p.z);
    vil.box(m, 0, -4, 0, 11, 13, 20, '#fffaf0', 0.1);
    vil.add(roof(11, 20.4, 0.1, false), new THREE.Matrix4().makeTranslation(0, 9, 0).premultiply(m), '#b8552f');
    vil.add(roof(20, 11, 4.2, false), new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 9, 0).premultiply(m), '#c4623c');
    vil.box(m, 0, -4, 12, 5.4, 26, 5.4, '#fffaf0', 0.08);
    for (const y of [17.5]) for (const a of [0, 1, 2, 3]) vil.box(new THREE.Matrix4().makeRotationY((a * Math.PI) / 2).setPosition(0, 0, 12).premultiply(m), 0, y, 2.72, 1.6, 3, 0.1, '#33424f');
    vil.box(m, 0, 22, 12, 6, 0.5, 6, '#e9ddc8');
    vil.add(DOME, new THREE.Matrix4().makeScale(2.7, 3.4, 2.7).setPosition(0, 22.5, 12).premultiply(m), '#2d7f9b');
    vil.add(CYL6, new THREE.Matrix4().makeScale(0.09, 2.4, 0.09).setPosition(0, 26.8, 12).premultiply(m), '#d9b14a');
  }
  put(vil);
  out.windows = builtMaterial(tex, { emissive: '#ffb45e', emissiveIntensity: 0 });
  put(lit, out.windows, false);

  // ---------- Promenade, Laternen, Absperrungen mit Bannern, Wimpel ----------
  const st = new Batch();
  const lampPos = [];
  for (let d = start - 340; d <= start + 340; d += 4) {
    for (const s of [-1, 1]) {
      const m = along(T, d, s * 5.6);
      st.box(m, 0, -0.5, 0, 2.7, 0.62, 4.06, '#d6cbb8'); // Gehweg
      st.box(along(T, d, s * 4.28), 0, -0.5, 0, 0.22, 0.64, 4.06, '#efe9dd');
    }
  }
  const lamp = (d, s, side) => {
    const m = onRoad(T, d, s * side);
    st.add(CYL6, new THREE.Matrix4().makeScale(0.07, 4.6, 0.07).setPosition(0, 2.3, 0).premultiply(m), '#27343b');
    st.box(m, s * 0.35, 4.5, 0, 0.9, 0.07, 0.07, '#27343b');
    lampPos.push(V(s * 0.75, 4.35, 0).applyMatrix4(m));
  };
  for (let d = start - 330, i = 0; d <= start + 330; d += 22, i++) lamp(d, i % 2 ? 1 : -1, 6.6);
  put(st);

  const ban = new Batch();
  const brands = [];
  for (let d = start - 110; d < start + 60; d += 2.6) {
    for (const s of [-1, 1]) {
      const m = along(T, d, s * 4.75);
      ban.box(m, 0, 0.12, 0, 0.04, 0.98, 2.5, Math.floor(d / 26) % 2 ? '#ff5a1f' : '#f4f6f8');
      ban.box(m, 0, 0, 0, 0.5, 0.05, 0.06, '#c9ced4');
      brands.push([d, s, Math.floor(d / 26) % 2]);
    }
  }
  put(ban);
  for (const [k, bg, fg] of [[1, '#ff5a1f', '#ffffff'], [0, '#f4f6f8', '#e8480f']]) {
    const tt = textTexture('TRAINIER', bg, fg, 512, 128);
    const g = new THREE.PlaneGeometry(2.4, 0.86);
    const list = brands.filter((q) => (q[2] ? 1 : 0) === k);
    const im = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ map: tt }), list.length);
    list.forEach(([d, s], i) => im.setMatrixAt(i, onRoad(T, d, s * 4.72).multiply(new THREE.Matrix4().makeRotationY(s > 0 ? Math.PI / 2 : -Math.PI / 2).setPosition(0, 0.62, 0))));
    im.frustumCulled = false;
    scene.add(im);
  }
  // Wimpelketten über der Straße
  const wim = new Batch();
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-0.24, 0, 0, 0, -0.55, 0, 0.24, 0, 0, 0.24, 0, 0, 0, -0.55, 0, -0.24, 0, 0], 3));
  tri.computeVertexNormals();
  const FL = ['#ff5a1f', '#ffd23f', '#2a9fd8', '#ffffff', '#e8364f', '#35b56a'];
  for (let d = start - 300; d < start + 300; d += 30) {
    if (Math.abs(d - start) < 14) continue;
    const m = onRoad(T, d);
    let last = null;
    for (let i = 0; i <= 30; i++) {
      const t = i / 30;
      const x = lerpN(-8.6, 8.6, t);
      const y = 7.6 - 1.5 * (1 - (2 * t - 1) ** 2);
      wim.add(tri, new THREE.Matrix4().makeTranslation(x, y, 0).premultiply(m), FL[i % FL.length]);
      if (i) rod(wim, last, V(x, y, 0).applyMatrix4(m), 0.012, '#e8e8e4', CYL6);
      last = V(x, y, 0).applyMatrix4(m);
    }
    // Steht ein Haus dahinter, läuft die Schnur bis zur Wand; sonst hält ein Mast die Kette
    for (const s of [-1, 1]) {
      const a = V(s * 8.6, 0, 0).applyMatrix4(m);
      let wall = -1;
      for (let o = 0; o < 4 && wall < 0; o += 0.1) {
        const q = V(s * (8.6 + o), 0, 0).applyMatrix4(m);
        if (taken.some((t) => inHouse(t, q.x, q.z))) wall = o;
      }
      if (wall >= 0) {
        if (wall > 0) rod(wim, V(s * 8.6, 7.6, 0).applyMatrix4(m), V(s * (8.7 + wall), 7.6, 0).applyMatrix4(m), 0.012, '#e8e8e4', CYL6);
        continue;
      }
      const foot = Math.min(heightAt(H, a.x, a.z), a.y) - 0.5;
      rod(wim, V(a.x, foot, a.z), V(a.x, a.y + 7.75, a.z), 0.055, '#eceff1', CYL6);
    }
  }
  put(wim, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), false);

  // ---------- Torbögen ----------
  const arch = (d, text, bg, fg) => {
    const b = new Batch();
    const m = onRoad(T, d);
    for (const s of [-1, 1]) {
      b.box(m, s * 6, 0, 0, 1.5, 6.4, 1.5, bg, 0.1);
      b.box(m, s * 6, 0, 0, 2.1, 0.7, 2.1, '#20262e');
      b.box(m, s * 5.2, 0, 0, 0.12, 6.3, 1.54, fg);
    }
    b.box(m, 0, 5.5, 0, 13.6, 2, 1.7, bg);
    b.box(m, 0, 5.38, 0, 13.7, 0.14, 1.8, fg);
    b.box(m, 0, 7.46, 0, 13.7, 0.14, 1.8, fg);
    put(b);
    const tt = textTexture(text, bg, fg);
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(12, 1.86), new THREE.MeshLambertMaterial({ map: tt, emissive: '#ffffff', emissiveMap: tt, emissiveIntensity: 0.18 }));
      p.applyMatrix4(new THREE.Matrix4().makeRotationY(s > 0 ? 0 : Math.PI).setPosition(0, 6.5, s * 0.87).premultiply(m));
      scene.add(p);
    }
  };
  out.kom = T.y.indexOf(Math.max(...T.y)) * T.step;
  out.sprint = start + 940;
  arch(start, 'START · ZIEL', '#ff5a1f', '#ffffff');
  arch(out.kom, 'BERGWERTUNG', '#e02f45', '#ffffff');
  arch(out.sprint, 'SPRINT', '#1fa35b', '#ffffff');

  // ---------- Brücke mit weißen Bögen ----------
  {
    const b = new Batch();
    const d0 = T.bridge[0] * T.step;
    const d1 = T.bridge[1] * T.step;
    for (let d = d0; d < d1; d += 6) {
      const m = along(T, d + 3);
      b.box(m, 0, -1.25, 0, 11.4, 1.12, 6.12, '#d9dee3', 0.25);
      for (const s of [-1, 1]) {
        b.box(m, s * 5.1, -0.13, 0, 1.2, 0.3, 6.12, '#eef1f4');
        b.box(m, s * 5.62, 1.1, 0, 0.09, 0.09, 6.12, '#f6f8fa');
        b.box(m, s * 5.62, 0.62, 0, 0.05, 0.05, 6.12, '#f6f8fa');
        for (const q of [-2, 0, 2]) b.box(m, s * 5.62, 0.1, q, 0.07, 1.05, 0.07, '#f6f8fa');
      }
    }
    const spans = 3;
    const L = (d1 - d0) / spans;
    for (let k = 0; k < spans; k++) {
      const a = d0 + k * L;
      const N = 26;
      const at = (t, s) => {
        const p = sample(T, a + t * L, s * (6.1 - 1.1 * Math.sin(Math.PI * t)));
        return V(p.x, p.y - 0.5 + Math.sin(Math.PI * t) * 25, p.z);
      };
      for (const s of [-1, 1]) {
        for (let i = 0; i < N; i++) {
          const p = at(i / N, s);
          const q = at((i + 1) / N, s);
          rod(b, p, q, 0.42, '#ffffff', BOX);
          if (i > 1 && i < N - 1) {
            const f = sample(T, a + (i / N) * L, s * 5.85);
            rod(b, V(f.x, f.y - 0.3, f.z), p, 0.045, '#eceff2', CYL6);
          }
        }
      }
      for (let i = 8; i <= N - 8; i += 2) rod(b, at(i / N, -1), at(i / N, 1), 0.2, '#ffffff', BOX);
      for (const s of [-1, 1]) {
        const p = sample(T, a, s * 5);
        b.add(CYL, new THREE.Matrix4().makeScale(1.5, 26, 1.5).setPosition(p.x, p.y - 14, p.z), '#cfd5da');
      }
    }
    put(b);
  }

  // ---------- Leitplanken und Kurventafeln am Berg, Kilometertafeln ----------
  {
    const b = new Batch();
    for (let i = 0; i < T.n; i += 2) {
      if (inBridge(T, i)) continue;
      for (const s of [-1, 1]) {
        const j = (i + 1) % T.n;
        const px = T.x[j] - T.tz[j] * s * 17;
        const pz = T.z[j] + T.tx[j] * s * 17;
        const drop = T.y[j] - heightAt(H, px, pz);
        if (drop < 3.6 || (Math.abs(T.x[j] - 10) < 420 && T.z[j] > 930)) continue;
        const m = along(T, j * T.step, s * 4.95);
        b.box(m, 0, 0.5, 0, 0.07, 0.3, T.step * 2 + 0.06, '#c3cad1');
        b.box(m, s * 0.04, 0.61, 0, 0.05, 0.08, T.step * 2 + 0.06, '#9aa3ac');
        if (i % 4 === 0) b.box(m, -s * 0.09, -0.6, 0, 0.1, 1.38, 0.1, '#8d969f');
      }
    }
    // Kurventafeln
    for (let i = 0; i < T.n; i += 6) {
      const k = T.curv[i];
      if (Math.abs(k) < 0.013) continue;
      const s = k > 0 ? -1 : 1;
      const m = onRoad(T, i * T.step, s * 6.1);
      b.box(m, 0, 0, 0, 0.08, 0.95, 0.08, '#59626b');
      b.box(m, 0, 0.9, 0, 0.9, 0.9, 0.05, '#d9202f');
      const t = new THREE.Matrix4().makeRotationZ(Math.PI / 4).setPosition(s * 0.08, 1.35, 0.0);
      b.add(BOX, t.clone().scale(V(0.42, 0.42, 0.08)).premultiply(m), '#ffffff');
      b.add(BOX, new THREE.Matrix4().makeRotationZ(Math.PI / 4).setPosition(-s * 0.1, 1.35, 0).scale(V(0.42, 0.42, 0.1)).premultiply(m), '#d9202f');
    }
    put(b);
    const n = Math.floor(T.length / 1000);
    for (let k = 1; k <= n; k++) {
      const m = onRoad(T, start + k * 1000, 6);
      const q = new Batch();
      q.box(m, 0, 0, 0, 0.1, 1.5, 0.1, '#59626b');
      q.box(m, 0, 1.35, 0, 1.3, 0.75, 0.06, '#1769d8');
      put(q);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.65), new THREE.MeshLambertMaterial({ map: textTexture(`${k} km`, '#1769d8', '#ffffff', 256, 138) }));
      p.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI).setPosition(0, 1.725, -0.04).premultiply(m));
      scene.add(p);
    }
  }

  // ---------- Leuchtturm ----------
  {
    const x = 1378;
    const z = 738;
    const y = heightAt(H, x, z);
    const b = new Batch();
    const m = new THREE.Matrix4().makeTranslation(x, y, z);
    const N = 7;
    for (let i = 0; i < N; i++) {
      const g = new THREE.CylinderGeometry(3.4 - (i + 1) * 0.2, 3.4 - i * 0.2, 3.6, 20);
      b.add(g, new THREE.Matrix4().makeTranslation(0, 1.8 + i * 3.6, 0).premultiply(m), i % 2 ? '#e2333f' : '#ffffff');
    }
    b.add(CYL, new THREE.Matrix4().makeScale(5, 4, 5).setPosition(0, -1.5, 0).premultiply(m), '#d2c8b6');
    b.add(CYL, new THREE.Matrix4().makeScale(3, 0.4, 3).setPosition(0, 25.4, 0).premultiply(m), '#2c3238');
    b.add(CONE, new THREE.Matrix4().makeScale(2.4, 2.2, 2.4).setPosition(0, 29.6, 0).premultiply(m), '#e2333f');
    house(b, new THREE.Matrix4().makeRotationY(-0.6).setPosition(x - 13, y, z + 5), r, 9, 7, 1);
    put(b);
    const lan = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 2.9, 12), glow);
    lan.position.set(x, y + 27.05, z);
    scene.add(lan);
  }

  // ---------- Hafen: Stege, Segelboote, Strand mit Schirmen ----------
  {
    const b = new Batch();
    for (const x of [-60, -5, 50, 95]) {
      const m = new THREE.Matrix4().makeTranslation(x, 0, 1130);
      b.box(m, 0, 1.1, 32, 2.6, 0.25, 92, '#b48b5e');
      for (let k = -8; k < 78; k += 7) for (const s of [-1, 1]) b.box(m, s * 1.2, -5, k, 0.25, 7.2, 0.25, '#7a5b3a');
    }
    for (let i = 0; i < 150; i++) {
      const p = sample(T, start + 420 + i * 9.5 + r() * 4, 26 + r() * 46);
      const h = heightAt(H, p.x, p.z);
      if (h < 1.0 || h > 4.2) continue;
      const m = new THREE.Matrix4().makeRotationY(r() * 6).setPosition(p.x, h, p.z);
      b.add(CYL6, new THREE.Matrix4().makeScale(0.045, 2.5, 0.045).setPosition(0, 1.2, 0).premultiply(m), '#f3efe6');
      const col = FL[Math.floor(r() * FL.length)];
      b.add(new THREE.ConeGeometry(1.6, 0.6, 10), new THREE.Matrix4().makeTranslation(0, 2.5, 0).premultiply(m), col);
      for (const s of [-1, 1]) {
        b.box(m, s * 0.95, 0.28, 0.2, 0.62, 0.08, 1.8, col === '#ffffff' ? '#2a9fd8' : '#ffffff');
        b.box(m, s * 0.95, 0.0, 0.2, 0.5, 0.28, 1.5, '#c9a878');
      }
    }
    put(b);
  }
  const boatGeo = (c) => {
    const b = new Batch();
    const I = new THREE.Matrix4();
    const hull = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
    b.add(hull, new THREE.Matrix4().makeScale(1.35, 1.2, 4.6).setPosition(0, 0.75, 0), '#ffffff', 0.2);
    b.box(I, 0, 0.66, 0, 2.1, 0.14, 7.2, '#c99a63');
    b.box(I, 0, 0.8, -0.8, 1.4, 0.55, 2.4, '#f4f1ea');
    b.add(CYL6, new THREE.Matrix4().makeScale(0.07, 11, 0.07).setPosition(0, 6, 0.8), '#d9d4c8');
    b.add(CYL6, new THREE.Matrix4().makeRotationX(Math.PI / 2).scale(V(0.06, 4.6, 0.06)).setPosition(0, 1.9, -1.4), '#d9d4c8');
    const sail = (pts, col) => {
      const g = new THREE.BufferGeometry();
      const [p, q, s] = pts;
      g.setAttribute('position', new THREE.Float32BufferAttribute([...p, ...q, ...s, ...s, ...q, ...p], 3));
      g.computeVertexNormals();
      b.add(g, I, col);
    };
    sail([[0, 2.1, 0.7], [0, 11.2, 0.7], [0.5, 2.1, -3.6]], '#ffffff');
    sail([[0, 10.2, 0.95], [0, 1.1, 1.1], [0.4, 1.1, 4.4]], c);
    return b.geometry();
  };
  const spots = [[-36, 1190], [-28, 1152], [18, 1200], [26, 1160], [70, 1180], [118, 1200], [-200, 1420], [260, 1450], [560, 1390], [900, 1330], [1240, 1180], [1560, 800], [1640, 420], [1580, -40], [1500, -180], [1420, 60], [1390, -160], [-620, 1330]];
  spots.forEach(([x, z], i) => {
    const m = new THREE.Mesh(boatGeo(FL[i % FL.length]), paint);
    m.position.set(x, 0, z);
    m.rotation.y = i < 6 ? 0.1 : i * 1.7;
    m.castShadow = shadows;
    scene.add(m);
    out.boats.push(m);
  });

  // ---------- Heißluftballone ----------
  [[-420, 700, 330], [260, 820, 210], [820, 480, 290], [-820, -560, 380], [200, -120, 340]].forEach(([x, z, h], i) => {
    const b = new Batch();
    const pts = [];
    for (let k = 0; k <= 14; k++) { const a = (k / 14) * Math.PI * 0.9; pts.push(new THREE.Vector2(Math.max(0.01, Math.sin(a) * 9 * (a > 1.7 ? 1 - (a - 1.7) * 0.28 : 1)), Math.cos(a) * 10.5)); }
    const seg = 24;
    const g = new THREE.LatheGeometry(pts.reverse(), seg);
    b.add(g, new THREE.Matrix4(), '#ffffff');
    const cols = [['#ff5a1f', '#ffd23f'], ['#e8364f', '#ffffff'], ['#1f7fd0', '#ffffff'], ['#35b56a', '#ffe48a'], ['#7a3ff2', '#ffb0e0']][i % 5].map((c) => new THREE.Color(c));
    const nr = pts.length;
    for (let s = 0; s <= seg; s++) for (let k = 0; k < nr; k++) { const c = cols[Math.floor((s % seg) / 2) % 2]; const q = (s * nr + k) * 3; b.c[q] = c.r; b.c[q + 1] = c.g; b.c[q + 2] = c.b; }
    const I = new THREE.Matrix4();
    b.box(I, 0, -15.4, 0, 1.9, 1.5, 1.9, '#8a5a30');
    for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) rod(b, V(a * 0.9, -14, c * 0.9), V(a * 2.4, -9.4, c * 2.4), 0.05, '#4a4038', CYL6);
    const m = new THREE.Mesh(b.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    m.position.set(x, h, z);
    m.userData.y = h;
    scene.add(m);
    out.balloons.push(m);
  });

  // ---------- Lichter der Laternen (nur abends sichtbar) ----------
  const lg = new THREE.InstancedMesh(new THREE.SphereGeometry(0.19, 10, 8), glow, lampPos.length);
  lampPos.forEach((p, i) => lg.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p)));
  lg.frustumCulled = false;
  scene.add(lg);
  {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,214,140,0.9)');
    g.addColorStop(0.25, 'rgba(255,180,90,0.32)');
    g.addColorStop(1, 'rgba(255,160,70,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    const pg = new THREE.BufferGeometry().setFromPoints(lampPos);
    out.halo = new THREE.Points(pg, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(c), size: 3.4, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    out.halo.frustumCulled = false;
    out.halo.visible = false;
    scene.add(out.halo);
  }

  // ---------- Rauch über dem Vulkan ----------
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const rr = rng(5);
  for (let i = 0; i < 46; i++) {
    const a = rr() * 6.283;
    const d = Math.sqrt(rr()) * 34;
    const rad = 12 + rr() * 16;
    const g = x.createRadialGradient(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 0, 64 + Math.cos(a) * d, 64 + Math.sin(a) * d, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.22)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
  }
  const stex = new THREE.CanvasTexture(c);
  out.smoke = [];
  for (let i = 0; i < 16; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: stex, transparent: true, depthWrite: false, color: '#8a8488' }));
    s.userData.k = i / 16;
    scene.add(s);
    out.smoke.push(s);
  }
  out.crater = V(VOLCANO.x, heightAt(H, VOLCANO.x, VOLCANO.z), VOLCANO.z);
  return out;
}

const lerpN = (a, b, t) => a + (b - a) * t;
function rod(b, p, q, r, color, geo) {
  const d = q.clone().sub(p);
  const len = d.length();
  const quat = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.multiplyScalar(1 / len));
  const s = geo === BOX ? V(r * 2, len * 1.02, r * 2) : V(r, len, r);
  b.add(geo, new THREE.Matrix4().compose(p.clone().add(q).multiplyScalar(0.5), quat, s), color);
}
