import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { Course } from './course.js';
import { makeTextures } from './textures.js';
import { makeAssets } from './assets.js';
import { Terrain } from './terrain.js';
import { Player, TRICKS } from './player.js';
import { Avalanche } from './avalanche.js';
import { ParticlePool, Snowfall } from './particles.js';
import { Mountains } from './mountains.js';
import { Sfx } from './audio.js';
import { clamp, smoothstep } from './noise.js';

// ---------------- renderer / scene ----------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.62;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 5000);
const HAZE = new THREE.Color(0xc9d7e6);
scene.fog = new THREE.FogExp2(HAZE.getHex(), 0.0048);

const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(63), THREE.MathUtils.degToRad(32));
function makeSky(scale) {
  const s = new Sky();
  s.scale.setScalar(scale);
  const u = s.material.uniforms;
  u.turbidity.value = 3.2;
  u.rayleigh.value = 1.05;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.85;
  u.sunPosition.value.copy(sunDir);
  return s;
}
const sky = makeSky(4500);
scene.add(sky);
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(makeSky(50));
  scene.environment = pmrem.fromScene(envScene).texture;
  scene.environmentIntensity = 0.75;
}

const sun = new THREE.DirectionalLight(0xfff0dc, 3.1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, near: 1, far: 280 });
sun.shadow.bias = -0.0003;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x9fb0c8, 0.35));

// ---------------- world ----------------
const tex = makeTextures();
const assets = makeAssets();
const terrain = new Terrain(scene, assets, tex);
const player = new Player(scene);
const avalanche = new Avalanche(scene, tex.cloud, assets);
const spray = new ParticlePool(scene, 1800, tex.flake);
const snowfall = new Snowfall(scene, tex.flake);
const mountains = new Mountains(scene, HAZE.clone().convertSRGBToLinear(), sunDir);
const sfx = new Sfx();
let course;

function setParticleScale() {
  const h = renderer.domElement.height;
  spray.setScale(h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));
}
setParticleScale();

// ---------------- UI ----------------
const $ = (id) => document.getElementById(id);
const ui = {
  hud: $('hud'), score: $('score'), dist: $('dist'), speed: $('speed'), fill: $('meter-fill'), lead: $('lead'),
  boostFill: $('boost-fill'), boostBox: $('boost'),
  menu: $('menu'), over: $('over'), overTitle: $('over-title'), overSub: $('over-sub'), final: $('final-score'), finalDetail: $('final-detail'),
  menuBest: $('menu-best'),
  danger: $('danger'), warn: $('warn'), form: $('submit-form'), name: $('name'), submitMsg: $('submit-msg'),
  scoresMenu: $('scores-menu'), scoresOver: $('scores-over'), touch: $('touch'), loading: $('loading'),
  pop: $('trick-pop'), toast: $('toast'),
  engulf: $('engulf'), burial: $('burial'),
  combo: $('combo'), comboLabel: $('combo-label'), comboMult: $('combo-mult'), comboFill: $('combo-fill'), comboPts: $('combo-pts'), nitroFx: $('nitro-fx'), engulfUi: $('engulf-ui'), buryFill: $('bury-fill'),
};
let best = 0;
try { best = Number(localStorage.getItem('snowburst.best2')) || 0; ui.name.value = localStorage.getItem('snowburst.name') || ''; } catch { /* storage unavailable */ }
ui.menuBest.textContent = best ? `Your best: ${best} pts` : '';

function renderScores(list, el) {
  el.innerHTML = '';
  if (!list.length) { el.innerHTML = '<li class="empty">No runs yet — be the first.</li>'; return; }
  for (const s of list) {
    const li = document.createElement('li');
    const n = document.createElement('span'); n.textContent = s.name;
    const v = document.createElement('b'); v.textContent = `${s.score} pts`;
    li.append(n, v);
    el.append(li);
  }
}
// Static hosting (e.g. GitHub Pages) has no /api: fall back to a per-browser leaderboard.
let localBoard = false;
const LOCAL_KEY = 'snowburst.scores';
function readLocal() {
  try { const l = JSON.parse(localStorage.getItem(LOCAL_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch { return []; }
}
function saveLocal(name, score) {
  const list = readLocal();
  const entry = { name, score, at: Date.now() };
  list.push(entry);
  list.sort((a, b) => b.score - a.score);
  const kept = list.slice(0, 50);
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(kept)); } catch { /* ignore */ }
  return { rank: kept.indexOf(entry) + 1 || kept.length + 1, top: kept.slice(0, 10) };
}
async function loadScores() {
  let list;
  try {
    const r = await fetch('/api/scores');
    if (!r.ok) throw new Error('no api');
    list = await r.json();
    if (!Array.isArray(list)) throw new Error('no api');
  } catch {
    localBoard = true;
    list = readLocal().slice(0, 10);
  }
  renderScores(list, ui.scoresMenu);
  renderScores(list, ui.scoresOver);
}
loadScores();

let popTimer = 0, toastTimer = 0;
function pop(text, kind = '') {
  ui.pop.textContent = text;
  ui.pop.className = 'show ' + kind;
  void ui.pop.offsetWidth; // restart animation
  ui.pop.classList.add('anim');
  popTimer = 1.4;
}
function toast(html, secs = 4) {
  ui.toast.innerHTML = html;
  ui.toast.classList.add('show');
  toastTimer = secs;
}

// ---------------- input ----------------
const blankInput = () => ({ left: false, right: false, boost: false, brake: false, jumpHeld: false, jumpPressed: false, trick: null });
const input = blankInput();
const NOINPUT = blankInput();
const keymap = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowDown: 'brake', KeyS: 'brake', ShiftLeft: 'boost', ShiftRight: 'boost',
  ArrowUp: 'jump', KeyW: 'jump', Space: 'jump',
};
const trickKeys = { KeyZ: 'back', KeyX: 'front', KeyC: 'spin', KeyV: 'roll' };
const trickCycle = ['back', 'spin', 'front', 'roll'];
let trickCycleI = 0;
function press(k, down) {
  if (k === 'jump') {
    if (down && !input.jumpHeld) input.jumpPressed = true;
    input.jumpHeld = down;
  } else if (k === 'trick') {
    if (down) { input.trick = trickCycle[trickCycleI]; trickCycleI = (trickCycleI + 1) % trickCycle.length; }
  } else input[k] = down;
}
window.addEventListener('keydown', (e) => {
  if (document.activeElement === ui.name) return;
  if ((e.code === 'Space' || e.code === 'Enter') && state !== 'playing' && state !== 'dying') {
    e.preventDefault(); startRun(); return;
  }
  if (trickKeys[e.code]) { e.preventDefault(); if (!e.repeat) input.trick = trickKeys[e.code]; return; }
  const k = keymap[e.code];
  if (k) { e.preventDefault(); press(k, true); }
});
window.addEventListener('keyup', (e) => { const k = keymap[e.code]; if (k) press(k, false); });
window.addEventListener('blur', () => { Object.assign(input, blankInput()); });
for (const btn of ui.touch.querySelectorAll('button')) {
  const k = btn.dataset.k;
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); btn.setPointerCapture(e.pointerId); press(k, true); });
  const up = () => press(k, false);
  btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('lostpointercapture', up);
}
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');

