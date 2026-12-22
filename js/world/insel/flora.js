// Bäume, Büsche, Gras und Blumen. Nahe Bäume sind echte 3D-Modelle, ferne sind Bilder,
// die sich zur Kamera drehen. So passen 16 000 Bäume auf einen normalen Laptop.

import * as THREE from '../../vendor/three/three.module.min.js';
import { GLOW } from './grass.js';
import { smooth, TREES, sample, heightAt, rng, inBridge, VOLCANO, GRID, CELL, SIZE } from './track.js';

export function parseFlora(buf) {
  const dv = new DataView(buf);
  const n = dv.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n)));
  const o0 = 8 + n;
  const geo = (g, wood) => {
    if (!g) return null;
    const src = new Int16Array(buf, o0 + g.p[0], g.p[1]);
    const pos = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) pos[i] = src[i] / 1000;
    const uvs = new Uint16Array(buf, o0 + g.u[0], g.u[1]);
    const uv = new Float32Array(uvs.length);
    const k = wood ? 8 / 65535 : 1 / 65535;
    for (let i = 0; i < uvs.length; i++) uv[i] = uvs[i] * k;
    const q = new Int8Array(buf, o0 + g.q[0], g.q[1]);
    const nv = src.length / 3;
    const nrm = new Float32Array(nv * 3);
    const ao = new Float32Array(nv);
    for (let i = 0; i < nv; i++) {
      for (let c = 0; c < 3; c++) nrm[i * 3 + c] = q[i * 4 + c] / 127;
      ao[i] = q[i * 4 + 3] / 127;
    }
    const b = new THREE.BufferGeometry();
    b.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    b.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    b.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    b.setAttribute('ao', new THREE.BufferAttribute(ao, 1));
    b.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, o0 + g.i[0], g.i[1]), 1));
    return b;
  };
  const out = {};
  for (const [k, m] of Object.entries(head)) out[k] = { h: m.h, bark: m.bark, far: m.far, leaf: geo(m.l, false), wood: geo(m.w, true) };
  return out;
}

/** Kleine Blätter bleiben auch in der Ferne dicht: Deckkraft mit der Verkleinerung anheben. */
const COVER = `{ vec2 tx = vMapUv * vec2(textureSize(map, 0)); vec2 gx = dFdx(tx), gy = dFdy(tx); float ml = max(0.0, 0.5 * log2(max(dot(gx, gx), dot(gy, gy)))); diffuseColor.a *= 1.0 + ml * 0.28; }`;

/** Laub-Material: beide Seiten gleich hell, durchscheinend, Wind, Schatten im Kroneninneren. */
function leafMaterial(map, uTime, sway, a2c) {
  const m = new THREE.MeshLambertMaterial({ map, side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: a2c });
  m.userData.key = `laub${sway}`;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = `attribute float ao; varying float vAo; uniform float uTime;\n${sh.vertexShader}`
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vAo = ao;
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz;
          float w = sin(uTime * 1.3 + ip.x * 0.15 + ip.z * 0.1) + 0.5 * sin(uTime * 2.9 + ip.x + position.x * 1.7);
          transformed.xz += vec2(w, w * 0.6) * ${sway.toFixed(4)} * max(0.0, position.y);
          transformed += 0.02 * sin(uTime * 5.0 + position.yzx * 3.0 + ip.x) * smoothstep(1.5, 4.0, position.y);
        #endif`);
    sh.fragmentShader = `varying float vAo;\n${sh.fragmentShader}`
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
      .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb *= (vAo * vAo * 0.35 + vAo * 0.72) * vec3(1.02, 0.92, 0.95); ${COVER}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${GLOW}`);
  };
  return m;
}
function woodMaterial(map, normalMap) {
  const m = new THREE.MeshLambertMaterial(normalMap ? { map, normalMap } : { map });
  if (normalMap) m.normalScale.set(1.4, 1.4);
  m.userData.key = `holz${normalMap ? 1 : 0}`;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = `attribute float ao; varying float vAo;\n${sh.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAo = ao;');
    sh.fragmentShader = `varying float vAo;\n${sh.fragmentShader}`.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vAo * 1.3;');
  };
  return m;
}

const GROUND = ['hoch', 'blumeW', 'blumeG', 'blumeB', 'busch', 'busch2', 'blueten', 'fels1', 'fels2', 'fels3'];

