import * as THREE from 'three';

const SEGMENTS = 10;
const HALF_WIDTH = 0.055;
const PROFILE = Array.from({ length: SEGMENTS + 1 }, (_, i) => {
  const t = i / SEGMENTS;
  return { t, weight: 4 * t * (1 - t) };
});

// One mesh per terrain chunk. The attachment points are the zero-displacement
// ends of every span, so wind never pulls the cloth away from a pole.
export class Ribbons extends THREE.Mesh {
  constructor(spans, material) {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(spans.length * PROFILE.length * 6);
    const indices = [];
    for (let i = 0; i < spans.length; i++) {
      const first = i * PROFILE.length * 2;
      for (let j = 0; j < SEGMENTS; j++) {
        const vertex = first + j * 2;
        indices.push(vertex, vertex + 1, vertex + 2, vertex + 1, vertex + 3, vertex + 2);
      }
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setIndex(indices);
    super(geometry, material);
    this.spans = spans;
    this.update(0, 0, 0);
    geometry.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    geometry.computeBoundingSphere();
    geometry.boundingSphere.radius += 2; // room for the strongest gust
  }

  update(time, windSpeed, sway) {
    const positions = this.geometry.attributes.position;
    const flutter = Math.min(0.24, windSpeed * 0.035);
    let vertex = 0;
    for (const { from, to } of this.spans) {
      const length = from.distanceTo(to);
      const sag = Math.min(0.46, length * 0.025);
      for (const { t, weight } of PROFILE) {
        const x = THREE.MathUtils.lerp(from.x, to.x, t);
        const phase = time * 9 - x * 1.05;
        const wave = flutter * Math.sin(phase) * weight;
        const y = THREE.MathUtils.lerp(from.y, to.y, t) - sag * weight + wave * 0.46;
        const z = THREE.MathUtils.lerp(from.z, to.z, t) + sway * weight + wave;
        const twist = wave * 4;
        const edgeY = HALF_WIDTH * Math.cos(twist), edgeZ = HALF_WIDTH * Math.sin(twist);
        positions.setXYZ(vertex++, x, y + edgeY, z + edgeZ);
        positions.setXYZ(vertex++, x, y - edgeY, z - edgeZ);
      }
    }
    positions.needsUpdate = true;
    this.geometry.computeVertexNormals();
  }
}
