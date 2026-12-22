// Radfahrer-Figur mit Rennrad für die Inselwelt.
// Der Körper stammt aus dem freien Körpermodell von MakeHuman (CC0), Trikot und Hose werden
// im Shader aufgemalt. Blickrichtung +Z, oben +Y, links +X. Die Beine treten per Gelenkrechnung.

import * as THREE from '../../vendor/three/three.module.min.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const TYPES = { int16: Int16Array, uint16: Uint16Array, int8: Int8Array, uint8: Uint8Array };

// ---------- Maße des Rads ----------
export const WHEEL_R = 0.336;
const CRANK = 0.17;
const BB = V(0, 0.272, 0);
const REAR = V(0, WHEEL_R, -0.408);
const FRONT = V(0, WHEEL_R, 0.585);
const SEAT = V(0, 0.93, -0.215);
const BAR = V(0, 0.945, 0.43);
const PEDAL_X = 0.128;
const HOOD = V(0.205, 0.985, 0.515);

/** Radschuh: dunkle Sohle, farbige Ferse, Drehverschlüsse und Naht, aufgemalt nach der Ruhelage. */
function shoeMaterial(data, kit) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.35 });
  if (!data.shoe.boundingBox) data.shoe.computeBoundingBox();
  const b = data.shoe.boundingBox;
  const uni = { uLo: { value: b.min.clone() }, uHi: { value: b.max.clone() }, uAcc: { value: new THREE.Color(kit.jersey) }, uSo: { value: new THREE.Color(kit.sock) }, uX: { value: data.joints.footL.x } };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = `varying vec3 vRest;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    sh.fragmentShader = `varying vec3 vRest; uniform vec3 uLo, uHi, uAcc, uSo; uniform float uX;
      float sm(float e, float x){ float w = fwidth(x) + 1e-4; return smoothstep(e - w, e + w, x); }
      ${sh.fragmentShader}`
      .replace('#include <color_fragment>', `
        vec3 q = (vRest - uLo) / (uHi - uLo); // z: Ferse bis Spitze
        float hy = vRest.y - uLo.y; // Höhe über der Sohle in Metern
        vec3 c = vec3(0.86, 0.87, 0.89);
        c = mix(c, uAcc, (1.0 - sm(0.25, q.z + hy * 0.9)));
        c = mix(c, vec3(0.55, 0.57, 0.60), sm(0.835, q.z) * (1.0 - sm(0.85, q.z)));
        float top = sm(0.05, hy);
        float dx = abs(vRest.x) - uX;
        for (int i = 0; i < 2; i++) { float d = length(vec2(dx - 0.012, (q.z - (0.50 + 0.17 * float(i))) * (uHi.z - uLo.z)));
          c = mix(c, vec3(0.03), top * (1.0 - sm(0.0115, d))); c = mix(c, vec3(0.75), top * (1.0 - sm(0.006, d))); }
        c = mix(c, uSo, sm(0.088 + 0.02 * (0.35 - q.z), hy) * (1.0 - sm(0.52, q.z)));
        c = mix(c, vec3(0.022, 0.024, 0.03), 1.0 - sm(0.022, hy));
        diffuseColor.rgb = c;`);
  };
  return m;
}

export async function loadBody(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Figur konnte nicht geladen werden (${res.status})`);
  return parseBody(await res.arrayBuffer());
}

export function parseBody(buf) {
  const dv = new DataView(buf);
  const n = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
  const arr = {};
  for (const a of head.arrays) arr[a.n] = new TYPES[a.t](buf, 8 + n + a.o, a.l);
  const geo = (p) => {
    const src = arr[`${p}.pos`];
    const pos = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) pos[i] = src[i] * head.scale;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    // Normalen liegen in Vierergruppen, das spart Umrechnen auf der Grafikkarte.
    const nr = new THREE.InterleavedBuffer(arr[`${p}.nrm`], 4);
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(nr, 3, 0, true));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(arr[`${p}.si`], 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(arr[`${p}.sw`], 4, true));
    g.setAttribute('kit', new THREE.BufferAttribute(arr[`${p}.kit`], 4, true));
    g.setIndex(new THREE.BufferAttribute(arr[`${p}.idx`], 1));
    return g;
  };
  const joints = {};
  for (const [k, v] of Object.entries(head.joints)) joints[k] = V(...v);
  return { bones: head.bones, joints, hand: head.hand, body: geo('body'), shoe: geo('shoe') };
}

// ---------- Geometrie-Helfer ----------
/** Geometrien (mit gleicher Attributliste) zu einer verschmelzen. */
export function merge(list) {
  const pos = [];
  const nrm = [];
  const idx = [];
  let base = 0;
  for (const g of list) {
    const p = g.attributes.position;
    const q = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nrm.push(q.getX(i), q.getY(i), q.getZ(i));
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) idx.push(base + i);
    base += p.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  out.setIndex(idx);
  return out;
}

