// Procedural, IK-driven snowboarder + downhill physics.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp } from './noise.js';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _u = new THREE.Vector3(), _p = new THREE.Vector3();
const _mInv = new THREE.Matrix4();
const G = 9.8;
// Snappy, low jumps: a heavier pull in the air than plain gravity. A flat-ground hop lasts ~0.95 s
// and peaks around 2.4 m.
const G_AIR = 22, JUMP_V = 10.4;
// Crevasse contact: the board reaches this far ahead of the rider's centre, and its nose can
// still bite the far lip when the feet arrive up to CATCH metres below it.
const NOSE = 0.6, CATCH = 0.45, BODY_R = 0.3;
const BANK = 1.3;
// Turning builds up the longer a key is held: a tap nudges the board, holding carves harder.
const TURN_MIN = 1.15, TURN_RATE = 2.4, TURN_RAMP = 0.28, HEADING_MAX = 1.15; // rad/s, rad/s, s, rad (~66°) // width of deep snow beyond the run's edge before the bank

function orient(mesh, a, b) {
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  _u.subVectors(b, a).normalize();
  mesh.quaternion.setFromUnitVectors(UP, _u);
}

// Two-bone IK: root a, target c -> joint position outJ (and outC clamped end).
function ik(a, c, L1, L2, pole, outJ, outC) {
  _u.subVectors(c, a);
  let d = _u.length();
  const maxD = (L1 + L2) * 0.995;
  if (d > maxD) { _u.multiplyScalar(maxD / d); d = maxD; }
  outC.copy(a).add(_u);
  _u.normalize();
  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, L1 * L1 - x * x));
  _p.copy(pole).addScaledVector(_u, -pole.dot(_u)).normalize();
  outJ.copy(a).addScaledVector(_u, x).addScaledVector(_p, h);
}

function capsule(r, len, mat) {
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 14), mat);
  m.castShadow = true;
  return m;
}

const LEG1 = 0.45, LEG2 = 0.45, ARM1 = 0.28, ARM2 = 0.27;
const ANKLE_L = new THREE.Vector3(-0.26, 0.17, 0), ANKLE_R = new THREE.Vector3(0.26, 0.17, 0);
const SHOULDER_L = new THREE.Vector3(-0.2, 0.46, 0), SHOULDER_R = new THREE.Vector3(0.2, 0.46, 0);
const GRAB = new THREE.Vector3(-0.02, 0.03, 0.14);

