import { TRICKS } from './player.js';

export const STEP = 1 / 60;
export const INTRO_TICKS = 240;
const SWING_TICKS = 78;
const ROUTE_LOOKAHEAD = 260;
const FAST_ROUTE_SPEED = 28;
const SLOW_ROUTE_SPEED = 25;
const NEAR_TIERS = [
  [0.35, 'INSANE!', 250, 2], [0.8, 'RAZOR CLOSE', 150, 1],
  [1.4, 'CLOSE CALL', 90, 1], [2.2, 'NEAR MISS', 50, 1],
];

// The live game and leaderboard replay advance the same rider, course, and rules.
export class Run {
  constructor(player, course, avalanche) {
    this.player = player;
    this.course = course;
    this.avalanche = avalanche;
    this.ticks = 0;
    this.points = 0;
    this.tricks = 0;
    this.nearCount = 0;
    this.bury = 0;
    this.ended = null;
    this.routeSpeed = 0;
    this.fastRoute = false;
    course.prepare(player.x + ROUTE_LOOKAHEAD);
    this.resetCombo();
  }

  get distance() { return Math.max(0, Math.floor(this.player.x)); }
  get score() { return this.distance + this.points; }

  resetCombo() {
    this.pending = null;
    this.level = 0;
    this.comboPoints = 0;
    this.timer = 0;
    this.window = 1;
  }

  advance(input) {
    if (this.ended) throw new Error('Run already ended');
    const { player, course, avalanche } = this;
    this.ticks++;
    player.steerEnabled = this.ticks > INTRO_TICKS;
    player.boostEnabled = this.ticks >= INTRO_TICKS + SWING_TICKS;
    if (player.onGround || player.state !== 'ride') {
      this.routeSpeed += (player.speed - this.routeSpeed) * (1 - Math.exp(-STEP * 2));
      this.fastRoute = this.routeSpeed >= (this.fastRoute ? SLOW_ROUTE_SPEED : FAST_ROUTE_SPEED);
    }
    course.prepare(player.x + ROUTE_LOOKAHEAD, this.fastRoute);
    const ev = player.update(STEP, input, course);
    if (ev.trickLanded) {
      ev.trickPoints = ev.trickLanded.reduce((sum, key) => sum + TRICKS[key].points, 0) * ev.trickLanded.length;
      this.points += ev.trickPoints;
      this.tricks += ev.trickLanded.length;
    }
    if (ev.bail || ev.wallCrash) this.resetCombo();
    if (ev.fall) {
      this.finish('fall');
      return ev;
    }
    this.obstacles(ev);
    this.updateCombo(ev);
    avalanche.advance(STEP, course, player.x);
    const depth = avalanche.x - player.x;
    if (!player.engulfed && depth > -0.4) {
      player.engulfed = true;
      player.boost = Math.max(player.boost, 0.5);
      ev.engulf = true;
    } else if (player.engulfed && depth < -1.5) {
      player.engulfed = false;
      this.points += 250;
      ev.escape = true;
    }
    if (player.engulfed) this.bury += STEP * (0.11 + Math.max(0, depth) * 0.032) * (player.boosting ? 0.55 : 1);
    else this.bury = Math.max(0, this.bury - STEP * 0.5);
    if (this.bury >= 1 || depth > 20) this.finish('caught');
    if (!this.ended) {
      for (const p of course.pickups) {
        if (p.taken || Math.abs(player.x - p.x) >= 1.3 || Math.abs(player.z - p.z) >= 1.2) continue;
        if (player.y >= course.surface(p.x) + 2.5) continue;
        p.taken = true;
        player.nitro = 3;
        player.boost = 1;
        ev.pickup = p;
      }
    }
    course.prune(player.x - 320);
    return ev;
  }

  finish(reason) {
    this.ended = { reason, score: this.score, distance: this.distance };
    this.resetCombo();
  }

  obstacles(ev) {
    const { player, course } = this;
    if (player.state !== 'ride') return;
    for (const o of course.obstacles) {
      const dx = player.x - o.x;
      if (dx < -3) break;
      if (dx > 3 || o.hit) continue;
      const top = course.surface(o.x) + o.h;
      const dz = Math.abs(player.z - o.z);
      if (Math.abs(dx) < o.r + 0.3 && dz < o.half + 0.3 && player.y < top - 0.15) {
        o.hit = true;
        if (!o.full && dz < o.half * 0.7 + 0.15) player.crash(o, course);
        else player.hit();
        ev.obstacle = o;
        this.resetCombo();
        return;
      }
      if (o.passed || dx <= o.r * 0.5 || player.stumble > 0) continue;
      o.passed = true;
      if (o.full) continue;
      const lateral = dz - o.half - 0.3;
      const clearance = lateral > 0 ? lateral : Math.max(0, player.y - top);
      if (clearance < 2.2 && (!this.pending || clearance < this.pending.clearance)) {
        this.pending = { clearance, delay: this.pending?.delay ?? 0.12 };
      }
    }
  }

  updateCombo(ev) {
    if (this.pending && (this.pending.delay -= STEP) <= 0) {
      const tier = NEAR_TIERS.findIndex(([limit]) => this.pending.clearance <= limit);
      const [, label, base, steps] = NEAR_TIERS[tier];
      this.level = Math.min(5, this.level + steps);
      this.window = 3.2 + (tier === 0 ? 0.6 : 0);
      this.timer = this.window;
      const points = base * this.level;
      this.points += points;
      this.comboPoints += points;
      this.nearCount++;
      ev.near = { tier, points, label };
      this.pending = null;
    }
    if (this.level && (this.timer -= STEP) <= 0) {
      if (this.level >= 2) ev.comboEnded = this.comboPoints;
      this.level = 0;
      this.comboPoints = 0;
    }
  }
}