/** Rohr mit ovalem Querschnitt entlang von Punkten. r = [[breite x, tiefe], ...] je Punkt. */
function loft(points, radii, seg = 10, sub = 1) {
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const N = (points.length - 1) * sub;
  const pos = [];
  const idx = [];
  const tan = V();
  const side = V();
  const up = V();
  const p = V();
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    if (sub === 1) p.copy(points[i]);
    else curve.getPoint(t, p);
    curve.getTangent(Math.min(0.999, Math.max(0.001, t)), tan);
    side.set(1, 0, 0).addScaledVector(tan, -tan.x);
    if (side.lengthSq() < 0.02) side.set(0, 0, 1).addScaledVector(tan, -tan.z);
    side.normalize();
    up.crossVectors(tan, side);
    const f = t * (radii.length - 1);
    const k = Math.min(radii.length - 2, Math.floor(f));
    const u = radii.length > 1 ? f - k : 0;
    const a = radii[Math.max(0, k)];
    const b = radii[Math.max(0, k) + (radii.length > 1 ? 1 : 0)];
    const rx = a[0] + (b[0] - a[0]) * u;
    const ry = a[1] + (b[1] - a[1]) * u;
    for (let j = 0; j < seg; j++) {
      const w = (j / seg) * Math.PI * 2;
      const c = Math.cos(w) * rx;
      const s = Math.sin(w) * ry;
      pos.push(p.x + side.x * c + up.x * s, p.y + side.y * c + up.y * s, p.z + side.z * c + up.z * s);
    }
  }
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < seg; j++) {
      const a = i * seg + j;
      const b = i * seg + ((j + 1) % seg);
      idx.push(a, b, a + seg, b, b + seg, a + seg);
    }
  }
  for (const [ring, flip] of [[0, false], [N, true]]) {
    const o = ring * seg;
    for (let j = 1; j < seg - 1; j++) idx.push(o, flip ? o + j : o + j + 1, flip ? o + j + 1 : o + j);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const cyl = (r, len, x, y, z, seg = 16) => {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
};

// ---------- Rad ----------
let shared = null;
function bikeParts() {
  if (shared) return shared;
  const headTop = V(0, 0.865, 0.365);
  const headBot = V(0, 0.715, 0.42);
  const frame = [
    // Unterrohr, Oberrohr, Sitzrohr, Steuerrohr
    loft([V(0, 0.285, 0.015), V(0, 0.5, 0.215), headBot.clone().add(V(0, 0.015, -0.012))], [[0.036, 0.034], [0.029, 0.037], [0.024, 0.04]], 12, 4),
    loft([V(0, 0.79, -0.172), V(0, 0.825, 0.1), headTop.clone().add(V(0, -0.022, -0.01))], [[0.015, 0.017], [0.019, 0.02], [0.022, 0.026]], 12, 4),
    loft([V(0, 0.29, -0.012), V(0, 0.55, -0.1), V(0, 0.815, -0.18)], [[0.03, 0.03], [0.016, 0.031], [0.015, 0.025]], 12, 4),
    loft([headBot, headTop], [[0.024, 0.036], [0.022, 0.028]], 12, 3),
    cyl(0.032, 0.078, 0, BB.y, BB.z, 20),
  ];
  for (const s of [1, -1]) {
    frame.push(
      loft([V(s * 0.03, 0.272, -0.03), V(s * 0.05, 0.29, -0.2), V(s * 0.064, 0.336, -0.41)], [[0.012, 0.018], [0.009, 0.013], [0.007, 0.01]], 8, 4),
      loft([V(s * 0.013, 0.69, -0.146), V(s * 0.04, 0.6, -0.215), V(s * 0.064, 0.345, -0.405)], [[0.007, 0.012], [0.007, 0.012], [0.006, 0.009]], 8, 4),
      loft([V(s * 0.018, 0.72, 0.42), V(s * 0.047, 0.665, 0.45), V(s * 0.056, 0.52, 0.51), V(s * 0.056, 0.336, 0.588)], [[0.018, 0.03], [0.011, 0.028], [0.009, 0.022], [0.007, 0.012]], 10, 3),
    );
  }
  const black = [
    // Sattelstütze, Sattel, Vorbau, Lenker
    loft([V(0, 0.8, -0.176), V(0, 0.905, -0.212)], [[0.012, 0.021], [0.012, 0.019]], 10, 2),
    loft([headTop.clone().add(V(0, -0.005, 0)), V(0, 0.895, 0.36), V(0, 0.925, 0.385), BAR], [[0.02, 0.022], [0.02, 0.02], [0.018, 0.02], [0.02, 0.016]], 10, 3),
    loft([V(0, 0.92, -0.33), V(0, 0.934, -0.29), V(0, 0.929, -0.2), V(0, 0.927, -0.11), V(0, 0.922, -0.055)], [[0.055, 0.01], [0.074, 0.017], [0.052, 0.018], [0.021, 0.014], [0.015, 0.009]], 14, 3),
    loft([V(-0.2, 0.95, 0.435), V(-0.1, 0.952, 0.432), V(0, 0.952, 0.43), V(0.1, 0.952, 0.432), V(0.2, 0.95, 0.435)], [[0.012, 0.013]], 8, 3),
    // Radcomputer vor dem Lenker
    loft([V(0, 0.968, 0.47), V(0, 0.957, 0.555)], [[0.026, 0.008], [0.026, 0.008]], 8, 1),
  ];
  black[3].dispose();
  black[3] = loft([V(-0.2, 0.95, 0.435), V(0, 0.952, 0.43), V(0.2, 0.95, 0.435)], [[0.012, 0.013], [0.012, 0.013]], 8, 4);
  for (const s of [1, -1]) {
    black.push(
      loft([V(s * 0.19, 0.95, 0.434), V(s * 0.204, 0.952, 0.47), V(s * 0.205, 0.945, 0.505), V(s * 0.207, 0.905, 0.527), V(s * 0.21, 0.855, 0.505), V(s * 0.212, 0.83, 0.455), V(s * 0.213, 0.826, 0.395)], [[0.013, 0.013], [0.013, 0.013]], 8, 3),
      loft([V(s * 0.205, 0.952, 0.49), V(s * 0.204, 0.962, 0.53), V(s * 0.203, 0.985, 0.563), V(s * 0.203, 1.0, 0.57)], [[0.016, 0.018], [0.017, 0.022], [0.015, 0.019], [0.009, 0.01]], 10, 3),
      loft([V(s * 0.206, 0.965, 0.565), V(s * 0.212, 0.91, 0.575), V(s * 0.219, 0.855, 0.552)], [[0.007, 0.007], [0.006, 0.01], [0.007, 0.006]], 6, 3),
    );
  }
  // Schaltwerk
  black.push(loft([V(-0.075, 0.315, -0.42), V(-0.078, 0.26, -0.41), V(-0.075, 0.185, -0.385)], [[0.01, 0.014], [0.008, 0.012], [0.01, 0.02]], 8, 2));
  const metal = [];
  for (let i = 0; i < 9; i++) metal.push(cyl(0.056 - i * 0.0038, 0.0022, -0.02 - i * 0.0042, REAR.y, REAR.z, 22));
  metal.push(loft([V(-0.048, 0.355, 0), V(-0.045, 0.38, -0.4)], [[0.003, 0.004], [0.003, 0.004]], 5, 1));
  metal.push(loft([V(-0.048, 0.19, 0), V(-0.06, 0.18, -0.385)], [[0.003, 0.004], [0.003, 0.004]], 5, 1));
  metal.push(cyl(0.008, 0.15, 0, REAR.y, REAR.z, 8), cyl(0.008, 0.13, 0, FRONT.y, FRONT.z, 8));
  const bottle = [];
  const bottleAt = (from, to) => {
    const d = to.clone().sub(from);
    const at = (t) => from.clone().addScaledVector(d, t);
    return loft([at(0), at(0.03), at(0.7), at(0.8), at(0.9), at(1)], [[0.03, 0.03], [0.036, 0.036], [0.036, 0.036], [0.024, 0.024], [0.024, 0.024], [0.012, 0.012]], 14, 2);
  };
  bottle.push(bottleAt(V(0, 0.42, 0.075), V(0, 0.572, 0.2)), bottleAt(V(0, 0.4, 0.012), V(0, 0.585, -0.05)));

  // Laufrad: Reifen, hohe Felge, Nabe, Speichen, Bremsscheibe
  const lathe = (pts, seg) => {
    const g = new THREE.LatheGeometry(pts.map(([r, x]) => new THREE.Vector2(r, x)), seg);
    g.rotateZ(-Math.PI / 2);
    return g;
  };
  const ringPts = [];
  for (let i = 0; i <= 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    ringPts.push([WHEEL_R - 0.0135 + Math.cos(a) * 0.0135, Math.sin(a) * 0.0135]);
  }
  const tyre = lathe(ringPts, 48);
  const rimPts = [[0.315, -0.011], [0.29, -0.0135], [0.262, -0.008], [0.258, 0], [0.262, 0.008], [0.29, 0.0135], [0.315, 0.011]];
  const rim = lathe(rimPts, 48);
  const hub = merge([cyl(0.02, 0.075, 0, 0, 0, 12), cyl(0.027, 0.006, 0.032, 0, 0, 12), cyl(0.027, 0.006, -0.032, 0, 0, 12)]);
  const spokes = [];
  for (let i = 0; i < 20; i++) {
    const g = new THREE.CylinderGeometry(0.0011, 0.0011, 0.245, 3);
    g.translate(0, 0.138, 0);
    g.rotateZ(i % 2 ? 0.1 : -0.1);
    g.translate(i % 2 ? 0.026 : -0.026, 0, 0);
    g.rotateX((i / 20) * Math.PI * 2);
    spokes.push(g);
  }
  const disc = new THREE.RingGeometry(0.052, 0.078, 28);
  disc.rotateY(Math.PI / 2);
  disc.translate(0.045, 0, 0);
  const discB = disc.clone();
  discB.index.array.reverse();
  for (let i = 0; i < discB.attributes.normal.array.length; i++) discB.attributes.normal.array[i] *= -1;

  // Kurbel
  const crankM = [cyl(0.098, 0.003, -0.046, 0, 0, 40), cyl(0.074, 0.003, -0.039, 0, 0, 32), cyl(0.012, 0.13, 0, 0, 0, 10)];
  const crankB = [];
  for (const s of [1, -1]) {
    crankB.push(
      loft([V(s * 0.06, 0, 0), V(s * 0.068, s * -CRANK * 0.5, 0), V(s * 0.072, s * -CRANK, 0)], [[0.009, 0.018], [0.008, 0.013], [0.009, 0.014]], 8, 3),
    );
  }
  const spider = cyl(0.045, 0.008, -0.05, 0, 0, 5);
  crankB.push(spider);
  const pedal = new THREE.BoxGeometry(0.075, 0.014, 0.075);

  shared = {
    frame: merge(frame), black: merge(black), metal: merge(metal), bottle: merge(bottle),
    tyre, rim, wheelMetal: merge([hub, ...spokes, disc, discB]), hubOnly: null,
    crankM: merge(crankM), crankB: merge(crankB), pedal,
    helmet: helmetGeo(), glasses: glassesGeo(),
  };
  return shared;
}

function helmetGeo() {
  // Kugel, nach hinten gestreckt und unten schräg abgeschnitten
  const g = new THREE.SphereGeometry(1, 36, 20, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    let y = p.getY(i);
    const z = p.getZ(i);
    const back = Math.max(0, -z);
    y = y * (1 - 0.1 * back) - 0.1 * Math.max(0, -z - 0.3) + 0.12 * Math.max(0, z);
    p.setXYZ(i, x * 0.09 * (1 - 0.12 * Math.max(0, z)), y * 0.108, z * (z < 0 ? 0.142 : 0.122));
  }
  g.computeVertexNormals();
  return g;
}
function glassesGeo() {
  // Sportbrille aus einem Stück: Aussparung für die Nase, zu den Schläfen schmaler, mit Bügeln
  const g = new THREE.CylinderGeometry(0.081, 0.076, 0.046, 40, 4, true, -1.22, 2.44);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const a = Math.abs(Math.atan2(p.getX(i), p.getZ(i)));
    const t = p.getY(i) / 0.046 + 0.5; // 0 unten, 1 oben
    const low = -0.023 + 0.017 * Math.exp(-((a / 0.17) ** 2)) + 0.024 * Math.max(0, a - 0.62) ** 1.4 * 1.6;
    const up = 0.019 - 0.012 * Math.max(0, a - 0.8) * 1.6;
    p.setY(i, low + (up - low) * t);
  }
  g.scale(1, 1, 1.18);
  g.computeVertexNormals();
  const arm = [-1, 1].map((s) => new THREE.BoxGeometry(0.003, 0.007, 0.085).translate(s * 0.0765, 0.004, -0.012));
  return merge([g, ...arm]);
}

