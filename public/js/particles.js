// Soft point-sprite particles: board spray, impact puffs, and ambient snowfall.
import * as THREE from 'three';

const VERT = /* glsl */`
attribute float aSize;
attribute float aAlpha;
uniform float uScale;
varying float vAlpha;
#include <fog_pars_vertex>
void main() {
  vAlpha = aAlpha;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(0.1, -mvPosition.z);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
uniform sampler2D map;
uniform vec3 uColor;
varying float vAlpha;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(map, gl_PointCoord);
  float a = t.a * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

function makeMaterial(tex, color) {
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
    uScale: { value: 600 },
    uColor: { value: color },
  }]);
  uniforms.map = { value: tex };
  return new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true });
}

export class ParticlePool {
  constructor(scene, max, tex) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max).fill(1);
    this.life = new Float32Array(max).fill(1);
    this.size0 = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    this.mat = makeMaterial(tex, new THREE.Color(1.35, 1.38, 1.45));
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
  }

  setScale(s) { this.mat.uniforms.uScale.value = s; }

  emit(x, y, z, vx, vy, vz, size, life, grow = 1) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.size0[i] = size; this.grow[i] = grow;
    this.age[i] = 0; this.life[i] = life;
  }

  clear() { this.age.fill(1); this.life.fill(1); this.alpha.fill(0); this.alphaAttr.needsUpdate = true; }

  update(dt) {
    const drag = 1 - 1.8 * dt;
    for (let i = 0; i < this.max; i++) {
      if (this.age[i] >= this.life[i]) { this.alpha[i] = 0; continue; }
      this.age[i] += dt;
      const j = i * 3;
      this.vel[j] *= drag; this.vel[j + 2] *= drag;
      this.vel[j + 1] = this.vel[j + 1] * drag - 4 * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      const k = this.age[i] / this.life[i];
      this.size[i] = this.size0[i] + this.grow[i] * this.age[i];
      this.alpha[i] = Math.min(1, this.age[i] * 12) * (1 - k) * 0.75;
    }
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }
}

// Ambient snowfall in a box that travels with the camera; wind blows downhill (+x).
export class Snowfall {
  constructor(scene, tex, count = 3500) {
    this.count = count;
    this.box = new THREE.Vector3(90, 50, 55);
    const pos = new Float32Array(count * 3);
    this.speed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.box.x;
      pos[i * 3 + 1] = (Math.random() - 0.5) * this.box.y;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.box.z;
      this.speed[i] = 0.6 + Math.random() * 1.2;
    }
    const geo = new THREE.BufferGeometry();
    this.attr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.attr);
    const mat = new THREE.PointsMaterial({ size: 0.11, map: tex, transparent: true, depthWrite: false, color: 0xffffff, opacity: 0.9, sizeAttenuation: true });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.t = 0;
  }

  update(dt, cam, windX, windZ) {
    this.t += dt;
    const p = this.attr.array, b = this.box;
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      p[j] += (windX + Math.sin(this.t + i) * 0.6) * dt;
      p[j + 1] -= this.speed[i] * dt;
      p[j + 2] += (windZ + Math.cos(this.t * 0.7 + i) * 0.3) * dt;
      // wrap relative to the camera
      const rx = p[j] - cam.x, ry = p[j + 1] - cam.y, rz = p[j + 2] - cam.z;
      if (rx > b.x / 2) p[j] -= b.x; else if (rx < -b.x / 2) p[j] += b.x;
      if (ry > b.y / 2) p[j + 1] -= b.y; else if (ry < -b.y / 2) p[j + 1] += b.y;
      if (rz > b.z / 2) p[j + 2] -= b.z; else if (rz < -b.z / 2) p[j + 2] += b.z;
    }
    this.attr.needsUpdate = true;
  }
}