export class Player {
  constructor(scene) {
    this.scene = scene;
    this.boots = [];
    this.root = new THREE.Group();
    this.rig = new THREE.Group();
    this.root.add(this.rig);
    if (!scene) { this.reset(0, null); return; }
    scene.add(this.root);

    const jacket = new THREE.MeshPhysicalMaterial({ color: 0xc8341c, roughness: 0.72, sheen: 1, sheenRoughness: 0.55, sheenColor: new THREE.Color(0xff9a7a) });
    const jacketDark = new THREE.MeshPhysicalMaterial({ color: 0x2a2f36, roughness: 0.8, sheen: 0.6, sheenColor: new THREE.Color(0x667788) });
    const pants = new THREE.MeshPhysicalMaterial({ color: 0x1d2836, roughness: 0.85, sheen: 0.7, sheenRoughness: 0.6, sheenColor: new THREE.Color(0x5a7090) });
    const glove = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.55 });
    const boot = new THREE.MeshStandardMaterial({ color: 0x2b2b2e, roughness: 0.7 });
    const helmet = new THREE.MeshPhysicalMaterial({ color: 0xeeeeee, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const lens = new THREE.MeshPhysicalMaterial({ color: 0xffa040, metalness: 1, roughness: 0.04, iridescence: 1, iridescenceIOR: 1.6, side: THREE.DoubleSide });
    const black = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.5, side: THREE.DoubleSide });
    const skin = new THREE.MeshPhysicalMaterial({ color: 0xc69276, roughness: 0.55, sheen: 0.3 });
    const boardTop = new THREE.MeshPhysicalMaterial({ color: 0x0d5fb0, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.05 });
    const binding = new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 0.4, metalness: 0.3 });

    // ----- board -----
    this.boardGroup = new THREE.Group();
    this.rig.add(this.boardGroup);
    const shape = new THREE.Shape();
    const L = 0.64, W = 0.135;
    shape.moveTo(-L, -W); shape.lineTo(L, -W);
    shape.absarc(L, 0, W, -Math.PI / 2, Math.PI / 2, false);
    shape.lineTo(-L, W);
    shape.absarc(-L, 0, W, Math.PI / 2, Math.PI * 1.5, false);
    const bgeo = new THREE.ExtrudeGeometry(shape, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2, curveSegments: 20 });
    bgeo.rotateX(-Math.PI / 2);
    const board = new THREE.Mesh(bgeo, boardTop);
    board.position.y = 0.008;
    board.castShadow = true;
    this.boardGroup.add(board);
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.06, 0.25, 2, 0.02), binding);
      b.position.set(sx * 0.26, 0.05, 0);
      b.castShadow = true;
      const bt = new THREE.Mesh(new RoundedBoxGeometry(0.13, 0.17, 0.3, 3, 0.045), boot);
      bt.position.set(sx * 0.26, 0.12, 0.02);
      bt.castShadow = true;
      bt.userData.home = bt.position.clone();
      this.boots.push(bt); // [left, right]
      this.boardGroup.add(b, bt);
    }

    // ----- legs -----
    this.thighL = capsule(0.078, LEG1, pants); this.shinL = capsule(0.062, LEG2, pants);
    this.thighR = capsule(0.078, LEG1, pants); this.shinR = capsule(0.062, LEG2, pants);
    this.rig.add(this.thighL, this.shinL, this.thighR, this.shinR);
    this.pelvis = capsule(0.12, 0.16, pants);
    this.pelvis.geometry.rotateZ(Math.PI / 2);
    this.rig.add(this.pelvis);

    // ----- torso -----
    this.torso = new THREE.Group();
    this.rig.add(this.torso);
    const belly = capsule(0.14, 0.1, jacket); belly.position.y = 0.1; belly.scale.set(1.25, 1, 0.95);
    const chest = capsule(0.155, 0.26, jacket); chest.position.y = 0.3; chest.scale.set(1.32, 1, 0.92);
    const zip = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.4, 0.01), jacketDark); zip.position.set(0, 0.28, 0.145);
    const gaiter = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.09, 0.13, 18), jacketDark); gaiter.position.y = 0.585; gaiter.castShadow = true;
    this.torso.add(belly, chest, zip, gaiter);

    this.head = new THREE.Group();
    this.head.position.set(0, 0.68, 0.01);
    this.torso.add(this.head);
    const headM = new THREE.Mesh(new THREE.SphereGeometry(0.1, 24, 16), skin); headM.scale.set(0.95, 1.12, 1); headM.castShadow = true;
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.128, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.58), helmet);
    helm.position.y = 0.02; helm.scale.set(1, 1, 1.08); helm.castShadow = true;
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.124, 0.124, 0.036, 32, 1, true), black); strap.position.y = 0.0;
    const frame = new THREE.Mesh(new THREE.CylinderGeometry(0.119, 0.119, 0.07, 32, 1, true, -1.15, 2.3), black);
    frame.scale.z = 1.08;
    const lensM = new THREE.Mesh(new THREE.CylinderGeometry(0.123, 0.123, 0.052, 32, 1, true, -1.0, 2.0), lens);
    lensM.scale.z = 1.08;
    this.head.add(headM, helm, strap, frame, lensM);

    // ----- arms -----
    this.upperL = capsule(0.058, ARM1, jacket); this.foreL = capsule(0.05, ARM2, jacket);
    this.upperR = capsule(0.058, ARM1, jacket); this.foreR = capsule(0.05, ARM2, jacket);
    this.handL = new THREE.Mesh(new THREE.SphereGeometry(0.056, 16, 12), glove); this.handL.scale.set(1, 1.1, 1.25);
    this.handR = this.handL.clone();
    this.handL.castShadow = this.handR.castShadow = true;
    this.torso.add(this.upperL, this.foreL, this.upperR, this.foreR, this.handL, this.handR);

    // pose vectors
    this.v = { hipL: new THREE.Vector3(), hipR: new THREE.Vector3(), kneeL: new THREE.Vector3(), kneeR: new THREE.Vector3(),
      ankL: new THREE.Vector3(), ankR: new THREE.Vector3(), elbL: new THREE.Vector3(), elbR: new THREE.Vector3(),
      handL: new THREE.Vector3(), handR: new THREE.Vector3(), tgtL: new THREE.Vector3(), tgtR: new THREE.Vector3() };
    this.poleKneeL = new THREE.Vector3(0.25, 0, 1);
    this.poleKneeR = new THREE.Vector3(-0.25, 0, 1);
    this.poleElbow = new THREE.Vector3(0, -1, -0.6);

    this.reset(0, null);
  }

  reset(x, course) {
    this.endCrash();
    this.crashS = null;
    this.x = x;
    this.y = course ? course.surface(x) : 0;
    this.z = 0; this.vz = 0;
    this.speed = 0;
    this.vx = 0; this.vy = 0;
    this.onGround = true;
    this.airHeight = 0;
    this.jumpHold = 0;
    this.chargingJump = false;
    this.state = 'idle'; // idle | ride | tumble | fall
    this.stumble = 0;
    this.jumpCut = false;
    this.time = 0;
    this.crouchS = 0.3; this.airS = 0; this.leanS = 0.3; this.landComp = 0;
    this.boardAngle = 0; this.boardVel = 0; this.boardTarget = 0;
    this.yaw = 0; this.carve = 0;
    this.offTrack = 0; this.heading = 0; this.turnRate = 0; this.steerHold = 0;
    this.boost = 1; this.boosting = false; this.boostS = 0; this.boostLock = false; this.nitro = 0; this.diving = false;
    this.trick = null; this.combo = [];
    this.steerEnabled = false;
    this.boostEnabled = false; // switched on once the camera has settled behind the rider
    this.engulfed = false;
    this.tumbleX = 0; this.tumbleZ = 0; this.tumbleT = 0;
    this.fallGap = null; this.spinZ = 0; this.spinX = 0; this.settled = false;
    this.root.visible = true;
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(0, 0, 0);
    this.rig.rotation.set(0, 0, 0);
    this.rig.position.set(0, 0, 0);
    this.input = { left: false, right: false, boost: false, brake: false };
    if (this.scene) this._pose(0);
  }

  start(course) {
    this.state = 'ride';
    this.speed = 9;
    this.y = course.surface(this.x);
  }

  hit() { // tripped over an obstacle
    this.stumble = 0.9;
    this.trick = null; this.combo = [];
    if (this.onGround) { this.speed *= 0.35; this.vx = this.speed; }
    else this.vx *= 0.4;
    this.vy = Math.max(this.vy, 0) * 0.3 + 3.2;
    this.vz *= 0.3;
    this.onGround = false;
    this.jumpCut = true;
  }

  update(dt, input, course) {
    const ev = {};
    this.time += dt;
    this.input = input;
    if (this.stumble > 0) this.stumble -= dt;

    if (this.state === 'ride') {
      // ----- steering across the run -----
      // The rider carves: the arrow keys swing the board's heading (0 = straight down the fall line)
      // and the board travels along it. Turning across the slope bleeds speed, like a real board.
      // Let go and the board slowly drifts back towards the fall line; in the air it keeps its line.
      const steer = this.steerEnabled ? (input.right ? 1 : 0) - (input.left ? 1 : 0) : 0;
      const prevHeading = this.heading;
      // how long the key has been held (resets on release or when switching direction)
      this.steerHold = steer && steer === this.steerDir ? this.steerHold + dt : 0;
      this.steerDir = steer;
      const ramp = Math.min(1, this.steerHold / TURN_RAMP);
      const rate = TURN_MIN + (TURN_RATE - TURN_MIN) * ramp * ramp;
      if (!this.steerEnabled) this.heading *= Math.exp(-dt * 4);
      else if (this.onGround && this.stumble <= 0) {
        if (steer) this.heading += steer * rate * dt * (Math.sign(this.heading) === -steer ? 1.32 : 1); // a bit quicker to swing back
        else this.heading *= Math.exp(-dt * 1.1);
      } else if (!this.onGround && steer) this.heading += steer * rate * 0.25 * dt;
      this.heading = clamp(this.heading, -HEADING_MAX, HEADING_MAX);
      this.turnRate = (this.heading - prevHeading) / Math.max(dt, 1e-4);
      if (this.onGround) this.vz = this.speed * Math.sin(this.heading);
      else this.vz = Math.max(1, this.vx) * Math.tan(this.heading);
      const maxVz = Math.max(4, this.speed * 0.6);
      this.z += this.vz * dt;
      const cz = course.center(this.x), hw = course.halfWidth(this.x), wallK = course.canyon(this.x);
      const local = this.z - cz;
      const trackVz = course.centerSlope(this.x) * Math.max(0, this.vx);
      this.offTrack = Math.max(0, Math.abs(local) - hw) * (1 - wallK); // metres into the deep snow
      const edge = hw + (wallK > 0.5 ? 0.15 : BANK);
      if (Math.abs(local) > edge) {
        const side = Math.sign(local);
        const into = (this.vz - trackVz) * side; // how hard we're driving into the edge
        this.z = cz + side * edge;
        if (wallK > 0.5) {
          // canyon wall: glance off the rock
          if (into > 4.5 && this.stumble <= 0) {
            this.stumble = 0.55;
            this.speed *= 0.7;
            this.trick = null; this.combo = [];
            ev.wallCrash = true;
          } else if (into > 1) { this.speed *= 1 - 0.6 * dt; ev.scrape = true; }
          this.vz = trackVz - side * Math.max(0, into) * 0.3;
        } else {
          this.vz = trackVz; // the snow bank stops you sliding further out
          this.offTrack = BANK;
        }
        this.heading = Math.atan2(this.vz, Math.max(1, this.vx)); // the edge turns the board with it
      }
      this.maxVz = maxVz;

      // ----- boost (Shift) -----
      // Once the tank runs dry, Shift does nothing until it's released AND the tank
      // has refilled a little — otherwise regen would flicker boost on/off every frame.
      if (!input.boost) this.boostLock = false;
      const canStart = this.boosting || this.boost >= 0.1;
      this.boosting = !!input.boost && this.boostEnabled && !this.boostLock && canStart && this.boost > 0 && this.onGround && this.stumble <= 0;
      if (this.nitro > 0) this.nitro = Math.max(0, this.nitro - dt);
      if (this.boosting) {
        this.boost = Math.max(0, this.boost - dt * (this.engulfed ? 0.17 : 0.3));
        if (this.boost <= 0) { this.boosting = false; this.boostLock = true; }
      } else this.boost = Math.min(1, this.boost + dt / 1.5); // empty to full in ~1.5 s
      // smoothed 0..1 boost intensity: eases in on start, eases out on release
      this.boostS += ((this.boosting ? 1 : 0) - this.boostS) * (1 - Math.exp(-dt * (this.boosting ? 1.8 : 6))); // eases in over ~1.2 s

      if (this.onGround) {
        this.airHeight = 0;
        this.jumpHold = 0;
        this.chargingJump = false;
        const e = 0.25;
        const og = course.gapAt(this.x); // nose resting on the far lip: read the slope there
        const sx = og ? og.x1 + e : this.x;
        const slope = (course.surface(sx - e) - course.surface(sx + e)) / (2 * e);
        const th = Math.atan(slope), sin = Math.sin(th), cos = Math.cos(th);
        let k = 0.0042, push = 0;
        if (this.boostS > 0.001) { k = 0.0042 - 0.0015 * this.boostS; push = 2.2 * this.boostS; }
        if (this.offTrack > 0) { k += 0.006 + 0.01 * this.offTrack / BANK; push *= 0.5; } // ploughing through powder
        if (input.brake) { k = 0.02; push = 0; }
        if (this.stumble > 0) { k = 0.012; push = 0; }
        if (this.nitro > 0 && this.stumble <= 0) { k = Math.min(k, 0.0022); push += 4.5; } // nitro: big shove downhill
        if (this.engulfed) push += this.nitro > 0 ? 1.4 : -1.6 + 3 * this.boostS; // snow drags you back unless you fight it
        const ch = Math.cos(this.heading);
        // gravity only pulls along the board as far as it points downhill; hard carving scrubs speed
        const carve = 0.07 * Math.min(4, Math.abs(this.turnRate)) * this.speed;
        const acc = G * sin * ch - 0.04 * G * cos - k * this.speed * this.speed + push - carve;
        this.speed = Math.max(3, this.speed + acc * dt);
        this.vx = this.speed * cos * ch;
        this.vy = -this.speed * sin * ch;
        const nx = this.x + this.vx * dt;
        const gy = this._support(course, nx);
        this.x = nx;
        if (gy === null) { this.onGround = false; this.y += this.vy * dt; this.jumpCut = true; }
        else this.y = gy;
        this.boardTarget = -th;
        if (input.jumpPressed && this.onGround && this.stumble < 0.4) {
          this.onGround = false;
          this.vy += JUMP_V;
          this.jumpCut = false;
          this.chargingJump = input.jumpHeld;
          ev.jump = true;
        }
      } else {
        this._air(dt, input, course, ev);
      }
    } else if (this.state === 'fall') {
      this._fall(dt, course, ev);
    } else if (this.state === 'crash') {
      this._crashUpdate(dt, course, ev);
      return ev; // the crash sequence poses the rider itself
    } else if (this.state === 'tumble') {
      // ease into a slow, heavy cartwheel as the snow carries the rider away
      this.tumbleT += dt;
      const spin = Math.min(1, this.tumbleT / 0.6);
      this.tumbleZ -= dt * 5.5 * spin * spin;
      this.tumbleX += dt * 2.2 * spin;
    }

    if (this.scene) this._pose(dt);
    return ev;
  }

  _air(dt, input, course, ev) {
    this.chargingJump = this.chargingJump && input.jumpHeld;
    if (this.chargingJump) this.jumpHold += dt;
    // ----- tricks -----
    if (input.trick && !this.trick && this.stumble <= 0) {
      const T = TRICKS[input.trick];
      if (T) { this.trick = { type: input.trick, t: 0, dur: T.dur }; ev.trickStart = input.trick; }
    }
    if (this.trick) {
      this.trick.t += dt;
      if (this.trick.t >= this.trick.dur) { this.combo.push(this.trick.type); ev.trickDone = this.trick.type; this.trick = null; }
    }

    // Down arrow in the air: dive back to the snow on a much steeper trajectory
    this.diving = !!input.brake;
    if (this.diving) this.vy -= G_AIR * (this.vy > 0 ? 4 : 2.6) * dt;
    this.vy -= G_AIR * dt;
    if (!input.jumpHeld && this.vy > 0 && !this.jumpCut) { this.vy *= 0.55; this.jumpCut = true; }
    this.vx *= 1 - 0.01 * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    const gap = course.gapAt(this.x);

    // ----- over a crevasse: only the far lip can save you -----
    let edge = 0; // >0: landing with the board's nose on the far lip (0..1 = how much board is on)
    const lipY = gap ? course.surface(gap.x1) : null;
    if (gap) {
      const reached = this.x + NOSE >= gap.x1;
      if (reached && this.y < lipY - CATCH) {
        // feet are too low: the board smacks into the far wall
        this.x = gap.x1 - NOSE;
        this._startFall(gap, ev);
        this._wallHit(course, lipY, ev);
        return;
      }
      if (!reached && this.vy <= 0 && this.y < lipY - CATCH) {
        // dropped below the far lip short of it — nothing left to land on
        this._startFall(gap, ev);
        return;
      }
      if (reached && this.y <= lipY && this.vy <= 0) {
        edge = clamp((this.x + NOSE - gap.x1) / (2 * NOSE), 0.05, 1);
        this.y = lipY; // the board's nose bites and the rider hauls up onto the lip
      }
    }
    const gy = gap ? (edge ? lipY : null) : course.surface(this.x);
    this.airHeight = Math.max(this.airHeight, this.y - (gy ?? lipY));

    if (gy !== null) {
      if (this.y <= gy) {
        const e = 0.25;
        const sx = edge ? gap.x1 + e : this.x; // sample the slope on solid snow
        const slope = (course.surface(sx - e) - course.surface(sx + e)) / (2 * e);
        const th = Math.atan(slope), sin = Math.sin(th), cos = Math.cos(th);
        const along = this.vx * cos - this.vy * sin;
        this.heading = Math.atan2(this.vz, Math.max(1, this.vx));
        const impact = Math.abs(this.vx * sin + this.vy * cos);
        this.speed = Math.max(3, Math.hypot(along, this.vz) * (impact > 9 && !this.diving ? 0.88 : 0.97));
        this.diving = false;
        this.y = gy;
        this.onGround = true;
        this.landComp = Math.min(0.24, impact * 0.025);
        ev.land = impact;
        ev.landingHeight = this.airHeight;
        ev.jumpHold = this.jumpHold;
        if (edge && edge < 0.6) {
          // only the nose made it: weight thrown forward, knees buckle, a scramble to stay upright
          const sketch = 1 - edge / 0.6;
          this.speed *= 1 - 0.35 * sketch;
          this.landComp = Math.min(0.32, this.landComp + 0.12 * sketch);
          this.stumble = Math.max(this.stumble, 0.25 + 0.45 * sketch);
          ev.clutch = true;
        }
        // judge the landing
        let bail = false;
        if (this.trick) {
          const p = this.trick.t / this.trick.dur;
          if (p > 0.86) this.combo.push(this.trick.type);
          else if (p > 0.1) bail = true;
          this.trick = null;
        }
        if (bail) {
          this.stumble = 1.3;
          this.speed *= 0.3;
          this.combo = [];
          ev.bail = true;
        } else if (this.combo.length) {
          ev.trickLanded = this.combo.slice();
          this.speed += 2.5 * this.combo.length;
          this.boost = Math.min(1, this.boost + 0.3 * this.combo.length);
          this.combo = [];
        }
      }
    }
    this.boardTarget = clamp(Math.atan2(this.vy, Math.max(1, this.vx)) * 0.45, -0.6, 0.35);
  }

  // Ground height under the board: solid snow, or the far lip while the nose is resting on it.
  _support(course, x) {
    const gy = course.ground(x);
    if (gy !== null) return gy;
    const g = course.gapAt(x);
    return g && x + NOSE >= g.x1 ? course.surface(g.x1) : null;
  }

  _startFall(gap, ev) {
    this.state = 'fall';
    this.onGround = false;
    this.trick = null;
    this.diving = false;
    this.fallGap = gap;
    this.settled = false;
    // momentum carries the upper body forward as the feet drop away
    this.spinZ = -(0.8 + Math.min(2.5, this.vx * 0.12));
    this.spinX = (Math.random() - 0.5) * 0.8;
    ev.fall = true;
  }

  // Board / body strikes the far wall of the crevasse.
  _wallHit(course, lipY, ev) {
    const v = Math.max(0, this.vx);
    const chestAbove = this.y + 1.1 > lipY; // upper body reaches the lip
    // feet stop dead, the torso keeps going: pitch hard forward (onto the lip if it's in reach)
    this.spinZ -= v * (chestAbove ? 0.55 : 0.3);
    this.spinX += (Math.random() - 0.5) * v * 0.08;
    this.vx = -v * (chestAbove ? 0.12 : 0.22);
    this.vy = chestAbove ? Math.max(this.vy * 0.2, 0.8) : this.vy * 0.6; // brief slump over the lip
    if (v > 1.5) ev.wallHit = v;
  }

  _fall(dt, course, ev) {
    const g = this.fallGap;
    if (this.settled) { this.spinZ *= Math.exp(-dt * 6); this.spinX *= Math.exp(-dt * 6); }
    else {
      this.vy -= G * dt;
      this.vx *= Math.exp(-dt * 0.4);
      this.vy *= Math.exp(-dt * 0.05);
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      if (g) {
        const farTop = course.surface(g.x1), nearTop = course.surface(g.x0);
        if (this.x > g.x1 - BODY_R && this.y < farTop) {
          this.x = g.x1 - BODY_R;
          if (this.vx > 0) {
            const v = this.vx;
            this.vx = -v * 0.25;
            this.vy *= 0.75; // friction scraping down the ice
            this.spinZ = -this.spinZ * 0.35 - v * 0.25;
            if (v > 1.5) ev.wallHit = v;
          }
        } else if (this.x < g.x0 + BODY_R && this.y < nearTop) {
          this.x = g.x0 + BODY_R;
          if (this.vx < 0) {
            const v = -this.vx;
            this.vx = v * 0.25;
            this.vy *= 0.75;
            this.spinZ = -this.spinZ * 0.35 + v * 0.25;
            if (v > 1.5) ev.wallHit = v;
          }
        }
        const floor = course.gapBottom(g) + 0.4;
        if (this.y < floor) {
          this.y = floor;
          if (this.vy < -3) ev.wallHit = -this.vy;
          this.vy = 0; this.vx = 0;
          this.settled = true;
        }
      }
      // air drag on the spin, but a falling body keeps rotating
      this.spinZ *= Math.exp(-dt * 0.25);
      this.spinX *= Math.exp(-dt * 0.4);
    }
    this.tumbleZ += this.spinZ * dt;
    this.tumbleX += this.spinX * dt;
    this.boardTarget = 0;
  }

  // =====================================================================================
  // Head-on crash: knocked down with the board still strapped on, lie in the snow, then get back up
  // on the board the way a real snowboarder does and ride on. Fully scripted, no player control.
  // =====================================================================================
  crash(obstacle, course) {
    if (this.state !== 'ride') return;
    const side = Math.sign(this.z - obstacle.z) || 1;
    const v = Math.max(4, this.speed);
    this.state = 'crash';
    this.trick = null; this.combo = []; this.stumble = 0;
    this.boosting = false; this.diving = false;
    this.tumbleX = 0; this.tumbleZ = 0;
    this.crashS = {
      phase: 'fall', pt: 0, landed: false,
      vx: -0.6 - v * 0.05, vz: side * (0.8 + v * 0.06), // recoil off the obstacle
      yaw: this.yaw,
    };
    this.speed = 0; this.vx = 0; this.vy = 0; this.vz = 0; this.heading = 0;
    this.onGround = true;
  }

  // board back to its normal place under the rider (also used if the run ends mid-crash)
  endCrash() {
    if (!this.boardGroup) return;
    if (this.boardGroup.parent !== this.rig) this.rig.add(this.boardGroup);
    this.boardGroup.position.set(0, 0, 0);
    this.boardGroup.rotation.set(0, 0, 0);
    for (const bt of this.boots) {
      if (bt.parent !== this.boardGroup) this.boardGroup.add(bt);
      bt.position.copy(bt.userData.home);
      bt.rotation.set(0, 0, 0);
    }
  }

  _crashUpdate(dt, course, ev) {
    const C = this.crashS;
    C.pt += dt;
    this.boostS *= Math.exp(-dt * 6);
    if (this.nitro > 0) this.nitro = Math.max(0, this.nitro - dt);
    this.boost = Math.min(1, this.boost + dt / 1.5);
    const keepOnRun = (x, z, m) => { const c = course.center(x), h = course.halfWidth(x) - m; return clamp(z, c - h, c + h); };
    const next = (ph) => { C.phase = ph; C.pt = 0; };
    switch (C.phase) {
      case 'fall': { // knocked back off the obstacle, sits down hard, rolls onto the back and slides to a stop
        C.vx *= Math.exp(-dt * 2.2); C.vz *= Math.exp(-dt * 2.2);
        this.x += C.vx * dt; this.z = keepOnRun(this.x, this.z + C.vz * dt, 0.3);
        if (!C.landed && C.pt > 0.3) { C.landed = true; ev.bodyHit = true; }
        if (C.pt > 1.15) next('lie');
        break;
      }
      case 'lie': if (C.pt > 0.9) next('getup'); break;
      case 'getup': {
        // square back up to face across the slope (board pointing downhill) while getting up
        C.yaw += angleDiff(0, C.yaw) * (1 - Math.exp(-dt * 2.5 * clamp(C.pt - 0.6, 0, 1)));
        if (C.pt > 2.0) {
          // back on the board: ease off downhill and hand control back
          this.state = 'ride';
          this.speed = 4;
          this.vx = this.speed; this.vz = 0; this.vy = 0; this.heading = 0;
          this.yaw = C.yaw; this.carve = 0; this.onGround = true;
          this.crouchS = 0.4; this.leanS = 0.3; this.airS = 0; this.landComp = 0;
          this.boardAngle = 0; this.boardVel = 0;
          this.crashS = null;
          this.endCrash();
          ev.recovered = true;
          if (this.scene) this._pose(dt);
          return;
        }
        break;
      }
    }
    this.y = course.surface(this.x);
    const e = 0.25; // slope under the rider, so the board lies along the snow, not into it
    C.th = Math.atan((course.surface(this.x - e) - course.surface(this.x + e)) / (2 * e));
    if (this.scene) this._poseCrash(dt);
  }

  _poseCrash(dt) {
    const C = this.crashS, t = this.time, pt = C.pt;
    const P = _pose;
    switch (C.phase) {
      case 'fall': { // knocked back → sits down hard → rolls onto the back
        if (pt < 0.15) blendPose(P, POSE.ride, POSE.recoil, ease(pt / 0.15));
        else if (pt < 0.32) blendPose(P, POSE.recoil, POSE.butt, ease((pt - 0.15) / 0.17));
        else blendPose(P, POSE.butt, POSE.lie, ease(clamp((pt - 0.32) / 0.45, 0, 1)));
        break;
      }
      case 'lie': { // dazed: slow breaths, then lifts the head to look around
        blendPose(P, POSE.lie, POSE.lie, 0);
        P.torso[0] += Math.sin(t * 3.2) * 0.03;
        P.head[0] += ease(clamp((pt - 0.35) / 0.5, 0, 1)) * 0.35;
        P.head[1] += Math.sin(clamp(pt / 0.9, 0, 1) * Math.PI) * 0.3;
        break;
      }
      case 'getup': { // sit up → pull the board in under the hips → push off the snow → stand → set stance
        if (pt < 0.5) blendPose(P, POSE.lie, POSE.sit, ease(pt / 0.5));
        else if (pt < 1.05) blendPose(P, POSE.sit, POSE.squat, ease((pt - 0.5) / 0.55));
        else if (pt < 1.6) blendPose(P, POSE.squat, POSE.stand, ease((pt - 1.05) / 0.55));
        else blendPose(P, POSE.stand, POSE.ride, ease(clamp((pt - 1.6) / 0.4, 0, 1)));
        if (pt > 1.2 && pt < 1.8) P.torso[0] += Math.sin(t * 4) * 0.03; // catching breath
        break;
      }
    }
    P.board[4] -= (C.th || 0) * Math.cos(C.yaw); // pitch the board to the slope (as when riding)
    // root follows the rider's position and facing
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.set(0, C.yaw, 0);
    this.yaw = C.yaw; this.carve = 0;
    if (!C.cur) C.cur = clonePose(POSE.ride);
    smoothPose(C.cur, P, dt);
    this._applyFreePose(C.cur);
  }

  // Pose the body directly from a pose record (rig space; +x along the board, +z the way the chest
  // faces). The board stays strapped on: it's placed by the pose, and the feet follow it.
  _applyFreePose(P) {
    const v = this.v, bg = this.boardGroup;
    this.rig.rotation.set(P.rx, 0, P.rz);
    this.rig.position.copy(PIVOT).sub(_b.copy(PIVOT).applyQuaternion(this.rig.quaternion));
    this.rig.position.y -= P.drop;
    const [bx, by, bz, brx, brz] = P.board;
    bg.position.set(bx, by, bz);
    bg.rotation.set(brx, 0, brz);
    bg.updateMatrix();
    v.ankL.copy(ANKLE_L).applyMatrix4(bg.matrix);
    v.ankR.copy(ANKLE_R).applyMatrix4(bg.matrix);
    const [hx, hy, hz] = P.hip;
    v.hipL.set(hx - 0.1, hy, hz); v.hipR.set(hx + 0.1, hy, hz);
    ik(v.hipL, v.ankL, LEG1, LEG2, this.poleKneeL, v.kneeL, _c);
    orient(this.thighL, v.hipL, v.kneeL); orient(this.shinL, v.kneeL, _c);
    ik(v.hipR, v.ankR, LEG1, LEG2, this.poleKneeR, v.kneeR, _c);
    orient(this.thighR, v.hipR, v.kneeR); orient(this.shinR, v.kneeR, _c);
    this.pelvis.position.set(hx, hy, hz);
    this.torso.position.set(hx, hy + 0.04, hz);
    this.torso.rotation.set(P.torso[0], P.torso[1], P.torso[2]);
    this.head.rotation.set(P.head[0], P.head[1], 0);
    v.tgtL.set(P.armL[0], P.armL[1], P.armL[2]); v.tgtR.set(P.armR[0], P.armR[1], P.armR[2]);
    ik(SHOULDER_L, v.tgtL, ARM1, ARM2, this.poleElbow, v.elbL, v.handL);
    orient(this.upperL, SHOULDER_L, v.elbL); orient(this.foreL, v.elbL, v.handL);
    this.handL.position.copy(v.handL);
    ik(SHOULDER_R, v.tgtR, ARM1, ARM2, this.poleElbow, v.elbR, v.handR);
    orient(this.upperR, SHOULDER_R, v.elbR); orient(this.foreR, v.elbR, v.handR);
    this.handR.position.copy(v.handR);
  }

  _pose(dt) {
    const t = this.time;
    const inp = this.input;
    const air = !this.onGround && this.state === 'ride';
    const stumbling = this.stumble > 0;
    const trick = this.trick;
    const steerN = this.maxVz ? clamp(this.vz / this.maxVz, -1, 1) : 0;

    let crouchT = 0.32 + Math.min(0.25, this.speed / 100) + Math.abs(steerN) * 0.15;
    let leanT = 0.32;
    const bS = this.boostS;
    if (bS > 0.001) {
      crouchT += (0.72 + Math.sin(t * 9) * 0.14 - crouchT) * bS;
      leanT += (0.62 + Math.sin(t * 9 + 1) * 0.08 - leanT) * bS;
    }
    if (inp.brake) { crouchT = 0.12; leanT = -0.12; }
    if (this.state === 'idle') { crouchT = 0.12 + Math.sin(t * 1.5) * 0.04; leanT = 0.12; }
    if (air) leanT = this.diving ? 0.9 : 0.45;
    if (air && this.diving) crouchT = 0.85;
    if (this.nitro > 0 && !air) { crouchT = 0.85; leanT = 0.8; }
    if (trick) { crouchT = 0.95; leanT = 0.75; }
    if (stumbling) { crouchT = 0.5; leanT = -0.35 + Math.sin(t * 13) * 0.3; }
    const kS = 1 - Math.exp(-dt * (8 + 6 * bS));
    this.crouchS += (crouchT - this.crouchS) * kS;
    this.leanS += (leanT - this.leanS) * kS;
    this.airS += ((air ? 1 : 0) - this.airS) * (1 - Math.exp(-dt * 10));
    this.landComp *= Math.exp(-dt * 7);
    const tuck = trick ? 1 : 0;

    const bt = this.boardTarget ?? 0;
    this.boardVel += ((bt - this.boardAngle) * 160 - this.boardVel * 22) * dt;
    this.boardAngle += this.boardVel * dt;

    // ----- root: position, heading and carving lean -----
    const yawT = this.state === 'ride' ? Math.atan2(-this.vz, Math.max(4, this.vx)) : 0;
    const carveT = this.onGround && this.state === 'ride' ? steerN * 0.38 : 0;
    const kr = 1 - Math.exp(-dt * 8);
    this.yaw += (yawT - this.yaw) * kr;
    this.carve += (carveT - this.carve) * kr;
    this.root.position.set(this.x, this.y, this.z);
    this.root.rotation.set(this.carve, this.yaw, 0);

    // ----- rig: flips, spins and tumbles about the centre of mass -----
    let rx = this.tumbleX, ry = 0, rz = this.tumbleZ;
    if (trick) {
      const p = clamp(trick.t / trick.dur, 0, 1);
      const a = Math.PI * 2 * (p - Math.sin(Math.PI * 2 * p) / (Math.PI * 2));
      if (trick.type === 'back') rz += a;
      else if (trick.type === 'front') rz -= a;
      else if (trick.type === 'spin') ry += a;
      else if (trick.type === 'roll') rx += a;
    }
    this.rig.rotation.set(rx, ry, rz);
    this.rig.position.copy(PIVOT).sub(_b.copy(PIVOT).applyQuaternion(this.rig.quaternion));

    const v = this.v;
    const bg = this.boardGroup;
    bg.rotation.z = this.boardAngle;
    bg.position.y = this.airS * 0.2 + tuck * 0.18;
    bg.updateMatrix();
    v.ankL.copy(ANKLE_L).applyMatrix4(bg.matrix);
    v.ankR.copy(ANKLE_R).applyMatrix4(bg.matrix);

    const c = this.crouchS;
    const bob = Math.sin(t * 2.1) * 0.012 + Math.sin(t * 18) * 0.02 * bS;
    const hipY = 0.97 - c * 0.36 - this.airS * 0.12 - tuck * 0.08 - this.landComp + bob;
    const weight = Math.sin(t * 1.3) * 0.02 + Math.sin(t * 9) * 0.06 * bS;
    const hipX = (v.ankL.x + v.ankR.x) * 0.5 + weight;
    const hipZ = -0.03 - c * 0.1 - steerN * 0.08;
    v.hipL.set(hipX - 0.1, hipY, hipZ);
    v.hipR.set(hipX + 0.1, hipY, hipZ);
    ik(v.hipL, v.ankL, LEG1, LEG2, this.poleKneeL, v.kneeL, _c);
    orient(this.thighL, v.hipL, v.kneeL); orient(this.shinL, v.kneeL, _c);
    ik(v.hipR, v.ankR, LEG1, LEG2, this.poleKneeR, v.kneeR, _c);
    orient(this.thighR, v.hipR, v.kneeR); orient(this.shinR, v.kneeR, _c);
    this.pelvis.position.set(hipX, hipY, hipZ);

    this.torso.position.set(hipX, hipY + 0.04, hipZ);
    const sway = Math.sin(t * 1.7) * 0.04 + (stumbling ? Math.sin(t * 17) * 0.25 : 0) + Math.sin(t * 9) * 0.1 * bS;
    const twist = 0.15 + steerN * 0.25 + (trick && trick.type === 'spin' ? -0.5 : 0);
    this.torso.rotation.set(this.leanS + c * 0.25, twist, sway + this.boardAngle * 0.25);
    this.head.rotation.set(-(this.leanS + c * 0.25) * 0.7, 0.85 - twist * 0.5, -sway * 0.5);

    // ----- arms (torso space) -----
    if (stumbling || this.state === 'tumble' || this.state === 'fall') {
      v.tgtL.set(-0.5, 0.45 + Math.sin(t * 15) * 0.3, 0.1 + Math.cos(t * 11) * 0.2);
      v.tgtR.set(0.5, 0.45 + Math.cos(t * 14) * 0.3, 0.1 + Math.sin(t * 12) * 0.2);
    } else if (trick && trick.type === 'spin') {
      v.tgtL.set(-0.55, 0.4, 0.05); v.tgtR.set(0.55, 0.42, 0.0); // arms wide for the spin
    } else {
      const spread = inp.brake ? 0.15 : 0;
      v.tgtL.set(-0.42 - spread - steerN * 0.1, 0.12 + Math.sin(t * 1.9) * 0.05 + Math.max(0, -steerN) * 0.15, 0.2 + steerN * 0.15);
      v.tgtR.set(0.44 + spread - steerN * 0.1, 0.2 + Math.sin(t * 2.3 + 1) * 0.05 + Math.max(0, steerN) * 0.15, 0.12 + steerN * 0.15);
      if (bS > 0.001) { // blend into the pumping pose as boost ramps up
        const s = Math.sin(t * 9);
        v.tgtL.lerp(_a.set(-0.3, 0.05 + s * 0.08, 0.2 + s * 0.28), bS);
        v.tgtR.lerp(_a.set(0.3, 0.08 - s * 0.08, 0.2 - s * 0.28), bS);
      }
    }
    if (this.airS > 0.05 && !stumbling && !(trick && trick.type === 'spin') && this.state === 'ride') {
      // grab the board in the air (both hands when flipping)
      this.torso.updateMatrix();
      _mInv.copy(this.torso.matrix).invert();
      _a.copy(GRAB).applyMatrix4(bg.matrix).applyMatrix4(_mInv);
      v.tgtL.lerp(_a, this.airS);
      if (trick) {
        _a.set(0.18, 0.03, 0.14).applyMatrix4(bg.matrix).applyMatrix4(_mInv);
        v.tgtR.lerp(_a, this.airS);
      } else { v.tgtR.y += this.airS * 0.35; v.tgtR.x += this.airS * 0.1; }
    }
    ik(SHOULDER_L, v.tgtL, ARM1, ARM2, this.poleElbow, v.elbL, v.handL);
    orient(this.upperL, SHOULDER_L, v.elbL); orient(this.foreL, v.elbL, v.handL);
    this.handL.position.copy(v.handL);
    ik(SHOULDER_R, v.tgtR, ARM1, ARM2, this.poleElbow, v.elbR, v.handR);
    orient(this.upperR, SHOULDER_R, v.elbR); orient(this.foreR, v.elbR, v.handR);
    this.handR.position.copy(v.handR);
  }
}

