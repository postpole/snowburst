import { loadLoop, playLoop } from './audio-loop.js';
import { clamp } from './noise.js';

const loopUrls = {
  wind: new URL('../audio/wind-snow.wav', import.meta.url),
  engulf: new URL('../audio/engulf.wav', import.meta.url),
};
const engulfFarLevel = 0.12;
const engulfNearLevel = 0.72;

function makeCarveBuffer(context) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const noise = buffer.getChannelData(0);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
  return buffer;
}

function makeBoardLayer(context, source, output, frequency, resonance) {
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = frequency;
  filter.Q.value = resonance;
  const gain = context.createGain();
  gain.gain.value = 0;
  source.connect(filter).connect(gain).connect(output);
  return { filter, gain };
}

export class RunAudio {
  loops = {};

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
      run.output.connect(context.destination);
      run.carve = context.createBufferSource();
      run.carve.buffer = this.carveBuffer ??= makeCarveBuffer(context);
      run.carve.loop = true;
      run.boardPan = context.createStereoPanner?.();
      run.boardPan?.connect(run.output);
      const boardOutput = run.boardPan ?? run.output;
      run.glide = makeBoardLayer(context, run.carve, boardOutput, 3000, 0.9);
      run.scrape = makeBoardLayer(context, run.carve, boardOutput, 1200, 0.75);
      run.carve.start();

      run.engulfGain = context.createGain();
      run.engulfGain.gain.value = engulfFarLevel;
      run.engulfGain.connect(run.output);
      await Promise.all([
        this.startLoop(run, 'wind', run.output),
        this.startLoop(run, 'engulf', run.engulfGain),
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

  update(player, riding, proximity) {
    const run = this.run;
    if (!run?.glide) return;
    const now = this.context.currentTime;
    const onSnow = riding && player.onGround && player.state === 'ride';
    const speed = clamp(player.speed / 32, 0, 1);
    const lean = onSnow ? clamp(player.carve / 0.38, -1, 1) : 0;
    const turn = onSnow ? clamp(player.turnRate / 2.4, -1, 1) : 0;
    const edge = Math.abs(lean);
    const swing = Math.abs(turn);

    // Let the edge scrape build from the turn itself, then hold it with the rider's lean.
    const glide = onSnow ? speed * (player.boosting ? 0.09 : 0.06) * (1 - 0.35 * edge) : 0;
    const scrape = speed * (0.15 * edge + 0.16 * swing);
    run.glide.gain.gain.setTargetAtTime(glide, now, 0.06);
    run.glide.filter.frequency.setTargetAtTime(2400 + 1000 * speed - (player.boosting ? 500 : 0), now, 0.1);
    run.scrape.gain.gain.setTargetAtTime(scrape, now, 0.045);
    run.scrape.filter.frequency.setTargetAtTime(1050 + 700 * edge + 900 * swing, now, 0.065);
    run.boardPan?.pan.setTargetAtTime(0.36 * lean + 0.18 * turn, now, 0.07);

    const engulfLevel = engulfFarLevel + (engulfNearLevel - engulfFarLevel) * proximity ** 2;
    run.engulfGain.gain.setTargetAtTime(engulfLevel, now, 0.14);
  }

  stop(fadeSeconds = 0.75) {
    const run = this.run;
    this.run = null;
    if (!run?.carve) return;

    const now = this.context.currentTime;
    const end = now + fadeSeconds;
    run.output.gain.setValueAtTime(1, now);
    run.output.gain.linearRampToValueAtTime(0, end);
    run.carve.onended = () => run.output.disconnect();
    run.carve.stop(end);
    run.wind?.stop(end);
    run.engulf?.stop(end);
  }
}
