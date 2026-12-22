// Dichtes Gras rund um die Kamera. Die Halme stehen auf einem Raster, das mit der Kamera wandert;
// Höhe, Farbe und Dichte liest die Grafikkarte aus denselben Karten wie das Gelände.

import * as THREE from '../../vendor/three/three.module.min.js';
import { GRID, SIZE, CELL, rng } from './track.js';

export const NOISE = `
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }`;

/** Farbton der Wiese an einem Ort: dieselbe Rechnung für Boden und Halme. dry = Anteil trockenes Gras. */
export const TINT = `
vec3 gTint(vec2 w, float v, float h, out float dry){
  float n1 = vnoise(w * 0.045), n3 = vnoise(w * 0.011);
  dry = clamp(smoothstep(0.50, 0.95, n3) * 0.7 + smoothstep(190.0, 340.0, h) * 0.6 + (n1 - 0.5) * 0.35, 0.0, 1.0);
  return mix(vec3(0.80, 0.98, 0.80), vec3(1.22, 1.14, 0.95), clamp(v * 1.3 - 0.15 + (n1 - 0.5) * 0.7, 0.0, 1.0)); }
vec3 gMean(float dry){ return mix(vec3(0.080, 0.112, 0.026), vec3(0.146, 0.141, 0.046), dry); }`;

export const HFN = `
  uniform sampler2D tH;
  float hTex(ivec2 p){ return texelFetch(tH, clamp(p, ivec2(0), ivec2(${GRID - 1})), 0).r; }
  float hAt(vec2 w){ vec2 g = (w + ${(SIZE / 2).toFixed(1)}) / ${CELL.toFixed(1)}; vec2 b = floor(g), f = g - b; ivec2 i = ivec2(b);
    return mix(mix(hTex(i), hTex(i + ivec2(1,0)), f.x), mix(hTex(i + ivec2(0,1)), hTex(i + ivec2(1,1)), f.x), f.y); }`;

/** Durchscheinendes Blattgrün, wenn die Sonne dahinter steht. */
export const GLOW = `
  { float bk = pow(max(dot(normalize(-vViewPosition), directLight.direction), 0.0), 3.0);
    float th = max(dot(-normal, directLight.direction), 0.0) * 0.22 + 0.04 + bk * 0.55;
    reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(1.2, 1.2, 0.5) * th * RECIPROCAL_PI; }`;

/** Büschel aus gebogenen Halmen. */
function clump(blades, spread, seed) {
  const r = rng(seed);
  const p = [];
  const n = [];
  const t = [];
  const idx = [];
  for (let b = 0; b < blades; b++) {
    const a = r() * 6.283;
    const ox = (r() - 0.5) * spread;
    const oz = (r() - 0.5) * spread;
    const h = 0.55 + r() * 0.55;
    const w = (0.018 + r() * 0.016) * 0.5;
    const bend = (0.15 + r() * 0.65) * h;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const o = p.length / 3;
    const v = r();
    [0, 0.42, 0.78].forEach((q, i) => {
      const y = h * (q - 0.22 * q * q * bend);
      const f = bend * q * q;
      const ww = w * (1 - q * 0.55);
      for (const s of [-1, 1]) { p.push(ox + dx * f - dz * ww * s, y, oz + dz * f + dx * ww * s); n.push(-dx * 0.8 - dz * s * 0.5, 0.5, -dz * 0.8 + dx * s * 0.5); t.push(q, v); }
      if (i) { const k = o + i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); }
    });
    p.push(ox + dx * bend, h * (1 - 0.22 * bend), oz + dz * bend); n.push(-dx, 0.5, -dz); t.push(1, v);
    idx.push(o + 4, o + 5, o + 6);
  }
  return { p, n, t, idx };
}

