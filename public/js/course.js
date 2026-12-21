// The endless downhill course: slope profile, crevasses (gaps) and obstacles spread across the run.
import { mulberry32 } from './noise.js';

export const LIP = 8;            // length of the take-off kicker before a crevasse
export const TRACK_HALF = 7;     // rideable half-width of the run (z)
export const INTRO_END = 60;     // side-view intro (~4 s)
const FIRST_HAZARD = 95;         // nothing on the run until the camera is behind the rider
const S0 = 0.30, S1 = 0.52, D = 4000; // slope steepens from ~17deg to ~27deg over distance
const snap = (v) => Math.round(v * 2) / 2; // align to the terrain grid (0.5m)
const BENDS_FROM = 135;
const ZONES_FROM = 190;          // first narrowing comes after a short warm-up          // the run stays straight while the camera swings in behind the rider
const TUNNEL_CLEARANCE = 32;
const SHORT_BEND_LENGTH = 64;
const GENTLE_BEND_SLOPE = Math.tan(6 * Math.PI / 180);
// quintic ease: zero slope AND zero curvature at both ends, so bends flow into straights smoothly
const ease = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const easeI = (t) => t * t * t * t * (t * (t - 3) + 2.5); // integral of ease, 0..0.5

export class Course {
  constructor(seed) {
    this.seed = seed;
    this.rand = mulberry32(seed);
    this.ph = [this.rand() * 6.28, this.rand() * 6.28, this.rand() * 6.28];
    this.gaps = [];
    this.obstacles = [];
    this.pickups = [];
    this.lastPickup = 0;
    this.genX = FIRST_HAZARD;
    this.preparedX = 0;
    this.fast = false;
    // the run's centre line winds left and right: a list of bends {x0, x1, c0, c1}
    this.bends = [];
    this.bendX = BENDS_FROM; this.bendC = 0; this.bendSide = this.rand() < 0.5 ? -1 : 1;
    this.originalBendC = 0;
    this.bendRand = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    this.longStraights = []; this.lastLongStraight = 0;
    // the run's width changes too: wide open slope, narrow chutes and walled canyons.
    // keyframes {x, hw (half-width), k (0 = open slope, 1 = canyon with rock walls)}
    this.zones = [{ x: 0, hw: TRACK_HALF, k: 0 }, { x: ZONES_FROM, hw: TRACK_HALF, k: 0 }];
    this.zoneRand = mulberry32((seed ^ 0x51ed270b) >>> 0);
    // every run gets its own personality: different mixes of rocks/trees, patterns, gaps and pacing
    const r = this.rand;
    this.style = {
      rockP: 0.3 + r() * 0.5,          // share of rocks vs trees
      logW: 0.4 + r() * 1.2,           // relative weights of each pattern
      gateW: 0.5 + r() * 1.5,
      scatterW: 0.5 + r() * 1.2,
      slalomW: 0.3 + r() * 1.3,
      clusterW: 0.3 + r() * 1.0,
      gapP: 0.11 + r() * 0.12,         // crevasse frequency
      spacing: 0.8 + r() * 0.45,       // tight or roomy runs
      rockScale: 0.85 + r() * 0.35,
      treeScale: 0.85 + r() * 0.35,
    };
  }

  difficulty(x) { return Math.min(1, Math.max(0, x) / 3500); }

  base(x) {
    const s = S1 * x - (S1 - S0) * D * (1 - Math.exp(-x / D));
    const p = this.ph;
    return -s + 1.6 * Math.sin(x * 0.045 + p[0]) + 0.7 * Math.sin(x * 0.11 + p[1]) + 0.25 * Math.sin(x * 0.31 + p[2]);
  }

