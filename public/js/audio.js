import { loadAudioBuffer, loadLoop, playLoop } from './audio-loop.js?v=landings';
import { clamp, smoothstep } from './noise.js';

const loopUrls = {
  wind: new URL('../audio/wind-snow.wav', import.meta.url),
  engulf: new URL('../audio/engulf.wav', import.meta.url),
};
const landingUrls = [
  new URL('../audio/land-soft.wav', import.meta.url),
  new URL('../audio/land-medium.wav', import.meta.url),
  new URL('../audio/land-hard.wav', import.meta.url),
];
const hardLandingHeight = 3.4;
const landingVolume = 0.5 * 10 ** (-9 / 20);
const softLandingTrim = 10 ** (-6 / 20);
const engulfFarLevel = 0.12;
const engulfNearLevel = 0.72;
const runFadeInSeconds = 1.2;

export function landingLevel(height, heldFor, impact) {
  // Height follows the local slope, so riding faster downhill doesn't make a small jump hard.
  if (heldFor >= 0.3 || height >= hardLandingHeight || impact >= 15) return 2;
  if (heldFor >= 0.1 || height >= 2.6) return 1;
  return 0;
}

function makeCarveBuffer(context) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const noise = buffer.getChannelData(0);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  return buffer;
}

export class RunAudio {
  loops = {};
  landingBuffers = [];
  landingLoads = [];

  async start() {
    this.stop(0.015);
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;

    const run = this.run = {};
    try {
      const context = this.context ??= new AudioContext();
      await context.resume();
      if (this.run !== run) return;

      run.output = context.createGain();
      run.fadeStartedAt = context.currentTime;
      run.output.gain.setValueAtTime(0, run.fadeStartedAt);
      run.output.gain.linearRampToValueAtTime(1, run.fadeStartedAt + runFadeInSeconds);
      run.output.connect(context.destination);
      run.carve = context.createBufferSource();
      run.carve.buffer = this.carveBuffer ??= makeCarveBuffer(context);
      run.carve.loop = true;
      run.filter = context.createBiquadFilter();
      run.filter.type = 'bandpass';
      run.filter.frequency.value = 2600;
      run.filter.Q.value = 0.9;
      run.carveGain = context.createGain();
      run.carveGain.gain.value = 0;
      run.carve.connect(run.filter).connect(run.carveGain).connect(run.output);
      run.carve.start();

      run.windGain = context.createGain();
      run.windGain.gain.value = 0;
      run.windGain.connect(run.output);
      run.engulfGain = context.createGain();
      run.engulfGain.gain.value = engulfFarLevel;
      run.engulfGain.connect(run.output);
      run.landingGain = context.createGain();
      run.landingGain.gain.value = landingVolume;
      run.landingGain.connect(run.output);
      run.softLandingGain = context.createGain();
      run.softLandingGain.gain.value = softLandingTrim;
      run.softLandingGain.connect(run.landingGain);
      await Promise.all([
        this.startLoop(run, 'wind', run.windGain),
        this.startLoop(run, 'engulf', run.engulfGain),
        ...landingUrls.map((url, level) => this.loadLanding(level, url)),
      ]);
    } catch (error) {
      if (this.run === run) console.warn('Could not start all Snowburst audio', error);
    }
  }

  async startLoop(run, name, output) {
    this.loops[name] ??= loadLoop(this.context, loopUrls[name]).catch(error => {
      delete this.loops[name];
      throw error;
    });
    const loop = await this.loops[name];
    if (this.run === run) run[name] = playLoop(this.context, output, loop);
  }

  loadLanding(level, url) {
    this.landingLoads[level] ??= loadAudioBuffer(this.context, url).then(buffer => {
      this.landingBuffers[level] = buffer;
    }).catch(error => {
      this.landingLoads[level] = null;
      throw error;
    });
    return this.landingLoads[level];
  }

  land(height = 0, heldFor, impact) {
    const run = this.run;
    if (!run?.landingGain) return;
    const level = landingLevel(height, heldFor, impact);
    const buffer = this.landingBuffers[level];
    if (!buffer) return;

    const output = level === 0 ? run.softLandingGain : run.landingGain;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    if (height < hardLandingHeight) {
      const filter = this.context.createBiquadFilter();
      const opening = clamp((height - 1.5) / (hardLandingHeight - 1.5), 0, 1);
      filter.type = 'lowpass';
      filter.frequency.value = 600 * (12000 / 600) ** opening;
      filter.Q.value = -3;
      source.connect(filter).connect(output);
    } else {
      source.connect(output);
    }
    source.start();
  }

  resume() {
    if (this.run && this.context && this.context.state !== 'running') {
      this.context.resume().catch(() => {});
    }
  }

  update(player, riding, proximity) {
    const run = this.run;
    if (!run?.carveGain) return;
    const { speed, onGround, boosting } = player;
    const now = this.context.currentTime;
    const level = riding && onGround ? 0.7 * Math.min(0.12, speed / 260) * (boosting ? 1.8 : 1) : 0;
    run.carveGain.gain.setTargetAtTime(level, now, 0.06);
    run.filter.frequency.setTargetAtTime(boosting ? 1900 : 2600, now, 0.1);
    const windLevel = smoothstep(8, 36, speed);
    run.windGain.gain.setTargetAtTime(windLevel, now, 0.2);
    const engulfLevel = engulfFarLevel + (engulfNearLevel - engulfFarLevel) * proximity ** 2;
    run.engulfGain.gain.setTargetAtTime(engulfLevel, now, 0.14);
  }

  stop(fadeSeconds = 0.75) {
    const run = this.run;
    this.run = null;
    if (!run?.carve) return;

    const now = this.context.currentTime;
    const end = now + fadeSeconds;
    const level = clamp((now - run.fadeStartedAt) / runFadeInSeconds, 0, 1);
    run.output.gain.cancelScheduledValues(now);
    run.output.gain.setValueAtTime(level, now);
    run.output.gain.linearRampToValueAtTime(0, end);
    run.carve.onended = () => run.output.disconnect();
    run.carve.stop(end);
    run.wind?.stop(end);
    run.engulf?.stop(end);
  }
}
