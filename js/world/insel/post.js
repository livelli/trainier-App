// Nachbearbeitung wie bei einer Kamera: Schatten in Ecken, Überstrahlen heller Stellen,
// Lichtstrahlen gegen die Sonne, Farbabstimmung, Schärfe, leichtes Korn.

import * as THREE from '../../vendor/three/three.module.min.js';
import { Pass } from './light.js';

const DEPTH = `uniform sampler2D tD; uniform vec2 uNF; uniform vec2 uTanH;
  float lin(vec2 uv){ float z = texture2D(tD, uv).r * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }`;

export class Post {
  constructor(renderer, { samples = 4, ao = true, rays = true } = {}) {
    this.r = renderer;
    this.on = { ao, rays };
    this.samples = samples;
    const T = (extra = {}) => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, ...extra });
    this.main = T({ depthBuffer: true, samples });
    this.main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    this.aoA = T({ type: THREE.UnsignedByteType });
    this.aoB = T({ type: THREE.UnsignedByteType });
    this.mips = Array.from({ length: 6 }, () => T());
    this.ups = Array.from({ length: 5 }, () => T());
    this.ray = T(); this.ray2 = T();
    const v2 = () => ({ value: new THREE.Vector2() });
    const cam = { tD: { value: this.main.depthTexture }, uNF: v2(), uTanH: v2() };
    this.cam = cam;
    this.pAo = new Pass(`varying vec2 vUv; ${DEPTH} uniform vec2 uPx;
      vec3 P(vec2 uv){ float z = lin(uv); return vec3((uv * 2.0 - 1.0) * uTanH * z, -z); }
      void main(){ vec3 p = P(vUv); float z = -p.z; if (z > 260.0) { gl_FragColor = vec4(1.0); return; }
        vec3 l = p - P(vUv - vec2(uPx.x, 0.0)), r = P(vUv + vec2(uPx.x, 0.0)) - p, d = p - P(vUv - vec2(0.0, uPx.y)), u = P(vUv + vec2(0.0, uPx.y)) - p;
        vec3 n = normalize(cross(abs(l.z) < abs(r.z) ? l : r, abs(d.z) < abs(u.z) ? d : u));
        float R = mix(0.55, 5.0, smoothstep(4.0, 90.0, z));
        float rs = min(R / (z * uTanH.y) * 0.5, 0.16);
        float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
        float s = 0.0; const int N = 12;
        for (int i = 0; i < N; i++) { float t = (float(i) + 0.5) / float(N); float an = a + t * 6.2831853 * 3.0; float q = rs * t;
          vec3 v = P(vUv + vec2(cos(an) * uTanH.y / uTanH.x, sin(an)) * q) - p; float vv = dot(v, v), vn = dot(v, n) - 0.012 * z * 0.1 - 0.01;
          float f = max(R * R - vv, 0.0) / (R * R); s += f * f * max(vn / sqrt(vv + 1e-4), 0.0); }
        gl_FragColor = vec4(clamp(1.0 - 2.3 * s / float(N), 0.0, 1.0)); }`, { ...cam, uPx: v2() });
    this.pBlur = new Pass(`varying vec2 vUv; ${DEPTH} uniform sampler2D t; uniform vec2 uDir;
      void main(){ float z = lin(vUv), s = texture2D(t, vUv).r, w = 1.0;
        for (int i = -3; i <= 3; i++) { if (i == 0) continue; vec2 q = vUv + uDir * float(i); float k = exp(-abs(lin(q) - z) / (0.012 * z + 0.02)) * (1.0 - abs(float(i)) * 0.16); s += texture2D(t, q).r * k; w += k; }
        gl_FragColor = vec4(s / w); }`, { ...cam, t: { value: null }, uDir: v2() });
    this.pDown = new Pass(`varying vec2 vUv; uniform sampler2D t; uniform vec2 uPx; uniform float uFirst;
      vec3 s(float x, float y){ vec3 c = texture2D(t, vUv + uPx * vec2(x, y)).rgb; c = c.r + c.g + c.b >= 0.0 ? min(c, vec3(40.0)) : vec3(0.0); return uFirst > 0.0 ? c / (1.0 + max(c.r, max(c.g, c.b)) * uFirst) : c; }
      void main(){ vec3 c = s(0.,0.) * 0.125 + (s(-1.,1.) + s(1.,1.) + s(-1.,-1.) + s(1.,-1.)) * 0.125 + (s(-2.,0.) + s(2.,0.) + s(0.,2.) + s(0.,-2.)) * 0.0625 + (s(-2.,2.) + s(2.,2.) + s(-2.,-2.) + s(2.,-2.)) * 0.03125;
        gl_FragColor = vec4(uFirst > 0.0 ? c / max(1.0 - max(c.r, max(c.g, c.b)) * uFirst, 0.05) : c, 1.0); }`, { t: { value: null }, uPx: v2(), uFirst: { value: 0 } });
    this.pUp = new Pass(`varying vec2 vUv; uniform sampler2D t, tB; uniform vec2 uPx; uniform float uK;
      void main(){ vec3 c = texture2D(t, vUv).rgb * 0.25; vec2 p = uPx;
        c += (texture2D(t, vUv + vec2(p.x, 0.)).rgb + texture2D(t, vUv - vec2(p.x, 0.)).rgb + texture2D(t, vUv + vec2(0., p.y)).rgb + texture2D(t, vUv - vec2(0., p.y)).rgb) * 0.125;
        c += (texture2D(t, vUv + p).rgb + texture2D(t, vUv - p).rgb + texture2D(t, vUv + vec2(p.x, -p.y)).rgb + texture2D(t, vUv + vec2(-p.x, p.y)).rgb) * 0.0625;
        gl_FragColor = vec4(mix(texture2D(tB, vUv).rgb, c, uK), 1.0); }`, { t: { value: null }, tB: { value: null }, uPx: v2(), uK: { value: 0.6 } });
    this.pRay0 = new Pass(`varying vec2 vUv; ${DEPTH} uniform sampler2D t; uniform vec2 uSunS;
      void main(){ float sk = step(4000.0, lin(vUv)); vec2 d = (vUv - uSunS) * vec2(uTanH.x / uTanH.y, 1.0); gl_FragColor = vec4(min(texture2D(t, vUv).rgb, vec3(6.0)) * sk * exp(-dot(d, d) * 5.0), 1.0); }`, { ...cam, t: { value: null }, uSunS: v2() });
    this.pRay = new Pass(`varying vec2 vUv; uniform sampler2D t; uniform vec2 uSunS;
      void main(){ vec2 st = (uSunS - vUv) * 0.75 / 28.0; vec2 p = vUv + st * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); vec3 c = vec3(0.0); float w = 1.0, W = 0.0;
        for (int i = 0; i < 28; i++) { c += texture2D(t, clamp(p, 0.0, 1.0)).rgb * w; W += w; w *= 0.95; p += st; } gl_FragColor = vec4(c / W, 1.0); }`, { t: { value: null }, uSunS: v2() });
    this.pOut = new Pass(`varying vec2 vUv; ${DEPTH} uniform sampler2D t, tAo, tB, tR; uniform vec2 uPx; uniform vec4 uK; uniform vec3 uTint; uniform float uExp, uSat, uT, uRay;
      vec3 agx(vec3 v){
        v = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104) * v;
        v = clamp(log2(max(v, vec3(1e-9))), -12.47393, 4.026069); v = (v + 12.47393) / 16.5;
        vec3 x2 = v * v, x4 = x2 * x2;
        v = 15.5 * x4 * x2 - 40.14 * x4 * v + 31.96 * x4 - 6.868 * x2 * v + 0.4298 * x2 + 0.1191 * v - 0.00232;
        float l = dot(v, vec3(0.2126, 0.7152, 0.0722)); v = pow(max(v, 0.0), vec3(uK.z)); l = dot(v, vec3(0.2126, 0.7152, 0.0722)); v = l + (v - l) * uSat;
        v = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116) * v;
        return clamp(v, 0.0, 1.0); }
      void main(){
        vec3 c = texture2D(t, vUv).rgb; if (!(c.r + c.g + c.b >= 0.0)) c = vec3(0.0); // ungültige Werte einzelner Grafikkarten abfangen
        // Schärfen gegen die leichte Unschärfe der Kantenglättung
        vec3 n = texture2D(t, vUv + vec2(0., uPx.y)).rgb, s = texture2D(t, vUv - vec2(0., uPx.y)).rgb, e = texture2D(t, vUv + vec2(uPx.x, 0.)).rgb, w = texture2D(t, vUv - vec2(uPx.x, 0.)).rgb;
        vec3 mn = min(c, min(min(n, s), min(e, w))), mx = max(c, max(max(n, s), max(e, w)));
        c = clamp(c + (c - (n + s + e + w) * 0.25) * uK.w, mn, mx);
        float ao = mix(1.0, texture2D(tAo, vUv).r, uK.x);
        c *= mix(vec3(ao), vec3(1.0), c / (c + 1.2) * 0.5);
        c = mix(c, texture2D(tB, vUv).rgb, uK.y);
        c += texture2D(tR, vUv).rgb * uRay;
        vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.42;
        c = agx(c * uExp * uTint);
        float g = fract(sin(dot(gl_FragCoord.xy + uT, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
        c += g * 0.013;
        gl_FragColor = vec4(c, 1.0); }`, {
      ...cam, t: { value: null }, tAo: { value: null }, tB: { value: null }, tR: { value: null }, uPx: v2(), uK: { value: new THREE.Vector4(1, 0.05, 1.42, 0.4) }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uExp: { value: 1 }, uSat: { value: 1.18 }, uT: { value: 0 }, uRay: { value: 0 },
    });
    this.white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); this.white.needsUpdate = true;
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); this.black.needsUpdate = true;
  }

  setSize(w, h) {
    this.w = w; this.h = h;
    this.main.setSize(w, h);
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);
    this.aoA.setSize(hw, hh); this.aoB.setSize(hw, hh);
    this.mips.forEach((m, i) => m.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
    this.ups.forEach((m, i) => m.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
    this.ray.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2)); this.ray2.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
  }

  render(scene, camera, { exposure, sat, tint, ray, sun, time }) {
    const r = this.r;
    r.setRenderTarget(this.main);
    r.render(scene, camera);
    const { cam } = this;
    cam.uNF.value.set(camera.near, camera.far);
    const th = Math.tan((camera.fov * Math.PI) / 360);
    cam.uTanH.value.set(th * camera.aspect, th);
    const o = this.pOut.u;
    if (this.on.ao) {
      this.pAo.u.uPx.value.set(1 / this.w, 1 / this.h);
      this.pAo.run(r, this.aoA);
      this.pBlur.u.t.value = this.aoA.texture; this.pBlur.u.uDir.value.set(2 / this.w, 0); this.pBlur.run(r, this.aoB);
      this.pBlur.u.t.value = this.aoB.texture; this.pBlur.u.uDir.value.set(0, 2 / this.h); this.pBlur.run(r, this.aoA);
      o.tAo.value = this.aoA.texture;
    } else o.tAo.value = this.white;
    let src = this.main;
    for (let i = 0; i < this.mips.length; i++) {
      this.pDown.u.t.value = src.texture;
      this.pDown.u.uPx.value.set(1 / src.width, 1 / src.height);
      this.pDown.u.uFirst.value = i ? 0 : 0.15;
      this.pDown.run(r, this.mips[i]);
      src = this.mips[i];
    }
    for (let i = this.ups.length - 1; i >= 0; i--) {
      this.pUp.u.t.value = src.texture; this.pUp.u.tB.value = this.mips[i].texture;
      this.pUp.u.uPx.value.set(1 / src.width, 1 / src.height);
      this.pUp.run(r, this.ups[i]);
      src = this.ups[i];
    }
    o.tB.value = src.texture;
    // Lichtstrahlen nur, wenn die Sonne vor der Kamera steht
    const s = this.sv ||= new THREE.Vector3();
    s.copy(sun).transformDirection(camera.matrixWorldInverse);
    const front = Math.min(1, Math.max(0, (-s.z - 0.35) * 3)) * ray;
    o.uRay.value = 0;
    if (this.on.rays && front > 0.01) {
      const sx = (s.x / -s.z / cam.uTanH.value.x) * 0.5 + 0.5;
      const sy = (s.y / -s.z / cam.uTanH.value.y) * 0.5 + 0.5;
      this.pRay0.u.uSunS.value.set(sx, sy); this.pRay.u.uSunS.value.set(sx, sy);
      this.pRay0.u.t.value = this.mips[0].texture;
      this.pRay0.run(r, this.ray);
      this.pRay.u.t.value = this.ray.texture;
      this.pRay.run(r, this.ray2);
      o.tR.value = this.ray2.texture;
      o.uRay.value = front;
    } else o.tR.value = this.black;
    o.t.value = this.main.texture;
    o.uPx.value.set(1 / this.w, 1 / this.h);
    o.uExp.value = exposure; o.uSat.value = sat; o.uTint.value.copy(tint); o.uT.value = (time * 60) % 97;
    this.pOut.run(r, null);
  }

  dispose() {
    for (const t of [this.main, this.aoA, this.aoB, this.ray, this.ray2, ...this.mips, ...this.ups, this.white, this.black]) t.dispose();
    this.main.depthTexture.dispose();
    for (const p of [this.pAo, this.pBlur, this.pDown, this.pUp, this.pRay0, this.pRay, this.pOut]) p.dispose();
  }
}