  // ---------- the winding centre line of the run ----------
  // Each turn swings the run's heading to an angle, holds it, then swings back:
  // {x0, xa, xb, x1, c0, S}: ease in over x0..xa, hold slope S (= tan angle) over xa..xb, ease out to x1.
  _bendsTo(x) {
    const r = this.bendRand;
    while (this.bendX < x) {
      const at = this.bendX, diff = this.difficulty(at);
      const prev = this.bends[this.bends.length - 1];
      // later on, turns come back to back more often
      const linked = prev && r() < 0.15 + diff * 0.3;
      let straight = linked ? 0 : 10 + r() * (40 - diff * 25);
      // every so often a long straight: where a nitro canister can sit with room to use it
      if (at > 300 && at - this.lastLongStraight > 620) {
        straight = 110 + r() * 30;
        this.longStraights.push({ x0: at, x1: at + straight, used: false });
        this.lastLongStraight = at;
      }
      // pick a turn size; big ones get more common the further you go
      const W = [
        ['gentle', 0.3 - diff * 0.15],
        ['medium', 0.36],
        ['sharp', 0.22 + diff * 0.12],
        ['huge', at > 600 ? 0.1 + diff * 0.14 : 0],
      ];
      let roll = r() * W.reduce((a, w) => a + w[1], 0), kind = 'medium';
      for (const [n, w] of W) { if ((roll -= w) < 0) { kind = n; break; } }
      let deg, ri, ro, hold;
      if (kind === 'gentle') { deg = 8 + r() * 10; ri = 20 + r() * 15; ro = 20 + r() * 15; hold = r() * 20; }
      else if (kind === 'medium') { deg = 18 + r() * 14; ri = 15 + r() * 11; ro = 15 + r() * 11; hold = 8 + r() * 22; }
      else if (kind === 'sharp') { deg = 35 + r() * 13; ri = 16 + r() * 8; ro = 16 + r() * 8; hold = 10 + r() * 25; }
      else { deg = 50 + r() * 12; ri = 20 + r() * 6 + (1 - diff) * 5; ro = 20 + r() * 8; hold = 8 + r() * 14; }
      // mostly alternate direction; sometimes two the same way. Drift back if the run has wandered off
      if (r() < 0.68) this.bendSide = -this.bendSide;
      if (Math.abs(this.originalBendC) > 45) this.bendSide = -Math.sign(this.originalBendC);
      const x0 = at + straight, xa = x0 + ri, xb = xa + hold, x1 = xb + ro;
      const originalSlope = this.bendSide * Math.tan(deg * Math.PI / 180);
      // Keep the fast tunnel straight through its walls. Short bends outside
      // the tunnel can still ease the rider toward the next section.
      this._zonesTo(x1 + TUNNEL_CLEARANCE);
      let slope = Math.abs(originalSlope);
      for (const [i, zone] of this.zones.entries()) {
        if (!zone.straight) continue;
        const start = this.zones[i - 1]?.x ?? zone.x;
        const end = this.zones[i + 1]?.x ?? zone.x;
        if (start < x1 && end > x0) {
          slope = 0;
          break;
        }
        if (start < x1 + TUNNEL_CLEARANCE && end > x0 - TUNNEL_CLEARANCE) {
          slope = x1 - x0 <= SHORT_BEND_LENGTH ? Math.min(slope, GENTLE_BEND_SLOPE) : 0;
        }
      }
      const side = Math.abs(this.bendC) > 45 ? -Math.sign(this.bendC) : this.bendSide;
      const S = slope === 0 ? 0 : side * slope;
      const b = { x0, xa, xb, x1, c0: this.bendC, S, originalSlope, deg: Math.round(Math.atan(S) * 180 / Math.PI) };
      this.bends.push(b);
      this.bendC = b.c0 + S * (ri / 2 + hold + ro / 2);
      this.originalBendC += originalSlope * (ri / 2 + hold + ro / 2);
      this.bendX = x1;
    }
  }