const PIVOT = new THREE.Vector3(0, 0.75, 0);
export const TRICKS = {
  back: { name: 'Backflip', points: 300, dur: 0.48 },
  front: { name: 'Frontflip', points: 300, dur: 0.48 },
  spin: { name: '360 Spin', points: 200, dur: 0.4 },
  roll: { name: 'Barrel Roll', points: 250, dur: 0.45 },
};

// ---------- crash animation key poses (rig space) ----------
// rx: tip towards/away from the chest (−π/2 = lying on the back), rz: tip along the board,
// drop: lower the whole body, hip/ankL/ankR: joint targets, torso: [lean, twist, sway],
// head: [nod, turn], armL/armR: hand targets in torso space.
// board: [x, y, z, roll (edge tilt about its length), pitch (nose up/down)] — the feet stay strapped to it
const POSE = {
  ride:   { rx: 0, rz: 0, drop: 0, hip: [0, 0.84, -0.06], board: [0, 0, 0, 0, 0],
            torso: [0.45, 0.15, 0], head: [-0.3, 0.75], armL: [-0.42, 0.12, 0.2], armR: [0.44, 0.2, 0.12] },
  // knocked back off the obstacle: chest jolts back, arms fly up, board kicks forward
  recoil: { rx: -0.3, rz: 0.2, drop: -0.06, hip: [0, 0.8, -0.04], board: [0, 0.06, 0.18, 0.25, 0.05],
            torso: [-0.5, 0.3, 0.15], head: [0.45, 0.45], armL: [-0.5, 0.6, 0.22], armR: [0.55, 0.62, 0.12] },
  // sits down hard, board out in front on its heel edge, hands reaching back to break the fall
  butt:   { rx: -0.25, rz: 0.08, drop: 0.08, hip: [0, 0.3, -0.06], board: [0, 0.04, 0.5, 0.45, 0],
            torso: [-0.55, 0.15, 0.1], head: [0.4, 0.3], armL: [-0.42, -0.12, -0.32], armR: [0.44, -0.08, -0.34] },
  // flat on the back, legs out, board standing on its heel edge at the feet, arms out in the snow
  lie:    { rx: -1.45, rz: 0.08, drop: 0.6, hip: [0, 0.95, -0.04], board: [0, 0.04, 0.12, 0.1, 0],
            torso: [-0.05, 0.1, 0.05], head: [-0.1, 0.35], armL: [-0.6, 0.25, -0.08], armR: [0.55, 0.12, -0.04] },
  // sits up hunched, board in front on its heel edge, one hand on a knee, one planted behind
  sit:    { rx: -0.1, rz: 0, drop: 0.04, hip: [0, 0.24, -0.1], board: [0, 0.03, 0.46, 0.5, 0],
            torso: [0.35, 0.25, 0], head: [-0.1, 0.4], armL: [-0.34, -0.28, -0.2], armR: [0.2, -0.2, 0.34] },
  // board pulled in flat under the body, weight forward over the toes, pushing off the snow behind
  squat:  { rx: 0, rz: 0, drop: 0, hip: [0, 0.48, -0.2], board: [0, 0, 0.12, 0.08, 0],
            torso: [0.95, 0.2, 0], head: [-0.55, 0.3], armL: [-0.3, -0.5, -0.1], armR: [0.22, -0.35, 0.38] },
  // up on the board, upright and catching breath
  stand:  { rx: 0, rz: 0, drop: 0, hip: [0, 0.9, -0.03], board: [0, 0, 0, 0, 0],
            torso: [0.2, 0.15, 0], head: [-0.15, 0.6], armL: [-0.36, -0.05, 0.14], armR: [0.38, 0, 0.12] },
};
const _pose = { rx: 0, rz: 0, drop: 0, hip: [0, 0, 0], board: [0, 0, 0, 0, 0], torso: [0, 0, 0], head: [0, 0], armL: [0, 0, 0], armR: [0, 0, 0] };
function blendPose(out, a, b, t) {
  for (const k in out) {
    if (Array.isArray(out[k])) for (let i = 0; i < out[k].length; i++) out[k][i] = a[k][i] + (b[k][i] - a[k][i]) * t;
    else out[k] = a[k] + (b[k] - a[k]) * t;
  }
  return out;
}
function ease(t) { return t * t * t * (t * (t * 6 - 15) + 10); } // smootherstep: gentle start and finish
function clonePose(a) { const o = {}; for (const k in a) o[k] = Array.isArray(a[k]) ? a[k].slice() : a[k]; return o; }
// Follow-through: each part of the body chases its target at its own pace. The core leads,
// the legs follow closely, and the arms and head trail a little, which reads as weight and momentum.
const POSE_RATE = { rx: 9, rz: 9, drop: 10, hip: 11, board: 12, torso: 9, head: 6, armL: 7, armR: 7 };
function smoothPose(cur, target, dt) {
  for (const k in cur) {
    const f = 1 - Math.exp(-dt * POSE_RATE[k]);
    if (Array.isArray(cur[k])) for (let i = 0; i < cur[k].length; i++) cur[k][i] += (target[k][i] - cur[k][i]) * f;
    else cur[k] += (target[k] - cur[k]) * f;
  }
}
function angleDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }
