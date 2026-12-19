import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Scene, Vector3 } from 'three';
import { openScoreStore } from '../score-store.js';
import { FrameClock } from '../public/js/timing.js';
import { Course } from '../public/js/course.js';
import { makeAssets } from '../public/js/assets.js';
import { CHUNK, Terrain } from '../public/js/terrain.js';
import { Player } from '../public/js/player.js';
import { AvalancheFront } from '../public/js/avalanche.js';
import { Run } from '../public/js/run.js';
import { decodeInput, recordInput } from '../public/js/replay.js';
import { verifyRun } from '../verify-run.js';

async function scoreFile(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'snowburst-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return path.join(dir, 'scores.json');
}

test('concurrent scores persist in order and a run below the cutoff is unranked', async t => {
  const file = await scoreFile(t);
  const board = await openScoreStore(file);
  await Promise.all(Array.from({ length: 50 }, (_, i) => board.submit({ name: 'Rider', score: 2 + i })));
  assert.equal((await board.submit({ name: 'Rider', score: 1 })).rank, null);
  assert.equal(JSON.parse(await readFile(file)).length, 50);
  assert.equal((await openScoreStore(file)).top()[0].score, 51);
});

test('failed writes leave the previous board visible and the queue can retry', async t => {
  const file = await scoreFile(t);
  const board = await openScoreStore(file);
  const first = { name: 'First', score: 5 };
  const second = { name: 'Second', score: 6 };
  await board.submit(first);
  await mkdir(file + '.tmp');
  await assert.rejects(board.submit(second));
  assert.deepEqual(board.top(), [first]);
  assert.deepEqual((await openScoreStore(file)).top(), [first]);
  await rm(file + '.tmp', { recursive: true });
  assert.equal((await board.submit(second)).rank, 1);
});

test('startup preserves unreadable scores and invalid records', async t => {
  const file = await scoreFile(t);
  for (const invalid of ['{', '{}', '[null]']) {
    await writeFile(file, invalid);
    await assert.rejects(openScoreStore(file));
    assert.equal(await readFile(file, 'utf8'), invalid);
  }
});

test('20 FPS advances a full second in bounded physics steps', () => {
  const clock = new FrameClock();
  let time = 0;
  for (let i = 0; i < 20; i++) clock.advance(1 / 20, dt => {
    assert.ok(dt <= 1 / 60);
    time += dt;
  });
  assert.ok(Math.abs(time - 1) < 1e-10);
});

test('pruned course history matches unpruned geometry and hazards', () => {
  const course = new Course(193);
  const reference = new Course(193);
  reference.ensure(21000);
  for (let x = 0; x < 20000; x += 60) {
    course.ensure(x + 400);
    course.prune(x - 320);
    for (const query of ['center', 'halfWidth', 'canyon', 'ground']) {
      assert.equal(course[query](x), reference[query](x));
    }
  }
  assert.ok(course.bends.length < 50 && course.zones.length < 80);
  const upcoming = reference.obstacles.filter(o => o.x >= course.obstacles[0].x && o.x < course.genX - 1);
  assert.deepEqual(course.obstacles.filter(o => o.x < course.genX - 1), upcoming);
});

test('wind moves a ribbon across a chunk boundary without moving its pole attachments', () => {
  const terrain = new Terrain(new Scene(), makeAssets(), { snowColor: null, snowNormal: null, snowRough: null });
  const course = new Course(193);
  terrain.setCourse(course);
  terrain.update(165);

  const boundary = 2 * CHUNK;
  const { ribbons } = terrain.chunks.get(1);
  const { from, to } = ribbons.spans[0];
  assert.ok(from.x < boundary && to.x >= boundary);
  assert.deepEqual(to.toArray(), terrain.chunks.get(2).ribbons.spans[0].from.toArray());
  assert.ok(from.z < course.center(from.x) && to.z < course.center(to.x));

  const positions = ribbons.geometry.attributes.position;
  const spanVertices = positions.count / ribbons.spans.length;
  const vertexAt = index => new Vector3().fromBufferAttribute(positions, index).toArray();
  const attachments = [0, 1, spanVertices - 2, spanVertices - 1];
  const before = attachments.map(vertexAt);
  const center = 2 * Math.floor(spanVertices / 4);
  const stillZ = positions.getZ(center);
  terrain.updateRibbons(0.25, 1, 4, 2);

  assert.deepEqual(attachments.map(vertexAt), before);
  assert.ok(positions.getZ(center) > stillZ + 0.1);
});

test('replay reproduces a completed run and rejects unfinished runs', async () => {
  const course = new Course(23);
  const player = new Player();
  player.reset(0, course);
  player.start(course);
  const run = new Run(player, course, new AvalancheFront());
  const changes = [];
  while (!run.ended && run.ticks < 10000) {
    const input = decodeInput(run.ticks > 200 ? 8 : 0);
    recordInput(changes, run.ticks, input);
    run.advance(input);
  }
  assert.ok(run.ended?.score > 0);
  const replay = { seed: course.seed, changes, ticks: run.ticks };
  assert.equal(await verifyRun(replay), run.ended.score);
  assert.equal(await verifyRun({ ...replay, ticks: run.ticks - 1 }), null);
  assert.equal(await verifyRun({ ...replay, ticks: run.ticks + 1 }), null);
  player.x += 100;
  assert.equal(run.ended.score, run.ended.distance + run.points);
  assert.notEqual(run.ended.score, run.score);
});

test('collision clears queued near miss before it can award points', () => {
  const course = new Course(7);
  const player = new Player();
  player.reset(95, course);
  player.start(course);
  course.ensure(500);
  course.obstacles = [course._obstacle('tree', 95, 0)];
  const run = new Run(player, course, new AvalancheFront());
  run.pending = { clearance: 0, delay: 0 };
  assert.ok(run.advance(decodeInput(0)).obstacle);
  assert.equal(run.pending, null);
  assert.equal(run.points, 0);
});