$('start').addEventListener('click', () => startRun());
$('restart').addEventListener('click', () => startRun());
ui.form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (ui.form.dataset.sent) return;
  ui.form.dataset.sent = '1';
  const name = ui.name.value.trim() || 'Rider';
  try { localStorage.setItem('snowburst.name', name); } catch { /* ignore */ }
  if (localBoard) {
    const j = saveLocal(name, lastScore);
    ui.submitMsg.textContent = `Saved on this device — rank #${j.rank}`;
    renderScores(j.top, ui.scoresOver); renderScores(j.top, ui.scoresMenu);
    ui.form.querySelector('button').disabled = true;
    return;
  }
  try {
    const r = await fetch('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, score: lastScore }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'failed');
    ui.submitMsg.textContent = `Saved — rank #${j.rank}`;
    renderScores(j.top, ui.scoresOver); renderScores(j.top, ui.scoresMenu);
    ui.form.querySelector('button').disabled = true;
  } catch (err) {
    delete ui.form.dataset.sent;
    ui.submitMsg.textContent = 'Could not save score (' + err.message + ')';
  }
});

// ---------------- game state ----------------
let state = 'menu'; // menu | playing | dying | over
let deathTimer = 0, deathReason = '', lastScore = 0, hudTimer = 0, shake = 0, time = 0;
let trickPoints = 0, trickCount = 0, viewT = 0, viewTarget = 0, camZ = 0, runTime = 0;

// near-miss combo state
let nearLvl = 0, nearTimer = 0, nearMax = 1, nearSum = 0, nearCount = 0, pendingNear = null, nitroS = 0;
let engulfed = false, bury = 0, whiteS = 0, burialS = 0, carryV = 0, carryZ = 0;
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const tmpPos = new THREE.Vector3(), tmpLook = new THREE.Vector3();
const sOff = new THREE.Vector3(), sLook = new THREE.Vector3(), cLook = new THREE.Vector3();
let camInit = false, camSwoop = false;
let dollyS = 0; // 0..1 boost dolly-zoom amount
const _rider = new THREE.Vector3();
const DOLLY_IN = 0.66;

