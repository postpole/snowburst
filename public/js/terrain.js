// Streams terrain chunks (snow slope + crevasses), background forest and on-track obstacles.
import * as THREE from 'three';
import { fbm2, noise2, smoothstep, clamp, mulberry32 } from './noise.js';
import { TRACK_HALF } from './course.js';
import { Ribbons } from './ribbons.js';

export const CHUNK = 60;
const DX = 0.5;
const POLE_STEP = 7;
const POLE_CLEARANCE = POLE_STEP / 2;
const POLE_HEIGHT = 1.5;
const RIBBON_HEIGHT = 0.98;
// Cross-section rows, in "nominal" metres from the centre line: ±7 is the run's edge. Rows inside
// the run are squeezed to its actual width; rows outside keep their spacing beyond the edge, with
// extra rows just past it so canyon walls come out crisp.
const ZROWS = [-120, -95, -75, -58, -45, -35, -27, -21, -17, -14, -12, -10.5, -9.4, -8.6, -8, -7.5, -7,
  -5.6, -4.2, -2.8, -1.4, 0, 1.4, 2.8, 4.2, 5.6,
  7, 7.5, 8, 8.6, 9.4, 10.5, 12, 14, 17, 21, 26, 32, 40, 50, 62, 78, 98, 120];
const rowZ = (u, hw) => (Math.abs(u) <= 7 ? u * hw / 7 : Math.sign(u) * (hw + Math.abs(u) - 7));
const ROCK = [0.42, 0.43, 0.47];

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);

