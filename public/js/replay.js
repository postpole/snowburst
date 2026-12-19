import { STEP } from './run.js';

const buttons = ['left', 'right', 'boost', 'brake', 'jumpHeld', 'jumpPressed'];
const tricks = [null, 'back', 'front', 'spin', 'roll'];
export const MAX_TICKS = 4 * 3600 / STEP;
export function recordInput(changes, tick, input) {
  let mask = tricks.indexOf(input.trick) << buttons.length;
  buttons.forEach((button, bit) => { if (input[button]) mask |= 1 << bit; });
  if ((changes.at(-1)?.[1] ?? 0) !== mask) changes.push([tick, mask]);
}

export function decodeInput(mask) {
  const input = { trick: tricks[mask >> buttons.length] };
  buttons.forEach((button, bit) => { input[button] = Boolean(mask & (1 << bit)); });
  return input;
}

export function validReplay(replay) {
  if (!replay || !Number.isInteger(replay.seed) || replay.seed < 0 || replay.seed > 0xffffffff) return false;
  if (!Number.isInteger(replay.ticks) || replay.ticks < 1 || replay.ticks > MAX_TICKS || !Array.isArray(replay.changes)) return false;
  let last = -1, previousMask = 0;
  return replay.changes.every(change => {
    if (!Array.isArray(change) || change.length !== 2) return false;
    const [tick, mask] = change;
    if (!Number.isInteger(tick) || tick <= last || tick >= replay.ticks || !Number.isInteger(mask) || mask < 0 || mask >= tricks.length * 64) return false;
    if (mask === previousMask) return false;
    previousMask = mask;
    last = tick;
    return true;
  });
}
