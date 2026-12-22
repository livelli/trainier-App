// Licht der Insel: fotografierter Himmel, Umgebungslicht daraus, Schatten von Bergen und Wäldern,
// Dunst in der Ferne. Wird in alle Materialien eingebaut, damit alles gleich beleuchtet ist.

import * as THREE from '../../vendor/three/three.module.min.js';
import { GRID, SIZE, CELL } from './track.js';

/** Himmelsfoto auslesen: Farbe in Richtung d, lod = Unschärfe. Werte sind so kodiert, dass helle Wolken nicht ausbrennen. */
export const SKY = `
  uniform sampler2D uSkyT; uniform float uSkyO; uniform vec4 uSkyC;
  vec3 skyAt(vec3 d, float lod){
    float el = degrees(asin(clamp(d.y, -0.02, 1.0)));
    vec3 e = textureLod(uSkyT, vec2(atan(d.x, d.z) / 6.2831853 + uSkyO, (el + 2.0) / 92.0), lod).rgb;
    vec3 x = min(pow(e, vec3(2.2)), vec3(0.96));
    return 3.0 * x / (1.0 - x) * uSkyC.rgb;
  }`;

export const SHADE = `
  uniform sampler2D uShadeT; uniform vec4 uShadeC; uniform vec3 uSunD; uniform float uCloud, uClock;
  float sH(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float sN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(sH(i), sH(i + vec2(1,0)), f.x), mix(sH(i + vec2(0,1)), sH(i + vec2(1,1)), f.x), f.y); }
  // 1 = Sonne, 0 = Schatten. Die Karte speichert, bis zu welcher Höhe ein Ort im Schatten liegt.
  float farSun(vec3 w){
    vec2 s = texture2D(uShadeT, w.xz / ${SIZE.toFixed(1)} + 0.5).rg;
    float a = smoothstep(-2.5, 2.5, w.y - s.x);
    float r = length(w.xz - uShadeC.xy);
    float b = smoothstep(-1.5, 2.5, w.y - s.y);
    b = mix(1.0, b, smoothstep(uShadeC.z * 0.72, uShadeC.z * 0.95, r));
    vec2 q = (w.xz + uSunD.xz / max(uSunD.y, 0.2) * (300.0 - w.y)) * 0.0021 + vec2(uClock * 0.004, uClock * 0.0016);
    float c = smoothstep(0.50, 0.72, sN(q) * 0.65 + sN(q * 2.7 + 9.0) * 0.35);
    return min(a, b) * (1.0 - c * uCloud);
  }`;

const FOGF = `
  { vec3 fd = -vViewPosition; float fl = length(fd); vec3 dir = wDir(fd / fl);
    float hy = cameraPosition.y + dir.y * fl * 0.5;
    float t = 1.0 - exp(-fogDensity * fl * exp(-max(hy, 0.0) * 0.0021));
    vec3 fc = skyAt(normalize(vec3(dir.x, 0.035, dir.z)), 5.0);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fc, t * uSkyC.a); }`;

let DIRECT = THREE.ShaderChunk.lights_fragment_begin;
DIRECT = DIRECT.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= sunVis;');

/** Material an das gemeinsame Licht anschließen. Einmal je Material aufrufen. */
export function lit(m, U) {
  if (m.userData.lit || !(m.isMeshLambertMaterial || m.isMeshStandardMaterial)) return m;
  m.userData.lit = true;
  const old = m.onBeforeCompile;
  const key = `${old.toString().length}|${old.toString()}|${m.userData.key || ''}`;
  m.onBeforeCompile = (sh, r) => {
    old.call(m, sh, r);
    Object.assign(sh.uniforms, U);
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `${SKY}${SHADE}\nvec3 wDir(vec3 v){ return (vec4(v, 0.0) * viewMatrix).xyz; }\nvoid main() {`)
      .replace('#include <lights_fragment_begin>', `vec3 wPos = cameraPosition + wDir(-vViewPosition); float sunVis = farSun(wPos);\n${DIRECT}`)
      // diffuses Umgebungslicht kommt für alle gleich aus der Lichtsonde, die Umgebung nur als Spiegelung
      .replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace('iblIrradiance += getIBLIrradiance( geometryNormal );', ''))
      .replace('#include <fog_fragment>', FOGF);
  };
  m.customProgramCacheKey = () => key;
  return m;
}

