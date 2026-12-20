import { STEP } from './run.js';

export class FrameClock {
  remainder = 0;

  get alpha() { return Math.max(0, Math.min(1, this.remainder / STEP)); }

  reset() { this.remainder = 0; }

  advance(elapsed, simulate) {
    const duration = Math.min(elapsed, 0.25);
    this.remainder += duration;
    while (this.remainder + 1e-12 >= STEP) {
      simulate(STEP);
      this.remainder -= STEP;
    }
    return duration;
  }
}

// The renderer samples the last two physics poses, then gives the scene graph
// back to the simulation at its exact fixed-step transforms.
export class RenderPose {
  constructor(root) {
    this.nodes = [];
    root.traverse(object => this.nodes.push({
      object,
      previousPosition: object.position.clone(),
      previousRotation: object.quaternion.clone(),
      currentPosition: object.position.clone(),
      currentRotation: object.quaternion.clone(),
    }));
  }

  capture() {
    for (const node of this.nodes) {
      node.previousPosition.copy(node.object.position);
      node.previousRotation.copy(node.object.quaternion);
      node.parent = node.object.parent;
    }
  }

  apply(alpha) {
    for (const { object, parent, previousPosition, previousRotation, currentPosition, currentRotation } of this.nodes) {
      currentPosition.copy(object.position);
      currentRotation.copy(object.quaternion);
      if (object.parent !== parent) continue;
      object.position.lerpVectors(previousPosition, currentPosition, alpha);
      object.quaternion.slerpQuaternions(previousRotation, currentRotation, alpha);
    }
  }

  restore() {
    for (const { object, currentPosition, currentRotation } of this.nodes) {
      object.position.copy(currentPosition);
      object.quaternion.copy(currentRotation);
    }
  }
}