export class Grass {
  /** levels: [{ n, sp, r0, r1, blades | geo, size }] */
  constructor(scene, U, tex, levels, shadows) {
    this.levels = levels.map((L, li) => {
      const g = new THREE.InstancedBufferGeometry();
      if (L.geo) {
        for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, L.geo.attributes[k]);
        const ps = L.geo.attributes.position;
        const t = new Float32Array(ps.count * 2);
        for (let i = 0; i < ps.count; i++) { t[i * 2] = Math.max(0, ps.getY(i) / L.h); t[i * 2 + 1] = 0.5; }
        g.setAttribute('gt', new THREE.BufferAttribute(t, 2));
        g.setIndex(L.geo.index);
      } else {
        const c = clump(L.blades, L.sp * 1.5, 5 + li);
        g.setAttribute('position', new THREE.Float32BufferAttribute(c.p, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(c.n, 3));
        g.setAttribute('gt', new THREE.Float32BufferAttribute(c.t, 2));
        g.setIndex(c.idx);
      }
      const cells = [];
      const R = L.n / 2;
      for (let j = -R; j < R; j++) for (let i = -R; i < R; i++) if (Math.hypot(i, j) < R) cells.push(i, j);
      g.setAttribute('iG', new THREE.InstancedBufferAttribute(new Float32Array(cells), 2));
      g.instanceCount = cells.length / 2;
      const own = { uOrg: { value: new THREE.Vector2() }, uMid: { value: new THREE.Vector2() }, uG: { value: new THREE.Vector4(L.sp, L.r0, L.r1, L.size) } };
      const m = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, map: L.geo ? tex.atlas : null, alphaTest: L.geo ? 0.33 : 0 });
      if (L.geo) m.alphaToCoverage = L.a2c;
      m.userData.key = `gras${L.geo ? 'K' : 'H'}`;
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, U, own);
        sh.vertexShader = `${HFN}\n${NOISE}\n${TINT}
          attribute vec2 iG; attribute vec2 gt; uniform sampler2D tA, tB, tD; uniform vec2 uOrg, uMid; uniform vec4 uG; uniform float uTime; varying vec3 vC;
          float dRoad(vec2 w){ vec2 g = (w + ${(SIZE / 2).toFixed(1)}) / ${CELL.toFixed(1)}; vec2 b = floor(g), f = g - b; ivec2 i = ivec2(b);
            return mix(mix(texelFetch(tD, i, 0).r, texelFetch(tD, i + ivec2(1,0), 0).r, f.x), mix(texelFetch(tD, i + ivec2(0,1), 0).r, texelFetch(tD, i + ivec2(1,1), 0).r, f.x), f.y); }
          mat2 gRot; vec3 gPos; float gS;
          void gSetup(){
            vec2 id = uOrg + iG, q = mod(id, 733.0);
            float h1 = hash(q + 0.5), h2 = hash(q.yx + 17.3), h3 = hash(q * 1.7 + 3.1);
            vec2 w = (id + vec2(h1, h2)) * uG.x;
            vec2 mu = (w + ${(SIZE / 2 + CELL / 2).toFixed(1)}) / ${SIZE.toFixed(1)};
            vec4 A = textureLod(tA, mu, 0.0), B = textureLod(tB, mu, 0.0);
            float h = hAt(w), d = dRoad(w), r = distance(w, uMid);
            float ny = 1.0 - dot(A.rg * 2.0 - 1.0, A.rg * 2.0 - 1.0);
            float edge = (abs(w.x - 10.0) < 350.0 && w.y > 900.0) ? 8.6 : 4.75;
            float patchy = vnoise(w * 0.33);
            float k = step(edge + h3 * 0.35, d) * step(2.9 + patchy * 1.3, h) * step(0.55, ny) * step(h, 350.0) * step(B.r, 0.25 + 0.2 * h3);
            k *= step(h1 * 0.98, (1.0 - A.b * 0.72) * mix(1.0, smoothstep(0.10, 0.34, patchy), 0.55));
            k *= smoothstep(uG.z, uG.z * 0.72, r) * smoothstep(uG.y, uG.y * 1.35 + 0.01, r);
            float tall = mix(0.10, 0.27, smoothstep(edge, edge + 3.5, d)) * (0.65 + 0.8 * vnoise(w * 0.11 + 7.0)) * (0.75 + 0.5 * h2);
            gS = k * tall * uG.w;
            float an = h3 * 6.2831853; gRot = mat2(cos(an), sin(an), -sin(an), cos(an));
            gPos = vec3(w.x, h - 0.015, w.y);
            float dry; vec3 ti = gTint(w, B.b, h, dry); dry = clamp(dry + (gt.y - 0.5) * 0.5 + (h2 - 0.5) * 0.25, 0.0, 1.0);
            vC = gMean(dry) * ti * mix(0.42, 1.45, gt.x) * (0.85 + 0.3 * h3) * ${L.geo ? 'mix(1.0, 0.7, smoothstep(0.25, 0.95, r / uG.z))' : '1.0'};
          }
          ${sh.vertexShader}`
          .replace('#include <beginnormal_vertex>', 'gSetup(); vec3 objectNormal = normalize(vec3(gRot * normal.xz, normal.y).xzy * 0.55 + vec3(0.0, 1.0, 0.0));')
          .replace('#include <begin_vertex>', `
            vec3 transformed = position * vec3(gS * ${L.geo ? '1.25' : '1.0'}, gS, gS * ${L.geo ? '1.25' : '1.0'}); transformed.xz = gRot * transformed.xz * ${L.geo ? '1.0' : '1.0'};
            ${L.geo ? '' : `transformed.xz += gRot * (position.xz * (min(gS * 40.0, 1.0) - gS));`}
            float gust = vnoise(gPos.xz * 0.09 - vec2(uTime * 0.75, uTime * 0.4)); float sw = sin(uTime * 2.4 + gPos.x * 0.9 + gPos.z * 0.6 + gt.y * 5.0) * 0.12 + gust * 0.75 - 0.18;
            transformed.xz += vec2(0.88, 0.47) * sw * gt.x * gt.x * gS * 1.1;
            transformed += gPos;`);
        sh.fragmentShader = `varying vec3 vC;\n${sh.fragmentShader}`
          .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
          .replace('#include <color_fragment>', L.geo ? `diffuseColor.rgb = vC * (0.36 + diffuseColor.rgb * vec3(3.4, 3.0, 5.0));
            { vec2 tx = vMapUv * vec2(textureSize(map, 0)); vec2 gx = dFdx(tx), gy = dFdy(tx); diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + 0.62 * max(0.0, 0.5 * log2(max(dot(gx, gx), dot(gy, gy)))))); }` : 'diffuseColor.rgb = vC;')
          .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${GLOW}`);
      };
      const mesh = new THREE.Mesh(g, m);
      mesh.frustumCulled = false;
      mesh.receiveShadow = shadows;
      scene.add(mesh);
      return { mesh, own, L };
    });
  }

  /** Raster unter die Kamera schieben, etwas nach vorn versetzt. */
  update(x, z, fx, fz) {
    for (const { own, L } of this.levels) {
      const mx = x + fx * L.r1 * 0.72;
      const mz = z + fz * L.r1 * 0.72;
      own.uOrg.value.set(Math.floor(mx / L.sp), Math.floor(mz / L.sp));
      own.uMid.value.set(mx, mz);
    }
  }

  /** k = 1: nur noch die einfachen Büschel zeichnen, dafür bis an die Kamera heran. */
  setOn(k) {
    const last = this.levels.length - 1;
    this.levels.forEach((l, i) => { l.mesh.visible = i >= k || i === last; if (i === last) l.own.uG.value.y = k ? 0 : l.L.r0; });
  }

  dispose() { for (const { mesh } of this.levels) { mesh.geometry.dispose(); mesh.material.dispose(); } }
}
