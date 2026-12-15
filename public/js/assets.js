// Procedural meshes: snow-laden pines, rocks, logs, snow clumps.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { noise3, fbm3, smoothstep } from './noise.js';

const SNOW = [0.92, 0.95, 1.0];
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function setColors(geo, fn) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const arr = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    arr.set(fn(pos.getX(i), pos.getY(i), pos.getZ(i), nor.getX(i), nor.getY(i), nor.getZ(i)), i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
}

function makeRock(seed) {
  let geo = new THREE.IcosahedronGeometry(1, 10);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);
  const pos = geo.attributes.position;
  const o = seed * 17.31;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let r = 1 + 0.34 * fbm3(x * 1.1 + o, y * 1.1, z * 1.1, 4) + 0.06 * noise3(x * 5 + o, y * 5, z * 5);
    // faceted, fractured look
    r = r * 0.75 + Math.round(r * 7) / 7 * 0.25;
    x *= r; y *= r; z *= r;
    if (y < -0.25) y = -0.25 + (y + 0.25) * 0.15; // flat-ish base buried in snow
    pos.setXYZ(i, x * 1.15, y * 0.78, z);
  }
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const hgt = bb.max.y - bb.min.y;
  const ext = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2;
  geo.translate(0, -bb.min.y, 0);
  geo.scale(1 / ext, 1 / hgt, 1 / ext);
  geo.computeVertexNormals();
  setColors(geo, (x, y, z, nx, ny) => {
    const n = noise3(x * 3 + o, y * 3, z * 3);
    const g = 0.22 + 0.09 * n + 0.05 * noise3(x * 11, y * 11, z * 11 + o);
    let c = [g * 0.95, g * 0.97, g * 1.03];
    if (noise3(x * 2 + 9, y * 2, z * 2) > 0.35) c = mix3(c, [0.35, 0.33, 0.25], 0.5); // lichen
    const snow = smoothstep(0.62, 0.85, ny + 0.4 * noise3(x * 2.5 + o, y * 2.5, z * 2.5) + y * 0.15);
    return mix3(c, SNOW, snow);
  });
  return geo;
}

function makeTree() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.11, 0.24, 3.4, 9, 2);
  trunk.translate(0, 1.7, 0);
  setColors(trunk, () => [0.20, 0.14, 0.10]);
  parts.push(trunk);
  const layers = 8;
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const r = 2.7 * (1 - t) + 0.35;
    const h = 2.3 - t * 0.7;
    const yb = 1.5 + i * 1.02;
    const cone = new THREE.ConeGeometry(r, h, 18, 4, false);
    const pos = cone.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      let x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
      const rr = Math.hypot(x, z);
      const ang = Math.atan2(z, x);
      const jag = 1 + 0.16 * noise3(x * 1.4 + i * 7.1, y * 1.4, z * 1.4) + 0.12 * Math.sin(ang * 9 + i * 2.3);
      x *= jag; z *= jag;
      const rim = rr / r;
      y -= rim * rim * 0.45; // drooping, snow-heavy branches
      pos.setXYZ(k, x, y + yb + h / 2, z);
    }
    cone.computeVertexNormals();
    setColors(cone, (x, y, z, nx, ny) => {
      const needle = [0.035 + 0.02 * noise3(x * 3, y * 3, z * 3), 0.085 + 0.03 * noise3(x * 2, y * 2 + 5, z * 2), 0.055];
      if (ny < 0) return needle.map((v) => v * 0.6);
      const s = smoothstep(-0.05, 0.25, noise3(x * 1.8 + i, y * 1.8, z * 1.8) * 0.9 - 0.12 + ny * 0.3);
      return mix3(needle, SNOW, s);
    });
    parts.push(cone);
  }
  const geo = mergeGeometries(parts);
  geo.computeBoundingBox();
  return geo;
}

function makeLog() {
  const geo = new THREE.CylinderGeometry(0.31, 0.29, 4.2, 16, 6);
  geo.rotateX(Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 1 + 0.06 * noise3(x * 4, y * 4, z * 0.8);
    pos.setXYZ(i, x * n, y * n, z);
  }
  geo.computeVertexNormals();
  setColors(geo, (x, y, z, nx, ny, nz) => {
    if (Math.abs(nz) > 0.9) return [0.55, 0.42, 0.30];
    const bark = 0.16 + 0.05 * noise3(x * 6, y * 6, z * 3);
    const s = smoothstep(0.2, 0.55, ny + 0.25 * noise3(z * 2, x * 2, 3));
    return mix3([bark, bark * 0.75, bark * 0.55], SNOW, s);
  });
  return geo;
}

function makeClump() {
  let geo = new THREE.IcosahedronGeometry(1, 5);
  geo.deleteAttribute('normal'); geo.deleteAttribute('uv');
  geo = mergeVertices(geo);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const r = 1 + 0.3 * noise3(x * 2, y * 2, z * 2);
    pos.setXYZ(i, x * r, y * r, z * r);
  }
  geo.computeVertexNormals();
  return geo;
}

export function makeAssets() {
  const rockGeos = [0, 1, 2, 3].map(makeRock);
  const treeGeo = makeTree();
  const logGeo = makeLog();
  const clumpGeo = makeClump();
  const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0 });
  const logMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.9, metalness: 0 });
  return { rockGeos, treeGeo, treeHeight: treeGeo.boundingBox.max.y, logGeo, clumpGeo, rockMat, treeMat, logMat, snowMat };
}