export function litUniforms() {
  return {
    uSkyT: { value: null }, uSkyO: { value: 0 }, uSkyC: { value: new THREE.Vector4(1, 1, 1, 1) },
    uShadeT: { value: null }, uShadeC: { value: new THREE.Vector4(0, 0, 52, 0) }, uSunD: { value: new THREE.Vector3(0, 1, 0) }, uCloud: { value: 0 }, uClock: { value: 0 },
  };
}

function triangle() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  return g;
}
export const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Ein Vollbild-Durchgang. */
export class Pass {
  constructor(fragmentShader, uniforms, extra = {}) {
    this.m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
    this.u = uniforms;
    this.geo = triangle();
    this.mesh = new THREE.Mesh(this.geo, this.m);
    this.mesh.frustumCulled = false;
    this.cam = new THREE.Camera();
  }

  run(r, target) {
    r.setRenderTarget(target);
    r.render(this.mesh, this.cam);
  }

  dispose() { this.m.dispose(); this.geo.dispose(); }
}

/**
 * Schattenkarte der ganzen Insel. Für jeden Ort wird die Höhe berechnet, unter der er im Schatten
 * liegt: R nur durch Berge, G auch durch Bäume. Durch Verdoppeln der Schrittweite reichen 10 Durchgänge.
 */
export class Shade {
  constructor(renderer, tH, trees, data, names, size) {
    this.r = renderer;
    this.n = size;
    const mk = () => new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.base = mk(); this.a = mk(); this.b = mk();
    const fill = new Pass(`varying vec2 vUv; uniform sampler2D tH;
      float h(ivec2 p){ return texelFetch(tH, clamp(p, ivec2(0), ivec2(${GRID - 1})), 0).r; }
      void main(){ vec2 g = vUv * ${GRID.toFixed(1)}; vec2 b = floor(g), f = g - b; ivec2 i = ivec2(b);
        float y = mix(mix(h(i), h(i + ivec2(1,0)), f.x), mix(h(i + ivec2(0,1)), h(i + ivec2(1,1)), f.x), f.y); gl_FragColor = vec4(y, y, 0.0, 1.0); }`, { tH: { value: tH } });
    fill.run(renderer, this.base);
    // Kronen als weiche Hügel darüberlegen (jeweils der höchste Wert zählt)
    const N = trees.length / 7;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new Float32Array(N * 4);
    const w = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const o = i * 7;
      const f = data[names[trees[o + 6]]].far;
      a.set([trees[o], trees[o + 2], trees[o + 1], f.h * trees[o + 3] * 0.94], i * 4);
      w[i] = Math.max(f.hw * trees[o + 3] * 0.8, (SIZE / size) * 1.1);
    }
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('iW', new THREE.InstancedBufferAttribute(w, 1));
    g.instanceCount = N;
    const m = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, side: THREE.DoubleSide,
      vertexShader: `attribute vec4 iA; attribute float iW; varying vec2 q; varying vec2 hh; void main(){ q = position.xy; hh = iA.zw; gl_Position = vec4((iA.xy + position.xy * iW) / ${(SIZE / 2).toFixed(1)}, 0.0, 1.0); }`,
      fragmentShader: 'varying vec2 q; varying vec2 hh; void main(){ float r = dot(q, q); if (r > 1.0) discard; gl_FragColor = vec4(-50.0, hh.x + hh.y * (1.0 - 0.55 * r * r), 0.0, 1.0); }',
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    const ac = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.base);
    renderer.render(mesh, new THREE.Camera());
    renderer.autoClear = ac;
    fill.dispose(); g.dispose(); m.dispose();
    this.p0 = new Pass(`varying vec2 vUv; uniform sampler2D t; uniform vec2 uD; uniform float uTan;
      void main(){ float cr = texture2D(t, vUv + uD * 1.5).r - uTan * 1.5; float cg = texture2D(t, vUv + uD * 3.0).g - uTan * 3.0; gl_FragColor = vec4(cr, max(cr, cg), 0.0, 1.0); }`, { t: { value: null }, uD: { value: new THREE.Vector2() }, uTan: { value: 0 } });
    this.p1 = new Pass(`varying vec2 vUv; uniform sampler2D t; uniform vec2 uD; uniform float uTan;
      void main(){ gl_FragColor = vec4(max(texture2D(t, vUv).rg, texture2D(t, vUv + uD).rg - uTan), 0.0, 1.0); }`, { t: { value: null }, uD: { value: new THREE.Vector2() }, uTan: { value: 0 } });
  }

  bake(sun) {
    const l = Math.max(1e-3, Math.hypot(sun.x, sun.z));
    const sx = sun.x / l / this.n;
    const sz = sun.z / l / this.n;
    const tan = (sun.y / l) * (SIZE / this.n);
    this.p0.u.t.value = this.base.texture;
    this.p0.u.uD.value.set(sx, sz);
    this.p0.u.uTan.value = tan;
    this.p0.run(this.r, this.a);
    let [a, b] = [this.a, this.b];
    for (let k = 0; k < 10; k++) {
      const o = 2 ** k;
      this.p1.u.t.value = a.texture;
      this.p1.u.uD.value.set(sx * o, sz * o);
      this.p1.u.uTan.value = tan * o;
      this.p1.run(this.r, b);
      [a, b] = [b, a];
    }
    this.r.setRenderTarget(null);
    return a.texture;
  }

  dispose() { for (const o of [this.base, this.a, this.b, this.p0, this.p1]) o.dispose(); }
}

