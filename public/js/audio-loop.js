const crossfadeSeconds = 0.15;
const loopFadeInSeconds = 0.6;

export async function loadAudioBuffer(context, url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Audio request failed (${response.status}) for ${url}`);
  return context.decodeAudioData(await response.arrayBuffer());
}

export async function loadLoop(context, url) {
  const buffer = await loadAudioBuffer(context, url);
  const overlap = Math.min(Math.round(crossfadeSeconds * buffer.sampleRate), Math.floor(buffer.length / 2));
  const tailStart = buffer.length - overlap;
  // Blend the opening into the tail, then wrap to the first sample after the blend.
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < overlap; i++) {
      const angle = (Math.PI / 2) * i / overlap;
      samples[tailStart + i] = samples[tailStart + i] * Math.cos(angle) + samples[i] * Math.sin(angle);
    }
  }
  return { buffer, loopStart: overlap / buffer.sampleRate };
}

export function playLoop(context, output, { buffer, loopStart }) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.loopStart = loopStart;
  source.loopEnd = buffer.duration;

  const gain = context.createGain();
  const now = context.currentTime;
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(1, now + loopFadeInSeconds);
  source.connect(gain).connect(output);
  source.start(now);
  return source;
}
