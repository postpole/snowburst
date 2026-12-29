import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Scene, Vector3 } from 'three';
import { openScoreStore } from '../score-store.js';
import { FrameClock, RenderPose } from '../public/js/timing.js';
import { Course } from '../public/js/course.js';
import { makeAssets } from '../public/js/assets.js';
import { CHUNK, Terrain } from '../public/js/terrain.js';
import { Player } from '../public/js/player.js';
import { landingLevel } from '../public/js/audio.js';
import { AvalancheFront } from '../public/js/avalanche.js';
import { Run, STEP } from '../public/js/run.js';
import { decodeInput, recordInput } from '../public/js/replay.js';
import { verifyRun } from '../verify-run.js';

test('fast downhill jumps still distinguish a tap, a short hold, and a full hold', () => {
  const levels = [0, 12, 100].map(heldTicks => {
    const course = new Course(1);
    course.prepare(260);
    const player = new Player();
    player.reset(0, course);
    player.start(course);
    player.speed = 26;

    for (let tick = 0; tick < 150; tick++) {
      const ev = player.update(STEP, { jumpPressed: tick === 0, jumpHeld: tick <= heldTicks }, course);
      if (ev.land !== undefined) return landingLevel(ev.landingHeight, ev.jumpHold, ev.land);
    }
    assert.fail('The rider did not land');
  });
  assert.deepEqual(levels, [0, 1, 2]);
  assert.equal(landingLevel(4, 0, 10), 2, 'a high drop still sounds hard without a held jump');
});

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
  assert.equal(JSON.parse(await readFile(file)).scores.length, 50);
  assert.equal((await openScoreStore(file)).top()[0].score, 51);
});

test('global averages count unique runs below the cutoff and survive migration and restart', async t => {
  const file = await scoreFile(t);
  const old = Array.from({ length: 50 }, (_, i) => ({ name: 'Legacy rider', score: 150 - i }));
  await writeFile(file, JSON.stringify(old));
  const board = await openScoreStore(file);
  assert.deepEqual(board.snapshot(), {
    top: old.slice(0, 10),
    stats: { runs: 0, averageScore: null, averageDistance: null },
  });

  const low = { name: 'Rider', score: 20, distance: 10, runId: 'low' };
  const high = { name: 'Rider', score: 200, distance: 50, runId: 'high' };
  const [result] = await Promise.all([board.submit(low), board.submit(high), board.submit(low)]);
  assert.equal(result.rank, null);
  const reopened = await openScoreStore(file);
  const expected = { top: [high, ...old.slice(0, 9)], stats: { runs: 2, averageScore: 110, averageDistance: 30 } };
  assert.deepEqual(reopened.snapshot(), expected);
  assert.deepEqual(await reopened.submit(low), { rank: null, ...expected });
});

test('failed writes leave the previous board visible and the queue can retry', async t => {
  const file = await scoreFile(t);
  const board = await openScoreStore(file);
  const first = { name: 'First', score: 5, distance: 3, runId: 'first' };
  const second = { name: 'Second', score: 6, distance: 4, runId: 'second' };
  await board.submit(first);
  await mkdir(file + '.tmp');
  await assert.rejects(board.submit(second));
  assert.deepEqual(board.top(), [first]);
  assert.deepEqual(board.snapshot().stats, { runs: 1, averageScore: 5, averageDistance: 3 });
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

test('rider position and pose move smoothly between physics ticks at 144 Hz', () => {
  const rider = new Player(new Scene());
  const pose = new RenderPose(rider.root);
  const clock = new FrameClock();
  const speed = 30;
  let distance = 0, angle = 0, lastDrawn = null;
  pose.capture();

  for (let frame = 0; frame < 144; frame++) {
    clock.advance(1 / 144, dt => {
      pose.capture();
      distance += speed * dt;
      angle += dt;
      rider.root.position.x = distance;
      rider.rig.rotation.y = angle;
    });
    pose.apply(clock.alpha);
    if (frame >= 3) {
      const drawn = rider.root.position.x;
      assert.ok(Math.abs(drawn - lastDrawn - speed / 144) < 1e-10);
      assert.ok(Math.abs(rider.rig.rotation.y - drawn / speed) < 1e-10);
    }
    lastDrawn = rider.root.position.x;
    pose.restore();
    assert.equal(rider.root.position.x, distance);
  }
  assert.ok(Math.abs(distance - 60 * speed * STEP) < 1e-10);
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

test('fast tunnels stay straight across speed changes and slow tunnels can still curve', () => {
  const course = new Course(193);
  course.prepare(500);
  const opening = [150, 225, 300, 425].map(x => course.center(x));
  for (let x = 520; x <= 2200; x += 20) course.prepare(x, true);
  for (let x = 2220; x <= 4200; x += 20) course.prepare(x);
  assert.deepEqual([150, 225, 300, 425].map(x => course.center(x)), opening);

  const fastTunnels = course.zones.filter(zone => zone.straight);
  assert.ok(fastTunnels.length > 0);
  for (const [i, zone] of course.zones.entries()) {
    if (!zone.straight) continue;
    for (let x = course.zones[i - 1].x; x < course.zones[i + 1].x; x += 1) {
      assert.equal(course.centerSlope(x), 0);
    }
  }
  assert.ok(course.zones.some(zone => zone.x > 2500 && zone.k === 1 && !zone.straight && course.centerSlope(zone.x) !== 0));
});

test('speed changes tunnel geometry without changing hurdle selection or spacing', () => {
  for (const seed of [7, 23, 193, 2026]) {
    const slow = new Course(seed);
    const fast = new Course(seed);
    for (let x = 260; x <= 4200; x += 20) {
      slow.prepare(x);
      fast.prepare(x, x > 500 && x < 2800);
    }
    const hurdles = course => course.obstacles.map(({ x, kind }) => ({ x, kind }));
    assert.deepEqual(hurdles(fast), hurdles(slow));
    assert.deepEqual(fast.gaps, slow.gaps);
    assert.deepEqual(fast.pickups.map(p => p.x), slow.pickups.map(p => p.x));
  }
});

test('wind moves a ribbon across a chunk boundary without moving its pole attachments', () => {
  const terrain = new Terrain(new Scene(), makeAssets(), { snowColor: null, snowNormal: null, snowRough: null });
  const course = new Course(193);
  course.prepare(425);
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
  assert.deepEqual(await verifyRun(replay), run.ended);
  assert.equal(await verifyRun({ ...replay, ticks: run.ticks - 1 }), null);
  assert.equal(await verifyRun({ ...replay, ticks: run.ticks + 1 }), null);
  player.x += 100;
  assert.equal(run.ended.score, run.ended.distance + run.points);
  assert.notEqual(run.ended.score, run.score);
});

test('a boosted run switches to fast generation and its replay verifies', async () => {
  const course = new Course(68);
  const player = new Player();
  player.reset(0, course);
  player.start(course);
  const run = new Run(player, course, new AvalancheFront());
  const changes = [];
  let fast = false;
  while (!run.ended && run.ticks < 4000) {
    const cycle = Math.floor(Math.max(0, run.ticks - 318) / 330);
    const input = decodeInput(cycle % 2 === 0 ? 4 : 0);
    recordInput(changes, run.ticks, input);
    run.advance(input);
    fast ||= run.fastRoute;
  }
  assert.ok(fast && run.ended);
  assert.deepEqual(await verifyRun({ seed: course.seed, ticks: run.ticks, changes }), run.ended);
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
