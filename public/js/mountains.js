// Distant mountain ranges: rings of ridgelines centred on the camera, so they surround the
// rider from every viewpoint (side view and chase view) and never run out.
import * as THREE from 'three';

function ridge(a, seed, h) {
  // a = angle around the ring; integer harmonics keep it seamless
  let y = 0.5 + 0.22 * Math.sin(a * 5 + seed) + 0.13 * Math.sin(a * 11 + seed * 2.1)
    + 0.08 * Math.sin(a * 23 + seed * 3.7) + 0.04 * Math.sin(a * 53 + seed * 1.3);
  y = Math.pow(Math.max(0, y), 1.6) + 0.02 * Math.sin(a * 131 + seed) + 0.012 * Math.sin(a * 307);
  return y * h;
}

export class Mountains {
  constructor(scene, haze, sunDir) {
    this.layers = [];
    const cfgs = [
      { R: 750, h: 300, seed: 1.7, haze: 0.5, yoff: -170 },
      { R: 1400, h: 620, seed: 4.2, haze: 0.72, yoff: -300 },
    ];
    const snow = new THREE.Color(0.97, 0.98, 1.0), rock = new THREE.Color(0.42, 0.46, 0.55), out = new THREE.Color();
    const n = new THREE.Vector3();
    for (const c of cfgs) {
      const cols = 1400, rows = 28;
      const geo = new THREE.PlaneGeometry(1, 1, cols, rows);
      const pos = geo.attributes.position;
      const ang = new Float32Array(pos.count), vt = new Float32Array(pos.count);
      for (let i = 0; i < pos.count; i++) {
        const a = (pos.getX(i) + 0.5) * Math.PI * 2;
        const v = pos.getY(i) + 0.5; // 0 bottom .. 1 top
        const H = ridge(a, c.seed, c.h);
        const relief = (Math.sin(a * 29 + v * 4 + c.seed) * 0.5 + Math.sin(a * 67 - v * 6 + Math.sin(a * 13) * 2) * 0.3) * v;
        const r = c.R + relief * 45;
        // wind so the faces point inwards (towards the camera)
        pos.setXYZ(i, Math.sin(a) * r, v * (H + 80), Math.cos(a) * r);
        ang[i] = a; vt[i] = v;
      }
      geo.computeVertexNormals();
      const nor = geo.attributes.normal;
      const colors = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const a = ang[i], v = vt[i];
        const streak = Math.sin(a * 41 + Math.sin(v * 6 + a * 9) * 3 + c.seed) * 0.5 + Math.sin(a * 97 + v * 5 + Math.sin(a * 17) * 2) * 0.5;
        const rk = Math.min(1, Math.max(0, (streak - 0.45) * 3)) * (v > 0.3 ? 0.55 : 0);
        n.fromBufferAttribute(nor, i);
        // shading from the camera-facing side, whichever way the winding produced the normal
        const nx = n.x * Math.sin(a) + n.z * Math.cos(a) > 0 ? -1 : 1;
        n.multiplyScalar(nx);
        const shade = 0.72 + 0.28 * Math.max(0, n.dot(sunDir));
        out.copy(snow).lerp(rock, rk).multiplyScalar(shade).lerp(haze, c.haze + (1 - v) * 0.3);
        colors.set([out.r, out.g, out.b], i * 3);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = -1;
      scene.add(mesh);
      this.layers.push({ mesh, ...c });
    }
  }

  update(cam) {
    for (const L of this.layers) L.mesh.position.set(cam.x, cam.y + L.yoff, cam.z);
  }
}