/** Umgebungslicht aus dem Himmelsfoto als Lichtsonde (Kugelfunktionen) und mittlere Himmelshelligkeit. */
export function skyProbe(img, offset, tint, sun, sunE, albedo) {
  const W = 72;
  const H = 23;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, W, H);
  const p = x.getImageData(0, 0, W, H).data;
  const sh = new THREE.SphericalHarmonics3();
  const basis = new Array(9).fill(0);
  const d = new THREE.Vector3();
  const col = [0, 0, 0];
  const E = [0, 0, 0];
  const add = (w) => {
    THREE.SphericalHarmonics3.getBasisAt(d, basis);
    for (let k = 0; k < 9; k++) { sh.coefficients[k].x += basis[k] * col[0] * w; sh.coefficients[k].y += basis[k] * col[1] * w; sh.coefficients[k].z += basis[k] * col[2] * w; }
  };
  const dA = (el, n) => (Math.cos(el) * (Math.PI / 2 / n)) * ((2 * Math.PI) / W);
  for (let j = 0; j < H; j++) {
    const el = ((90 - (92 * (j + 0.5)) / H) * Math.PI) / 180;
    if (el < 0) continue;
    for (let i = 0; i < W; i++) {
      const az = ((i + 0.5) / W - offset) * 2 * Math.PI;
      d.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
      const w = dA(el, H * (90 / 92));
      for (let k = 0; k < 3; k++) { const e = Math.min((p[(j * W + i) * 4 + k] / 255) ** 2.2, 0.7); col[k] = ((3 * e) / (1 - e)) * tint[k]; E[k] += col[k] * w * d.y; }
      add(w);
    }
  }
  // Boden strahlt zurück, was Himmel und Sonne auf ihn werfen
  for (let k = 0; k < 3; k++) col[k] = (albedo[k] * (E[k] + sunE[k] * Math.max(0, sun.y) * 0.7)) / Math.PI;
  for (let j = 0; j < 8; j++) for (let i = 0; i < W; i++) { const el = -((j + 0.5) / 8) * (Math.PI / 2); const az = ((i + 0.5) / W) * 2 * Math.PI; d.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)); add(dA(el, 8)); }
  return { sh, E };
}
