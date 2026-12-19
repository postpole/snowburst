// The snowburst: a billowing powder-cloud avalanche front that chases the player.
import * as THREE from 'three';
import { clamp } from './noise.js';

const VERT = /* glsl */`
attribute vec3 aOffset;
attribute vec4 aParams; // size, rotation, shade, alpha
varying vec2 vUv;
varying float vShade;
varying float vAlpha;
uniform vec2 uNear;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vShade = aParams.z;
  vAlpha = aParams.w;
  vec4 mvPosition = modelViewMatrix * vec4(aOffset, 1.0);
  float c = cos(aParams.y), s = sin(aParams.y);
  vec2 p = position.xy * aParams.x;
  mvPosition.xy += vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  gl_Position = projectionMatrix * mvPosition;
  // fade puffs right in front of the lens so an engulfed rider stays faintly visible
  vAlpha *= smoothstep(uNear.x, uNear.y, -mvPosition.z);
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform sampler2D map;
uniform vec3 uLit;
uniform vec3 uShadow;
varying vec2 vUv;
varying float vShade;
varying float vAlpha;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, vUv);
  float a = t.a * vAlpha;
  if (a < 0.004) discard;
  vec3 col = mix(uShadow, uLit, clamp(vShade * t.r * 1.15, 0.0, 1.0));
  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const rand = (a, b) => a + Math.random() * (b - a);

export class AvalancheFront {
  constructor() {
    this.resetFront(-46);
  }

  resetFront(x) {
    this.x = x;
    this.speed = 0;
    this.elapsed = 0;
  }

  // target speed: just under what a perfectly tucked rider can sustain on this slope
  pace(playerX, course) {
    const s = course.slopeBase(Math.max(0, this.x));
    const th = Math.atan(s);
    const net = 9.8 * Math.sin(th) - 0.04 * 9.8 * Math.cos(th);
    const vt = Math.sqrt(Math.max(0, net) / 0.0034) * Math.cos(th);
    const diff = course.difficulty(playerX);
    let target = vt * (0.86 + 0.1 * diff);
    // it pours along the winding run too, so it loses ground through the turns just like the rider
    const ts = course.centerSlope(Math.max(0, this.x));
    target *= Math.pow(1 / (1 + ts * ts), 0.75); // ≈ cos(heading)^1.5
    const lead = playerX - this.x;
    if (lead > 42) target += (lead - 42) * 0.3; // never let the rider get comfortable
    return target;
  }

  advance(dt, course, playerX) {
    this.elapsed += dt;
    let target = this.pace(playerX, course);
    if (this.elapsed < 3) target *= this.elapsed / 3;
    this.speed += (target - this.speed) * Math.min(1, dt * 0.8);
    this.x += this.speed * dt;
  }

}

export class Avalanche extends AvalancheFront {
  constructor(scene, cloudTex, assets) {
    super();
    const N = this.N = 1100;
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.attributes.position);
    geo.setAttribute('uv', base.attributes.uv);
    this.offsets = new Float32Array(N * 3);
    this.params = new Float32Array(N * 4);
    this.offAttr = new THREE.InstancedBufferAttribute(this.offsets, 3).setUsage(THREE.DynamicDrawUsage);
    this.parAttr = new THREE.InstancedBufferAttribute(this.params, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aOffset', this.offAttr);
    geo.setAttribute('aParams', this.parAttr);
    geo.instanceCount = N;

    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uLit: { value: new THREE.Color(1.9, 1.88, 1.84) },
      uShadow: { value: new THREE.Color(0.36, 0.43, 0.56) },
      uNear: { value: new THREE.Vector2(0.5, 3) },
    }]);
    uniforms.map = { value: cloudTex };
    this.mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);

    // particle state
    const F = () => new Float32Array(N);
    this.p = { dx: F(), y: F(), z: F(), vy: F(), vdx: F(), size: F(), grow: F(), age: F(), life: F(), rot: F(), rs: F(), shade: F() };

    // flying snow clumps
    this.D = 90;
    this.debris = new THREE.InstancedMesh(assets.clumpGeo, assets.snowMat, this.D);
    this.debris.castShadow = true;
    this.debris.frustumCulled = false;
    scene.add(this.debris);
    this.d = Array.from({ length: this.D }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0.3, r: 0 }));
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._v = new THREE.Vector3(); this._s = new THREE.Vector3();

    // solid rolling snow mass at the base of the front
    this.C = 40;
    this.coreMat = new THREE.MeshStandardMaterial({ color: 0xeef3f9, roughness: 1, metalness: 0 });
    this.core = new THREE.InstancedMesh(assets.clumpGeo, this.coreMat, this.C);
    this.core.castShadow = true;
    this.core.frustumCulled = false;
    scene.add(this.core);
    this.c = Array.from({ length: this.C }, (_, i) => ({
      z: -42 + (i / (this.C - 1)) * 40 + rand(-1, 1), dx: rand(-6, -2.5), r: rand(1.3, 2.8), ph: rand(0, 6.28), spin: rand(1, 2.5),
    }));
    this.t = 0;


  }

  reset(x, course) {
    this.resetFront(x);
    for (let i = 0; i < this.N; i++) this._spawn(i, true);
    for (const d of this.d) this._spawnDebris(d, course, true);
  }

  _spawn(i, prefill) {
    const p = this.p;
    const roll = Math.random();
    const tower = roll < 0.3, hug = roll > 0.62;
    p.dx[i] = rand(-2.5, 0.6);
    p.y[i] = rand(-1, 2.5);
    p.z[i] = rand(-45, 9);
    p.vy[i] = tower ? rand(6, 11) : hug ? rand(0.3, 1.4) : rand(1.5, 3.5);
    p.vdx[i] = tower ? rand(1, 3.5) : rand(-1, 1.2);
    p.size[i] = rand(4, 8);
    p.grow[i] = rand(1.2, 3);
    p.age[i] = 0;
    p.life[i] = rand(4.5, 8);
    p.rot[i] = rand(0, 6.283);
    p.rs[i] = rand(-0.5, 0.5);
    p.shade[i] = rand(0.75, 1.05);
    if (prefill) {
      const a = rand(0, p.life[i]);
      p.age[i] = a;
      p.y[i] += p.vy[i] * a * 0.6;
      p.dx[i] -= a * 3.5;
      p.size[i] += p.grow[i] * a;
    }
  }

  _spawnDebris(d, course, prefill) {
    d.x = this.x + rand(-3, 1);
    d.z = rand(-30, 9) + course.center(d.x);
    d.y = course.surface(d.x) + rand(1, 6);
    const sp = Math.max(this.speed, 14);
    d.vx = sp + rand(2, 8);
    d.vy = rand(2, 9);
    d.vz = rand(-1.5, 1.5);
    d.s = rand(0.08, 0.32);
    d.r = rand(0, 6);
    if (prefill) { const a = rand(0, 1); d.x += d.vx * a * 0.3; d.y += d.vy * a * 0.5; }
  }

  setNearFade(a, b) { this.mat.uniforms.uNear.value.set(a, b); }

  update(dt, course, camPos) {
    const drift = Math.max(this.speed, 14);
    const p = this.p, off = this.offsets, par = this.params;
    for (let i = 0; i < this.N; i++) {
      p.age[i] += dt;
      if (p.age[i] > p.life[i]) this._spawn(i, false);
      p.y[i] += p.vy[i] * dt;
      p.vy[i] *= 1 - 0.35 * dt;
      p.vdx[i] *= 1 - 0.6 * dt;
      p.dx[i] += (p.vdx[i] - drift * (0.16 + 0.12 * Math.min(1, p.y[i] / 10))) * dt;
      p.size[i] += p.grow[i] * dt;
      p.rot[i] += p.rs[i] * dt;
      const x = this.x + p.dx[i];
      const s = p.size[i];
      off[i * 3] = x;
      off[i * 3 + 1] = course.surface(x) + p.y[i] + s * 0.32;
      off[i * 3 + 2] = p.z[i] + course.center(x); // the front follows the winding run
      const fadeIn = Math.min(1, p.age[i] / 0.5);
      const fadeOut = Math.min(1, (p.life[i] - p.age[i]) / 1.6);
      par[i * 4] = s;
      par[i * 4 + 1] = p.rot[i];
      par[i * 4 + 2] = p.shade[i] * (0.62 + 0.38 * clamp(p.y[i] / 12, 0, 1));
      par[i * 4 + 3] = fadeIn * fadeOut * 0.95;
    }
    this.offAttr.needsUpdate = true;
    this.parAttr.needsUpdate = true;

    const { _m, _q, _e, _v, _s } = this;
    for (let i = 0; i < this.D; i++) {
      const d = this.d[i];
      d.vy -= 9.8 * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      d.r += dt * 4;
      if (d.y < course.surface(d.x) - d.s || d.x > this.x + 14) this._spawnDebris(d, course, false);
      _q.setFromEuler(_e.set(d.r, d.r * 0.7, 0));
      this.debris.setMatrixAt(i, _m.compose(_v.set(d.x, d.y, d.z), _q, _s.setScalar(d.s)));
    }
    this.debris.instanceMatrix.needsUpdate = true;

    this.t += dt;
    for (let i = 0; i < this.C; i++) {
      const c = this.c[i];
      const x = this.x + c.dx + Math.sin(this.t * 1.3 + c.ph) * 0.8;
      const cz = c.z + course.center(x);
      let r = c.r * (1 + Math.sin(this.t * 2 + c.ph) * 0.12);
      if (camPos) { // shrink solid snow masses that would sit on the camera
        const d = Math.hypot(x - camPos.x, cz - camPos.z);
        r *= Math.min(1, Math.max(0, (d - 3) / 7));
      }
      _q.setFromEuler(_e.set(0, c.ph, -this.t * c.spin));
      this.core.setMatrixAt(i, _m.compose(_v.set(x, course.surface(x) + r * 0.45, cz), _q, _s.setScalar(r)));
    }
    this.core.instanceMatrix.needsUpdate = true;
  }
}
