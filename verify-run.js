import { setImmediate as yieldToRequests } from 'node:timers/promises';
import { Course } from './public/js/course.js';
import { Player } from './public/js/player.js';
import { AvalancheFront } from './public/js/avalanche.js';
import { Run } from './public/js/run.js';
import { decodeInput, validReplay } from './public/js/replay.js';

export async function verifyRun(replay) {
  if (!validReplay(replay)) return null;
  const course = new Course(replay.seed);
  const player = new Player();
  const front = new AvalancheFront();
  player.reset(0, course);
  player.start(course);
  const run = new Run(player, course, front);
  let input = decodeInput(0), index = 0;
  while (run.ticks < replay.ticks && !run.ended) {
    const change = replay.changes[index];
    if (change && change[0] === run.ticks) {
      input = decodeInput(change[1]);
      index++;
    }
    run.advance(input);
    if (run.ticks % 600 === 0) await yieldToRequests();
  }
  return run.ticks === replay.ticks && run.ended ? run.ended.score : null;
}