  _bendAt(x) {
    this._bendsTo(x + 1);
    const B = this.bends;
    let lo = 0, hi = B.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (B[m].x1 <= x) lo = m + 1; else hi = m; }
    return lo < B.length ? B[lo] : null; // first bend ending after x
  }

  // lateral (z) position of the middle of the run at distance x
  center(x) {
    if (x <= BENDS_FROM) return 0;
    const b = this._bendAt(x);
    if (!b) return this.bendC;
    if (x <= b.x0) return b.c0; // on the straight before this turn
    const ri = b.xa - b.x0, ro = b.x1 - b.xb, S = b.S;
    if (x < b.xa) return b.c0 + S * ri * easeI((x - b.x0) / ri);
    if (x < b.xb) return b.c0 + S * (ri / 2 + (x - b.xa));
    const t = (x - b.xb) / ro;
    return b.c0 + S * (ri / 2 + (b.xb - b.xa) + ro * (t - easeI(t)));
  }

  // dz/dx of the centre line: how hard the run is turning here (tan of its heading)
  centerSlope(x, original = false) {
    if (x <= BENDS_FROM) return 0;
    const b = this._bendAt(x);
    if (!b || x <= b.x0) return 0;
    const slope = original ? b.originalSlope : b.S;
    if (x < b.xa) return slope * ease((x - b.x0) / (b.xa - b.x0));
    if (x < b.xb) return slope;
    return slope * (1 - ease((x - b.xb) / (b.x1 - b.xb)));
  }

  // Use the original course shape for hurdle selection so speed changes the
  // route around the hurdles without changing their seeded mix or spacing.
  _originalMaxTurn(xa, xb) {
    let max = 0;
    for (let x = xa; x <= xb; x += 2) max = Math.max(max, Math.abs(this.centerSlope(x, true)));
    return max;
  }

  // ---------- width of the run ----------
  _zonesTo(x) {
    const r = this.zoneRand, Z = this.zones;
    while (Z[Z.length - 1].x < x) {
      const last = Z[Z.length - 1];
      const diff = this.difficulty(last.x);
      const roll = r();
      let hw, k = 0, len;
      if (last.k < 0.5 && roll < 0.2 + diff * 0.2) { hw = 2.8 + r() * 0.8; k = 1; len = 45 + r() * 65; } // canyon
      else if (roll < 0.55) { hw = 3.6 + r() * 1.3; len = 40 + r() * 60; }                            // narrow chute
      else { hw = 5.2 + r() * (TRACK_HALF - 5.2); len = (60 + r() * 110) * (1 - diff * 0.4); }          // open slope
      const T = k || last.k ? 18 : 12; // walls rise over a longer stretch
      const straight = k === 1 && this.fast;
      Z.push({ x: last.x + T, hw, k, straight }, { x: last.x + T + len, hw, k, straight });
    }
  }

  _zoneAt(x) {
    this._zonesTo(x + 1);
    const Z = this.zones;
    let lo = 0, hi = Z.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (Z[m + 1].x <= x) lo = m + 1; else hi = m; }
    const a = Z[lo], b = Z[Math.min(lo + 1, Z.length - 1)];
    const t = b.x > a.x ? Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x))) : 0;
    return [a, b, t * t * (3 - 2 * t)];
  }

  // rideable half-width of the run at x
  halfWidth(x, original = false) {
    const s = this.centerSlope(x, original), widen = Math.sqrt(1 + s * s); // keep the true width through turns
    if (x <= ZONES_FROM) return TRACK_HALF * widen;
    const [a, b, t] = this._zoneAt(x);
    return (a.hw + (b.hw - a.hw) * t) * widen;
  }
  // 0 = open slope, 1 = canyon between rock walls
  canyon(x) { if (x <= ZONES_FROM) return 0; const [a, b, t] = this._zoneAt(x); return a.k + (b.k - a.k) * t; }

  slopeBase(x) { return S1 - (S1 - S0) * Math.exp(-x / D); }

  _gapIdx(x) {
    const g = this.gaps;
    let lo = 0, hi = g.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (g[m].x1 <= x) lo = m + 1; else hi = m;
    }
    return lo;
  }

  gapAt(x) {
    const g = this.gaps[this._gapIdx(x)];
    return g && x > g.x0 && x < g.x1 ? g : null;
  }

  surface(x) {
    const g = this.gaps[this._gapIdx(x)];
    if (g) {
      const d = g.x0 - x;
      if (d < 0) return this.base(g.x0) + g.lip;
      if (d < LIP) { const t = 1 - d / LIP; return this.base(x) + g.lip * t * t; }
    }
    return this.base(x);
  }

  ground(x) { return this.gapAt(x) ? null : this.surface(x); }
  gapBottom(g) { return this.base(g.x0) + g.lip - 24; }

  ensure(xMax) { while (this.genX < xMax) this._next(); }

  // Only the fixed-step run extends the route. Terrain draws completed chunks
  // from this horizon, so render timing cannot affect generation or replays.
  prepare(xMax, fast = false) {
    if (xMax <= this.preparedX) return;
    this.fast = fast;
    this.ensure(xMax);
    this._bendsTo(xMax + 2);
    this._zonesTo(xMax + 2);
    this.preparedX = xMax;
  }

  _obstacle(kind, x, z) {
    const r = this.rand, diff = this.difficulty(x);
    let o;
    const st = this.style;
    if (kind === 'rock') { const k = st.rockScale * (0.8 + r() * 0.45); o = { kind, x, z, h: (0.75 + r() * 0.55 + diff * 0.35) * k, r: (0.7 + r() * 0.45) * k, v: Math.floor(r() * 4), rot: r() * 6.28 }; }
    else if (kind === 'tree') o = { kind, x, z, h: (1.7 + r() * 0.5 + diff * 0.3) * st.treeScale * (0.85 + r() * 0.35), r: 0.5, rot: r() * 6.28 };
    else o = { kind: 'log', x, z: 0, h: 0.62, r: 0.38, rot: (r() - 0.5) * 0.12, full: true };
    o.half = o.full ? 99 : o.kind === 'rock' ? o.r : 0.7; // lateral half-width for collisions
    o.z += this.center(x); // patterns are laid out across the run; place them on its centre line
    o.hit = false; o.wobble = 0; o.mesh = null;
    return o;
  }

  _next() {
    const r = this.rand, st = this.style;
    const x = this.genX;
    const diff = this.difficulty(x);
    if (x > 150 && r() < st.gapP + diff * 0.12 && this._originalMaxTurn(x, x + LIP + 20) < 0.36) {
      const w = snap(4 + r() * 2 + diff * 3.5);
      const x0 = snap(x + LIP);
      this.gaps.push({ x0, x1: x0 + w, lip: 1.3 + r() * 0.7 });
      this.genX = x0 + w + 16 + r() * 14 * (1 - diff * 0.5);
      return;
    }

    const group = [];
    const pick = () => (r() < st.rockP ? 'rock' : 'tree');
    const W = TRACK_HALF - 0.5;
    const hwHere = this.halfWidth(x, true), inCanyon = this.canyon(x) > 0.3;
    const pats = [['log', st.logW], ['gate', st.gateW], ['scatter', st.scatterW], ['slalom', st.slalomW], ['cluster', st.clusterW]];
    let roll = r() * pats.reduce((a, p) => a + p[1], 0), pat = 'scatter';
    for (const [name, w] of pats) { if ((roll -= w) < 0) { pat = name; break; } }
    let len = 6; // how far along the run this pattern stretches

    if (pat === 'gate' && hwHere < 5) pat = 'scatter'; // no room to thread a gate in a chute
    if (inCanyon) {
      // inside a canyon: a log to jump, a boulder hugging one wall, or a clear run
      const q = r();
      if (q < 0.35) group.push(this._obstacle('log', x, 0));
      else if (q < 0.8) {
        const o = this._obstacle('rock', x, 0);
        const side = r() < 0.5 ? -1 : 1;
        o.r = Math.min(o.r, 0.75); o.half = o.r;
        o.z += side * (this.halfWidth(x) - o.r - 0.1); // leaves a lane on the other side
        o.wall = true;
        group.push(o);
      }
    } else if (pat === 'log') {
      group.push(this._obstacle('log', x, 0));
    } else if (pat === 'gate') {
      // a line of hazards across the run with one gap to thread
      const gapC = (r() * 2 - 1) * (TRACK_HALF - 2);
      const gapW = 3.4 - diff * 0.8;
      for (let z = -W; z <= W; z += 2.3 + r() * 0.6) {
        if (Math.abs(z - gapC) < gapW / 2 + 0.9) continue;
        group.push(this._obstacle(pick(), x + (r() - 0.5) * 1.2, z));
      }
    } else if (pat === 'slalom') {
      // alternating hazards left/right: weave through them
      const n = 3 + Math.floor(r() * (2 + diff * 3));
      const step = 9 + r() * 5 - diff * 2;
      let side = r() < 0.5 ? -1 : 1;
      for (let i = 0; i < n; i++) {
        group.push(this._obstacle(pick(), x + i * step, side * (1.5 + r() * 3)));
        side = -side;
      }
      len = n * step;
    } else if (pat === 'cluster') {
      // a tight clump on one side, leaving a lane on the other
      const c = (r() < 0.5 ? -1 : 1) * (2 + r() * 3);
      const n = 3 + Math.floor(r() * 3);
      for (let i = 0; i < n; i++) group.push(this._obstacle(pick(), x + r() * 5, Math.max(-W, Math.min(W, c + (r() - 0.5) * 4))));
    } else {
      const n = 1 + Math.floor(r() * (2 + diff * 2));
      for (let i = 0; i < n; i++) group.push(this._obstacle(pick(), x + r() * 6, (r() * 2 - 1) * W));
    }
    // squeeze the pattern into the run's width where it narrows; drop what won't fit
    const fitted = group.filter((o) => {
      if (o.full || o.wall) return true;
      const hw = this.halfWidth(o.x);
      if (this.canyon(o.x) > 0.3) return false;
      const c = this.center(o.x), lim = hw - o.half - 0.35;
      if (this.halfWidth(o.x, true) - o.half - 0.35 < 0.6) return false;
      const local = (o.z - c) * Math.min(1, (hw - 0.4) / W);
      o.z = c + Math.max(-lim, Math.min(lim, local));
      return true;
    });
    fitted.sort((a, b) => a.x - b.x);
    this.obstacles.push(...fitted);

    let spacing = (16 + r() * 18) * (1 - 0.35 * diff) * st.spacing;
    if (r() < 0.1 + diff * 0.12) spacing = 10 + r() * 3;
    this.genX = x + len + spacing;

    // rare nitro canister: only on a straight, with a long clear run ahead to use the burst on
    const NITRO_CLEAR = 85; // metres of straight, hazard-free run after the canister
    this._bendsTo(this.genX + 26);
    const ls = this.longStraights.find((q) => !q.used && q.x1 - NITRO_CLEAR > this.genX - 20);
    if (ls && x - this.lastPickup > 250 && this.genX + 25 >= ls.x0) {
      const px = Math.max(this.genX - 8, ls.x0 + 12);
      if (px + NITRO_CLEAR <= ls.x1 && this._originalMaxTurn(px - 10, px + NITRO_CLEAR) < 0.12) {
        ls.used = true;
        this.lastPickup = x;
        this.pickups.push({ x: px, z: (r() * 2 - 1) * Math.max(0.5, this.halfWidth(px) * 0.55) + this.center(px), taken: false, mesh: null });
        this.genX = Math.max(this.genX, px + NITRO_CLEAR); // no obstacles or crevasses in that stretch
      } else if (this.genX > ls.x1) ls.used = true;
    }
  }

  prune(xMin) {
    while (this.bends.length > 1 && this.bends[0].x1 < xMin) this.bends.shift();
    while (this.zones.length > 1 && this.zones[1].x <= xMin) this.zones.shift();
    while (this.longStraights.length && this.longStraights[0].x1 < xMin) this.longStraights.shift();
    while (this.obstacles.length && this.obstacles[0].x < xMin) this.obstacles.shift();
    while (this.gaps.length && this.gaps[0].x1 < xMin) this.gaps.shift();
    while (this.pickups.length && this.pickups[0].x < xMin) this.pickups.shift();
  }
}
