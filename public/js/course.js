// The endless downhill course: slope profile, crevasses (gaps) and obstacles spread across the run.
import { mulberry32 } from './noise.js';

export const LIP = 8;            // length of the take-off kicker before a crevasse
export const TRACK_HALF = 7;     // rideable half-width of the run (z)
export const INTRO_END = 60;     // side-view intro (~4 s)
const FIRST_HAZARD = 118;
const APPROACH = 46; // at least a second at a fast boosted pace
const GAP_RUNOUT = 158; // flight off a kicker, followed by grounded reaction time
const LOG_RUNOUT = 104;
const S0 = 0.30, S1 = 0.52, D = 4000; // slope steepens from ~17deg to ~27deg over distance
const snap = (v) => Math.round(v * 2) / 2; // align to the terrain grid (0.5m)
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
    this.genX = 0;
    this.bends = [];
    this.zones = [{ x: 0, hw: TRACK_HALF, k: 0 }];
    this.centerEnd = 0;
    this.side = this.rand() < 0.5 ? -1 : 1;
    this.deck = [];
    this.rockChance = 0.3 + this.rand() * 0.45;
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
  _bendAt(x) {
    this.ensure(x);
    const B = this.bends;
    let lo = 0, hi = B.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (B[m].x1 <= x) lo = m + 1; else hi = m; }
    return lo < B.length ? B[lo] : null; // first bend ending after x
  }

  // lateral (z) position of the middle of the run at distance x
  center(x) {
    if (x <= FIRST_HAZARD) return 0;
    const b = this._bendAt(x);
    if (!b) return this.centerEnd;
    if (x <= b.x0) return b.c0; // on the straight before this turn
    const ri = b.xa - b.x0, ro = b.x1 - b.xb, S = b.S;
    if (x < b.xa) return b.c0 + S * ri * easeI((x - b.x0) / ri);
    if (x < b.xb) return b.c0 + S * (ri / 2 + (x - b.xa));
    const t = (x - b.xb) / ro;
    return b.c0 + S * (ri / 2 + (b.xb - b.xa) + ro * (t - easeI(t)));
  }

  // dz/dx of the centre line: how hard the run is turning here (tan of its heading)
  centerSlope(x) {
    if (x <= FIRST_HAZARD) return 0;
    const b = this._bendAt(x);
    if (!b || x <= b.x0) return 0;
    if (x < b.xa) return b.S * ease((x - b.x0) / (b.xa - b.x0));
    if (x < b.xb) return b.S;
    return b.S * (1 - ease((x - b.xb) / (b.x1 - b.xb)));
  }

  maxTurn(xa, xb) { let m = 0; for (let x = xa; x <= xb; x += 2) m = Math.max(m, Math.abs(this.centerSlope(x))); return m; }

  // ---------- width of the run ----------
  _zoneAt(x) {
    this.ensure(x);
    const Z = this.zones;
    let lo = 0, hi = Z.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (Z[m + 1].x <= x) lo = m + 1; else hi = m; }
    const a = Z[lo], b = Z[Math.min(lo + 1, Z.length - 1)];
    const t = b.x > a.x ? Math.min(1, Math.max(0, (x - a.x) / (b.x - a.x))) : 0;
    return [a, b, t * t * (3 - 2 * t)];
  }

  // rideable half-width of the run at x
  halfWidth(x) {
    const s = this.centerSlope(x), widen = Math.sqrt(1 + s * s); // keep the true width through turns
    if (x <= FIRST_HAZARD) return TRACK_HALF * widen;
    const [a, b, t] = this._zoneAt(x);
    return (a.hw + (b.hw - a.hw) * t) * widen;
  }
  // 0 = open slope, 1 = canyon between rock walls
  canyon(x) { if (x <= FIRST_HAZARD) return 0; const [a, b, t] = this._zoneAt(x); return a.k + (b.k - a.k) * t; }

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

  _obstacle(kind, x, z) {
    const r = this.rand, diff = this.difficulty(x);
    let o;

    if (kind === 'rock') { const k = (0.8 + r() * 0.45); o = { kind, x, z, h: (0.75 + r() * 0.55 + diff * 0.35) * k, r: (0.7 + r() * 0.45) * k, v: Math.floor(r() * 4), rot: r() * 6.28 }; }
    else if (kind === 'tree') o = { kind, x, z, h: (1.7 + r() * 0.5 + diff * 0.3) * (0.85 + r() * 0.35), r: 0.5, rot: r() * 6.28 };
    else o = { kind: 'log', x, z: 0, h: 0.62, r: 0.31, rot: 0, full: true };
    o.half = o.full ? this.halfWidth(x) + 1.35 : o.kind === 'rock' ? o.r : 0.7; // lateral half-width for collisions
    o.z += this.center(x); // patterns are laid out across the run; place them on its centre line
    o.hit = false; o.wobble = 0; o.mesh = null;
    return o;
  }

  _next() {
    const r = this.rand, start = this.genX;
    // Shuffle a whole set so difficult turns, technical lines and jumps all
    // survive the clearance rules, even in a short sample of an endless course.
    if (!this.deck.length) {
      this.deck = ['gap', 'log', 'gate', 'slalom', 'canyon', 'cluster', 'scatter'];
      for (let i = this.deck.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [this.deck[i], this.deck[j]] = [this.deck[j], this.deck[i]];
      }
    }
    const kind = this.deck.pop();
    const x = snap(start + (start === 0 ? FIRST_HAZARD : APPROACH + r() * 14));
    const diff = this.difficulty(x);
    const canyon = kind === 'canyon';
    const nitro = kind === 'scatter' && x - this.lastPickup > 650;
    let maneuverLength = 8;
    if (kind === 'slalom') maneuverLength = 64;
    if (kind === 'gap') maneuverLength = GAP_RUNOUT;
    if (kind === 'log') maneuverLength = LOG_RUNOUT;
    if (canyon) maneuverLength = 26 + APPROACH;
    if (nitro) maneuverLength = 100;

    // Publish the geometry before placing objects. Geometry queries within this
    // section then see exactly the same path during rendering and replay.
    const turn = x + maneuverLength + APPROACH;
    if (r() < 0.7) this.side *= -1;
    if (Math.abs(this.centerEnd) > 45) this.side = -Math.sign(this.centerEnd);
    const deg = this.side * (12 + r() * (25 + 16 * diff));
    const slope = Math.tan(deg * Math.PI / 180);
    const easeIn = 26 + Math.abs(deg) * 0.28, hold = 10 + r() * 20;
    const xa = turn + easeIn, xb = xa + hold, end = xb + easeIn;
    this.bends.push({ x0: turn, xa, xb, x1: end, c0: this.centerEnd, S: slope, deg });
    this.centerEnd += slope * (easeIn + hold);
    this.genX = end + (canyon ? APPROACH + 26 : 0);
    const zones = this.zones;
    if (canyon) {
      const hw = 3.2 + r() * 0.9;
      zones.push({ x, hw: TRACK_HALF, k: 0 }, { x: x + 26, hw, k: 1 },
        { x: end + APPROACH, hw, k: 1 }, { x: this.genX, hw: TRACK_HALF, k: 0 });
    } else {
      zones.push({ x: end, hw: TRACK_HALF, k: 0 });
    }

    if (kind === 'gap') {
      this.gaps.push({ x0: x, x1: x + snap(4 + r() * 2 + diff * 2.5), lip: 1.15 + r() * 0.45 });
    } else if (kind === 'log') {
      this.obstacles.push(this._obstacle('log', x, 0));
    } else if (nitro) {
      this.pickups.push({ x, z: this.center(x) + (r() - 0.5) * 5, taken: false, mesh: null });
      this.lastPickup = x;
    } else if (canyon) {
      // The first wall-side rock comes only after the entrance has settled.
      const at = x + 26 + APPROACH;
      this.obstacles.push(this._obstacle('rock', at, this.side * (this.halfWidth(at) - 1.4)));
    } else {
      this._pattern(kind, x, diff);
    }
  }

  _pattern(kind, x, diff) {
    const r = this.rand;
    const side = r() < 0.5 ? -1 : 1;
    const rockOrTree = () => r() < this.rockChance ? 'rock' : 'tree';
    const add = (at, offset) => this.obstacles.push(this._obstacle(rockOrTree(), at, offset));
    if (kind === 'gate') {
      // Leave a broad offset passage. The straight approach and exit give the
      // rider time to cross back before committing to the next bend.
      for (const z of [-5.6, -2.8, 0, 2.8, 5.6]) {
        if (Math.abs(z - side * 2.8) > 1.5) add(x, z);
      }
    } else if (kind === 'slalom') {
      for (let i = 0; i < 4; i++) add(x + i * (21 - 2 * diff), side * (i % 2 ? -1 : 1) * (2.1 + r()));
    } else {
      const count = kind === 'cluster' ? 4 : 3;
      for (let i = 0; i < count; i++) add(x + i * 2.5, side * (2.3 + r() * 3.2));
    }
  }

  prune(xMin) {
    while (this.bends.length > 1 && this.bends[0].x1 < xMin) this.bends.shift();
    while (this.zones.length > 1 && this.zones[1].x <= xMin) this.zones.shift();
    while (this.obstacles.length && this.obstacles[0].x < xMin) this.obstacles.shift();
    while (this.gaps.length && this.gaps[0].x1 < xMin) this.gaps.shift();
    while (this.pickups.length && this.pickups[0].x < xMin) this.pickups.shift();
  }
}