// ---------- Trikot-Shader ----------
let logoTex = null;
function logo() {
  if (logoTex) return logoTex;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 256, 64);
  x.fillStyle = '#fff';
  x.font = 'italic 900 46px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('TRAINIER', 128, 34);
  logoTex = new THREE.CanvasTexture(c);
  logoTex.anisotropy = 4;
  return logoTex;
}

function kitMaterial(data, kit) {
  const m = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.62, metalness: 0 });
  const J = data.joints;
  const vec = (v) => `vec3(${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)})`;
  const col = (c) => ({ value: new THREE.Color(c) });
  const uni = {
    uA: col(kit.jersey), uB: col(kit.accent), uC: col(kit.dark), uShorts: col(kit.shorts), uSkin: col(kit.skin),
    uHair: col(kit.hair), uSock: col(kit.sock), uGlove: col(kit.glove), uLogo: { value: logo() }, uStyle: { value: kit.style ?? 0 },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uni);
    sh.vertexShader = `attribute vec4 kit;\nvarying vec4 vKit;\nvarying vec3 vRest;\n${sh.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvKit = kit; vRest = position;');
    sh.fragmentShader = `varying vec4 vKit; varying vec3 vRest;
      uniform vec3 uA, uB, uC, uShorts, uSkin, uHair, uSock, uGlove; uniform sampler2D uLogo; uniform float uStyle;
      float edge(float a, float b){ float w = fwidth(b) + 1e-4; return smoothstep(a - w, a + w, b); }
      vec3 kitColor(out float rough) {
        vec3 r = vec3(abs(vRest.x), vRest.yz);
        const vec3 S = ${vec(J.uarmL)}; const vec3 E = ${vec(J.farmL)}; const vec3 H = ${vec(J.handL)};
        const vec3 HP = ${vec(J.thighL)}; const vec3 KN = ${vec(J.shinL)}; const vec3 AN = ${vec(J.footL)};
        rough = 0.62;
        // Trikot mit Farbflächen
        float y = (r.y - ${J.pelvis.y.toFixed(3)}) / ${(J.neck.y - J.pelvis.y).toFixed(3)};
        vec3 c = uA;
        if (uStyle < 0.5) {
          float band = y + r.x * 0.9;
          c = mix(uB, c, edge(0.40, band));
          c = mix(c, uC, edge(0.355, band) * (1.0 - edge(0.40, band)));
          c = mix(c, uC, edge(0.985, y + r.x * 0.35));
        } else if (uStyle < 1.5) {
          c = mix(c, uB, edge(0.55, y) * (1.0 - edge(0.74, y)));
          c = mix(c, uC, edge(0.74, y) * (1.0 - edge(0.77, y)));
        } else if (uStyle < 2.5) {
          c = mix(c, uB, step(0.5, fract(r.x * 11.0)) * edge(0.3, y));
        } else {
          c = mix(uB, c, edge(0.5, y + vRest.x * 1.6));
        }
        // Rückentaschen und Schriftzug
        float backS = smoothstep(0.02, -0.03, vRest.z - 0.02);
        float pk = (edge(0.36, y) - edge(0.372, y)) + (1.0 - edge(0.004, abs(r.x - 0.052))) * (1.0 - edge(0.36, y));
        c *= 1.0 - 0.35 * clamp(pk, 0.0, 1.0) * backS * (1.0 - vKit.x);
        vec2 luv = vec2(0.5 - vRest.x / 0.25, (y - 0.70) / 0.125 + 0.5);
        if (luv.x > 0.0 && luv.x < 1.0 && luv.y > 0.0 && luv.y < 1.0) c = mix(c, vec3(1.0), texture2D(uLogo, luv).a * backS * 0.95);
        // Stoffstruktur
        
        // Hose
        float th = dot(r - HP, KN - HP) / dot(KN - HP, KN - HP);
        float sh = max(vKit.y > 0.5 ? 1.0 : 0.0, 1.0 - edge(0.17 - 0.045 * smoothstep(0.05, -0.08, vRest.z), y));
        vec3 leg = mix(uShorts, uB, edge(0.60, th) * (1.0 - edge(0.665, th)));
        leg = mix(leg, uSkin, edge(0.675, th));
        float sn = dot(r - KN, AN - KN) / dot(AN - KN, AN - KN);
        float sock = edge(0.62, sn) * step(0.9, th);
        leg = mix(leg, uSock, sock);
        leg = mix(leg, uB, sock * (1.0 - edge(0.645, sn)));
        c = mix(c, leg, sh);
        if (sh > 0.5 && th > 0.675 && sock < 0.5) rough = 0.5;
        // Arme
        float ua = dot(r - S, E - S) / dot(E - S, E - S);
        float fa = dot(r - E, H - E) / dot(H - E, H - E);
        float isArm = step(0.5, vKit.x);
        vec3 arm = mix(c, uC, edge(0.70, ua) * (1.0 - edge(0.76, ua)));
        arm = mix(arm, uSkin, max(edge(0.76, ua), step(0.35, fa)));
        arm = mix(arm, uGlove, edge(0.94, fa));
        c = mix(c, arm, isArm);
        if (isArm > 0.5 && ua > 0.76 && fa < 0.94) rough = 0.5;
        // Kopf, Hals, Haare
        float neckY = r.y - ${(J.neck.y - 0.028).toFixed(3)} + vRest.z * 0.28;
        float isHead = edge(0.0, neckY) * step(0.25, vKit.z);
        vec3 hd = mix(uSkin, uHair, edge(0.0, (r.y - ${(J.head.y - 0.03).toFixed(3)}) * 0.6 - (vRest.z - 0.0)) * edge(${(J.head.y - 0.035).toFixed(3)}, r.y));
        c = mix(c, hd, isHead);
        if (isHead > 0.5) rough = dot(abs(c - uSkin), vec3(1.0)) < 0.01 ? 0.5 : 0.7;
        return c;
      }
      float kH(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float kN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(kH(i), kH(i + vec2(1,0)), f.x), mix(kH(i + vec2(0,1)), kH(i + vec2(1,1)), f.x), f.y); }
      float fold(vec2 p){ p += (kN(p * 0.7 + 3.0) - 0.5) * 1.6; float a = 1.0 - abs(kN(p) * 2.0 - 1.0), b = 1.0 - abs(kN(p * 2.1 + 9.0) * 2.0 - 1.0); return a * a * 0.7 + b * b * 0.3; }
      /** Falten im Stoff (Meter): quer über Bauch und Rücken, längs um Ärmel und Hose. */
      float cloth(vec3 r, float skin){ float y = (r.y - ${J.pelvis.y.toFixed(3)}) / ${(J.neck.y - J.pelvis.y).toFixed(3)};
        float t = fold(vec2(r.x * 7.0 + r.z * 5.0, r.y * 21.0 - abs(r.x + 0.02) * 7.0 + r.x * 5.0 + r.z * 6.0)) * mix(0.0042, 0.0012, smoothstep(0.30, 0.80, y));
        float arm = fold(vec2(abs(r.x) * 30.0, r.z * 14.0 + r.y * 9.0)) * 0.0034;
        float leg = fold(vec2(abs(r.x) * 9.0 + r.z * 12.0, r.y * 26.0)) * 0.0016;
        float h = vKit.x > 0.5 ? arm : vKit.y > 0.5 || y < 0.17 ? leg : t;
        float knit = sin(r.y * 1500.0 + r.x * 500.0) * sin(r.x * 1500.0 - r.y * 500.0) * 0.00005;
        float pore = (kN(r.xy * 900.0 + r.z * 500.0) - 0.5) * 0.00007 + (kN(r.xy * 60.0 + r.z * 40.0) - 0.5) * 0.0002;
        return mix(h + knit, pore, skin);
      }
      ${sh.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        float kitR; diffuseColor.rgb = kitColor(kitR);
        float skinM = step(kitR, 0.51); float ch = cloth(vRest, skinM);
        if (skinM > 0.5) { float b1 = kN(vRest.xy * 34.0 + vRest.z * 21.0), b2 = kN(vRest.xy * 420.0 + vRest.z * 260.0);
          diffuseColor.rgb *= mix(vec3(0.94, 0.88, 0.86), vec3(1.03, 1.02, 1.0), b1) * (0.95 + 0.08 * b2); kitR = 0.46; }
        else { diffuseColor.rgb *= 0.86 + ch * 26.0; }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = kitR;')
      .replace('#include <normal_fragment_maps>', `
        { vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition); vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1) * faceDirection;
          vec3 g = sign(det) * ((cloth(vRest + dFdx(vRest), skinM) - ch) * r1 + (cloth(vRest + dFdy(vRest), skinM) - ch) * r2); normal = normalize(abs(det) * normal - g * min(1.0, 3.0 / (1.0 + length(vViewPosition) * 0.18))); }`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        if (skinM > 0.5) { float w = max(0.0, (dot(normal, directLight.direction) + 0.35) / 1.35) - max(0.0, dot(normal, directLight.direction)); reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(0.55, 0.16, 0.09) * max(w, 0.0) * RECIPROCAL_PI; }
        else { float f = pow(1.0 - max(dot(normal, normalize(vViewPosition)), 0.0), 4.0); reflectedLight.indirectDiffuse += diffuseColor.rgb * irradiance * f * 0.18; }`);
  };
  m.customProgramCacheKey = () => `kit-${J.pelvis.y.toFixed(3)}-${J.head.y.toFixed(3)}`;
  return m;
}

function helmetMaterial(kit) {
  const m = new THREE.MeshStandardMaterial({ color: kit.helmet, roughness: 0.32, metalness: 0.05, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTrim = { value: new THREE.Color(kit.accent) };
    sh.vertexShader = `varying vec3 vP;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position;');
    sh.fragmentShader = `varying vec3 vP; uniform vec3 uTrim;\n${sh.fragmentShader}`.replace('#include <color_fragment>', `#include <color_fragment>
      { vec2 q = vec2(abs(vP.x), vP.z);
        // Lüftungsöffnungen: längliche dunkle Schlitze
        float d = 1.0;
        d = min(d, length(vec2(q.x * 7.0, max(0.0, abs(q.y - 0.035) - 0.035) * 6.0)) - 0.05);
        d = min(d, length(vec2((q.x - 0.034 - q.y * 0.06) * 7.0, max(0.0, abs(q.y - 0.02) - 0.045) * 6.0)) - 0.055);
        d = min(d, length(vec2((q.x - 0.062 - q.y * 0.08) * 7.0, max(0.0, abs(q.y - 0.0) - 0.035) * 6.0)) - 0.05);
        d = min(d, length(vec2((q.x - 0.024) * 7.0, max(0.0, abs(q.y + 0.085) - 0.028) * 6.0)) - 0.055);
        d = min(d, length(vec2((q.x - 0.055) * 7.0, max(0.0, abs(q.y + 0.075) - 0.022) * 6.0)) - 0.045);
        float w = fwidth(d) + 1e-4;
        float vent = 1.0 - smoothstep(-w, w, d);
        if (vP.y < 0.028) vent = 0.0;
        float trim = smoothstep(0.012, 0.010, vP.y) ;
        diffuseColor.rgb = mix(diffuseColor.rgb, uTrim, trim);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), vent); }`);
  };
  return m;
}

