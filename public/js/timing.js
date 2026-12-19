import { STEP } from './run.js';

export class FrameClock {
  remainder = 0;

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
