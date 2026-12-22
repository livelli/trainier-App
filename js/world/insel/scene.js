// Zeichnet die Insel: Himmel, Meer, Gelände, Straße, Bewuchs, Dorf und Fahrer.
// Nutzung: const w = await Island.create(canvas, { quality, look }); w.render(meter, { dt, speed, cadence });

import * as THREE from '../../vendor/three/three.module.min.js';
import * as TR from './track.js';
import { loadBody, Cyclist, MY_KIT, botKit } from './rider.js';
import { parseFlora, Flora } from './flora.js';
import { buildProps } from './props.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const { SIZE, GRID, CELL } = TR;

export const QUALITY = {
  hoch: { ratio: 1.5, shadows: true, shadowMap: 2048, near: 80, tufts: 330, bots: 11, aniso: 8, msaa: true },
  mittel: { ratio: 1, shadows: true, shadowMap: 1536, near: 60, tufts: 190, bots: 8, aniso: 4, msaa: true },
  niedrig: { ratio: 0.8, shadows: false, shadowMap: 0, near: 44, tufts: 90, bots: 5, aniso: 2, msaa: false },
};

/** Vier Stimmungen. Winkel in Grad: el = Sonnenhöhe, az = Himmelsrichtung. */
export const LOOKS = {
  tag: {
    name: 'Sonniger Tag', el: 48, az: 128, sun: '#fff1d6', sunI: 3.5, sky: '#bfe0ff', ground: '#8c9a62', hemiI: 1.75,
    top: '#1c62cf', mid: '#5aa6f0', hor: '#c9e6f8', cloudL: '#ffffff', cloudD: '#8ea9c8', fog: '#b4d6ef', fogD: 0.00019, deep: '#0a4f86', shallow: '#2fd0c8', exp: 0.92, glow: 0.4,
  },
  abend: {
    name: 'Goldener Abend', el: 13, az: 112, sun: '#ffb469', sunI: 4.2, sky: '#c7b9d8', ground: '#8f7a52', hemiI: 1.25,
    top: '#2f4f9a', mid: '#a988b0', hor: '#ffc489', cloudL: '#ffd9a8', cloudD: '#8a6a92', fog: '#eab896', fogD: 0.00026, deep: '#1c3f6e', shallow: '#4fa8ac', exp: 0.98, glow: 1.2,
  },
  morgen: {
    name: 'Klarer Morgen', el: 24, az: 62, sun: '#ffe2bd', sunI: 3.1, sky: '#cfe2f7', ground: '#7f9470', hemiI: 1.7,
    top: '#3b7fd0', mid: '#97c4ec', hor: '#fbe6d2', cloudL: '#fff6ee', cloudD: '#a4b3cf', fog: '#d9e3ec', fogD: 0.00036, deep: '#24618c', shallow: '#63c6c4', exp: 0.95, glow: 0.6,
  },
  nacht: {
    name: 'Sternennacht', el: 38, az: 140, sun: '#9dbdff', sunI: 1.25, sky: '#5a78b8', ground: '#2a3446', hemiI: 0.95,
    top: '#050b22', mid: '#10224c', hor: '#30477a', cloudL: '#6f86b5', cloudD: '#1a2747', fog: '#22355f', fogD: 0.00022, deep: '#071c3c', shallow: '#17607a', exp: 1.15, glow: 3,
  },
};

const tick = () => new Promise((r) => { setTimeout(r, 0); });