export const MY_KIT = {
  jersey: '#ff5a1f', accent: '#ffffff', dark: '#12161d', shorts: '#10131a', skin: '#c08a6c', hair: '#2a1c14',
  sock: '#ffffff', glove: '#14171d', helmet: '#f4f6f8', frame: '#ff5a1f', rim: '#101216', bottle: '#f4f6f8', style: 0,
};
const JERSEYS = [
  ['#1769d8', '#ffffff', '#0b2146'], ['#d7263d', '#ffd23f', '#5a0b18'], ['#f4b400', '#1a1a1a', '#1a1a1a'], ['#16a06a', '#eafff5', '#08432c'],
  ['#7a3ff2', '#ff7ad9', '#2a1065'], ['#f7f7f7', '#e8364f', '#1d2430'], ['#0fb5c9', '#0b2b3a', '#0b2b3a'], ['#ff7ab8', '#ffffff', '#7a1f4a'],
  ['#22262e', '#ff5a1f', '#ff5a1f'], ['#9ad21f', '#1c2a10', '#1c2a10'], ['#ffffff', '#1769d8', '#0b2146'], ['#b81f2d', '#f7f7f7', '#2a0a0e'],
];
const SKINS = ['#d59a76', '#c98a66', '#a86a48', '#7a4a30', '#e2ae8c', '#5a3524'];
const HAIR = ['#2a1c14', '#120d0a', '#6b4526', '#a87b45', '#3a2a20'];
export function botKit(n) {
  const r = (k) => { const s = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
  const j = JERSEYS[n % JERSEYS.length];
  const pick = (a, k) => a[Math.floor(r(k) * a.length)];
  return {
    jersey: j[0], accent: j[1], dark: j[2], shorts: r(1) < 0.8 ? '#10131a' : j[2], skin: pick(SKINS, 2), hair: pick(HAIR, 3),
    sock: r(4) < 0.6 ? '#ffffff' : '#14171d', glove: '#14171d', helmet: r(5) < 0.5 ? '#f4f6f8' : j[0],
    frame: r(6) < 0.4 ? '#1b1e24' : r(6) < 0.7 ? '#e9edf2' : j[0], rim: '#101216', bottle: j[1], style: Math.floor(r(7) * 4),
  };
}

// ---------- Gelenke ----------
const X = V(1, 0, 0);
const mA = new THREE.Matrix4();
const mB = new THREE.Matrix4();
const v1 = V();
const v2 = V();
const v3 = V();
/** Drehung, die (Richtung a0, Achse h0) auf (a1, h1) abbildet. */
function basisQuat(out, a0, h0, a1, h1) {
  const build = (m, a, h) => {
    v1.copy(a).normalize();
    v2.copy(h).addScaledVector(v1, -h.dot(v1)).normalize();
    v3.crossVectors(v1, v2);
    return m.makeBasis(v1, v2, v3);
  };
  build(mA, a0, h0);
  build(mB, a1, h1);
  mA.transpose();
  mB.multiply(mA);
  return out.setFromRotationMatrix(mB);
}

export class Cyclist {
  /** data = Ergebnis von loadBody, kit = Farben, low = weniger Details für andere Fahrer. */
  constructor(data, kit = MY_KIT, { shadows = true, low = false } = {}) {
    this.data = data;
    this.root = new THREE.Group();
    this.tilt = new THREE.Group(); // Steigung
    this.lean = new THREE.Group(); // Kurvenlage
    this.root.add(this.tilt);
    this.tilt.add(this.lean);
    this.bike = new THREE.Group();
    this.lean.add(this.bike);
    this.mats = [];
    const P = bikeParts();
    const mat = (o) => { const m = new THREE.MeshStandardMaterial(o); this.mats.push(m); return m; };
    const paint = mat({ color: kit.frame, roughness: 0.28, metalness: 0.15 });
    const carbon = mat({ color: '#15171b', roughness: 0.42, metalness: 0.1 });
    const metal = mat({ color: '#b8bec7', roughness: 0.3, metalness: 0.85 });
    const rubber = mat({ color: '#17181a', roughness: 0.92 });
    const rimM = mat({ color: kit.rim, roughness: 0.3, metalness: 0.15 });
    const add = (g, m, parent = this.bike, cast = shadows) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.castShadow = cast;
      parent.add(mesh);
      return mesh;
    };
    add(P.frame, paint);
    add(P.black, carbon);
    if (!low) add(P.metal, metal, this.bike, false);
    add(P.bottle, mat({ color: kit.bottle, roughness: 0.45 }), this.bike, false);
    // Rücklicht
    this.light = add(new THREE.SphereGeometry(0.014, 8, 6), new THREE.MeshBasicMaterial({ color: '#ff2a1a' }), this.bike, false);
    this.light.position.set(0, 0.86, -0.232);
    this.wheels = [REAR, FRONT].map((c) => {
      const g = new THREE.Group();
      g.position.copy(c);
      add(P.tyre, rubber, g);
      add(P.rim, rimM, g, false);
      const sp = add(P.wheelMetal, metal, g, false);
      this.bike.add(g);
      return { g, sp };
    });
    this.crank = new THREE.Group();
    this.crank.position.copy(BB);
    this.bike.add(this.crank);
    add(P.crankM, metal, this.crank, false);
    add(P.crankB, carbon, this.crank);
    this.pedals = [1, -1].map((s) => {
      const p = add(P.pedal, carbon, this.bike, false);
      p.position.x = s * PEDAL_X;
      return { s, p };
    });

    // Körper
    const kitM = kitMaterial(data, kit);
    this.mats.push(kitM);
    const shoeM = shoeMaterial(data, kit);
    this.mats.push(shoeM);
    this.bones = data.bones.map((n) => { const b = new THREE.Bone(); b.name = n; return b; });
    this.b = Object.fromEntries(this.bones.map((b) => [b.name, b]));
    const inv = data.bones.map((n) => new THREE.Matrix4().makeTranslation(data.joints[n].clone().negate()));
    this.person = new THREE.Group();
    this.lean.add(this.person);
    for (const b of this.bones) this.person.add(b);
    const skel = new THREE.Skeleton(this.bones, inv);
    this.skel = skel;
    for (const [g, m] of [[data.body, kitM], [data.shoe, shoeM]]) {
      const mesh = new THREE.SkinnedMesh(g, m);
      mesh.bind(skel, new THREE.Matrix4());
      mesh.castShadow = shadows;
      mesh.frustumCulled = false;
      this.person.add(mesh);
    }
    // Helm und Brille hängen am Kopf
    const top = data.joints.headTop.y - data.joints.head.y;
    const hm = helmetMaterial(kit);
    this.mats.push(hm);
    const helmet = add(P.helmet, hm, this.b.head);
    helmet.scale.setScalar(top / 0.164);
    helmet.position.set(0, top * 0.6, 0.028);
    helmet.rotation.x = 0.06;
    const gl = add(P.glasses, mat({ color: '#4a4f5a', roughness: 0.07, metalness: 0.92, side: THREE.DoubleSide }), this.b.head, false);
    gl.scale.setScalar(top / 0.164);
    gl.position.set(0, top * 0.285, 0.062);

    this.phase = Math.random() * 6;
    this.spin = 0;
    this.stand = 0;
    this.q = new THREE.Quaternion();
    this.pose(0);
  }

  /** Haltung für den aktuellen Kurbelwinkel berechnen. */
  pose(t) {
    const J = this.data.joints;
    const b = this.b;
    const st = this.stand;
    const ph = this.phase;
    const bob = Math.sin(ph * 2) * 0.004 * (1 + st * 4);
    const rx = (bone, a, roll = 0) => bone.quaternion.setFromEuler(new THREE.Euler(a, 0, roll, 'XYZ'));
    const rel = (child, parent, cb, pb) => { cb.position.copy(J[child]).sub(J[parent]).applyQuaternion(pb.quaternion).add(pb.position); };
    const breath = Math.sin(t * 2.1) * 0.012;
    // Becken: Hüftgelenke über den Sattel legen
    const hipMid = V(Math.sin(ph) * (0.006 + st * 0.03), 0.985 + st * 0.075 + bob, -0.2 + st * 0.19);
    rx(b.pelvis, 0.56 - st * 0.08, Math.sin(ph) * 0.025);
    v1.set(0, J.thighL.y, J.thighL.z).sub(J.pelvis).applyQuaternion(b.pelvis.quaternion);
    b.pelvis.position.copy(hipMid).sub(v1);
    b.spine1.position.copy(b.pelvis.position);
    rx(b.spine1, 0.72 - st * 0.06, Math.sin(ph) * 0.012);
    rel('spine2', 'spine1', b.spine2, b.spine1);
    rx(b.spine2, 0.86 - st * 0.08);
    rel('chest', 'spine2', b.chest, b.spine2);
    rx(b.chest, 0.98 - st * 0.12 + breath, -Math.sin(ph) * 0.014);
    rel('neck', 'chest', b.neck, b.chest);
    rx(b.neck, 0.55);
    rel('head', 'neck', b.head, b.neck);
    rx(b.head, 0.12 + bob * 2);

    for (const s of ['L', 'R']) {
      const sg = s === 'L' ? 1 : -1;
      // ----- Bein -----
      const a = ph + (sg === 1 ? 0 : Math.PI);
      const px = Math.sin(a) * CRANK; // nach vorn
      const py = -Math.cos(a) * CRANK; // Winkel 0 = Pedal unten
      const pedal = V(sg * PEDAL_X, BB.y + py, BB.z + px);
      const foot = b[`foot${s}`];
      const toeDown = 0.22 + 0.2 * Math.sin(a - 2.1) + st * 0.12;
      rx(foot, toeDown);
      const an = J[`foot${s}`];
      v1.set(sg * 0.2 - an.x, 0.0 - an.y - 0.012, 0.125 - an.z).applyQuaternion(foot.quaternion); // Knöchel zur Pedalplatte
      const ankle = pedal.clone().sub(v1);
      ankle.x = sg * (PEDAL_X + 0.012);
      foot.position.copy(ankle);
      const th = b[`thigh${s}`];
      const shn = b[`shin${s}`];
      rel(`thigh${s}`, 'pelvis', th, b.pelvis);
      this.limb(th, shn, ankle, J[`thigh${s}`], J[`shin${s}`], J[`foot${s}`], V(sg * 0.07, 0.25, 1), X);
      // ----- Arm -----
      const cl = b[`clav${s}`];
      rel(`clav${s}`, 'chest', cl, b.chest);
      cl.quaternion.copy(b.chest.quaternion).premultiply(this.q.setFromAxisAngle(V(0, 1, 0), -sg * 0.22));
      const ua = b[`uarm${s}`];
      const fa = b[`farm${s}`];
      const hd = b[`hand${s}`];
      rel(`uarm${s}`, `clav${s}`, ua, cl);
      const inf = this.data.hand[s];
      const dir = V(-sg * 0.1, -0.1, 1);
      const palm = V(-sg * 0.9, -0.55, -0.05);
      basisQuat(hd.quaternion, V(...inf.dir), V(...inf.palm), dir, palm);
      const wrist = V(sg * (HOOD.x + 0.02), HOOD.y + 0.022, HOOD.z - 0.083);
      hd.position.copy(wrist);
      const E = J[`farm${s}`];
      const S = J[`uarm${s}`];
      const H = J[`hand${s}`];
      const hinge = V().crossVectors(V().subVectors(E, S), V().subVectors(H, E)).normalize();
      this.limb(ua, fa, wrist, S, E, H, V(sg * 0.55, -0.6, -0.5), hinge, true);
    }
  }

  /** Zwei Knochen so drehen, dass das Ende am Ziel liegt. pole = Seite, zu der das Gelenk zeigt. */
  limb(b1, b2, target, j0, j1, j2, pole, restHinge, crossHinge = false) {
    const l1 = j0.distanceTo(j1);
    const l2 = j1.distanceTo(j2);
    const p0 = b1.position;
    const d = V().subVectors(target, p0);
    const len = Math.min(l1 + l2 - 0.002, d.length());
    d.normalize();
    const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
    const off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const side = pole.clone().addScaledVector(d, -pole.dot(d)).normalize();
    b2.position.copy(p0).addScaledVector(d, along).addScaledVector(side, off);
    const u = V().subVectors(b2.position, p0);
    const l = V().subVectors(target, b2.position);
    const hinge = crossHinge ? V().crossVectors(u, l).normalize() : V().crossVectors(d, side).multiplyScalar(-1);
    if (!crossHinge && hinge.x < 0) hinge.negate();
    basisQuat(b1.quaternion, V().subVectors(j1, j0), restHinge, u, hinge);
    basisQuat(b2.quaternion, V().subVectors(j2, j1), restHinge, l, hinge);
  }

  /** dt in s, speed m/s, cadence U/min, lean Kurvenlage in Radiant, stand 0..1 = Wiegetritt. */
  update(dt, t, { speed = 0, cadence = 0, grade = 0, lean = 0, stand = 0 } = {}) {
    this.phase = (this.phase + (cadence / 60) * Math.PI * 2 * dt) % (Math.PI * 4);
    this.spin = (this.spin + (speed / WHEEL_R) * dt) % (Math.PI * 2);
    this.stand += (stand - this.stand) * Math.min(1, dt * 1.5);
    for (const { g } of this.wheels) g.rotation.x = this.spin;
    // Winkel 0 = linkes Pedal unten; +Drehung des Winkels bewegt es nach vorn, also rückwärts um X
    this.crank.rotation.x = -this.phase;
    for (const { s, p } of this.pedals) {
      const a = this.phase + (s === 1 ? 0 : Math.PI);
      p.position.set(s * (PEDAL_X - 0.006), BB.y - Math.cos(a) * CRANK, BB.z + Math.sin(a) * CRANK);
      p.rotation.x = 0.2;
    }
    this.pose(t);
    this.tilt.rotation.x = -Math.atan(grade);
    this.lean.rotation.z = lean;
    this.bike.rotation.z = Math.sin(this.phase) * this.stand * 0.09;
    this.light.visible = (t * 1.6) % 1 < 0.55;
  }

  dispose() {
    this.skel.dispose();
    for (const m of this.mats) m.dispose();
    this.light.geometry.dispose();
    this.light.material.dispose();
  }
}