export class Flora {
  constructor(scene, data, tex, T, H, D, surf, trees, { shadows, near, tufts, uTime, a2c }) {
    this.T = T; this.H = H; this.D = D; this.surf = surf; this.trees = trees;
    this.near = near;
    this.nTuft = tufts;
    this.scene = scene;
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.up = new THREE.Vector3(0, 1, 0);
    this.p = new THREE.Vector3();
    this.s = new THREE.Vector3();
    this.c = new THREE.Color();
    this.last = { x: 1e9, z: 1e9 };
    this.seg = -1;
    this.uNear = { value: near };
    const leafM = leafMaterial(tex.atlas, uTime, 0.0035, a2c);
    const tuftM = leafMaterial(tex.atlas, uTime, 0.05, a2c);
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tex.atlas, alphaTest: 0.4, side: THREE.DoubleSide });
    const wood = { oak: woodMaterial(tex.bark_oak, tex.bark_oak_n), pine: woodMaterial(tex.bark_pine), birke: woodMaterial(tex.bark_birke), palme: woodMaterial(tex.bark_palme) };
    this.mats = [leafM, tuftM, depth, ...Object.values(wood)];

    // ---------- nahe Bäume ----------
    const cap = 420;
    this.kinds = TREES.map((k) => {
      const d = data[k];
      const mk = (g, mat, isLeaf) => {
        const im = new THREE.InstancedMesh(g, mat, cap);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.castShadow = shadows;
        im.receiveShadow = shadows;
        im.frustumCulled = false;
        if (isLeaf) { im.customDepthMaterial = depth; im.setColorAt(0, this.c.set('#fff')); }
        im.count = 0;
        scene.add(im);
        return im;
      };
      return { leaf: mk(d.leaf, leafM, true), wood: mk(d.wood, wood[d.bark], false), cap };
    });

    // ---------- ferne Bäume: ein einziges Netz für alle ----------
    const N = trees.length / 7;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new Float32Array(N * 4);
    const b = new Float32Array(N * 4);
    const yaw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      yaw[i] = trees[i * 7 + 4];
      const o = i * 7;
      const f = data[TREES[trees[o + 6]]].far;
      a.set([trees[o], trees[o + 1], trees[o + 2], trees[o + 5]], i * 4);
      b.set([f.u0 + 0.0006, f.u1 - 0.0006, f.hw * trees[o + 3], f.h * trees[o + 3]], i * 4);
    }
    g.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4));
    g.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4));
    g.setAttribute('iC', new THREE.InstancedBufferAttribute(yaw, 1));
    g.instanceCount = N;
    const fm = new THREE.MeshLambertMaterial({ map: tex.far, alphaTest: 0.4, side: THREE.DoubleSide, alphaToCoverage: a2c });
    fm.userData.key = 'fern';
    fm.onBeforeCompile = (sh) => {
      sh.uniforms.uNear = this.uNear;
      sh.uniforms.tFarN = { value: tex.far_n };
      // vier Ansichten je Baum: die passende zur Blickrichtung wählen
      sh.vertexShader = `attribute vec4 iA; attribute vec4 iB; attribute float iC; uniform float uNear; varying float vTint; varying vec3 vSide; varying vec3 vFwd;\n${sh.vertexShader}`
        .replace('#include <uv_vertex>', `#include <uv_vertex>
          vec2 toC = cameraPosition.xz - iA.xz; float dc = length(toC); toC /= max(dc, 0.001);
          float vw = mod(floor((atan(toC.x, toC.y) - iC) / 1.5707963 + 0.5), 4.0);
          vMapUv = vec2(mix(iB.x, iB.y, uv.x), (3.0 - vw + clamp(uv.y, 0.004, 0.996)) / 4.0); vTint = iA.w;`)
        .replace('#include <begin_vertex>', `vec3 sd = vec3(toC.y, 0.0, -toC.x); vSide = sd; vFwd = vec3(toC.x, 0.0, toC.y);
          float on = step(uNear, dc);
          vec3 transformed = iA.xyz + (sd * position.x * iB.z + vec3(0.0, position.y * iB.w, 0.0)) * on;`);
      sh.fragmentShader = `uniform sampler2D tFarN; varying float vTint; varying vec3 vSide; varying vec3 vFwd;\n${sh.fragmentShader}`
        .replace('#include <color_fragment>', `#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.86, 0.92, 0.84), vec3(1.16, 1.1, 0.94), vTint) * vec3(0.76, 0.68, 0.74); ${COVER}`)
        .replace('#include <normal_fragment_begin>', `
          vec3 bn = texture2D(tFarN, vMapUv).xyz * 2.0 - 1.0;
          vec3 wn = normalize(vSide * bn.x + vec3(0.0, bn.y, 0.0) + vFwd * bn.z);
          vec3 normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); vec3 nonPerturbedNormal = normal;`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${GLOW.replace('* th', '* th * 0.45')}`);
    };
    this.mats.push(fm);
    this.far = new THREE.Mesh(g, fm);
    this.far.frustumCulled = false;
    this.far.receiveShadow = false;
    scene.add(this.far);

    // Raster, um nahe Bäume schnell zu finden
    this.cellSize = 64;
    this.cells = new Map();
    for (let i = 0; i < N; i++) {
      const key = this.key(trees[i * 7], trees[i * 7 + 2]);
      if (!this.cells.has(key)) this.cells.set(key, []);
      this.cells.get(key).push(i);
    }

    // ---------- Straßenrand ----------
    const stoneM = new THREE.MeshLambertMaterial({ map: tex.felsen, normalMap: tex.felsen_n, color: '#c9c4b8' });
    stoneM.normalScale.set(1.5, 1.5);
    stoneM.userData.key = 'stein';
    this.mats.push(stoneM);
    this.SEG = 16;
    this.K = 11;
    this.ground = GROUND.map((k) => {
      const isStone = k.startsWith('fels');
      const im = new THREE.InstancedMesh(data[k].leaf, isStone ? stoneM : tuftM, k === 'hoch' ? tufts * this.K : (k.startsWith('blume') ? 130 : 60) * this.K);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.frustumCulled = false;
      im.receiveShadow = shadows;
      im.castShadow = shadows && !['hoch', 'blumeW', 'blumeG', 'blumeB'].includes(k);
      if (im.castShadow && !isStone) im.customDepthMaterial = depth;
      im.setColorAt(0, this.c.set('#fff'));
      im.count = 0;
      scene.add(im);
      return im;
    });
    this.segCache = new Map();
  }

  key(x, z) { return Math.floor(x / this.cellSize) * 4096 + Math.floor(z / this.cellSize); }

  /** Umkreis (m), in dem Bäume voll ausgearbeitet gezeichnet werden. */
  setNear(n) {
    this.near = n;
    this.uNear.value = n;
    this.last = { x: 1e9, z: 1e9 };
  }

  /** Nahe Bäume um den Punkt (x, z) neu zusammenstellen. */
  updateTrees(x, z, fx, fz) {
    if (Math.hypot(x - this.last.x, z - this.last.z) < 6 && fx * this.last.fx + fz * this.last.fz > 0.85) return;
    this.last = { x, z, fx, fz };
    for (const k of this.kinds) { k.leaf.count = 0; k.wood.count = 0; }
    const R = this.near + 8;
    const cs = this.cellSize;
    for (let cx = Math.floor((x - R) / cs); cx <= Math.floor((x + R) / cs); cx++) {
      for (let cz = Math.floor((z - R) / cs); cz <= Math.floor((z + R) / cs); cz++) {
        const list = this.cells.get(cx * 4096 + cz);
        if (!list) continue;
        for (const i of list) {
          const o = i * 7;
          const t = this.trees;
          const dx = t[o] - x;
          const dz = t[o + 2] - z;
          if (dx * dx + dz * dz > R * R) continue;
          if (dx * fx + dz * fz < -30) continue; // weit hinter der Kamera
          const k = this.kinds[t[o + 6]];
          if (k.leaf.count >= k.cap) continue;
          this.q.setFromAxisAngle(this.up, t[o + 4]);
          this.m4.compose(this.p.set(t[o], t[o + 1], t[o + 2]), this.q, this.s.setScalar(t[o + 3]));
          const j = k.leaf.count++;
          k.wood.count = k.leaf.count;
          k.leaf.setMatrixAt(j, this.m4);
          k.wood.setMatrixAt(j, this.m4);
          const v = t[o + 5];
          k.leaf.setColorAt(j, this.c.setRGB(0.86 + 0.3 * v, 0.92 + 0.18 * v, 0.84 + 0.1 * v));
        }
      }
    }
    for (const k of this.kinds) {
      k.leaf.instanceMatrix.needsUpdate = true;
      k.wood.instanceMatrix.needsUpdate = true;
      k.leaf.instanceColor.needsUpdate = true;
    }
  }

  /** Bewuchs für einen 16-m-Abschnitt der Strecke berechnen (immer gleich). */
  segment(s) {
    if (this.segCache.has(s)) return this.segCache.get(s);
    const { T, H, D } = this;
    const total = Math.floor(T.length / this.SEG);
    const r = rng(1000 + s);
    const out = GROUND.map(() => []);
    const flower = [1, 2, 3][Math.floor(r() * 3)];
    const rich = r();
    for (let i = 0; i < this.nTuft + 40; i++) {
      const d = (s + r()) * this.SEG;
      const side = (r() < 0.5 ? -1 : 1) * (5.3 + (i < this.nTuft ? r() ** 1.7 * 15 : r() * 26));
      const p = sample(T, d, side);
      const k = Math.round((p.z + SIZE / 2) / CELL) * GRID + Math.round((p.x + SIZE / 2) / CELL);
      if (D[k] < 3.2) continue;
      if (inBridge(T, Math.floor((d / T.step) % T.n))) continue;
      const h = heightAt(H, p.x, p.z);
      if (h < 2.2) continue;
      const village = Math.abs(p.x - 10) < 345 && p.z > 900;
      const vul = this.surf.B[k * 4] / 255;
      const nx = this.surf.A[k * 4] / 127.5 - 1;
      const nz = this.surf.A[k * 4 + 1] / 127.5 - 1;
      const steep = nx * nx + nz * nz;
      const size = 0.7 + r() * 0.75;
      const low = 0.32 + 0.5 * r() ** 2 + 0.25 * smooth(6, 14, Math.abs(side));
      const e = [p.x, h - 0.04, p.z, r() * 6.283, size, r()];
      if (i >= this.nTuft) {
        const a = Math.abs(side);
        if (vul > 0.4 || steep > 0.3) { if (r() < 0.8 && a > 6.4) { e[4] = 0.3 + r() ** 3 * 2.2; e[1] = h - e[4] * 0.3; out[7 + Math.floor(r() * 3)].push(e); } continue; }
        if (village) { if (a > 7.6 && a < 9 && r() < 0.5) out[6].push(e); continue; }
        if (a < 7) continue;
        const forest = this.surf.A[k * 4 + 2] / 255;
        const q = r();
        if (h < 5) { if (q < 0.2) out[7 + Math.floor(r() * 3)].push([e[0], h - 0.15, e[2], e[3], 0.3 + r() * 0.6, e[5]]); continue; }
        if (q < 0.18 + forest * 0.5) out[r() < 0.5 ? 4 : 5].push(e);
        else if (q > 0.94) { e[4] = 0.3 + r() * 0.9; out[7 + Math.floor(r() * 3)].push(e); } else if (h < 60 && q > 0.915 && r() < 0.5) out[6].push(e);
        continue;
      }
      if (vul > 0.35 && r() < vul * 1.2) continue;
      if (village && Math.abs(side) < 7.6) continue;
      if (h < 4.4 && r() < 0.8) continue;
      if (steep > 0.35) continue;
      const patch = Math.sin(d * 0.21 + side * 0.3) > 0.25;
      if (rich > 0.35 && patch && r() < 0.3) { e[4] = 0.55 + r() * 0.4; out[r() < 0.75 ? flower : 1 + Math.floor(r() * 3)].push(e); }
      else if (Math.abs(side) > 6.6 && r() < 0.6) { e[4] = 0.5 + r() * 0.45 + low * 0.2; out[0].push(e); }
    }
    if (this.segCache.size > 60) this.segCache.clear();
    this.segCache.set(s, out);
    return total ? out : out;
  }

  updateGround(d) {
    const s0 = Math.floor(d / this.SEG);
    if (s0 === this.seg) return;
    this.seg = s0;
    const total = Math.floor(this.T.length / this.SEG);
    const n = GROUND.map(() => 0);
    for (let k = -1; k < this.K - 1; k++) {
      const list = this.segment((((s0 + k) % total) + total) % total);
      list.forEach((l, t) => {
        const im = this.ground[t];
        const cap = im.instanceMatrix.count;
        for (const e of l) {
          if (n[t] >= cap) break;
          this.q.setFromAxisAngle(this.up, e[3]);
          if (t >= 7) this.s.set(e[4] * (1.5 + e[5] * 0.8), e[4] * (1.2 + e[5] * 0.7), e[4] * 1.7);
          else this.s.setScalar(e[4]);
          this.m4.compose(this.p.set(e[0], e[1], e[2]), this.q, this.s);
          im.setMatrixAt(n[t], this.m4);
          const v = e[5];
          im.setColorAt(n[t], t >= 7 ? this.c.setRGB(0.8 + v * 0.3, 0.78 + v * 0.3, 0.75 + v * 0.3) : t === 6 ? this.c.setRGB(3.6 + v * 1.5, 0.28 + 0.2 * v, 6.5 - 2 * v) : this.c.setRGB(0.9 + 0.4 * v, 0.92 + 0.22 * v, 0.85 + 0.2 * v));
          n[t]++;
        }
      });
    }
    this.ground.forEach((im, t) => { im.count = n[t]; im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; });
  }

  dispose() {
    for (const k of this.kinds) { k.leaf.geometry.dispose(); k.wood.geometry.dispose(); k.leaf.dispose(); k.wood.dispose(); }
    for (const g of this.ground) { g.geometry.dispose(); g.dispose(); }
    this.far.geometry.dispose();
    for (const m of this.mats) m.dispose();
  }
}
