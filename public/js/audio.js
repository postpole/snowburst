// Procedural WebAudio: wind, avalanche rumble, board carving, jumps and impacts.
export class Sfx {
  constructor() { this.ctx = null; }

  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    const len = ctx.sampleRate * 2;
    const white = ctx.createBuffer(1, len, ctx.sampleRate);
    const brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = white.getChannelData(0), b = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      w[i] = Math.random() * 2 - 1;
      last = (last + 0.02 * w[i]) / 1.02;
      b[i] = last * 3.5;
    }
    this.white = white;
    this.master = ctx.createGain();
    this.master.gain.value = 0.7;
    this.master.connect(ctx.destination);

    const loop = (buf, filterType, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = filterType; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      return { g, f };
    };
    this.wind = loop(white, 'bandpass', 500, 0.6);
    this.rumble = loop(brown, 'lowpass', 160, 0.7);
    this.carve = loop(white, 'bandpass', 2600, 0.9);
  }

  // fade everything out (game over) / back in (new run)
  mute(on) {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(on ? 0 : 0.7, this.ctx.currentTime, on ? 0.35 : 0.05);
  }

  update(speed, onGround, danger, active, boosting = false) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const a = active ? 1 : 0.35;
    this.wind.g.gain.setTargetAtTime((0.05 + Math.min(0.25, speed / 120)) * a, t, 0.3);
    this.wind.f.frequency.setTargetAtTime(350 + speed * 25, t, 0.3);
    this.rumble.g.gain.setTargetAtTime((0.15 + danger * 1.6) * a, t, 0.2);
    this.carve.g.gain.setTargetAtTime(onGround && active ? Math.min(0.12, speed / 260) * (boosting ? 1.8 : 1) : 0, t, 0.06);
    this.carve.f.frequency.setTargetAtTime(boosting ? 1900 : 2600, t, 0.1);
  }

  _burst(dur, vol, freq, type = 'bandpass') {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.white;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }

  _thump(freq, dur, vol) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.4, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  whoosh() { this._burst(0.5, 0.3, 700); }
  trick(n) { // bright rising chime
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime;
    const notes = [523, 659, 784, 1047].slice(0, Math.min(4, 1 + n));
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const g = ctx.createGain(); const t = t0 + i * 0.08;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.4);
    });
  }
  near(level, combo) { // quick air rush + a blip that climbs with the combo
    this._burst(0.22, 0.12 + level * 0.06, 1800 + level * 500);
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'square';
    o.frequency.setValueAtTime(440 * Math.pow(1.122, Math.min(12, combo * 2 + level)), t);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.2);
  }
  nitro() { // rising turbine sweep
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(900, t + 0.7);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + 1.1);
    o.connect(f).connect(g).connect(this.master); o.start(t); o.stop(t + 1.2);
    this._burst(1.2, 0.4, 600);
  }
  jump() { this._burst(0.3, 0.25, 1500); }
  land(i) { this._burst(0.25, Math.min(0.5, 0.1 + i * 0.04), 900, 'lowpass'); this._thump(110, 0.18, Math.min(0.5, i * 0.05)); }
  hit() { this._thump(70, 0.4, 0.8); this._burst(0.4, 0.5, 700, 'lowpass'); }
  fall() { this._burst(1.2, 0.35, 400, 'lowpass'); }
  caught() { this._burst(2.5, 0.9, 200, 'lowpass'); this._thump(45, 1.2, 0.9); }
}