export class Terrain {
  constructor(scene, assets, tex) {
    this.scene = scene;
    this.assets = assets;
    this.chunks = new Map();
    this.course = null;
    this.mat = new THREE.MeshStandardMaterial({
      map: tex.snowColor,
      normalMap: tex.snowNormal,
      normalScale: new THREE.Vector2(0.7, 0.7),
      roughnessMap: tex.snowRough,
      roughness: 1,
      metalness: 0,
      vertexColors: true,
    });
    // slalom-style marker poles along both edges of the run, so bends read from a distance
    this.poleGeo = new THREE.CylinderGeometry(0.035, 0.035, POLE_HEIGHT, 6).translate(0, POLE_HEIGHT / 2, 0);
    this.poleMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.5 });
    this.ribbonMat = new THREE.MeshStandardMaterial({ color: 0xe8432e, side: THREE.DoubleSide, roughness: 0.9 });
    this.ribbonSway = 0;
  }

  setCourse(course) {
    for (const i of [...this.chunks.keys()]) this._remove(i);
    this.course = course;
    this.pending = null;
  }

  // height of the terrain relative to the run, at distance z across from its centre line
  offTrack(x, z, hw, k) {
    const az = Math.abs(z), sh = hw - TRACK_HALF; // shift the open-slope shape in with the edge
    const w = smoothstep(hw + 0.5, hw + 7, az); // flat rideable corridor in the middle
    let o = w * (fbm2(x * 0.035 + 3.1, z * 0.045, 4) * (z < 0 ? 5 : 2.5) + noise2(x * 0.25, z * 0.25) * 0.22);
    o += (1 - w) * noise2(x * 0.18, z * 0.3) * 0.12;
    if (z < 0) o += Math.max(0, -z - 14 - sh) * 0.22;   // slope rises away from the run
    else {                                              // near side: a shallow valley, then a ridge
      o -= Math.min(Math.max(0, z - 9 - sh), 25) * 0.32;
      o += Math.max(0, z - 50) * 0.28;
    }
    if (k > 0) {
      // canyon: near-vertical rock walls either side, jagged and uneven along their length
      const d = az - hw;
      const H = 10 + 4 * noise2(x * 0.02, z < 0 ? 3 : 9) + 2 * fbm2(x * 0.09, z * 0.2, 3);
      const face = smoothstep(0.05, 1.7, d + noise2(x * 0.7, z) * 0.25);
      let wall = face * H + Math.max(0, d - 1.7) * 0.5;
      wall += face * (1 - face) * 4 * noise2(x * 0.45, az * 0.6) * 0.8; // ledges and overhang bumps
      o += (wall - Math.min(0, o)) * k;
    }
    return o;
  }

  heightAt(x, wz) {
    const c = this.course;
    const z = wz - c.center(x); // distance across the run from its centre line
    const hw = c.halfWidth(x), k = c.canyon(x);
    const g = c.gapAt(x);
    if (g) return c.gapBottom(g) + noise2(x * 0.4, z * 0.15) * 2 + this.offTrack(x, z, hw, k) * 0.5;
    return c.surface(x) + this.offTrack(x, z, hw, k);
  }

  update(px) {
    const i0 = Math.floor((px - 190) / CHUNK);
    // Allow for the next ribbon pole and its gap clearance beyond the chunk.
    const i1 = Math.floor((this.course.preparedX - 26) / CHUNK) - 1;
    const current = Math.floor(px / CHUNK);
    // Establish the immediate view before the first render. Stream distant mesh rows
    // over subsequent frames with a small foreground budget.
    for (let i = current - 1; i <= Math.min(current + 1, i1); i++) {
      if (this.chunks.has(i)) continue;
      const build = this.pending?.index === i ? this.pending.build : this._build(i);
      while (!build.next().done) { /* finish the nearby chunk */ }
      if (this.pending?.index === i) this.pending = null;
    }
    const deadline = performance.now() + 2;
    do {
      if (!this.pending) {
        let next = current + 2;
        while (next <= i1 && this.chunks.has(next)) next++;
        if (next > i1) {
          next = current - 2;
          while (next >= i0 && this.chunks.has(next)) next--;
          if (next < i0) break;
        }
        this.pending = { index: next, build: this._build(next) };
      }
      if (this.pending.build.next().done) this.pending = null;
    } while (performance.now() < deadline);
    for (const i of this.chunks.keys()) if (i < i0 - 1 || i > i1 + 1) this._remove(i);
  }

  updateRibbons(dt, time, windX, windZ) {
    // Crosswind drag grows with the square of its speed. Tension limits the
    // bend and the fabric settles toward it instead of snapping with each gust.
    const bend = clamp(windZ * Math.abs(windZ) * 0.16, -0.8, 0.8);
    this.ribbonSway = THREE.MathUtils.damp(this.ribbonSway, bend, 4, dt);
    const speed = Math.hypot(windX, windZ);
    for (const { ribbons } of this.chunks.values()) ribbons?.update(time, speed, this.ribbonSway);
  }

  *_build(i) {
    const c = this.course;
    const x0 = i * CHUNK;
    const group = new THREE.Group();

    // ---------- ground mesh ----------
    const nx = CHUNK / DX + 1, nz = ZROWS.length;
    const N = nx * nz;
    const pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), uv = new Float32Array(N * 2), col = new Float32Array(N * 3);
    for (let j = 0; j < nz; j++) {
      const u = ZROWS[j];
      for (let k = 0; k < nx; k++) {
        const x = x0 + k * DX;
        const idx = j * nx + k;
        const z = rowZ(u, c.halfWidth(x));
        const wz = z + c.center(x); // the whole strip follows the winding run
        const y = this.heightAt(x, wz);
        pos[idx * 3] = x; pos[idx * 3 + 1] = y; pos[idx * 3 + 2] = wz;
        const ex = 0.2, ez = 0.3;
        const hx = (this.heightAt(x + ex, wz) - this.heightAt(x - ex, wz)) / (2 * ex);
        const hz = (this.heightAt(x, wz + ez) - this.heightAt(x, wz - ez)) / (2 * ez);
        const l = Math.hypot(hx, 1, hz);
        nor[idx * 3] = -hx / l; nor[idx * 3 + 1] = 1 / l; nor[idx * 3 + 2] = -hz / l;
        uv[idx * 2] = x * 0.22; uv[idx * 2 + 1] = wz * 0.22;

        const g = c.gapAt(x);
        let r, gg, b;
        if (g) {
          const depth = clamp((c.surface(x) - y) / 22, 0, 1);
          // glacial blue ice in the crevasse walls
          r = 0.32 - depth * 0.28; gg = 0.58 - depth * 0.45; b = 0.82 - depth * 0.5;
        } else {
          const v = 0.95 + 0.05 * noise2(x * 0.02, z * 0.03);
          const hollow = clamp(-noise2(x * 0.06 + 7, z * 0.06) * 0.08, 0, 0.08);
          r = v * (0.97 - hollow); gg = v * (0.985 - hollow * 0.5); b = v;
          // steep faces shed their snow: bare, layered rock on cliffs and canyon walls
          const steep = smoothstep(0.42, 0.62, 1 - 1 / l);
          if (steep > 0) {
            const strata = 0.85 + 0.15 * noise2(x * 0.08, y * 0.9) + 0.06 * noise2(x * 0.6, y * 2.5);
            r += (ROCK[0] * strata - r) * steep; gg += (ROCK[1] * strata - gg) * steep; b += (ROCK[2] * strata - b) * steep;
          }
        }
        col[idx * 3] = r; col[idx * 3 + 1] = gg; col[idx * 3 + 2] = b;
      }
      yield;
    }
    const index = [];
    for (let j = 0; j < nz - 1; j++) {
      for (let k = 0; k < nx - 1; k++) {
        const a = j * nx + k, b = a + 1, cc = a + nx, d = cc + 1;
        index.push(a, cc, b, b, cc, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    const ground = new THREE.Mesh(geo, this.mat);
    ground.receiveShadow = true;
    group.add(ground);

    // ---------- background forest ----------
    const rnd = mulberry32((c.seed ^ (i * 7919)) >>> 0);
    const A = this.assets;
    const trees = [];
    const nearOK = x0 >= 60; // the near side is behind the camera during the side-view intro
    for (let n = 0; n < 220 && trees.length < 110; n++) {
      const x = x0 + rnd() * CHUNK;
      const far = !nearOK || rnd() < 0.55;
      const z = far ? -10.5 - Math.pow(rnd(), 0.8) * 85 : 10.5 + Math.pow(rnd(), 0.9) * 100;
      if (c.gapAt(x) || c.gapAt(x - 3) || c.gapAt(x + 3)) continue;
      // clumpy forest distribution
      if (fbm2(x * 0.02, z * 0.03 + 11, 3) < -0.12 + rnd() * 0.15) continue;
      trees.push([x, z + c.center(x), 0.65 + rnd() * 0.75, rnd() * 6.28]);
    }
    if (trees.length) {
      const inst = new THREE.InstancedMesh(A.treeGeo, A.treeMat, trees.length);
      trees.forEach(([x, z, s, r], n) => {
        _p.set(x, this.heightAt(x, z) - 0.4, z);
        _q.setFromAxisAngle(_yAxis, r);
        _s.set(s, s * (0.9 + (n % 5) * 0.06), s);
        inst.setMatrixAt(n, _m.compose(_p, _q, _s));
      });
      inst.castShadow = true;
      inst.receiveShadow = true;
      inst.computeBoundingSphere();
      group.add(inst);
    }

    // scattered boulders (background + a few small ones near the camera)
    const rocks = [];
    for (let n = 0; n < 14; n++) {
      const x = x0 + rnd() * CHUNK;
      const near = rnd() < 0.35;
      const z = near ? 9 + rnd() * 12 : -10 - rnd() * 60;
      if (c.gapAt(x)) continue;
      rocks.push([x, z + c.center(x), near ? 0.3 + rnd() * 0.5 : 0.8 + rnd() * 2.6, rnd() * 6.28, Math.floor(rnd() * 4)]);
    }
    // rockfall piled at the foot of canyon walls (kept just outside the rideable lane)
    for (let x = x0 + rnd() * 3; x < x0 + CHUNK; x += 2.5 + rnd() * 4) {
      if (c.canyon(x) < 0.6 || c.gapAt(x)) continue;
      const side = rnd() < 0.5 ? -1 : 1, s = 0.35 + rnd() * 0.6;
      const z = c.center(x) + side * (c.halfWidth(x) + 0.25 + s * 0.7);
      rocks.push([x, z, s, rnd() * 6.28, Math.floor(rnd() * 4)]);
    }
    for (let v = 0; v < 4; v++) {
      const list = rocks.filter((r) => r[4] === v);
      if (!list.length) continue;
      const inst = new THREE.InstancedMesh(A.rockGeos[v], A.rockMat, list.length);
      list.forEach(([x, z, s, r], n) => {
        _p.set(x, this.heightAt(x, z) - s * 0.25, z);
        _q.setFromAxisAngle(_yAxis, r);
        _s.set(s * 1.3, s, s * 1.1);
        inst.setMatrixAt(n, _m.compose(_p, _q, _s));
      });
      inst.castShadow = true; inst.receiveShadow = true;
      inst.computeBoundingSphere();
      group.add(inst);
    }

    // ---------- edge marker poles and ribbons ----------
    const poles = [[], []];
    const spans = [];
    const end = x0 + CHUNK;
    let previous = null;
    // Look ahead for the next pole even if it belongs to the following chunk.
    // Each span belongs to the chunk that contains its first pole.
    for (let x = Math.ceil(x0 / POLE_STEP) * POLE_STEP; x < end + 3 * POLE_STEP; x += POLE_STEP) {
      if (x < 100 || [x - POLE_CLEARANCE, x, x + POLE_CLEARANCE].some(at => c.gapAt(at) || c.canyon(at) > 0.2)) {
        previous = null;
        if (x >= end) break;
        continue;
      }
      const cz = c.center(x), turn = Math.abs(c.centerSlope(x)), hw = c.halfWidth(x);
      if (turn < 0.04 && Math.round(x / POLE_STEP) % 3) continue; // sparse on straights, dense through bends
      const anchors = [-1, 1].map((side, n) => {
        const z = cz + side * (hw + 1.6);
        const y = this.heightAt(x, z) - 0.1;
        if (x < end) poles[n].push([x, z, y]);
        return new THREE.Vector3(x, y + RIBBON_HEIGHT, z);
      });
      if (previous) anchors.forEach((to, n) => spans.push({ from: previous[n], to }));
      if (x >= end) break;
      previous = anchors;
    }
    poles.forEach(list => {
      if (!list.length) return;
      const inst = new THREE.InstancedMesh(this.poleGeo, this.poleMat, list.length);
      _q.identity(); _s.set(1, 1, 1);
      list.forEach(([x, z, y], k) => inst.setMatrixAt(k, _m.compose(_p.set(x, y, z), _q, _s)));
      inst.castShadow = true;
      inst.computeBoundingSphere();
      group.add(inst);
    });
    const ribbons = spans.length ? new Ribbons(spans, this.ribbonMat) : null;
    if (ribbons) group.add(ribbons);

    // ---------- on-track obstacles ----------
    for (const o of c.obstacles) {
      if (o.x < x0 || o.x >= x0 + CHUNK) continue;
      o.base = c.surface(o.x);
      let mesh;
      if (o.kind === 'rock') {
        mesh = new THREE.Mesh(A.rockGeos[o.v], A.rockMat);
        mesh.scale.set(o.r * 1.1, o.h + 0.12, o.r);
        mesh.position.set(o.x, o.base - 0.12, o.z);
      } else if (o.kind === 'tree') {
        const s = o.h / A.treeHeight;
        mesh = new THREE.Mesh(A.treeGeo, A.treeMat);
        mesh.scale.setScalar(s);
        mesh.position.set(o.x, o.base - 0.05, o.z);
      } else {
        mesh = new THREE.Mesh(A.logGeo, A.logMat);
        mesh.scale.z = 16 / 4.2; // spans the whole run: must be jumped
        mesh.position.set(o.x, o.base + 0.24, o.z);
      }
      mesh.rotation.y = o.rot;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      o.mesh = mesh;
      group.add(mesh);
    }

    this.scene.add(group);
    this.chunks.set(i, { group, geo, ribbons });
  }

  _remove(i) {
    const ch = this.chunks.get(i);
    if (!ch) return;
    this.scene.remove(ch.group);
    ch.geo.dispose();
    ch.ribbons?.geometry.dispose();
    ch.group.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
    this.chunks.delete(i);
  }
}