// ---------- boost speed lines: screen-space radial lines bursting out from around the rider ----------
// Drawn on a 2D overlay on top of the 3D view. Each line starts thin and short near the middle of the
// screen (around the rider), then shoots outwards, growing longer and wider as it reaches the edges,
// like a warp-speed effect. Snow specks fly out along the same rays, growing as they go.
// Strength follows the dolly zoom.
const speedCanvas = document.createElement('canvas');
speedCanvas.style.pointerEvents = 'none';
document.getElementById('app').appendChild(speedCanvas);
const sctx = speedCanvas.getContext('2d');
const RAYS = 110, DOTS = 140;
const rays = Array.from({ length: RAYS }, () => ({ on: false, ang: 0, r: 0, v: 0, len: 0, w: 0 }));
const dots = Array.from({ length: DOTS }, () => ({ on: false, ang: 0, r: 0, v: 0, s: 0 }));
const _proj = new THREE.Vector3();
let speedShown = false;
function spawnRay(o, maxR, inner) {
  o.on = true;
  o.ang = Math.random() * Math.PI * 2;
  o.r = maxR * (inner ? 0.1 + Math.random() * 0.08 : 0.1 + Math.random() * 0.9); // clear zone around the rider
  o.v = maxR * (0.5 + Math.random() * 0.5);
  o.len = 0.6 + Math.random() * 0.6;
  o.w = 0.7 + Math.random() * 0.8;
}
function spawnDot(o, maxR, inner) {
  o.on = true;
  o.ang = Math.random() * Math.PI * 2;
  o.r = maxR * (inner ? 0.12 + Math.random() * 0.1 : 0.12 + Math.random() * 0.85);
  o.v = maxR * (0.6 + Math.random() * 0.6);
  o.s = 0.6 + Math.random() * 0.8;
}
function updateStreaks(dt) {
  const a = dollyS;
  const active = a > 0.02 && state === 'playing';
  if (!active && !speedShown) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const W = Math.round(window.innerWidth * dpr), H = Math.round(window.innerHeight * dpr);
  if (speedCanvas.width !== W || speedCanvas.height !== H) { speedCanvas.width = W; speedCanvas.height = H; }
  sctx.clearRect(0, 0, W, H);
  // focal point: screen centre pulled halfway towards the rider
  _proj.set(player.x, player.y + 0.9, player.z).project(camera);
  const cx = W * (0.5 + 0.25 * clamp(_proj.x, -1, 1)), cy = H * (0.5 - 0.25 * clamp(_proj.y, -1, 1));
  const maxR = Math.hypot(W, H) * 0.62;
  let any = false;
  // rays: tapered wedges, thin tip towards the centre, wide and long towards the edge
  for (const o of rays) {
    if (!o.on) { if (active && Math.random() < a * 0.5) spawnRay(o, maxR, !speedShown ? false : true); else continue; }
    o.r += (o.v + o.r * 2.2) * dt; // accelerates outwards, like flying past
    if (o.r > maxR * 1.1) { o.on = false; continue; }
    any = true;
    const t = o.r / maxR;
    const len = maxR * (0.04 + t * 0.32) * o.len;
    const w = (0.5 + t * 7) * o.w * dpr;
    const alpha = a * Math.min(1, (t - 0.08) * 6) * 0.38; // soft and see-through
    if (alpha <= 0) continue;
    const ca = Math.cos(o.ang), sa = Math.sin(o.ang);
    const x0 = cx + ca * o.r, y0 = cy + sa * o.r;
    const x1 = cx + ca * (o.r + len), y1 = cy + sa * (o.r + len);
    // smooth fade along the line: invisible at the inner tip, strongest a little past the middle,
    // fading out again at the outer end, so neither end has a hard edge
    const g = sctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.6, `rgba(255,255,255,${alpha})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    sctx.fillStyle = g;
    // slim, rounded spindle instead of a hard triangle
    const mx = cx + ca * (o.r + len * 0.65), my = cy + sa * (o.r + len * 0.65);
    sctx.beginPath();
    sctx.moveTo(x0, y0);
    sctx.quadraticCurveTo(mx - sa * w, my + ca * w, x1, y1);
    sctx.quadraticCurveTo(mx + sa * w, my - ca * w, x0, y0);
    sctx.fill();
  }
  // snow specks streaming out along the rays, growing as they near the edge
  for (const o of dots) {
    if (!o.on) { if (active && Math.random() < a * 0.6) spawnDot(o, maxR, speedShown); else continue; }
    o.r += (o.v + o.r * 2.4) * dt;
    if (o.r > maxR * 1.05) { o.on = false; continue; }
    any = true;
    const t = o.r / maxR;
    const alpha = a * Math.min(1, (t - 0.1) * 6) * 0.45;
    if (alpha <= 0) continue;
    sctx.fillStyle = `rgba(255,255,255,${alpha})`;
    sctx.beginPath();
    sctx.arc(cx + Math.cos(o.ang) * o.r, cy + Math.sin(o.ang) * o.r, (0.6 + t * 4.5) * o.s * dpr, 0, Math.PI * 2);
    sctx.fill();
  }
  speedShown = active || any;
  if (!speedShown) sctx.clearRect(0, 0, W, H);
} // how far the camera pushes in towards the rider at full boost
const _swoop = new THREE.Vector3();

function newWorld() {
  clearPickups();
  course = new Course((Math.random() * 2 ** 31) >>> 0);
  terrain.setCourse(course);
  player.reset(0, course);
  avalanche.reset(-46, course);
  spray.clear();
  terrain.update(0);
  trickPoints = 0; trickCount = 0;
  viewT = 0; viewTarget = 0; camZ = 0; runTime = 0;
  camInit = false; camSwoop = true; shake = 0; dollyS = 0; // don't glide in from where the last run ended
  engulfed = false; bury = 0; whiteS = 0;
  endCombo(true); nearCount = 0; pendingNear = null;
}

function startRun() {
  sfx.init();
  sfx.mute(false);
  newWorld(); // fresh, randomly generated course every game
  player.start(course);
  state = 'playing';
  deathReason = '';
  runTime = 0;
  ui.menu.classList.add('hidden');
  ui.over.classList.add('hidden');
  ui.hud.classList.remove('hidden');
  ui.touch.classList.add('live');
  ui.touch.classList.remove('chase');
  input.jumpPressed = false; input.trick = null;
  toast('The snowburst is right behind you — ride!', 3.8);
}

function die(reason) {
  if (state !== 'playing') return;
  state = 'dying';
  deathReason = reason;
  endCombo(true); pendingNear = null;
  deathTimer = 0;
  shake = 1;
  if (player.state === 'crash') { player.endCrash(); player.crashS = null; } // board back on before the tumble
  if (reason === 'caught') {
    player.state = 'tumble'; player.tumbleT = 0; sfx.caught();
    carryV = player.speed; carryZ = player.z - course.center(player.x); // offset across the run
  } else sfx.fall();
}

function currentScore() { return Math.max(0, Math.floor(player.x)) + trickPoints; }

function showGameOver() {
  state = 'over';
  sfx.mute(true);
  ui.toast.classList.remove('show'); toastTimer = 0;
  lastScore = currentScore();
  const isBest = lastScore > best;
  if (isBest) { best = lastScore; try { localStorage.setItem('snowburst.best2', best); } catch { /* ignore */ } }
  ui.menuBest.textContent = `Your best: ${best} pts`;
  ui.overTitle.textContent = deathReason === 'caught' ? 'Buried by the snowburst' : 'Lost in the crevasse';
  ui.overSub.textContent = isBest ? 'New personal best!' : `Personal best: ${best} pts`;
  ui.final.textContent = lastScore;
  ui.finalDetail.textContent = `${Math.max(0, Math.floor(player.x))} m  ·  ${trickCount} trick${trickCount === 1 ? '' : 's'}  ·  ${nearCount} near miss${nearCount === 1 ? '' : 'es'}  (+${trickPoints})`;
  ui.submitMsg.textContent = '';
  delete ui.form.dataset.sent;
  ui.form.querySelector('button').disabled = lastScore < 1;
  ui.over.classList.toggle('buried', deathReason === 'caught');
  ui.over.classList.remove('hidden');
  ui.hud.classList.add('hidden');
  ui.touch.classList.remove('live');
  loadScores();
}

// ---------------- per-frame helpers ----------------
function emitSpray(dt) {
  if (!player.onGround || player.state !== 'ride') return;
  const v = player.speed;
  const turn = Math.abs(player.vz) * 0.6;
  const n = Math.floor((v * 7 + turn * 6 + (player.boosting ? 40 : 0) + (player.nitro > 0 ? 30 : 0) + (player.offTrack > 0 ? 35 : 0)) * dt + Math.random());
  const ca = Math.cos(player.boardAngle), sa = Math.sin(player.boardAngle);
  for (let i = 0; i < n; i++) {
    const back = -0.55 - Math.random() * 0.2;
    spray.emit(player.x + back * ca, player.y + back * sa + 0.06, player.z + (Math.random() - 0.5) * 0.35,
      -v * (0.1 + Math.random() * 0.2), 1 + Math.random() * 2 + v * 0.07 + turn * 0.2, -player.vz * 0.5 + (Math.random() - 0.5) * 2.5,
      0.18 + Math.random() * 0.3, 0.5 + Math.random() * 0.6, 1.4 + (input.brake ? 2 : 0) + turn * 0.15);
  }
}

function puff(x, y, z, count, power) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    spray.emit(x + (Math.random() - 0.5), y + Math.random() * 0.6, z + (Math.random() - 0.5),
      Math.cos(a) * power * Math.random(), Math.random() * power, Math.sin(a) * power * Math.random(),
      0.3 + Math.random() * 0.5, 0.7 + Math.random() * 0.8, 1.6);
  }
}

function checkObstacles() {
  if (player.state !== 'ride') return; // mid-crash: no more collisions
  for (const o of course.obstacles) {
    if (o.x < player.x - 3) continue;
    if (o.x > player.x + 3) break;
    if (o.hit) continue;
    // passed it cleanly: how close was it?
    if (!o.passed && player.x > o.x + o.r * 0.5) {
      o.passed = true;
      if (!o.full) {
        const lateral = Math.abs(player.z - o.z) - o.half - 0.3;
        const top = (o.base ?? course.surface(o.x)) + o.h;
        const c = lateral > 0 ? lateral : Math.max(0, player.y - top); // beside it, or skimming over it
        if (c < NEAR_DIST && (!pendingNear || c < pendingNear.c)) pendingNear = { c, t: pendingNear ? pendingNear.t : 0.12 };
      }
    }
    if (Math.abs(player.x - o.x) < o.r + 0.3 && Math.abs(player.z - o.z) < o.half + 0.3
      && player.y < (o.base ?? course.surface(o.x)) + o.h - 0.15) {
      o.hit = true;
      o.wobble = 1;
      // straight into a tree or rock: thrown off the board. A glancing blow or a log: just a stumble.
      const direct = !o.full && Math.abs(player.z - o.z) < o.half * 0.7 + 0.15;
      if (direct) player.crash(o, course); else player.hit();
      sfx.hit();
      shake = Math.max(shake, 0.7);
      pop('CRASH!', 'bad');
      endCombo(true);
      puff(o.x, (o.base ?? player.y) + o.h * 0.6, o.kind === 'log' ? player.z : o.z, 45, 4);
    }
  }
}

// ---------------- near misses ----------------
const NEAR_DIST = 2.2;
const NEAR_TIERS = [ // [max clearance m, label, base points, combo steps]
  [0.35, 'INSANE!', 250, 2],
  [0.8, 'RAZOR CLOSE', 150, 1],
  [1.4, 'CLOSE CALL', 90, 1],
  [NEAR_DIST, 'NEAR MISS', 50, 1],
];
const COMBO_WINDOW = 3.2;

function registerNear(c) {
  const tier = NEAR_TIERS.findIndex((t) => c <= t[0]);
  const [, label, base, steps] = NEAR_TIERS[tier];
  nearLvl = Math.min(5, nearLvl + steps);
  nearMax = COMBO_WINDOW + (tier === 0 ? 0.6 : 0);
  nearTimer = nearMax;
  const pts = base * nearLvl;
  trickPoints += pts; nearSum += pts; nearCount++;
  ui.comboLabel.textContent = label;
  ui.comboMult.textContent = `×${nearLvl}`;
  ui.comboPts.textContent = `+${pts}  ·  combo ${nearSum}`;
  ui.combo.className = `on lv${nearLvl}`;
  void ui.combo.offsetWidth; ui.combo.classList.add('bump');
  sfx.near(3 - Math.min(3, tier), nearLvl);
  if (tier <= 1) shake = Math.max(shake, 0.25);
}

function endCombo(silent) {
  if (!silent && nearLvl >= 2) toast(`Near-miss combo <b>+${nearSum}</b>`, 1.6);
  nearLvl = 0; nearTimer = 0; nearSum = 0;
  ui.combo.className = '';
}

function updateNear(dt) {
  if (pendingNear && (pendingNear.t -= dt) <= 0) { registerNear(pendingNear.c); pendingNear = null; }
  if (nearLvl > 0) {
    nearTimer -= dt;
    ui.comboFill.style.width = `${Math.max(0, nearTimer / nearMax * 100).toFixed(1)}%`;
    if (nearTimer <= 0) endCombo(false);
  }
}

// ---------------- nitro pickups ----------------
function makeNitroTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 10, 64, 64, 64);
  grd.addColorStop(0, 'rgba(120,210,255,0.95)'); grd.addColorStop(0.55, 'rgba(40,120,255,0.75)'); grd.addColorStop(1, 'rgba(40,120,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#fff'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 40, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#fff'; g.beginPath(); // lightning bolt
  g.moveTo(70, 30); g.lineTo(46, 70); g.lineTo(62, 70); g.lineTo(56, 98); g.lineTo(82, 56); g.lineTo(66, 56); g.lineTo(74, 30); g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const nitroAssets = {
  icon: new THREE.SpriteMaterial({ map: makeNitroTexture(), transparent: true, depthWrite: false, fog: false }),
  body: new THREE.MeshStandardMaterial({ color: 0x1f6bff, metalness: 0.7, roughness: 0.25, emissive: 0x0a3aff, emissiveIntensity: 0.9 }),
  cap: new THREE.MeshStandardMaterial({ color: 0xdfe6ee, metalness: 1, roughness: 0.2 }),
  band: new THREE.MeshStandardMaterial({ color: 0xff5a1f, emissive: 0xff3a00, emissiveIntensity: 1.2 }),
  ring: new THREE.MeshBasicMaterial({ color: 0x7fd0ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  bodyG: new THREE.CylinderGeometry(0.26, 0.26, 0.8, 24), capG: new THREE.CylinderGeometry(0.12, 0.2, 0.18, 20),
  bandG: new THREE.CylinderGeometry(0.27, 0.27, 0.12, 24), ringG: new THREE.TorusGeometry(0.75, 0.04, 8, 48),
};
function makeNitroMesh() {
  const g = new THREE.Group();
  const can = new THREE.Group();
  const body = new THREE.Mesh(nitroAssets.bodyG, nitroAssets.body); body.castShadow = true; can.add(body);
  const cap = new THREE.Mesh(nitroAssets.capG, nitroAssets.cap); cap.position.y = 0.49; can.add(cap);
  for (const y of [-0.22, 0.22]) { const b = new THREE.Mesh(nitroAssets.bandG, nitroAssets.band); b.position.y = y; can.add(b); }
  can.rotation.z = 0.35; g.add(can);
  const ring = new THREE.Mesh(nitroAssets.ringG, nitroAssets.ring); g.add(ring);
  const icon = new THREE.Sprite(nitroAssets.icon); icon.scale.set(1.5, 1.5, 1); icon.position.y = 1.7; g.add(icon);
  g.scale.setScalar(1.5);
  g.userData = { can, ring, icon };
  return g;
}
function clearPickups() {
  if (!course) return;
  for (const p of course.pickups) if (p.mesh) { scene.remove(p.mesh); p.mesh = null; }
}
function updatePickups(dt) {
  for (const p of course.pickups) {
    if (p.x > player.x + 220) break;
    if (p.taken || p.x < player.x - 30) { if (p.mesh) { scene.remove(p.mesh); p.mesh = null; } continue; }
    const gy = course.surface(p.x) + 0.9;
    if (!p.mesh) { p.mesh = makeNitroMesh(); scene.add(p.mesh); }
    const u = p.mesh.userData;
    p.mesh.position.set(p.x, gy + Math.sin(time * 3 + p.x) * 0.12, p.z);
    u.can.rotation.y += dt * 2.5;
    u.ring.rotation.set(Math.PI / 2 + Math.sin(time * 2) * 0.3, time * 1.5, 0);
    u.icon.material.rotation = 0;
    if (state === 'playing' && Math.abs(player.x - p.x) < 1.3 && Math.abs(player.z - p.z) < 1.2 && player.y < gy + 1.6) {
      p.taken = true;
      player.nitro = 3; player.boost = 1;
      pop('NITRO!', 'good'); sfx.nitro(); shake = Math.max(shake, 0.5);
      puff(p.x, gy, p.z, 30, 3);
    }
  }
}

function animateObstacles(dt) {
  for (const o of course.obstacles) {
    if (o.x > player.x + 60) break;
    if (o.wobble > 0 && o.mesh) {
      o.wobble = Math.max(0, o.wobble - dt * 0.9);
      if (o.kind === 'tree') o.mesh.rotation.z = Math.sin(time * 22) * 0.18 * o.wobble;
    }
  }
}

function handleEvents(ev) {
  if (ev.jump) { sfx.jump(); puff(player.x, player.y, player.z, 12, 2); }
  if (ev.land) {
    sfx.land(ev.land);
    puff(player.x, player.y, player.z, Math.min(40, 8 + ev.land * 3), 2 + ev.land * 0.2);
    if (ev.land > 9) shake = Math.max(shake, 0.4);
  }
  if (ev.trickStart) sfx.whoosh();
  if (ev.trickDone) pop(TRICKS[ev.trickDone].name + '!', 'mid');
  if (ev.trickLanded) {
    const list = ev.trickLanded;
    const base = list.reduce((s, k) => s + TRICKS[k].points, 0);
    const pts = base * list.length;
    trickPoints += pts;
    trickCount += list.length;
    const names = list.map((k) => TRICKS[k].name).join(' + ');
    pop(`${names}${list.length > 1 ? ` ×${list.length}` : ''}  +${pts}`, 'good');
    sfx.trick(list.length);
  }
  if (ev.bail) { endCombo(true); pop('BAILED!', 'bad'); sfx.hit(); shake = Math.max(shake, 0.8); }
  if (ev.clutch) pop('CLUTCH SAVE!', 'mid');
  if (ev.bodyHit) { sfx.hit(); shake = Math.max(shake, 0.35); puff(player.x, player.y + 0.2, player.z, 26, 2.5); }
  if (ev.grab) puff(player.x, player.y + 0.1, player.z, 8, 1.2);
  if (ev.wallCrash) { pop('WALL!', 'bad'); sfx.hit(); shake = Math.max(shake, 0.6); endCombo(true); puff(player.x, player.y + 0.6, player.z, 30, 3); }
  if (ev.scrape && Math.random() < 0.3) puff(player.x, player.y + 0.3, player.z, 3, 1.5);
  if (ev.fall) die('fall');
}

// ---------------- engulfed by the avalanche ----------------
function updateEngulf(dt) {
  const depth = avalanche.x - player.x; // how far the front has passed the rider
  if (!engulfed && depth > -0.4) {
    engulfed = true;
    player.boost = Math.max(player.boost, 0.5); // adrenaline: always a chance to fight out
    pop('ENGULFED!', 'bad');
    sfx.whoosh();
    shake = Math.max(shake, 0.6);
  } else if (engulfed && depth < -1.5) {
    engulfed = false;
    trickPoints += 250;
    pop('ESCAPED!  +250', 'good');
    sfx.trick(2);
  }
  player.engulfed = engulfed;
  // buries you slowly enough to fight your way out (~7-9 s from first contact at a steady depth)
  if (engulfed) bury += dt * (0.11 + Math.max(0, depth) * 0.032) * (player.boosting ? 0.55 : 1);
  else bury = Math.max(0, bury - dt * 0.5);
  if (bury >= 1 || depth > 20) die('caught');
}

// ---------------- camera ----------------
function updateCamera(dt, danger) {
  const live = state === 'playing' || state === 'dying';
  const e = smoothstep(0, 1, viewT);
  const falling = deathReason === 'fall' && state === 'dying';
  const groundY = falling ? Math.max(player.y, course.surface(player.x) - 9) : player.y;

  if (state === 'menu') {
    const cx = player.x - 24;
    tmpPos.set(cx, course.surface(cx) + 4, 42);
    tmpLook.set(cx, course.surface(cx) + 3.5, 0);
    camera.fov = 42;
  } else {
    // side-view framing
    const ahead = clamp(player.vx * 0.12, 1, 3.5);
    const dF = danger;
    sOff.set(ahead - dF * 9, 2.6 + dF * 3.5 - ahead * 0.2, 15 + dF * 12);
    let introLook = null;
    if (state === 'playing' || state === 'dying') { // side end of the swing: the intro framing
      // opening shot: side-on from just downhill of the rider, looking back up the slope so the
      // snowburst looms behind them
      const span = clamp(player.x - avalanche.x, 12, 70);
      const avY = course.surface(avalanche.x);
      sOff.set(INTRO_CAM.x, INTRO_CAM.y, INTRO_CAM.z);
      introLook = [player.x - span * INTRO_CAM.look, groundY + (avY - groundY) * INTRO_CAM.lift + 2.5];
    }
    // chase-cam framing (behind the rider, looking downhill)
    const dist = 7.2 - danger * 3;
    const behindGround = course.surface(player.x - dist) - groundY;
    const cY = Math.max(2.2, behindGround + 2.0);
    // orbit between the two around the rider so the camera swings round smoothly
    // the chase cam always faces straight downhill; the rider steers through the bends on screen
    const pcz = course.center(player.x);
    const aS = Math.atan2(sOff.z, sOff.x), aC = Math.PI;
    const rS = Math.hypot(sOff.x, sOff.z), rC = dist;
    const a = aS + (aC - aS) * e, rr = rS + (rC - rS) * e;
    // follow the rider sideways, but never into a canyon wall behind them
    const camX = player.x - dist, wallK = course.canyon(camX);
    const lim = course.halfWidth(camX) + (1 - wallK) * 4 - 0.4, ccz = course.center(camX);
    const zT = clamp(player.z, ccz - lim, ccz + lim);
    camZ += (zT - camZ) * (1 - Math.exp(-dt * 9)); // keeps up when carving hard across the slope
    tmpPos.set(player.x + Math.cos(a) * rr, groundY + sOff.y + (cY - sOff.y) * e, pcz + (camZ - pcz) * e + Math.sin(a) * rr);
    sLook.set(player.x + ahead - dF * 9, groundY + 0.9 - ahead * 0.3 + dF * 1.5, pcz);
    if (introLook) sLook.set(introLook[0], introLook[1], pcz);
    cLook.set(player.x + 8, groundY - 1.4, camZ + (player.z - camZ) * 0.6);
    tmpLook.copy(sLook).lerp(cLook, e);
    camera.fov = (introLook ? INTRO_CAM.fov : 42) + (64 - (introLook ? INTRO_CAM.fov : 42)) * e + nitroS * 7 * e;

    // Boost dolly zoom ("vertigo" shot): the camera physically pushes in towards the rider while
    // the lens widens by exactly enough to keep the rider the same size on screen. The rider holds
    // still in frame while the world behind stretches out and rushes past. It eases in on boost,
    // and pulls back to the normal position as the tank runs low or Shift is released.
    const dollyT = player.boosting ? smoothstep(0.02, 0.3, player.boost) : 0;
    dollyS += (dollyT - dollyS) * (1 - Math.exp(-dt * (dollyT > dollyS ? 1.7 : 1.1)));
    const D = DOLLY_IN * dollyS * e; // only in the chase view
    if (D > 0.001) {
      _rider.set(player.x, groundY + 0.9, player.z);
      tmpPos.sub(_rider).multiplyScalar(1 - D).add(_rider); // dolly in along the line to the rider
      const half = THREE.MathUtils.degToRad(camera.fov / 2);
      camera.fov = Math.min(112, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(half) / (1 - D)))); // ...while zooming out
    }
  }
  camera.updateProjectionMatrix();

  if (!camInit) {
    camPos.copy(tmpPos); camLook.copy(tmpLook); camInit = true;
    // new run: start out wide and high to the side, then swing in to the framing
    if (camSwoop && state !== 'menu') camPos.add(_swoop.set(-6, 5, 14));
    camSwoop = false;
  }
  const k = 1 - Math.exp(-dt * (state === 'menu' ? 2 : 6));
  const kx = 1 - Math.exp(-dt * (state === 'menu' ? 2 : 14));
  camPos.set(camPos.x + (tmpPos.x - camPos.x) * kx, camPos.y + (tmpPos.y - camPos.y) * k, camPos.z + (tmpPos.z - camPos.z) * k);
  camLook.set(camLook.x + (tmpLook.x - camLook.x) * kx, camLook.y + (tmpLook.y - camLook.y) * k, camLook.z + (tmpLook.z - camLook.z) * k);
  shake = Math.max(shake * Math.exp(-dt * 3), live ? danger * 0.25 : 0);
  camera.position.set(camPos.x + (Math.random() - 0.5) * shake * 0.35, camPos.y + (Math.random() - 0.5) * shake * 0.35, camPos.z);
  camera.lookAt(camLook);
  setParticleScale();
  return e;
}

// adaptive resolution: drop the pixel ratio on slow GPUs, raise it back when there is headroom
let dpr = Math.min(window.devicePixelRatio, 2), perfAcc = 0, perfN = 0;
function adaptQuality(raw) {
  perfAcc += raw; perfN++;
  if (perfAcc < 2) return;
  const avg = perfAcc / perfN;
  perfAcc = 0; perfN = 0;
  const max = Math.min(window.devicePixelRatio, 2);
  let next = dpr;
  if (avg > 1 / 45 && dpr > 0.6) next = Math.max(0.6, dpr - 0.25);
  else if (avg < 1 / 58 && dpr < max) next = Math.min(max, dpr + 0.25);
  if (next !== dpr) { dpr = next; renderer.setPixelRatio(dpr); renderer.setSize(window.innerWidth, window.innerHeight); setParticleScale(); }
}

// ---------------- main loop ----------------
const INTRO_CAM = { x: 7, y: 2.2, z: 15, look: 0.24, lift: 0.3, fov: 58 };
const INTRO_SECS = 4; // side view showing the snowburst on your tail, then the camera swings behind
const clock = new THREE.Clock();
newWorld();

function frame() {
  const raw = clock.getDelta();
  adaptQuality(raw);
  const dt = Math.min(raw, 1 / 30);
  time += dt;
  const live = state === 'playing' || state === 'dying';

  // side-view intro -> chase cam
  if (state === 'playing') runTime += dt;
  if (state === 'playing' && viewTarget === 0 && runTime > INTRO_SECS) {
    viewTarget = 1;
    player.steerEnabled = true;
    ui.touch.classList.add('chase');
    toast('Jump <kbd>Space</kbd> · Steer <kbd>←</kbd><kbd>→</kbd> · Boost <kbd>Shift</kbd> · Skim past obstacles for near-miss combos · In the air: <kbd>↓</kbd> drop fast <kbd>Z</kbd> backflip <kbd>X</kbd> frontflip <kbd>C</kbd> 360 <kbd>V</kbd> roll', 6);
  }
  viewT = clamp(viewT + (viewTarget ? dt : -dt) / 1.3, 0, 1);
  player.boostEnabled = state === 'playing' && viewTarget === 1 && viewT >= 1; // Shift does nothing until the camera is behind the rider

  if (live) {
    const ev = player.update(dt, state === 'playing' ? input : NOINPUT, course);
    if (state === 'dying' && ev.wallHit) { sfx.hit(); shake = Math.max(shake, Math.min(0.9, ev.wallHit * 0.08)); }
    if (state === 'playing') {
      handleEvents(ev);
      updateNear(dt);
      checkObstacles();
      emitSpray(dt);
    }
  } else {
    player.update(dt, NOINPUT, course);
  }
  input.jumpPressed = false;
  input.trick = null;

  avalanche.update(dt, course, player.x, live, camera.position);
  if (state === 'playing') updateEngulf(dt);
  else { engulfed = false; player.engulfed = false; }
  if (state === 'dying') {
    deathTimer += dt;
    if (deathReason === 'caught') {
      // swept away: the rider is lifted and carried along inside the moving front, easing in smoothly
      const t = deathTimer;
      carryV += (avalanche.speed * 1.05 - carryV) * (1 - Math.exp(-dt * 2.5));
      player.x += carryV * dt;
      const lift = smoothstep(0, 1.3, t) * 2.2 + Math.sin(t * 4.2) * 0.25 * smoothstep(0, 0.8, t);
      const ty = course.surface(player.x) + 0.15 + lift;
      player.y += (ty - player.y) * (1 - Math.exp(-dt * 7));
      carryZ += Math.sin(t * 2.3) * dt * 0.8;
      player.z += (course.center(player.x) + carryZ - player.z) * (1 - Math.exp(-dt * 3));
      player.vx = carryV; player.speed = carryV;
      player.root.position.set(player.x, player.y, player.z);
      if (t > 1.6) player.root.visible = false; // by now the screen is fully white
    }
    if (deathTimer > (deathReason === 'caught' ? 2.8 : 2.2)) showGameOver();
  }
  terrain.update(player.x);
  updatePickups(dt);
  course.prune(player.x - 320);
  animateObstacles(dt);
  spray.update(dt);

  const lead = player.x - avalanche.x;
  const danger = live ? clamp(1 - (lead - 4) / 36, 0, 1) : 0;
  const e = updateCamera(dt, danger);
  updateStreaks(dt);

  // world that follows the camera
  sky.position.copy(camera.position);
  mountains.update(camera.position);
  snowfall.update(dt, camera.position, 3 + player.speed * 0.15);
  const fx = player.x + 6 + e * 18;
  sun.position.set(fx + sunDir.x * 120, player.y - e * 5 + sunDir.y * 120, player.z + sunDir.z * 120);
  sun.target.position.set(fx, player.y - e * 5, player.z);

  // audio + HUD
  sfx.update(player.speed, player.onGround, danger, live, player.boosting);
  nitroS += ((player.nitro > 0 && live ? Math.min(1, player.nitro * 2) : 0) - nitroS) * (1 - Math.exp(-dt * 6));
  ui.nitroFx.style.opacity = (nitroS * (0.75 + Math.sin(time * 18) * 0.25)).toFixed(3);
  ui.danger.style.opacity = (danger * danger * (1 - whiteS)).toFixed(3);
  // whiteout while engulfed: heavy at the edges, thinner over the rider so they stay faintly visible
  const depthNow = avalanche.x - player.x;
  const whiteT = engulfed && state === 'playing' ? clamp(0.5 + Math.max(0, depthNow) * 0.05 + bury * 0.3, 0, 0.9) : (deathReason === 'caught' && state === 'dying' ? 0.6 : 0); // keep the tumble faintly visible
  whiteS += (whiteT - whiteS) * (1 - Math.exp(-dt * 5));
  ui.engulf.style.opacity = whiteS.toFixed(3);
  ui.engulf.style.backgroundPosition = `${(time * 37) % 400}px ${(time * 11) % 400}px, 0 0`;
  // final burial: the snowburst rolls over the camera and the screen goes fully white, staying white behind the results
  const caughtEnd = deathReason === 'caught' && (state === 'dying' || state === 'over');
  const burialT = caughtEnd ? (state === 'over' ? 1 : smoothstep(0.7, 1.6, deathTimer)) : 0;
  burialS += (burialT - burialS) * (1 - Math.exp(-dt * (burialT > burialS ? 6 : 3)));
  ui.burial.style.opacity = burialS.toFixed(3);
  ui.burial.style.backgroundPosition = `${(time * 90) % 600}px ${(time * 25) % 600}px, 0 0`;
  avalanche.setNearFade(0.5 + whiteS * 5, 3 + whiteS * 17);
  ui.engulfUi.classList.toggle('on', engulfed && state === 'playing');
  if (engulfed) ui.buryFill.style.width = `${(bury * 100).toFixed(1)}%`;
  ui.warn.classList.toggle('on', state === 'playing' && lead < 18 && !engulfed);
  ui.warn.classList.toggle('chase', e > 0.5);
  hudTimer -= dt;
  if (state === 'playing' && hudTimer <= 0) {
    hudTimer = 0.08;
    ui.score.textContent = currentScore();
    ui.dist.textContent = Math.max(0, Math.floor(player.x));
    ui.speed.textContent = Math.round(player.speed * 3.6);
    ui.lead.textContent = `${Math.max(0, Math.round(lead))} m`;
    ui.fill.style.width = `${(danger * 100).toFixed(1)}%`;
    ui.boostFill.style.width = `${(player.boost * 100).toFixed(1)}%`;
    ui.boostBox.classList.toggle('active', player.boosting);
  }
  if (popTimer > 0 && (popTimer -= dt) <= 0) ui.pop.className = '';
  if (toastTimer > 0 && (toastTimer -= dt) <= 0) ui.toast.classList.remove('show');

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  setParticleScale();
});

if (new URLSearchParams(location.search).has('debug')) {
  window.game = { player, avalanche, get course() { return course; }, input, startRun, snapCam: () => { camInit = false; } };
}

requestAnimationFrame(() => { ui.loading.classList.add('hidden'); frame(); });
