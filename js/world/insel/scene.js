// Zeichnet die Insel: Himmel, Meer, Gelände, Straße, Bewuchs, Dorf und Fahrer.
// Nutzung: const w = await Island.create(canvas, { quality, look }); w.render(meter, { dt, speed, cadence });

import * as THREE from '../../vendor/three/three.module.min.js';
import * as TR from './track.js';
import { loadBody, Cyclist, MY_KIT, botKit } from './rider.js';
import { parseFlora, Flora } from './flora.js';
import { Grass, NOISE, TINT, HFN, GLOW } from './grass.js';
import { lit, litUniforms, skyProbe, Shade, SKY, SHADE } from './light.js';
import { Post } from './post.js';
import { buildProps } from './props.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const { SIZE, GRID, CELL } = TR;

export const QUALITY = {
  ultra: { ratio: 2, shadows: true, shadowMap: 4096, near: 110, tufts: 90, bots: 11, aniso: 16, msaa: 4, ao: true, layers: 1024, shade: 2048, grass: 3 },
  hoch: { ratio: 1.5, shadows: true, shadowMap: 2048, near: 78, tufts: 70, bots: 11, aniso: 8, msaa: 4, ao: true, layers: 1024, shade: 2048, grass: 2 },
  mittel: { ratio: 1, shadows: true, shadowMap: 1536, near: 56, tufts: 50, bots: 8, aniso: 4, msaa: 4, ao: true, layers: 512, shade: 1024, grass: 1 },
  niedrig: { ratio: 0.8, shadows: false, shadowMap: 0, near: 36, tufts: 30, bots: 5, aniso: 2, msaa: 0, ao: false, layers: 512, shade: 1024, grass: 0 },
};

/**
 * Vier Stimmungen. el = Sonnenhöhe, az = Himmelsrichtung (Grad), photo = Lage der Sonne im Himmelsfoto.
 * Helligkeiten sind im Verhältnis zum Himmel angegeben (mittlerer Himmel = 1), exp ist die Belichtung.
 */
export const LOOKS = {
  tag: { name: 'Sonniger Tag', el: 47.9, az: 128, photo: 214.2, sun: '#fff0dc', sunI: 15.5, sky: [0.94, 1, 1.08], exp: 0.68, sat: 1.18, tint: [1.02, 1, 0.97], fog: 0.00011, cloud: 0.62, ray: 0.12, glow: 3, deep: '#0b3f66', shallow: '#2fb5ac', horizon: '#c4d8ea' },
  abend: { name: 'Goldener Abend', el: 8, az: 112, photo: 239.7, sun: '#ff9a52', sunI: 7.5, sky: [1.02, 1, 0.98], exp: 0.7, sat: 1.2, tint: [1.03, 1, 0.96], fog: 0.00016, cloud: 0.25, ray: 0.3, glow: 5, deep: '#1c3550', shallow: '#4a8f96', horizon: '#e8b090' },
  morgen: { name: 'Milder Morgen', el: 17, az: 62, photo: 217, sun: '#ffd8aa', sunI: 9, sky: [1.02, 1, 0.98], exp: 0.9, sat: 1.1, tint: [1.02, 1, 0.98], fog: 0.00024, cloud: 0.3, ray: 0.26, glow: 4, deep: '#1f4c68', shallow: '#4fa9a6', horizon: '#dfe2dc' },
  nacht: { name: 'Sternennacht', el: 38, az: 140, photo: 0, sun: '#b4c8ff', sunI: 3.4, sky: [1, 1, 1], exp: 0.24, sat: 1.05, tint: [0.94, 0.99, 1.08], fog: 0.00013, cloud: 0.4, ray: 0, glow: 14, deep: '#0a2238', shallow: '#1b5a6e', horizon: '#4a5f8a' },
};
/** Sparstufen: erst die Kamera-Effekte, dann Halme und Auflösung, ganz zuletzt die Schatten. */
const EASE = [
  {}, { ao: false },
  { ao: false, scale: 0.85, near: 0.8 },
  { ao: false, scale: 0.72, near: 0.65, lens: false },
  { ao: false, scale: 0.62, near: 0.55, lens: false, grass: 1 },
  { ao: false, scale: 0.55, near: 0.5, lens: false, grass: 1, shadows: false },
  { ao: false, scale: 0.48, near: 0.4, lens: false, grass: 1, shadows: false },
];
const LAMP = 9; // Stärke der Laternen im selben Maßstab

const tick = () => new Promise((r) => { setTimeout(r, 0); });

export class Island {
  static async create(canvas, opts = {}) {
    const w = new Island(canvas, opts);
    try {
      await w.load(opts);
    } catch (e) {
      w.dispose();
      throw e;
    }
    return w;
  }