const NOISE = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }`;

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
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.q.msaa, powerPreference: 'high-performance' });
    this.scale = 1;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = this.q.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#ffffff', 0.0002);
    this.camera = new THREE.PerspectiveCamera(56, 16 / 9, 0.25, 9000);
    this.time = 0;
    this.uTime = { value: 0 };
    this.uSun = { value: V(0, 1, 0) };
    this.camPos = null;
    this.camera.position.set(0, 50, 0);
    this.view = 'hinten';
    this.bots = [];
  }

  async load({ base = new URL('./assets/', import.meta.url).href, onProgress = () => {} }) {
    const tl = new THREE.TextureLoader();
    const tex = {};
    const names = ['atlas', 'bark_oak', 'bark_pine', 'far', 'fels', 'sand', 'gras', 'erde', 'asphalt', 'wellen', 'wolken'];
    let done = 0;
    const total = names.length + 4 + 5;
    const step = () => onProgress(Math.min(1, ++done / total));
    const get = async (f) => { const r = await fetch(base + f); if (!r.ok) throw new Error(`${f}: ${r.status}`); const b = await r.arrayBuffer(); step(); return b; };
    const body = (f) => loadBody(base + f).then((b) => { step(); return b; });
    const [, florBuf, me, bm, bf] = await Promise.all([
      Promise.all(names.map(async (n) => {
        const t = await tl.loadAsync(`${base}${n}.webp`);
        t.colorSpace = n === 'wellen' || n === 'wolken' ? THREE.NoColorSpace : THREE.SRGBColorSpace;
        if (!['atlas', 'far', 'wolken'].includes(n)) t.wrapS = t.wrapT = THREE.RepeatWrapping;
        if (n === 'wolken') { t.wrapS = THREE.RepeatWrapping; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; }
        t.anisotropy = n === 'atlas' ? 2 : this.q.aniso;
        tex[n] = t;
        step();
      })),
      get('flora.bin'), body('rider.bin'), body('bot_m.bin'), body('bot_f.bin'),
    ]);
    this.tex = tex;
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
    this.hemi = new THREE.HemisphereLight('#fff', '#888', 1);
    this.sun = new THREE.DirectionalLight('#fff', 3);
    this.sun.castShadow = this.q.shadows;
    if (this.q.shadows) {
      this.sun.shadow.mapSize.set(this.q.shadowMap, this.q.shadowMap);
      Object.assign(this.sun.shadow.camera, { left: -52, right: 52, top: 52, bottom: -52, near: 1, far: 460 });
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.05;
    }
    s.add(this.hemi, this.sun, this.sun.target);
    this.makeSky();
    this.makeTerrain();
    this.makeWater();
    this.makeRoad();
    this.props = buildProps(s, this.T, H, D, { shadows: this.q.shadows });
    step(); await tick();
    this.flora = new Flora(s, parseFlora(florBuf), tex, this.T, H, D, this.surf, this.trees, { shadows: this.q.shadows, near: this.q.near, tufts: this.q.tufts, uTime: this.uTime });
    this.me = new Cyclist(me, MY_KIT, { shadows: this.q.shadows });
    s.add(this.me.root);
    this.makeBots();
    this.makeBlobs();
    this.setLook(this.lookId);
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

  // ---------- Himmel ----------
  makeSky() {
    this.uSky = {
      uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHor: { value: new THREE.Color() },
      uCL: { value: new THREE.Color() }, uCD: { value: new THREE.Color() }, uSunC: { value: new THREE.Color() }, uSun: this.uSun,
      uClouds: { value: this.tex.wolken }, uTime: this.uTime, uNight: { value: 0 },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uSky, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      vertexShader: 'varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
      fragmentShader: `varying vec3 vD; uniform vec3 uTop, uMid, uHor, uCL, uCD, uSunC, uSun; uniform sampler2D uClouds; uniform float uTime, uNight;
        ${NOISE}
        void main(){ vec3 d = normalize(vD); float y = d.y;
          vec3 c = mix(uHor, uMid, smoothstep(-0.01, 0.20, y)); c = mix(c, uTop, smoothstep(0.12, 0.75, y));
          float s = max(dot(d, uSun), 0.0);
          c += uSunC * (pow(s, 6.0) * 0.10 + pow(s, 48.0) * 0.22) * (1.0 - uNight);
          if (uNight > 0.5 && y > 0.0) { vec2 g = vec2(atan(d.x, d.z) * 90.0, asin(y) * 110.0); vec2 id = floor(g); float h = hash(id);
            float st = step(0.965, h) * smoothstep(0.32, 0.0, length(fract(g) - 0.5)) * (0.4 + 0.6 * fract(h * 91.0)); c += vec3(0.8, 0.9, 1.0) * st * smoothstep(0.0, 0.2, y); }
          c += uSunC * smoothstep(0.99955, 0.9998, s) * (uNight > 0.5 ? 1.4 : 6.0);
          float el = asin(clamp(y, -1.0, 1.0)) / radians(80.0);
          if (el > 0.0) { vec2 uv = vec2(fract(atan(d.x, d.z) / 6.2831853 + 0.0), 0.0); uv.x = atan(d.x, d.z) / 6.2831853 + uTime * 0.00022; uv.y = min(el, 0.995);
            vec4 k = textureGrad(uClouds, uv, vec2(0.0), vec2(0.0));
            vec3 cc = mix(uCD, uCL, smoothstep(0.12, 0.80, k.r)); cc += uSunC * pow(s, 10.0) * 0.35 * (1.0 - uNight);
            c = mix(c, cc, k.a * smoothstep(0.0, 0.05, el) * smoothstep(1.0, 0.86, el) * 0.96); c = mix(c, uHor, (1.0 - smoothstep(0.0, 0.10, el)) * 0.45); }
          gl_FragColor = vec4(c, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), m);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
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
    const u = {
      tH: { value: this.tH }, tA: { value: this.tA }, tB: { value: this.tB },
      tGras: { value: this.tex.gras }, tFels: { value: this.tex.fels }, tSand: { value: this.tex.sand }, tErde: { value: this.tex.erde },
      uTime: this.uTime, uGlow: { value: 1 },
    };
    this.uTerr = u;
    const HFN = `
      uniform sampler2D tH;
      float hTex(ivec2 p){ return texelFetch(tH, clamp(p, ivec2(0), ivec2(${GRID - 1})), 0).r; }
      float hAt(vec2 w){ vec2 g = (w + ${(SIZE / 2).toFixed(1)}) / ${CELL.toFixed(1)}; vec2 b = floor(g), f = g - b; ivec2 i = ivec2(b);
        return mix(mix(hTex(i), hTex(i + ivec2(1,0)), f.x), mix(hTex(i + ivec2(0,1)), hTex(i + ivec2(1,1)), f.x), f.y); }`;
    this.levels = [];
    const N = 96; // Zellen je Kante
    const full = ringGeometry(N, 0);
    const ring = ringGeometry(N, N / 4 - 2);
    for (let l = 0; l < 6; l++) {
      const cell = CELL * 2 ** l;
      const own = { uCell: { value: cell }, uOff: { value: new THREE.Vector2() }, uIn: { value: l ? (N / 4) * cell : 0 }, uHalf: { value: (N / 2) * cell }, uCam: { value: new THREE.Vector2() } };
      const m = new THREE.MeshLambertMaterial({ color: '#ffffff' });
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
        sh.fragmentShader = `uniform sampler2D tA, tB, tGras, tFels, tSand, tErde; uniform float uTime, uGlow; varying vec3 vW; vec3 gEm;
          ${NOISE}
          ${sh.fragmentShader}`
          .replace('#include <color_fragment>', `
            vec2 mu = (vW.xz + ${(SIZE / 2 + CELL / 2).toFixed(1)}) / ${SIZE.toFixed(1)};
            vec4 A = texture2D(tA, mu), B = texture2D(tB, mu);
            vec3 N0 = vec3(A.r * 2.0 - 1.0, 0.0, A.g * 2.0 - 1.0); N0.y = sqrt(max(0.05, 1.0 - dot(N0.xz, N0.xz)));
            float h = vW.y, dist = length(vW - cameraPosition);
            float n1 = vnoise(vW.xz * 0.045), n2 = vnoise(vW.xz * 0.35), n3 = vnoise(vW.xz * 0.011);
            vec3 g1 = texture2D(tGras, vW.xz * 0.21).rgb, g2 = texture2D(tGras, vW.xz * 0.037 + 0.3).rgb;
            float gl = dot(mix(g1, g2, clamp(dist / 90.0, 0.25, 0.8)), vec3(0.4)) / 0.0215; gl = mix(gl, 1.0, 0.45);
            vec3 grass = mix(vec3(0.075, 0.185, 0.026), vec3(0.165, 0.275, 0.040), clamp(B.b * 1.3 - 0.15 + (n1 - 0.5) * 0.7, 0.0, 1.0));
            grass = mix(grass, vec3(0.255, 0.27, 0.075), smoothstep(0.55, 0.95, n3) * 0.55 + smoothstep(200.0, 340.0, h) * 0.5);
            grass *= gl * (0.86 + 0.28 * n2);
            vec3 floorC = texture2D(tErde, vW.xz * 0.16).rgb * vec3(0.95, 1.05, 0.72) + vec3(0.012, 0.03, 0.004);
            vec3 c = mix(grass, mix(floorC, grass * 0.62, 0.55), A.b * 0.85);
            vec3 sandC = texture2D(tSand, vW.xz * 0.09).rgb * (0.94 + 0.1 * n2);
            float wet = 1.0 - smoothstep(0.25, 1.1, h + n1 * 0.3);
            sandC *= mix(1.0, 0.62, wet);
            c = mix(sandC, c, smoothstep(2.6, 3.9, h + (n2 - 0.5) * 1.1 + (n1 - 0.5) * 1.2));
            // Fels: zwei Ansichten übereinander, damit steile Hänge nicht verschmieren
            vec3 an = abs(N0); an = pow(an, vec3(3.0)); an /= an.x + an.y + an.z;
            float rs = 0.075;
            vec3 rk = texture2D(tFels, vW.zy * rs).rgb * an.x + texture2D(tFels, vW.xz * rs).rgb * an.y + texture2D(tFels, vW.xy * rs).rgb * an.z;
            vec3 rk2 = texture2D(tFels, vW.zy * 0.013).rgb * an.x + texture2D(tFels, vW.xz * 0.013).rgb * an.y + texture2D(tFels, vW.xy * 0.013).rgb * an.z;
            vec3 rock = mix(rk, rk2, 0.45) * vec3(1.0, 0.95, 0.87) * (0.9 + 0.35 * (n1 - 0.5));
            float slope = 1.0 - N0.y;
            float rm = smoothstep(0.20, 0.36, slope + (rk2.r - 0.27) * 0.5 + (n2 - 0.5) * 0.10 + smoothstep(300.0, 430.0, h) * 0.16);
            c = mix(c, rock, rm);
            // Schnee
            float sn = smoothstep(350.0, 430.0, h + (n1 - 0.5) * 60.0 + (rk2.r - 0.27) * 120.0) * smoothstep(0.50, 0.30, slope);
            c = mix(c, vec3(0.86, 0.91, 0.98), sn);
            // Vulkan: Asche und Lavaspalten
            vec3 ash = mix(vec3(0.052, 0.045, 0.045), vec3(0.15, 0.085, 0.065), n1 * 0.8 + 0.2 * n2) * (0.55 + 2.1 * rk.r);
            c = mix(c, ash, B.r);
            float dv = length(vW.xz - vec2(${TR.VOLCANO.x.toFixed(1)}, ${TR.VOLCANO.z.toFixed(1)}));
            float ang = atan(vW.z - ${TR.VOLCANO.z.toFixed(1)}, vW.x - ${TR.VOLCANO.x.toFixed(1)});
            float cr = abs(vnoise(vec2(ang * 5.0 + vnoise(vW.xz * 0.018) * 1.6, dv * 0.004)) - 0.5) * 2.0;
            float lava = smoothstep(0.055, 0.0, cr) * smoothstep(${(TR.VOLCANO.r * 0.74).toFixed(1)}, 130.0, dv) * smoothstep(0.25, 0.7, vnoise(vec2(ang * 3.0, 4.0)));
            lava = max(lava, smoothstep(50.0, 30.0, dv));
            gEm = mix(vec3(1.0, 0.13, 0.01), vec3(1.0, 0.55, 0.12), clamp(lava * 1.3 - 0.4 + 0.3 * sin(uTime * 0.8 + dv * 0.07), 0.0, 1.0)) * lava * B.r * (0.9 + 0.35 * uGlow);
            c *= mix(0.62, 1.06, B.a) * mix(1.0, 0.8, A.b * 0.6);
            c = mix(c, c * vec3(1.03, 1.0, 0.9) * 0.94, B.g);
            diffuseColor.rgb = c;`)
          .replace('#include <normal_fragment_begin>', `vec3 wN = N0;
            { float k = exp(-dist / 60.0) * 0.9; wN.xz += (vec2(rk.r, rk.g) - 0.27) * rm * k * 1.4; wN = normalize(wN); }
            vec3 normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz); vec3 nonPerturbedNormal = normal;`)
          .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gEm * 2.2;');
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
      tA: { value: this.tA }, tW: { value: this.tex.wellen }, uTime: this.uTime, uSun: this.uSun, uSunC: this.uSky.uSunC,
      uHor: this.uSky.uHor, uMid: this.uSky.uMid, uDeep: { value: new THREE.Color() }, uShal: { value: new THREE.Color() },
      fogColor: { value: new THREE.Color() }, fogDensity: { value: 0.0002 }, uNight: this.uSky.uNight, uBright: { value: 1 },
    };
    const m = new THREE.ShaderMaterial({
      uniforms: this.uWat, transparent: true,
      vertexShader: 'varying vec3 vW; varying float vF; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vF = -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: `varying vec3 vW; varying float vF; uniform sampler2D tA, tW; uniform float uTime, fogDensity, uNight, uBright; uniform vec3 uSun, uSunC, uHor, uMid, uDeep, uShal, fogColor;
        ${NOISE}
        void main(){
          vec2 mu = (vW.xz + ${(SIZE / 2 + CELL / 2).toFixed(1)}) / ${SIZE.toFixed(1)};
          float dep = (mu.x < 0.0 || mu.y < 0.0 || mu.x > 1.0 || mu.y > 1.0) ? 22.0 : texture2D(tA, mu).a * 22.0;
          vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
          vec2 p = vW.xz; float t = uTime;
          vec3 a = texture2D(tW, p * 0.045 + vec2(t * 0.012, t * 0.008)).rgb, b = texture2D(tW, p * 0.0145 - vec2(t * 0.006, -t * 0.004)).rgb, e = texture2D(tW, p * 0.0031 + vec2(t * 0.0012, 0.0)).rgb;
          float near = exp(-dist / 160.0);
          vec2 n2 = (a.xy - 0.5) * 0.55 * near + (b.xy - 0.5) * 0.55 * exp(-dist / 900.0) + (e.xy - 0.5) * 0.35;
          vec3 N = normalize(vec3(n2.x, 1.0, n2.y));
          float fr = 0.03 + 0.97 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
          vec3 R = reflect(-V, N); R.y = abs(R.y);
          vec3 sky = mix(uHor, uMid, smoothstep(0.0, 0.45, R.y));
          float k = 1.0 - exp(-dep * 0.26);
          vec3 body = mix(uShal, uDeep, k) * (0.86 + 0.35 * (b.z - 0.5) + 0.2 * max(0.0, dot(N, uSun)));
          vec3 c = mix(body * uBright, sky, fr * 0.85);
          float sp = pow(max(dot(R, uSun), 0.0), 260.0) * 5.0 + pow(max(dot(R, uSun), 0.0), 40.0) * 0.16;
          c += uSunC * sp * mix(1.0, 0.35, uNight);
          // Schaum am Ufer: wandernde Linien
          float w = vnoise(p * 0.16) * 1.6 + vnoise(p * 0.9) * 0.5;
          float ln = fract(dep * 0.55 + t * 0.11 + w * 0.32);
          float fo = smoothstep(0.80, 0.97, ln) * smoothstep(2.6, 0.25, dep) + smoothstep(0.42 + 0.18 * sin(t * 0.7 + w), 0.02, dep);
          fo *= smoothstep(0.25, 0.7, vnoise(p * 1.7 + t * 0.12) + 0.28);
          // Schaumkronen weiter draußen
          fo += smoothstep(0.70, 0.78, b.z * 0.6 + a.z * 0.4) * 0.35 * smoothstep(3.0, 9.0, dep) * near;
          c = mix(c, vec3(1.0) * mix(1.0, 0.25, uNight), clamp(fo, 0.0, 1.0) * 0.9);
          float al = clamp(0.30 + dep * 0.34 + fr * 0.6 + fo, 0.0, 1.0) * smoothstep(0.0, 0.10, dep);
          float f = 1.0 - exp(-fogDensity * fogDensity * vF * vF);
          c = mix(c, fogColor, f);
          gl_FragColor = vec4(c, al);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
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
    const cols = [-5.5, -4.55, -4, -2, 0, 2, 4, 4.55, 5.5];
    const drop = [-0.75, -0.06, 0, 0.025, 0.035, 0.025, 0, -0.06, -0.75];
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
    const m = new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide });
    const u = { tAs: { value: this.tex.asphalt }, tEr: { value: this.tex.erde }, uMarks: { value: V(0, 0, 0) }, uHard: { value: new THREE.Vector4() }, uMe: { value: V(0, 0, 0) }, uLamp: { value: 0 } };
    this.uRoad = u;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = `attribute vec2 rd; varying vec2 vR; varying vec3 vW;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvR = rd; vW = position;');
      sh.fragmentShader = `varying vec2 vR; varying vec3 vW; uniform sampler2D tAs, tEr; uniform vec3 uMarks; uniform vec4 uHard; uniform vec3 uMe; uniform float uLamp;
        ${NOISE}
        float band(float x, float c, float hw){ float w = fwidth(x) + 1e-4; return smoothstep(hw + w, hw - w, abs(x - c)); }
        ${sh.fragmentShader}`
        .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
        .replace('#include <color_fragment>', `
          vec3 a1 = texture2D(tAs, vW.xz * 0.42).rgb, a2 = texture2D(tAs, vW.xz * 0.05).rgb;
          float n = vnoise(vW.xz * 0.22), nf = vnoise(vW.xz * 2.3);
          float s = abs(vR.x);
          vec3 c = mix(a1, a2, 0.35) * vec3(0.80, 0.83, 0.90) * (0.90 + 0.22 * n);
          c *= 1.0 + 0.07 * (band(s, 1.15, 0.35) + band(s, 2.75, 0.35)); // Fahrspuren
          c *= 1.0 - 0.28 * smoothstep(0.60, 0.66, vnoise(vec2(vR.x * 0.9, vR.y * 0.02 + 30.0))) * step(s, 3.4) * 0.6; // ausgebesserte Stellen
          float wear = 0.80 + 0.20 * smoothstep(0.25, 0.55, nf);
          float ln = band(s, 3.62, 0.07);
          float dash = band(vR.x, 0.0, 0.065) * step(fract(vR.y / 7.5), 0.42);
          c = mix(c, vec3(0.86, 0.87, 0.86), max(ln, dash) * wear);
          // Zielstrich als Schachbrett, Berg- und Sprintwertung als farbige Balken
          float dS = abs(vR.y - uMarks.x);
          if (dS < 1.5 && s < 3.9) { float ch = mod(floor(vR.x / 0.5) + floor((vR.y - uMarks.x) / 0.5), 2.0); c = mix(vec3(0.03), vec3(0.9), ch) * wear; }
          if (abs(vR.y - uMarks.y) < 1.6 && s < 3.9) c = mix(c, abs(vR.y - uMarks.y) < 0.5 ? vec3(0.9) : vec3(0.75, 0.03, 0.06), wear);
          if (abs(vR.y - uMarks.z) < 1.6 && s < 3.9) c = mix(c, abs(vR.y - uMarks.z) < 0.5 ? vec3(0.9) : vec3(0.02, 0.42, 0.12), wear);
          // Bankett
          vec3 gr = texture2D(tEr, vW.xz * 0.5).rgb * vec3(1.65, 1.6, 1.45) + 0.03;
          float hard = max(step(uHard.x, vR.y) * step(vR.y, uHard.y), step(uHard.z, vR.y) * step(vR.y, uHard.w));
          gr = mix(gr, a1 * vec3(1.55, 1.5, 1.42), hard);
          c = mix(c, gr * (0.85 + 0.3 * nf), smoothstep(3.92, 4.06, s + (nf - 0.5) * 0.14));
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
            totalEmissiveRadiance += diffuseColor.rgb * uLamp * (vec3(1.0, 0.62, 0.26) * pool * 1.5 + vec3(0.95, 0.97, 1.0) * beam * 2.6);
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

  setLook(id) {
    const L = LOOKS[id] || LOOKS.tag;
    this.lookId = id;
    const el = (L.el * Math.PI) / 180;
    const az = (L.az * Math.PI) / 180;
    this.uSun.value.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    this.sun.color.set(L.sun);
    this.sun.intensity = L.sunI;
    this.hemi.color.set(L.sky);
    this.hemi.groundColor.set(L.ground);
    this.hemi.intensity = L.hemiI;
    const k = this.uSky;
    k.uTop.value.set(L.top); k.uMid.value.set(L.mid); k.uHor.value.set(L.hor); k.uCL.value.set(L.cloudL); k.uCD.value.set(L.cloudD); k.uSunC.value.set(L.sun);
    k.uNight.value = id === 'nacht' ? 1 : 0;
    this.scene.fog.color.set(L.fog);
    this.scene.fog.density = L.fogD;
    this.uWat.fogColor.value.set(L.fog);
    this.uWat.fogDensity.value = L.fogD;
    this.uWat.uDeep.value.set(L.deep);
    this.uWat.uShal.value.set(L.shallow);
    this.uTerr.uGlow.value = L.glow;
    this.renderer.toneMappingExposure = L.exp;
    for (const s of this.props.smoke) s.material.color.set(id === 'nacht' ? '#4a3a44' : id === 'abend' ? '#a58a90' : '#8f8a90');
    const lamps = id === 'nacht' ? 1 : id === 'abend' ? 0.35 : 0;
    this.uRoad.uLamp.value = lamps;
    this.props.windows.emissiveIntensity = lamps * 1.5;
    this.props.halo.visible = lamps > 0;
    this.props.halo.material.opacity = 0.35 + 0.65 * lamps;
    this.uRoad.uHard.value.set(this.props.startD - 342, this.props.startD + 342, this.T.bridge[0] * this.T.step, this.T.bridge[1] * this.T.step);
    this.uRoad.uMarks.value.set(this.props.startD, this.props.kom, this.props.sprint);
    // Spiegelung für Rad und Helm aus dem Himmel ableiten
    const pm = new THREE.PMREMGenerator(this.renderer);
    const es = new THREE.Scene();
    const sk = this.sky.clone();
    es.add(sk);
    const fl = new THREE.Mesh(new THREE.CircleGeometry(50, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: id === 'nacht' ? '#1a2030' : '#6d7268' }));
    fl.position.y = -2;
    es.add(fl);
    const rt = pm.fromScene(es, 0.02, 0.1, 100);
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = 0.55;
    fl.geometry.dispose(); fl.material.dispose();
    pm.dispose();
  }

  /**
   * Mit der echten Zeit je Bild (Sekunden) füttern: Läuft es über längere Zeit zu langsam,
   * wird in Stufen gröber gezeichnet. Gibt { fps, level } zurück.
   */
  pace(real) {
    const p = (this.pc ||= { t: 0, n: 0, fps: 0, level: 0, wait: 2 });
    if (real > 0.7) { p.t = 0; p.n = 0; return p; } // Tab war im Hintergrund
    p.t += real; p.n++;
    if (p.t < 2) return p;
    p.fps = p.n / p.t;
    p.t = 0; p.n = 0;
    if (p.wait > 0) { p.wait--; return p; }
    if (p.fps < 27 && p.level < 4) {
      p.level++;
      p.wait = 1;
      this.setEase({ scale: [1, 0.82, 0.68, 0.6, 0.5][p.level], shadows: p.level < 3, near: p.level < 2 ? 1 : 0.7 });
    }
    return p;
  }

  /** Sparsamer zeichnen, wenn der Laptop nicht nachkommt. */
  setEase({ scale = 1, shadows = true, near = 1 }) {
    this.scale = scale;
    this.flora.setNear(this.q.near * near);
    if (this.q.shadows) this.sun.castShadow = shadows;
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
    this.camera.aspect = w / Math.max(1, h);
    this.camera.fov = this.camera.aspect < 1.2 ? 68 : 54;
    this.camera.updateProjectionMatrix();
  }

  render(d, { dt = 0, speed = 0, cadence = 0, side = 1.5, snap = false } = {}) {
    if (this.disposed) return;
    this.resize();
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
    this.flora.updateGround(((d % T.length) + T.length) % T.length);

    // Sonne mit Schattenbereich vor dem Fahrer
    const cx = p.x + f.x * 32;
    const cz = p.z + f.z * 32;
    const g = 2;
    const tx = Math.round(cx / g) * g;
    const tz = Math.round(cz / g) * g;
    const ty = Math.round(p.y / g) * g;
    this.sun.target.position.set(tx, ty, tz);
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
    this.renderer.render(this.scene, this.camera);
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
    for (const t of [...Object.values(this.tex || {}), this.tH, this.tA, this.tB]) if (t) t.dispose();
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
