// Procedurally generated PBR textures (no external image assets needed).
import * as THREE from 'three';
import { mulberry32 } from './noise.js';

// Tileable value-noise fBm on a size x size grid, result in [0,1].
function tileable(size, basePeriod, octaves, seed, persistence = 0.5) {
  const rand = mulberry32(seed);
  const out = new Float32Array(size * size);
  let amp = 1, tot = 0;
  for (let o = 0; o < octaves; o++) {
    const p = basePeriod * (1 << o);
    const lat = new Float32Array(p * p);
    for (let i = 0; i < lat.length; i++) lat[i] = rand();
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * p, iy = Math.floor(fy), ty = fy - iy;
      const sy = ty * ty * (3 - 2 * ty), y0 = iy % p, y1 = (iy + 1) % p;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * p, ix = Math.floor(fx), tx = fx - ix;
        const sx = tx * tx * (3 - 2 * tx), x0 = ix % p, x1 = (ix + 1) % p;
        const a = lat[y0 * p + x0], b = lat[y0 * p + x1];
        const c = lat[y1 * p + x0], d = lat[y1 * p + x1];
        const top = a + (b - a) * sx, bot = c + (d - c) * sx;
        out[y * size + x] += amp * (top + (bot - top) * sy);
      }
    }
    tot += amp; amp *= persistence;
  }
  for (let i = 0; i < out.length; i++) out[i] /= tot;
  return out;
}

function normalFrom(h, size, strength) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const d = h[((y - 1 + size) % size) * size + x];
      const u = h[((y + 1) % size) * size + x];
      const nx = (l - r) * strength, ny = (d - u) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      data[i] = (nx / len * 0.5 + 0.5) * 255;
      data[i + 1] = (ny / len * 0.5 + 0.5) * 255;
      data[i + 2] = (nz / len * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  return data;
}

function dataTex(data, size, srgb, repeat = true) {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function makeTextures() {
  // ---------- Snow ----------
  const S = 512;
  const dunes = tileable(S, 4, 5, 11);
  const grain = tileable(S, 64, 3, 12, 0.55);
  const h = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x;
      // wind-blown ripples (sastrugi) warped by the dune field
      const rip = Math.sin(((x / S) * 10 + (y / S) * 2 + dunes[i] * 3) * Math.PI * 2) * 0.5 + 0.5;
      h[i] = dunes[i] * 0.6 + rip * 0.12 + grain[i] * 0.28;
    }
  }
  const snowNormal = dataTex(normalFrom(h, S, 9), S, false);

  const rand = mulberry32(99);
  const col = new Uint8Array(S * S * 4);
  const rough = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const v = 0.88 + 0.12 * dunes[i] + 0.04 * (grain[i] - 0.5);
    col[i * 4] = Math.min(255, v * 0.965 * 255);
    col[i * 4 + 1] = Math.min(255, v * 0.982 * 255);
    col[i * 4 + 2] = Math.min(255, v * 255);
    col[i * 4 + 3] = 255;
    let r = 0.62 + 0.25 * grain[i];
    if (rand() < 0.006) r = 0.08; // ice crystal glints
    rough[i * 4] = 255;
    rough[i * 4 + 1] = r * 255;
    rough[i * 4 + 2] = 0;
    rough[i * 4 + 3] = 255;
  }
  const snowColor = dataTex(col, S, true);
  const snowRough = dataTex(rough, S, false);

  // ---------- Cloud puff (avalanche powder) ----------
  const C = 128;
  const cn = tileable(C, 4, 5, 21);
  const cdat = new Uint8Array(C * C * 4);
  for (let y = 0; y < C; y++) {
    for (let x = 0; x < C; x++) {
      const i = y * C + x;
      const dx = (x / (C - 1)) * 2 - 1, dy = (y / (C - 1)) * 2 - 1;
      const r = Math.hypot(dx, dy);
      const n = cn[i];
      const edge = 1 - Math.min(1, Math.max(0, (r + (n - 0.5) * 0.7 - 0.25) / 0.75));
      const a = edge * edge * (3 - 2 * edge);
      // faux self-shadowing: brighter on top
      const lum = Math.min(1, Math.max(0, 0.55 + dy * 0.35 + (n - 0.5) * 0.9));
      cdat[i * 4] = lum * 255;
      cdat[i * 4 + 1] = lum * 255;
      cdat[i * 4 + 2] = lum * 255;
      cdat[i * 4 + 3] = a * 255;
    }
  }
  const cloud = dataTex(cdat, C, false, false);
  cloud.wrapS = cloud.wrapT = THREE.ClampToEdgeWrapping;

  // ---------- soft flake / spray dot ----------
  const F = 64;
  const fdat = new Uint8Array(F * F * 4);
  for (let y = 0; y < F; y++) {
    for (let x = 0; x < F; x++) {
      const dx = (x / (F - 1)) * 2 - 1, dy = (y / (F - 1)) * 2 - 1;
      const r = Math.hypot(dx, dy);
      const a = Math.max(0, 1 - r);
      const i = (y * F + x) * 4;
      fdat[i] = fdat[i + 1] = fdat[i + 2] = 255;
      fdat[i + 3] = Math.pow(a, 1.6) * 255;
    }
  }
  const flake = dataTex(fdat, F, false, false);
  flake.wrapS = flake.wrapT = THREE.ClampToEdgeWrapping;

  return { snowNormal, snowColor, snowRough, cloud, flake };
}