  constructor(canvas, { quality = 'hoch', look = 'tag' } = {}) {
    this.q = QUALITY[quality] || QUALITY.hoch;
    this.lookId = LOOKS[look] ? look : 'tag';
    this.canvas = canvas;
    this.disposed = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.info.autoReset = false; // ein Bild besteht aus mehreren Durchgängen
    this.scale = 1;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = this.q.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#ffffff', 0.0002);
    this.camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.25, 9000);
    this.time = 0;
    this.uTime = { value: 0 };
    this.U = litUniforms();
    this.uSun = this.U.uSunD;
    this.tint = V(1, 1, 1);
    this.camPos = null;
    this.camera.position.set(0, 50, 0);
    this.view = 'hinten';
    this.bots = [];
  }

  async load({ base = new URL('./assets/', import.meta.url).href, onProgress = () => {} }) {
    const tl = new THREE.TextureLoader();
    const tex = {};
    const names = ['atlas', 'far', 'far_n', 'bark_oak', 'bark_oak_n', 'bark_pine', 'bark_birke', 'bark_palme', 'felsen', 'felsen_n', 'asphalt', 'asphalt_n', 'putz', 'putz_n', 'pflaster', 'pflaster_n', 'ziegel', 'ziegel_n', 'wellen', `himmel_${this.lookId}`];
    const layers = [0, 1, 2, 3, 4, 5, 6];
    let done = 0;
    const total = names.length + layers.length * 2 + 4 + 5;
    const step = () => onProgress(Math.min(1, ++done / total));
    const get = async (f) => { const r = await fetch(base + f); if (!r.ok) throw new Error(`${f}: ${r.status}`); const b = await r.arrayBuffer(); step(); return b; };
    const body = (f) => loadBody(base + f).then((b) => { step(); return b; });
    this.loadTex = async (n) => {
      const t = await tl.loadAsync(`${base}${n}.webp`);
      t.colorSpace = n === 'wellen' || n.endsWith('_n') || n.startsWith('himmel') || n === 'putz' ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      if (!n.startsWith('atlas') && !n.startsWith('far')) t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (n.startsWith('himmel')) t.wrapT = THREE.ClampToEdgeWrapping;
      else t.anisotropy = n === 'atlas' || n.startsWith('far') ? 2 : this.q.aniso;
      return t;
    };
    const [, cArr, nArr, florBuf, me, bm, bf] = await Promise.all([
      Promise.all(names.map(async (n) => { tex[n] = await this.loadTex(n); step(); })),
      this.loadLayers(layers.map((i) => `${base}g${i}.webp`), true, step), this.loadLayers(layers.map((i) => `${base}g${i}n.webp`), false, step),
      get('flora.bin'), body('rider.bin'), body('bot_m.bin'), body('bot_f.bin'),
    ]);
    this.tex = tex;
    this.lay = { c: cArr, n: nArr };
    this.bodies = { me, bm, bf };
    this.T = TR.buildTrack();
    await tick();
    const { H, D } = TR.buildTerrain(this.T);
    step(); await tick();
    this.H = H; this.D = D;
    this.surf = TR.buildSurface(H, D);
    step(); await tick();
    this.trees = TR.plantTrees(this.T, H, D, this.surf.A);
    this.trees = this.clearArches(this.trees);
    step(); await tick();
    if (this.disposed) return;
    const s = this.scene;
    this.probe = new THREE.LightProbe();
    this.sun = new THREE.DirectionalLight('#fff', 3);
    this.sun.castShadow = this.q.shadows;
    if (this.q.shadows) {
      this.sun.shadow.mapSize.set(this.q.shadowMap, this.q.shadowMap);
      Object.assign(this.sun.shadow.camera, { left: -52, right: 52, top: 52, bottom: -52, near: 1, far: 460 });
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.05;
    }
    s.add(this.probe, this.sun, this.sun.target);
    this.makeSky();
    this.makeTerrain();
    this.makeWater();
    this.makeRoad();
    this.props = buildProps(s, this.T, H, D, { shadows: this.q.shadows, tex });
    step(); await tick();
    const plants = parseFlora(florBuf);
    this.flora = new Flora(s, plants, tex, this.T, H, D, this.surf, this.trees, { shadows: this.q.shadows, near: this.q.near, tufts: this.q.tufts, uTime: this.uTime, a2c: this.q.msaa > 0 });
    const card = { geo: plants.gras.leaf, h: plants.gras.h, size: 3.3, a2c: this.q.msaa > 0 };
    this.grass = new Grass(s, this.uTerr, tex, [
      [{ n: 100, sp: 0.55, r0: 0, r1: 26, ...card }],
      [{ n: 72, sp: 0.36, r0: 0, r1: 12, blades: 9, size: 1.15 }, { n: 116, sp: 0.55, r0: 8, r1: 31, ...card }],
      [{ n: 104, sp: 0.29, r0: 0, r1: 14.5, blades: 9, size: 1.1 }, { n: 164, sp: 0.55, r0: 9, r1: 44, ...card }],
      [{ n: 150, sp: 0.26, r0: 0, r1: 19, blades: 11, size: 1.1 }, { n: 250, sp: 0.52, r0: 13, r1: 64, ...card }],
    ][this.q.grass], this.q.shadows);
    this.me = new Cyclist(me, MY_KIT, { shadows: this.q.shadows });
    s.add(this.me.root);
    this.makeBots();
    this.makeBlobs();
    s.traverse((o) => { for (const m of [o.material].flat()) if (m) lit(m, this.U); });
    this.shade = new Shade(this.renderer, this.tH, this.trees, plants, TR.TREES, this.q.shade);
    this.post = new Post(this.renderer, { samples: this.q.msaa, ao: this.q.ao });
    await this.setLook(this.lookId);
    step();
  }

  /** Vor Start, Sprint und Bergwertung keine Bäume, die den Torbogen verdecken. */
  clearArches(trees) {
    const { T } = this;
    const start = T.step * TR.nearestIndex(T, 10, 1040);
    const spots = [];
    for (const a of [start, start + 940, T.y.indexOf(Math.max(...T.y)) * T.step]) for (let d = a - 70; d <= a + 6; d += 6) spots.push(TR.sample(T, d));
    const out = [];
    for (let o = 0; o < trees.length; o += 7) {
      if (spots.some((p) => Math.hypot(p.x - trees[o], p.z - trees[o + 2]) < 14)) continue;
      for (let k = 0; k < 7; k++) out.push(trees[o + k]);
    }
    return Float32Array.from(out);
  }

  /** Mehrere Bilder als Schichten einer Textur laden (im Alphakanal steht die Helligkeit als Höhe). */
  async loadLayers(urls, color, step) {
    const n = this.q.layers;
    const out = new Uint8Array(n * n * 4 * urls.length);
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const x = c.getContext('2d', { willReadFrequently: true });
    for (const [i, u] of (await Promise.all(urls.map((q) => new THREE.ImageLoader().loadAsync(q)))).entries()) {
      x.drawImage(u, 0, 0, n, n);
      const d = x.getImageData(0, 0, n, n).data;
      if (color) for (let k = 0; k < d.length; k += 4) d[k + 3] = d[k] * 0.3 + d[k + 1] * 0.6 + d[k + 2] * 0.1;
      out.set(d, i * n * n * 4);
      step();
      await tick();
    }
    const t = new THREE.DataArrayTexture(out, n, n, urls.length);
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = this.q.aniso;
    t.needsUpdate = true;
    t.onUpdate = () => { t.image.data = null; }; // liegt jetzt auf der Grafikkarte
    return t;
  }

  // ---------- Himmel ----------
  makeSky() {
    this.uSky = { ...this.U, uNight: { value: 0 }, uSunC: { value: new THREE.Color() }, uDisc: { value: 1 } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uSky, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vD; uniform vec3 uSunC, uSunD; uniform float uNight, uDisc;
        ${SKY} ${NOISE}
        float fb(vec2 p){ return vnoise(p) * 0.5 + vnoise(p * 2.03) * 0.28 + vnoise(p * 4.1) * 0.22 - 0.5; }
        void main(){ vec3 d = normalize(vD);
          // feine Struktur in die Wolken bringen, die das Foto aus der Nähe nicht mehr hat
          vec2 a = vec2(atan(d.x, d.z) * 26.0, d.y * 34.0); vec3 e = normalize(d + vec3(fb(a * 3.0), fb(a * 3.0 + 40.0), fb(a * 3.0 + 80.0)) * 0.0045);
          vec3 c = skyAt(d.y > 0.02 ? e : d, 0.0);
          float s = max(dot(d, uSunD), 0.0);
          if (uNight > 0.5) { vec2 g = vec2(atan(d.x, d.z) * 90.0, asin(max(d.y, 0.0)) * 110.0); vec2 id = floor(g); float h = hash(id);
            c += vec3(0.8, 0.9, 1.0) * 14.0 * step(0.965, h) * smoothstep(0.26, 0.0, length(fract(g) - 0.5)) * (0.2 + 0.8 * pow(fract(h * 91.0), 3.0)) * smoothstep(0.02, 0.25, d.y) * smoothstep(2.5, 3.4, c.b / max(c.r, 0.01));
            float r = acos(min(s, 1.0)); vec2 mq = d.xz * 90.0; c = mix(c, vec3(24.0, 25.0, 27.0) * (0.72 + 0.4 * vnoise(mq) - 0.25 * smoothstep(0.45, 0.7, vnoise(mq * 0.6 + 4.0))), smoothstep(0.0185, 0.0172, r)); c += vec3(0.7, 0.85, 1.2) * exp(-r * 13.0) * 2.6; }
          else c += uSunC * uDisc * (smoothstep(0.99996, 0.99999, s) * 60.0 + pow(s, 900.0) * 6.0);
          gl_FragColor = vec4(c, 1.0); }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), m);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = 1; // nach dem Gelände: verdeckte Pixel werden gar nicht erst berechnet
    this.scene.add(this.sky);
  }

  // ---------- Gelände ----------
  makeTerrain() {
    const mk = (data, fmt, type, filter) => {
      const t = new THREE.DataTexture(data, GRID, GRID, fmt, type);
      t.magFilter = filter;
      t.minFilter = filter;
      t.needsUpdate = true;
      return t;
    };
    this.tH = mk(this.H, THREE.RedFormat, THREE.FloatType, THREE.NearestFilter);
    this.tA = mk(this.surf.A, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.LinearFilter);
    this.tB = mk(this.surf.B, THREE.RGBAFormat, THREE.UnsignedByteType, THREE.LinearFilter);
    this.tD = mk(this.D, THREE.RedFormat, THREE.FloatType, THREE.NearestFilter);
    const u = {
      tH: { value: this.tH }, tA: { value: this.tA }, tB: { value: this.tB }, tD: { value: this.tD }, tC: { value: this.lay.c }, tN: { value: this.lay.n },
      uTime: this.uTime, uGlow: { value: 1 },
    };
    this.uTerr = u;
    this.levels = [];
    const N = 96; // Zellen je Kante
    const full = ringGeometry(N, 0);
    const ring = ringGeometry(N, N / 4 - 2);
    for (let l = 0; l < 6; l++) {
      const cell = CELL * 2 ** l;
      const own = { uCell: { value: cell }, uOff: { value: new THREE.Vector2() }, uIn: { value: l ? (N / 4) * cell : 0 }, uHalf: { value: (N / 2) * cell }, uCam: { value: new THREE.Vector2() } };
      const m = new THREE.MeshLambertMaterial({ color: '#ffffff' });
      m.userData.key = 'boden';
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, u, own);
        sh.vertexShader = `${HFN}\nuniform float uCell, uIn, uHalf; uniform vec2 uOff, uCam; varying vec3 vW;\n${sh.vertexShader}`
          .replace('#include <begin_vertex>', `
            vec2 wp = position.xz * uCell + uOff;
            vec2 dc = abs(wp - uCam);
            float md = max(dc.x, dc.y) / uHalf;
            float mo = clamp((md - 0.74) / 0.16, 0.0, 1.0);
            vec2 od = fract(position.xz * 0.5) * 2.0;
            vec2 wq = wp - od * uCell * mo;
            float h = hAt(wq);
            if (uIn > 0.0) { vec2 e = abs(wp - uOff); float inn = max(e.x, e.y); h -= smoothstep(uIn - 0.01, uIn - 1.5 * uCell, inn) * uCell * 0.6; }
            vec3 transformed = vec3(wq.x, h, wq.y); vW = transformed;`);
        sh.fragmentShader = `uniform sampler2D tA, tB; uniform highp sampler2DArray tC, tN; uniform float uTime, uGlow; varying vec3 vW; vec3 gEm; vec3 gNo;
          ${NOISE}${TINT}
          // Schicht lesen; Ableitungen werden vorher berechnet, damit unnötige Schichten übersprungen werden können
          vec4 LC(float l, vec2 p, vec2 dx, vec2 dy, float s){ return textureGrad(tC, vec3(p * s, l), dx * s, dy * s); }
          vec2 LN(float l, vec2 p, vec2 dx, vec2 dy, float s){ return textureGrad(tN, vec3(p * s, l), dx * s, dy * s).xy * 2.0 - 1.0; }
          ${sh.fragmentShader}`
          .replace('#include <color_fragment>', `
            vec2 mu = (vW.xz + ${(SIZE / 2 + CELL / 2).toFixed(1)}) / ${SIZE.toFixed(1)};
            vec4 A = texture2D(tA, mu), B = texture2D(tB, mu);
            vec3 N0 = vec3(A.r * 2.0 - 1.0, 0.0, A.g * 2.0 - 1.0); N0.y = sqrt(max(0.05, 1.0 - dot(N0.xz, N0.xz)));
            float h = vW.y, dist = length(vW - cameraPosition);
            float n1 = vnoise(vW.xz * 0.045), n2 = vnoise(vW.xz * 0.35), n4 = vnoise(vW.xz * 1.7);
            vec2 px = dFdx(vW.xz), py = dFdy(vW.xz);
            vec2 rx = mat2(0.8, 0.6, -0.6, 0.8) * vW.xz, rpx = mat2(0.8, 0.6, -0.6, 0.8) * px, rpy = mat2(0.8, 0.6, -0.6, 0.8) * py; // gedreht: verdeckt Wiederholungen
            float slope = 1.0 - N0.y;
            float dry; vec3 ti = gTint(vW.xz, B.b, h, dry);
            float fo = smoothstep(0.25, 0.75, A.b + (n2 - 0.5) * 0.35);
            float sa = 1.0 - smoothstep(2.6, 3.9, h + (n2 - 0.5) * 1.1 + (n1 - 0.5) * 1.2);
            // Wiese aus zwei Fotos, in zwei Größen übereinander
            vec3 c = vec3(0.0); vec2 bump = vec2(0.0); float far1 = smoothstep(20.0, 160.0, dist);
            if (sa < 0.99 && fo < 0.99) {
              vec4 a0 = LC(0.0, vW.xz, px, py, 0.34), a1 = LC(1.0, rx, rpx, rpy, 0.27);
              float dk = smoothstep(-0.12, 0.12, dry - 0.42 + (a1.a - a0.a) * 0.5 + (n4 - 0.5) * 0.25);
              c = mix(a0.rgb, a1.rgb, dk);
              vec3 big = mix(LC(0.0, rx, rpx, rpy, 0.041).rgb, LC(1.0, vW.xz, px, py, 0.033).rgb, dk);
              c = mix(c, big, 0.30 + 0.35 * far1);
              c = mix(c, gMean(dk), 0.12 + 0.12 * far1) * ti * (0.76 + 0.48 * n2);
              float tf = vnoise(vW.xz * 1.1) * 0.6 + vnoise(vW.xz * 2.9) * 0.4; c *= mix(0.70 + 0.6 * tf, 1.0, smoothstep(150.0, 500.0, dist)); // Grasbüschel
              vec2 gt = vec2(vnoise(vW.xz * 0.9 + 0.35) - vnoise(vW.xz * 0.9 - 0.35), vnoise(vW.zx * 0.9 + 5.0) - vnoise(vW.zx * 0.9 + 4.3)); bump += gt * 0.5;
              bump += mix(LN(0.0, vW.xz, px, py, 0.34), LN(1.0, rx, rpx, rpy, 0.27), dk) * 0.8 ;
            }
            if (fo > 0.01) {
              vec3 f1 = LC(2.0, rx, rpx, rpy, 0.30).rgb; vec4 f2 = LC(4.0, vW.xz, px, py, 0.16);
              vec3 fc = mix(f1 * 1.15, f2.rgb * vec3(0.55, 0.72, 0.40), smoothstep(0.52, 0.72, n1 * 0.6 + n4 * 0.4)) * (0.75 + 0.5 * n2);
              fc = mix(fc, gMean(dry) * ti * 0.75, 0.30 + 0.45 * far1);
              c = mix(c, fc, fo); bump = mix(bump, LN(2.0, rx, rpx, rpy, 0.30), fo);
            }
            if (sa > 0.01) {
              vec3 s1 = mix(LC(5.0, vW.xz, px, py, 0.22).rgb, LC(5.0, rx, rpx, rpy, 0.031).rgb, 0.4) * (0.86 + 0.24 * n1);
              float wet = 1.0 - smoothstep(0.25, 1.1, h + n1 * 0.3);
              s1 *= mix(vec3(1.0), vec3(0.52, 0.50, 0.48), wet);
              c = mix(c, s1, sa); bump = mix(bump, LN(5.0, vW.xz, px, py, 0.22) * (1.0 - wet * 0.7), sa);
            }
            // Fels: von drei Seiten aufgetragen, in zwei Größen
            float rm = smoothstep(0.17, 0.33, slope + (n1 - 0.5) * 0.10 + (n2 - 0.5) * 0.08 + (n4 - 0.5) * 0.05 + smoothstep(300.0, 430.0, h) * 0.16);
            vec3 nr = vec3(0.0); float rh = 0.5;
            if (rm > 0.01 || B.r > 0.01) {
              vec3 an = abs(N0); an.xz *= 1.25; an = pow(an, vec3(4.0)); an /= an.x + an.y + an.z;
              vec3 dX = dFdx(vW), dY = dFdy(vW); vec4 rk = vec4(0.0); vec3 rb = vec3(0.0);
              for (int q = 0; q < 2; q++) { float sc = q == 0 ? 0.115 : 0.021, ww = q == 0 ? 0.5 : 0.5;
                if (an.x > 0.05) { rk += LC(3.0, vW.zy, dX.zy, dY.zy, sc) * an.x * ww; vec2 b = LN(3.0, vW.zy, dX.zy, dY.zy, sc); rb += vec3(0.0, b.y, b.x) * an.x * ww; }
                if (an.y > 0.05) { rk += LC(3.0, vW.xz, dX.xz, dY.xz, sc) * an.y * ww; vec2 b = LN(3.0, vW.xz, dX.xz, dY.xz, sc); rb += vec3(b.x, 0.0, b.y) * an.y * ww; }
                if (an.z > 0.05) { rk += LC(3.0, vW.xy, dX.xy, dY.xy, sc) * an.z * ww; vec2 b = LN(3.0, vW.xy, dX.xy, dY.xy, sc); rb += vec3(b.x, b.y, 0.0) * an.z * ww; } }
              rh = rk.a;
              float st = vnoise(vec2(h * 0.21 + n1 * 3.0, n1 * 2.0)); // Gesteinsschichten
              vec3 rock = rk.rgb * mix(vec3(0.72, 0.70, 0.68), vec3(1.05, 0.97, 0.86), st) * (0.85 + 0.35 * n1);
              rock = mix(rock, gMean(dry) * ti * 0.9, smoothstep(0.55, 0.85, N0.y + (n4 - 0.5) * 0.5 + (0.45 - rk.a) * 0.6) * 0.75 * step(h, 340.0)); // Moos und Gras auf Absätzen
              rm = smoothstep(0.25, 0.75, rm + (rk.a - 0.45) * 0.8 * rm * (1.0 - rm) * 4.0);
              c = mix(c, rock, rm); nr = rb * 1.5;
              // Vulkan: Asche und Schlacke
              vec3 ash = mix(vec3(0.050, 0.044, 0.043), vec3(0.135, 0.075, 0.056), n1 * 0.7 + 0.3 * n2) * (0.35 + 2.4 * rk.a * rk.a * 1.4);
              c = mix(c, ash, B.r); rm = max(rm, B.r);
            }
            float sn = smoothstep(350.0, 430.0, h + (n1 - 0.5) * 60.0 + (rh - 0.45) * 90.0) * smoothstep(0.50, 0.30, slope);
            c = mix(c, vec3(0.80, 0.84, 0.90) * (0.92 + 0.1 * n2), sn);
            float dv = length(vW.xz - vec2(${TR.VOLCANO.x.toFixed(1)}, ${TR.VOLCANO.z.toFixed(1)}));
            float ang = atan(vW.z - ${TR.VOLCANO.z.toFixed(1)}, vW.x - ${TR.VOLCANO.x.toFixed(1)});
            float cr = abs(vnoise(vec2(ang * 5.0 + vnoise(vW.xz * 0.018) * 1.6, dv * 0.004)) - 0.5) * 2.0;
            float lava = smoothstep(0.055, 0.0, cr + (rh - 0.4) * 0.05) * smoothstep(${(TR.VOLCANO.r * 0.74).toFixed(1)}, 130.0, dv) * smoothstep(0.25, 0.7, vnoise(vec2(ang * 3.0, 4.0)));
            lava = max(lava, smoothstep(50.0, 30.0, dv));
            gEm = mix(vec3(1.0, 0.10, 0.006), vec3(1.0, 0.42, 0.07), clamp(lava * 1.3 - 0.4 + 0.3 * sin(uTime * 0.8 + dv * 0.07), 0.0, 1.0)) * lava * B.r * uGlow;
            c *= mix(0.55, 1.05, B.a);
            // Unter den nahen Halmen ist es dunkler
            c *= 1.0 - 0.35 * (1.0 - smoothstep(14.0, 60.0, dist)) * (1.0 - sa) * (1.0 - rm) * (1.0 - fo) * (1.0 - B.g * 0.5);
            gNo = N0 + (vec3(bump.x, 0.0, bump.y) * (1.0 - rm) + nr * rm) * (1.0 - sn * 0.8) * mix(1.0, 0.45, smoothstep(30.0, 500.0, dist));
            diffuseColor.rgb = c;`)
          .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(normalize(gNo), 0.0)).xyz); vec3 nonPerturbedNormal = normal;')
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEm;');
      };
      const mesh = new THREE.Mesh(l ? ring : full, m);
      mesh.frustumCulled = false;
      mesh.receiveShadow = l === 0 && this.q.shadows;
      this.scene.add(mesh);
      this.levels.push({ mesh, own, cell });
    }
  }

  // ---------- Meer ----------
  makeWater() {
    this.uWat = {
      tA: { value: this.tA }, tW: { value: this.tex.wellen }, uTime: this.uTime, ...this.U, uSunC: { value: new THREE.Color() }, uDeep: { value: new THREE.Color() }, uShal: { value: new THREE.Color() },
      fogDensity: { value: 0.0002 }, uNight: this.uSky.uNight, uAmb: { value: new THREE.Color() },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uWat, transparent: true,
      vertexShader: 'varying vec3 vW; varying float vF; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vF = -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: `varying vec3 vW; varying float vF; uniform sampler2D tA, tW; uniform float uTime, fogDensity, uNight; uniform vec3 uSunC, uDeep, uShal, uAmb;
        ${NOISE}${SKY}${SHADE}
        void main(){
          vec2 mu = (vW.xz + ${(SIZE / 2 + CELL / 2).toFixed(1)}) / ${SIZE.toFixed(1)};
          float dep = (mu.x < 0.0 || mu.y < 0.0 || mu.x > 1.0 || mu.y > 1.0) ? 22.0 : texture2D(tA, mu).a * 22.0;
          vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
          vec2 p = vW.xz; float t = uTime;
          vec3 a0 = texture2D(tW, p * 0.19 + vec2(-t * 0.021, t * 0.026)).rgb, a = texture2D(tW, p * 0.045 + vec2(t * 0.012, t * 0.008)).rgb, b = texture2D(tW, p * 0.0145 - vec2(t * 0.006, -t * 0.004)).rgb, e = texture2D(tW, p * 0.0031 + vec2(t * 0.0012, 0.0)).rgb;
          float near = exp(-dist / 160.0);
          vec2 n2 = (a0.xy - 0.5) * 0.30 * exp(-dist / 45.0) + (a.xy - 0.5) * 0.45 * near + (b.xy - 0.5) * 0.42 * exp(-dist / 900.0) + (e.xy - 0.5) * 0.24;
          vec3 N = normalize(vec3(n2.x, 1.0, n2.y));
          float fr = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0); fr *= mix(1.0, 0.62, smoothstep(100.0, 1800.0, dist)); // Wellen verdecken sich in der Ferne
          vec3 R = reflect(-V, N); R.y = abs(R.y) + 0.04; R = normalize(R);
          float sv = farSun(vec3(vW.x, 0.5, vW.z));
          vec3 sky = skyAt(R, mix(2.5, 4.5, smoothstep(20.0, 600.0, dist)));
          vec3 light = uAmb + uSunC * max(uSunD.y, 0.05) * sv;
          float k = 1.0 - exp(-dep * 0.24);
          vec3 body = mix(uShal * 0.62, uDeep * 0.55, k) * light * 0.318 * (0.86 + 0.4 * (b.z - 0.5));
          body += uShal * uSunC * sv * 0.05 * max(0.0, a.z - 0.45) * (1.0 - k * 0.6);
          vec3 c = mix(body, sky, fr);
          float rs = max(dot(R, uSunD), 0.0); float sharp = mix(900.0, 160.0, smoothstep(10.0, 900.0, dist));
          c += uSunC * sv * (pow(rs, sharp) * sharp * 0.012 + pow(rs, 30.0) * 0.012);
          // Schaum am Ufer: wandernde Linien
          float w = vnoise(p * 0.16) * 1.6 + vnoise(p * 0.9) * 0.5;
          float ln = fract(dep * 0.55 + t * 0.11 + w * 0.32);
          float lace = smoothstep(0.30, 0.75, vnoise(p * 1.7 + t * 0.12) * 0.55 + vnoise(p * 5.3 - t * 0.2) * 0.45 + 0.12);
          float fo = smoothstep(0.78, 0.98, ln) * smoothstep(2.6, 0.25, dep) * lace + smoothstep(0.42 + 0.18 * sin(t * 0.7 + w), 0.02, dep) * (0.45 + 0.55 * lace);
          fo += smoothstep(0.70, 0.78, b.z * 0.6 + a.z * 0.4) * 0.25 * smoothstep(3.0, 9.0, dep) * near;
          c = mix(c, vec3(0.85) * light * 0.318, clamp(fo, 0.0, 1.0) * 0.85);
          float al = clamp(0.22 + dep * 0.30 + fr * 0.7 + fo, 0.0, 1.0) * smoothstep(0.0, 0.10, dep);
          vec3 dir = -V; float hy = cameraPosition.y + dir.y * dist * 0.5; float f = 1.0 - exp(-fogDensity * dist * exp(-max(hy, 0.0) * 0.0021));
          c = mix(c, skyAt(normalize(vec3(dir.x, 0.035, dir.z)), 5.0), f * uSkyC.a);
          gl_FragColor = vec4(c, al);
        }`,
    });
    this.water = new THREE.Mesh(new THREE.PlaneGeometry(17000, 17000, 1, 1).rotateX(-Math.PI / 2), m);
    this.water.renderOrder = 2;
    this.water.frustumCulled = false;
    this.scene.add(this.water);
  }

  // ---------- Straße ----------
  makeRoad() {
    const { T } = this;
    const cols = [-5.9, -4.9, -4, -2, 0, 2, 4, 4.9, 5.9];
    const drop = [-0.75, -0.05, 0, 0.025, 0.035, 0.025, 0, -0.05, -0.75];
    const pos = [];
    const nrm = [];
    const rd = [];
    const idx = [];
    const W = cols.length;
    for (let i = 0; i <= T.n; i++) {
      const k = i % T.n;
      for (let j = 0; j < W; j++) {
        pos.push(T.x[k] - T.tz[k] * cols[j], T.y[k] + drop[j], T.z[k] + T.tx[k] * cols[j]);
        const l = Math.hypot(1, T.grade[k]);
        nrm.push((-T.tx[k] * T.grade[k]) / l, 1 / l, (-T.tz[k] * T.grade[k]) / l);
        rd.push(cols[j], i * T.step);
      }
      if (i < T.n) for (let j = 0; j < W - 1; j++) { const a = i * W + j; idx.push(a, a + 1, a + W, a + 1, a + W + 1, a + W); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('rd', new THREE.Float32BufferAttribute(rd, 2));
    g.setIndex(idx);
    const m = new THREE.MeshStandardMaterial({ color: '#ffffff', side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
    m.userData.key = 'strasse';
    const u = { tAs: { value: this.tex.asphalt }, tAsN: { value: this.tex.asphalt_n }, tB: { value: this.tB }, tC: { value: this.lay.c }, tN: { value: this.lay.n }, tPf: { value: this.tex.pflaster }, uMarks: { value: V(0, 0, 0) }, uHard: { value: new THREE.Vector4() }, uMe: { value: V(0, 0, 0) }, uLamp: { value: 0 } };
    this.uRoad = u;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = `attribute vec2 rd; varying vec2 vR; varying vec3 vW;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = rd; vW = position;');
      sh.fragmentShader = `varying vec2 vR; varying vec3 vW; uniform sampler2D tAs, tAsN, tB, tPf; uniform highp sampler2DArray tC, tN; uniform vec3 uMarks; uniform vec4 uHard; uniform vec3 uMe; uniform float uLamp; float rR; vec2 rN;
        ${NOISE}${TINT}
        float band(float x, float c, float hw){ float w = fwidth(x) + 1e-4; return smoothstep(hw + w, hw - w, abs(x - c)); }
        // Risse: Abstand zur Grenze zwischen unregelmäßigen Zellen
        float crack(vec2 p){ vec2 i = floor(p), f = fract(p); float a = 9.0, b = 9.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(float(x), float(y)); vec2 o = g + vec2(hash(i + g), hash(i + g + 31.7)) - f; float d = dot(o, o); if (d < a) { b = a; a = d; } else if (d < b) b = d; }
          return sqrt(b) - sqrt(a); }
        ${sh.fragmentShader}`
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(normalize(vec3(rN.x, 1.0, rN.y)), 0.0)).xyz + normalize(vNormal) - (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); vec3 nonPerturbedNormal = normal;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rR;')
        .replace('#include <color_fragment>', `
          float dist = length(vW - cameraPosition), s = abs(vR.x);
          vec3 a1 = texture2D(tAs, vW.xz * 0.45).rgb, a2 = texture2D(tAs, vW.zx * 0.083 + 0.4).rgb;
          float n = vnoise(vW.xz * 0.22), nf = vnoise(vW.xz * 2.3), nl = vnoise(vec2(vR.x * 1.1, vR.y * 0.06));
          vec3 c = mix(a1, a2, 0.42) * vec3(1.02, 1.0, 0.97) * (0.84 + 0.20 * n + 0.16 * nl);
          rN = (texture2D(tAsN, vW.xz * 0.45).xy * 2.0 - 1.0) * mix(1.6, 0.25, smoothstep(3.0, 60.0, dist)); rR = 0.86;
          // Fahrspuren: von Reifen poliert, etwas dunkler und glatter
          float tr = exp(-pow((s - 0.95) / 0.32, 2.0)) + exp(-pow((s - 2.65) / 0.34, 2.0));
          c *= 1.0 - 0.10 * tr * (0.6 + 0.8 * n); rR -= 0.13 * tr; rN *= 1.0 - 0.4 * tr;
          c *= 1.0 - 0.10 * exp(-pow((s - 1.8) / 0.22, 2.0)) * smoothstep(0.35, 0.8, nl); // Ölspur
          // Flicken mit Teernaht
          vec2 pc = vec2(floor((vR.x + 4.0) / 2.0), floor(vR.y / 9.0)); float ph = hash(pc + 5.0);
          if (ph > 0.90 && s < 3.45) { vec2 pf = vec2(fract((vR.x + 4.0) / 2.0) * 2.0, fract(vR.y / 9.0) * 9.0); vec2 lo = vec2(0.12, 0.6) + vec2(0.4, 2.0) * hash(pc + 9.0), hi = vec2(1.85, 8.2) - vec2(0.3, 3.5) * hash(pc + 13.0);
            float bd = min(min(pf.x - lo.x, hi.x - pf.x), min(pf.y - lo.y, hi.y - pf.y)) + (nf - 0.5) * 0.04; float fw = fwidth(vR.x) + 0.004;
            float ins = smoothstep(-fw, fw, bd); c = mix(c, a1 * vec3(0.60, 0.61, 0.63) * (0.85 + 0.25 * nf), ins * 0.9); float sm2 = smoothstep(0.035 + fw, 0.012, abs(bd)); c = mix(c, vec3(0.03), sm2 * 0.8); }
          // Risse, teils vergossen
          float cm = smoothstep(0.68, 0.80, vnoise(vW.xz * 0.05 + 11.0) * 0.8 + 0.2 * nf) * (1.0 - smoothstep(14.0, 45.0, dist));
          if (cm > 0.01) { vec2 cp = vec2(vR.x * 1.9, vR.y * 1.25) + (vec2(vnoise(vW.xz * 6.0), vnoise(vW.xz * 6.0 + 7.0)) - 0.5) * 0.45 + (vec2(vnoise(vW.xz * 21.0), vnoise(vW.xz * 21.0 + 7.0)) - 0.5) * 0.12; float ck = crack(cp); float w = 0.010 + 0.02 * nf * nf + fwidth(ck) * 0.45; float k = smoothstep(w, w * 0.2, ck) * cm; c *= 1.0 - 0.5 * k; }
          // Längsfuge in der Mitte
          c *= 1.0 - 0.35 * band(vR.x + (vnoise(vec2(vR.y * 0.8, 3.0)) - 0.5) * 0.05, 0.10, 0.008) * (1.0 - smoothstep(15.0, 40.0, dist));
          float wear = smoothstep(0.16, 0.42, a1.g * 1.4 + nf * 0.35 + 0.02) * (0.78 + 0.22 * n);
          float ln = band(s, 3.62, 0.06);
          float dash = band(vR.x, 0.0, 0.06) * step(fract(vR.y / 7.5), 0.42);
          float mk = max(ln, dash) * wear; c = mix(c, vec3(0.62, 0.62, 0.59) * (0.85 + 0.25 * a1.g / 0.15 * 0.5), mk * 0.93); rR = mix(rR, 0.55, mk); rN *= 1.0 - 0.6 * mk;
          // Zielstrich als Schachbrett, Berg- und Sprintwertung als farbige Balken
          float dS = abs(vR.y - uMarks.x);
          if (dS < 1.5 && s < 3.9) { float ch = mod(floor(vR.x / 0.5) + floor((vR.y - uMarks.x) / 0.5), 2.0); c = mix(vec3(0.03), vec3(0.62), ch) * (0.6 + 0.4 * wear); }
          if (abs(vR.y - uMarks.y) < 1.6 && s < 3.9) c = mix(c, abs(vR.y - uMarks.y) < 0.5 ? vec3(0.62) : vec3(0.42, 0.018, 0.035), wear * 0.95);
          if (abs(vR.y - uMarks.z) < 1.6 && s < 3.9) c = mix(c, abs(vR.y - uMarks.z) < 0.5 ? vec3(0.62) : vec3(0.015, 0.23, 0.07), wear * 0.95);
          // Rand: bröckelnder Asphalt, Schotter, dann Wiese
          float hard = max(step(uHard.x, vR.y) * step(vR.y, uHard.y), step(uHard.z, vR.y) * step(vR.y, uHard.w));
          float rag = vnoise(vec2(vR.x * 1.5, vR.y * 1.3)) * 0.55 + nf * 0.3 + vnoise(vW.xz * 9.0) * 0.15;
          float eg = smoothstep(-0.03, 0.03, s - 3.90 - rag * 0.34 * (1.0 - hard) - hard * 0.13);
          if (eg > 0.0) {
            vec3 gv = texture(tC, vec3(vW.xz * 0.55, 6.0)).rgb * (0.7 + 0.5 * nf); vec2 gn = texture(tN, vec3(vW.xz * 0.55, 6.0)).xy * 2.0 - 1.0;
            float dry; vec3 ti = gTint(vW.xz, texture2D(tB, (vW.xz + ${(SIZE / 2 + CELL / 2).toFixed(1)}) / ${SIZE.toFixed(1)}).b, vW.y, dry);
            vec3 gg = mix(texture(tC, vec3(vW.xz * 0.34, 0.0)).rgb, gMean(dry), 0.35) * ti * (0.50 + 0.32 * nf);
            float gi = smoothstep(0.40, 0.62, (s - 4.15) * 0.9 + rag * 0.75); // Gras wächst hinein
            gv = mix(gv, gg, gi); 
            vec3 pv = texture2D(tPf, vW.xz * 0.4).rgb * 0.9;
            c = mix(c * (1.0 - 0.35 * smoothstep(0.22, 0.0, abs(s - 3.95 - rag * 0.3))), mix(gv, pv, hard), eg); rN = mix(rN, gn * 1.2, eg * (1.0 - hard)); rR = mix(rR, 0.96, eg);
          }
          diffuseColor.rgb = c;`)
        .replace('#include <emissivemap_fragment>', `
          if (uLamp > 0.0) {
            // Lichtkegel der Laternen im Dorf und dein Scheinwerfer
            float ld = vR.y - (uHard.x + 12.0), li = floor(ld / 22.0 + 0.5);
            float ls = mod(li, 2.0) > 0.5 ? 1.0 : -1.0;
            float in1 = step(uHard.x, vR.y) * step(vR.y, uHard.y);
            float q1 = length(vec2(ld - li * 22.0, vR.x - ls * 5.9));
            float q2 = length(vec2(22.0 - abs(ld - li * 22.0), vR.x + ls * 5.9));
            float pool = (exp(-q1 * q1 / 26.0) + exp(-q2 * q2 / 26.0)) * in1;
            float ah = vR.y - uMe.x, sw = (vR.x - uMe.y) / (0.7 + max(ah, 0.0) * 0.16);
            float beam = smoothstep(0.8, 4.0, ah) * exp(-ah / 11.0) * exp(-sw * sw * 1.6);
            totalEmissiveRadiance += diffuseColor.rgb * uLamp * ${LAMP.toFixed(1)} * (vec3(1.0, 0.62, 0.26) * pool * 1.5 + vec3(0.95, 0.97, 1.0) * beam * 2.6);
          }`);
    };
    this.road = new THREE.Mesh(g, m);
    this.road.receiveShadow = this.q.shadows;
    this.road.frustumCulled = false;
    this.scene.add(this.road);
  }

  // ---------- andere Fahrer ----------
  makeBots() {
    const names = ['L. Brunner', 'M. Okafor', 'S. Lindqvist', 'A. Moreau', 'J. Tanaka', 'R. Costa', 'E. Novak', 'P. Weber', 'C. Rossi', 'N. Haddad', 'T. Jensen', 'K. Meier'];
    const r = TR.rng(77);
    this.bots.forEach((b) => { this.scene.remove(b.c.root); b.c.dispose(); });
    this.bots = [];
    for (let i = 0; i < this.q.bots; i++) {
      const c = new Cyclist(i % 3 === 2 ? this.bodies.bf : this.bodies.bm, botKit(i), { shadows: this.q.shadows, low: true });
      this.scene.add(c.root);
      const oncoming = i % 5 === 4;
      this.bots.push({ c, name: names[i % names.length], rel: [14, 7, 24, -9, 95, 42, 19, 70, -24, 160, 120][i % 11], side: oncoming ? -1.9 - r() * 0.8 : 0.4 + r() * 2.7, wkg: 1.9 + r() * 1.7, f: 0.93 + r() * 0.14, cad: 78 + r() * 18, oncoming, w: r() * 6 });
    }
  }

  /** Weiche dunkle Flecken unter den Rädern, wenn echte Schatten aus sind. */
  makeBlobs() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, 'rgba(0,0,0,0.62)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    const geo = new THREE.PlaneGeometry(1.1, 2.3).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.blobs = [this.me.root, ...this.bots.map((b) => b.c.root)].map((root) => {
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = 1;
      this.scene.add(m);
      return { m, root };
    });
  }

  moveBlobs() {
    const on = !this.sun.castShadow;
    for (const { m, root } of this.blobs) {
      m.visible = on && root.visible;
      if (!m.visible) continue;
      m.position.copy(root.position);
      m.position.y += 0.03;
      m.rotation.y = root.rotation.y;
    }
  }

  /** Höchstes Tempo (m/s), um die nächsten Kurven noch zu schaffen, wenn man rechtzeitig bremst. */
  curveLimit(d) {
    const { T } = this;
    let best = 25;
    for (let a = 0; a < 110; a += 4) {
      const k = Math.abs(TR.sample(T, d + a).curv);
      if (k > 0.002) best = Math.min(best, Math.sqrt(5.5 / k + 2 * 2.5 * a));
    }
    return best;
  }

  /** Seitliche Lage der Computerfahrer: nebeneinander statt ineinander. */
  spread(dt, side) {
    const lane = this.bots.filter((b) => !b.oncoming);
    for (const b of lane) {
      b.s ??= b.side;
      let want = b.side;
      b.block = null;
      const near = [{ rel: 0, s: side, me: true }, ...lane.filter((o) => o !== b && o.s !== undefined)].filter((o) => Math.abs(o.rel - b.rel) < 8);
      const free = (x) => near.every((o) => Math.abs(o.s - x) >= 0.85);
      if (!free(want)) {
        const c = [0.45, 0.75, 2.45, 2.75, 3.3, 1.6].filter(free).sort((p, q) => Math.abs(p - b.s) - Math.abs(q - b.s));
        if (c.length) [want] = c;
      }
      const stepS = Math.max(-1.3 * dt, Math.min(1.3 * dt, want - b.s));
      // nicht seitlich in jemanden hineinfahren, der gerade daneben ist
      if (near.every((o) => Math.abs(o.rel - b.rel) > 2.3 || Math.abs(o.s - b.s - stepS) >= 0.7 || Math.abs(o.s - b.s - stepS) >= Math.abs(o.s - b.s))) b.s += stepS;
      for (const o of near) if (o.rel > b.rel && o.rel - b.rel < 3.2 && Math.abs(o.s - b.s) < 0.7) b.block = o;
    }
  }

  /** Andere Fahrer bewegen. Sie bleiben in deiner Nähe, wie in einer Gruppe. */
  moveBots(dt, d, v, side) {
    const { T } = this;
    this.spread(dt, side);
    for (const b of this.bots) {
      b.w += dt;
      const goal = v * b.f + 0.5 * Math.sin(b.w * 0.13 + b.f * 40);
      let sp = b.oncoming ? 9.5 : Math.max(0, goal);
      if (b.block) { // Vordermann: dahinter bleiben
        const gap = b.block.rel - b.rel;
        sp = Math.max(0, Math.min(sp, (b.block.me ? v : b.block.speed ?? v) + (gap - 2.4) * 0.8));
      }
      // Von dir eingeholt und kein Platz zum Ausweichen: kurz mitziehen statt durchfahren
      if (!b.oncoming && b.rel > 0 && b.rel < 3 && Math.abs(b.s - side) < 0.7) sp = Math.max(sp, v + (3 - b.rel) * 0.4);
      b.rel += (b.oncoming ? -sp - v : sp - v) * dt;
      if (b.oncoming) { if (b.rel < -60) b.rel = 260 + Math.random() * 260; } else if (b.rel > 190) b.f = 0.93 + Math.random() * 0.05; else if (b.rel < -60) b.f = 1.02 + Math.random() * 0.06;
      const p = TR.sample(T, d + b.rel, b.oncoming ? b.side : b.s);
      const dir = b.oncoming ? -1 : 1;
      const far = Math.abs(b.rel) > 210;
      b.c.root.visible = !far && b.rel > -14;
      b.speed = sp;
      if (!b.c.root.visible) continue;
      b.c.root.position.set(p.x, p.y + 0.03, p.z);
      b.c.root.rotation.y = Math.atan2(p.tx * dir, p.tz * dir);
      const g = p.grade * dir;
      b.c.update(dt, this.time + b.w, { speed: sp, cadence: v > 0.5 || b.oncoming ? b.cad : 0, grade: g, lean: -Math.atan((sp * sp * p.curv) / 9.81) * -0.8 * dir, stand: g > 0.07 && Math.sin(b.w * 0.2) > 0.3 ? 1 : 0 });
    }
  }

  /** Fahrer in der Nähe für die Anzeige, nach Abstand sortiert. */
  nearby() {
    return this.bots.filter((b) => !b.oncoming).map((b) => ({ name: b.name, gap: b.rel, wkg: b.wkg + 0.12 * Math.sin(b.w * 0.6) })).sort((a, b) => b.gap - a.gap);
  }

  /** Stimmung wechseln: Himmel laden, Licht daraus ableiten, Schatten der Insel neu berechnen. */
  async setLook(id) {
    const L = LOOKS[id] || LOOKS.tag;
    const name = `himmel_${LOOKS[id] ? id : 'tag'}`;
    this.lookId = id;
    if (!this.tex[name]) this.tex[name] = await this.loadTex(name);
    if (this.disposed || this.lookId !== id) return;
    this.L = L;
    const sky = this.tex[name];
    const el = (L.el * Math.PI) / 180;
    const az = (L.az * Math.PI) / 180;
    const { U } = this;
    this.uSun.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    const off = (L.photo - L.az) / 360;
    U.uSkyT.value = sky;
    U.uSkyO.value = off;
    U.uSkyC.value.set(...L.sky, 0.97);
    U.uCloud.value = L.cloud;
    U.uShadeT.value = this.shade.bake(this.uSun.value);
    this.sun.color.set(L.sun);
    this.sun.intensity = L.sunI;
    const sunE = this.sun.color.clone().multiplyScalar(L.sunI);
    const { sh, E } = skyProbe(sky.image, off, L.sky, this.uSun.value, sunE.toArray(), [0.13, 0.14, 0.07]);
    this.probe.sh.copy(sh);
    this.uSky.uSunC.value.copy(this.sun.color);
    this.uSky.uNight.value = id === 'nacht' ? 1 : 0;
    this.uSky.uDisc.value = id === 'tag' ? 1 : 0;
    this.scene.fog.color.set(L.horizon);
    this.scene.fog.density = L.fog;
    this.uWat.fogDensity.value = L.fog;
    this.uWat.uSunC.value = sunE;
    this.uWat.uAmb.value.setRGB(...E);
    this.uWat.uDeep.value.set(L.deep);
    this.uWat.uShal.value.set(L.shallow);
    this.uTerr.uGlow.value = L.glow;
    this.tint.set(...L.tint);
    const lum = (E[0] + E[1] + E[2]) / 3 / Math.PI;
    for (const s of this.props.smoke) s.material.color.set('#6f6a6c').multiplyScalar(lum + L.sunI * 0.12);
    const lamps = id === 'nacht' ? 1 : id === 'abend' ? 0.35 : 0;
    this.uRoad.uLamp.value = lamps;
    this.props.windows.emissiveIntensity = lamps * LAMP * 1.6;
    this.props.halo.visible = lamps > 0;
    this.props.halo.material.opacity = 0.35 + 0.65 * lamps;
    this.props.halo.material.color.setScalar(LAMP * 0.6);
    this.props.glow.color.set('#ffe2a8').multiplyScalar(1.5 + lamps * LAMP * 6);
    this.uRoad.uHard.value.set(this.props.startD - 342, this.props.startD + 342, this.T.bridge[0] * this.T.step, this.T.bridge[1] * this.T.step);
    this.uRoad.uMarks.value.set(this.props.startD, this.props.kom, this.props.sprint);
    // Spiegelungen auf Rad, Helm, Fenstern und Asphalt aus demselben Himmel
    const pm = new THREE.PMREMGenerator(this.renderer);
    const es = new THREE.Scene();
    es.add(this.sky.clone());
    const fl = new THREE.Mesh(new THREE.CircleGeometry(50, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    fl.material.color.setRGB(0.10 * (lum + L.sunI * 0.2), 0.11 * (lum + L.sunI * 0.2), 0.07 * (lum + L.sunI * 0.2));
    fl.position.y = -2;
    es.add(fl);
    const rt = pm.fromScene(es, 0.02, 0.1, 100);
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 1;
    fl.geometry.dispose(); fl.material.dispose();
    pm.dispose();
  }

  /**
   * Mit der echten Zeit je Bild (Sekunden) füttern: Läuft es über längere Zeit zu langsam,
   * wird in Stufen gröber gezeichnet. Gibt { fps, level } zurück.
   */
  pace(real) {
    const p = (this.pc ||= { t: 0, n: 0, fps: 0, level: 0, wait: 2 });
    if (real > 2.5) { p.t = 0; p.n = 0; return p; } // Tab war im Hintergrund
    p.t += real; p.n++;
    if (p.t < 2) return p;
    p.fps = p.n / p.t;
    p.t = 0; p.n = 0;
    if (p.wait > 0) { p.wait--; return p; }
    if (p.fps < 28 && p.level < 6) {
      p.level = Math.min(6, p.level + (p.fps < 14 ? 2 : 1)); // sehr zäh: gleich zwei Stufen
      p.wait = 1;
      this.setEase(EASE[p.level]);
    }
    return p;
  }

  /** Sparsamer zeichnen, wenn der Laptop nicht nachkommt. */
  setEase({ scale = 1, shadows = true, near = 1, ao = true, grass = 0, lens = true }) {
    this.scale = scale;
    this.flora.setNear(this.q.near * near);
    if (this.q.shadows) this.sun.castShadow = shadows;
    this.grass.setOn(grass);
    this.post.on = { ao: ao && this.q.ao, rays: lens };
    this.w = 0;
  }

  resize() {
    const c = this.canvas;
    const w = c.clientWidth || c.width;
    const h = c.clientHeight || c.height;
    const pr = Math.min(window.devicePixelRatio || 1, this.q.ratio) * this.scale;
    if (w === this.w && h === this.h && pr === this.pr) return;
    this.w = w; this.h = h; this.pr = pr;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    const db = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.post.setSize(db.x, db.y);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = this.camera.aspect < 1.2 ? 68 : 54;
    this.camera.updateProjectionMatrix();
  }

  render(d, { dt = 0, speed = 0, cadence = 0, side = 1.5, snap = false } = {}) {
    if (this.disposed) return;
    this.resize();
    this.renderer.info.reset();
    this.time += dt;
    this.uTime.value = this.time;
    const { T } = this;
    const p = TR.sample(T, d, side);
    this.now = p;
    this.uRoad.uMe.value.set(((d % T.length) + T.length) % T.length, side, 0);
    const me = this.me.root;
    me.position.set(p.x, p.y + 0.03, p.z);
    me.rotation.y = Math.atan2(p.tx, p.tz);
    const lean = Math.atan((speed * speed * p.curv) / 9.81) * 0.8;
    this.me.update(dt, this.time, { speed, cadence, grade: p.grade, lean, stand: p.grade > 0.065 && cadence > 0 && Math.sin(this.time * 0.16) > 0.55 ? 1 : 0 });
    this.moveBots(dt, d, speed, side);
    this.moveBlobs();
    this.moveCamera(d, side, dt, snap);
    const cam = this.camera.position;

    // Gelände-Ringe mitführen
    for (const { own, cell } of this.levels) {
      const s = cell * 2;
      own.uOff.value.set(Math.round(cam.x / s) * s, Math.round(cam.z / s) * s);
      own.uCam.value.copy(own.uOff.value);
    }
    this.water.position.set(cam.x, 0, cam.z);
    const f = this.camera.getWorldDirection(V());
    this.flora.updateTrees(cam.x, cam.z, f.x, f.z);
    this.grass.update(cam.x, cam.z, f.x, f.z);
    this.U.uClock.value = this.time;
    this.flora.updateGround(((d % T.length) + T.length) % T.length);

    // Sonne mit Schattenbereich vor dem Fahrer
    const cx = p.x + f.x * 32;
    const cz = p.z + f.z * 32;
    const g = 2;
    const tx = Math.round(cx / g) * g;
    const tz = Math.round(cz / g) * g;
    const ty = Math.round(p.y / g) * g;
    this.sun.target.position.set(tx, ty, tz);
    this.U.uShadeC.value.set(tx, tz, this.q.shadows && this.sun.castShadow ? 52 : 0, 0);
    this.sun.position.copy(this.uSun.value).multiplyScalar(230).add(this.sun.target.position);

    // Bewegliches
    const t = this.time;
    this.props.boats.forEach((b, i) => { b.position.y = 0.05 + Math.sin(t * 0.8 + i) * 0.1; b.rotation.z = Math.sin(t * 0.7 + i * 2) * 0.035; b.rotation.x = Math.sin(t * 0.55 + i) * 0.02; });
    this.props.balloons.forEach((b, i) => { b.position.y = b.userData.y + Math.sin(t * 0.12 + i * 2) * 9; b.rotation.y = t * 0.03 + i; });
    for (const s of this.props.smoke) {
      const k = (s.userData.k + t * 0.012) % 1;
      s.position.set(this.props.crater.x + k * 190 + Math.sin(k * 9 + s.userData.k * 20) * 14, this.props.crater.y + 24 + k * 270, this.props.crater.z - k * 60);
      s.scale.setScalar(50 + k * 190);
      s.material.opacity = Math.min(1, k * 8) * (1 - k) * 0.8;
    }
    const { L } = this;
    this.post.render(this.scene, this.camera, { exposure: L.exp, sat: L.sat, tint: this.tint, ray: L.ray, sun: this.uSun.value, time: this.time });
  }

  moveCamera(d, side, dt, snap) {
    const { T, camera } = this;
    const p = this.now;
    const C = {
      hinten: { back: 4.3, up: 1.95, off: 0.0, look: 9, lu: 1.0 },
      weit: { back: 9.5, up: 4.1, off: 0.0, look: 14, lu: 0.6 },
      seite: { back: -0.4, up: 1.15, off: 3.3, look: 0.35, lu: 0.95 },
      vorne: { back: -5.2, up: 1.45, off: -0.9, look: -1, lu: 1.0 },
      drohne: { back: 17, up: 10, off: 0, look: 16, lu: 0 },
    }[this.view];
    let pos;
    let tgt;
    if (this.view === 'seite') {
      const r = V(-p.tz, 0, p.tx);
      pos = V(p.x, p.y + C.up, p.z).addScaledVector(r, -C.off).add(V(p.tx, 0, p.tz).multiplyScalar(-C.back));
      tgt = V(p.x, p.y + C.lu, p.z).add(V(p.tx, 0, p.tz).multiplyScalar(C.look));
    } else {
      const b = TR.sample(T, d - C.back, side * 0.9 + C.off);
      const l = TR.sample(T, d + C.look, side * 0.75);
      pos = V(b.x, Math.max(b.y, p.y - C.back * 0.12) + C.up, b.z);
      tgt = V(l.x, l.y + C.lu, l.z);
    }
    pos.y = Math.max(pos.y, TR.heightAt(this.H, pos.x, pos.z) + 0.8);
    if (!this.camT || snap || this.camT.distanceTo(tgt) > 40) { this.camP = pos; this.camT = tgt; } else {
      const k = 1 - Math.exp(-dt * 9);
      this.camP.lerp(pos, this.view === 'seite' || this.view === 'vorne' ? 1 : 1);
      this.camT.lerp(tgt, k);
    }
    camera.position.copy(this.camP);
    camera.lookAt(this.camT);
  }

  dispose() {
    this.disposed = true;
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.isInstancedMesh) o.dispose();
      for (const m of [o.material].flat()) if (m) { if (m.map) m.map.dispose(); m.dispose(); }
      if (o.skeleton) o.skeleton.dispose();
    });
    for (const t of [...Object.values(this.tex || {}), this.tH, this.tA, this.tB, this.tD, this.lay && this.lay.c, this.lay && this.lay.n]) if (t) t.dispose();
    for (const o of [this.post, this.shade, this.grass]) if (o) o.dispose();
    if (this.envRT) this.envRT.dispose();
    if (this.sun && this.sun.shadow.map) this.sun.shadow.map.dispose();
    this.renderer.dispose();
  }
}

/** Quadratisches Gitter mit N Zellen je Kante; hole = halbe Kantenlänge des Lochs in Zellen. */
function ringGeometry(N, hole) {
  const h = N / 2;
  const pos = [];
  const nrm = [];
  const idx = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) { pos.push(i - h, 0, j - h); nrm.push(0, 1, 0); }
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x = i - h;
      const z = j - h;
      if (hole && x >= -hole && x < hole && z >= -hole && z < hole) continue;
      const a = j * (N + 1) + i;
      idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setIndex(idx);
  return g;
}
