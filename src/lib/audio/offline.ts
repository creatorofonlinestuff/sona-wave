import { Arrangement, DrumPattern, TrackNote } from '../producer';
import { encodeWav } from '../wav';
import { clamp } from '../random';

export type ExportTarget = 'master' | 'drums' | 'bass' | 'chords' | 'melody';
export type StudioExport = ExportTarget | 'midi' | 'mp3';

function createNoise(ctx: BaseAudioContext): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.5), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function scheduleTone(
  ctx: OfflineAudioContext,
  destination: AudioNode,
  midi: number,
  start: number,
  duration: number,
  velocity: number,
  timbre: 'chord' | 'bass' | 'melody',
): void {
  const t0 = Math.max(0, start);
  const freq = 440 * Math.pow(2, (midi - 69) / 12);

  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  osc1.type = timbre === 'bass' ? 'square' : timbre === 'melody' ? 'sawtooth' : 'triangle';
  osc2.type = 'sine';
  osc1.frequency.value = freq;
  osc2.frequency.value = freq;
  osc2.detune.value = 6;

  const g1 = ctx.createGain();
  const g2 = ctx.createGain();
  g1.gain.value = 0.65;
  g2.gain.value = 0.35;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = timbre === 'bass' ? 620 : timbre === 'melody' ? 3200 : 1800;
  filter.Q.value = 0.8;

  const env = ctx.createGain();
  const peak = Math.max(0.001, velocity / 127) * (timbre === 'chord' ? 0.085 : 0.15);
  const attack = timbre === 'chord' ? 0.02 : 0.008;
  const release = 0.18;
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(peak, t0 + attack);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.55), t0 + attack + 0.12);
  const holdUntil = Math.max(t0 + attack + 0.12, t0 + duration);
  env.gain.setValueAtTime(Math.max(0.0002, peak * 0.55), holdUntil);
  env.gain.exponentialRampToValueAtTime(0.0001, holdUntil + release);

  const panner = ctx.createStereoPanner();
  panner.pan.value = clamp((midi - 60) / 45, -0.5, 0.5);

  osc1.connect(g1).connect(filter);
  osc2.connect(g2).connect(filter);
  filter.connect(env).connect(panner).connect(destination);

  const stopAt = holdUntil + release + 0.05;
  osc1.start(t0);
  osc2.start(t0);
  osc1.stop(stopAt);
  osc2.stop(stopAt);
}

function scheduleKick(ctx: OfflineAudioContext, destination: AudioNode, start: number, velocity: number): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(155, start);
  osc.frequency.exponentialRampToValueAtTime(44, start + 0.12);
  gain.gain.setValueAtTime(Math.max(0.001, velocity * 0.9), start);
  gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.3);
  osc.connect(gain).connect(destination);
  osc.start(start);
  osc.stop(start + 0.32);
}

function scheduleSnare(
  ctx: OfflineAudioContext,
  destination: AudioNode,
  start: number,
  velocity: number,
  noise: AudioBuffer,
): void {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1900;
  filter.Q.value = 0.7;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.max(0.001, velocity * 0.55), start);
  gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.18);
  source.connect(filter).connect(gain).connect(destination);
  source.start(start);
  source.stop(start + 0.2);
}

function scheduleHat(
  ctx: OfflineAudioContext,
  destination: AudioNode,
  start: number,
  velocity: number,
  noise: AudioBuffer,
): void {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 7200;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.max(0.001, velocity * 0.3), start);
  gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.05);
  source.connect(filter).connect(gain).connect(destination);
  source.start(start);
  source.stop(start + 0.06);
}

function scheduleTabla(
  ctx: OfflineAudioContext,
  destination: AudioNode,
  start: number,
  velocity: number,
  noise: AudioBuffer,
): void {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(520, start);
  filter.frequency.exponentialRampToValueAtTime(240, start + 0.09);
  filter.Q.value = 1.4;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(Math.max(0.001, velocity * 0.5), start);
  gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.14);
  source.connect(filter).connect(gain).connect(destination);
  source.start(start);
  source.stop(start + 0.16);

  const ring = ctx.createOscillator();
  const ringGain = ctx.createGain();
  ring.type = 'sine';
  ring.frequency.setValueAtTime(310, start);
  ring.frequency.exponentialRampToValueAtTime(180, start + 0.1);
  ringGain.gain.setValueAtTime(velocity * 0.26, start);
  ringGain.gain.exponentialRampToValueAtTime(0.0008, start + 0.15);
  ring.connect(ringGain).connect(destination);
  ring.start(start);
  ring.stop(start + 0.17);
}

function scheduleDrums(
  ctx: OfflineAudioContext,
  destination: AudioNode,
  drums: DrumPattern,
  barStart: number,
  stepDuration: number,
  noise: AudioBuffer,
): void {
  const rows: Array<[keyof DrumPattern, (start: number, velocity: number) => void]> = [
    ['kick', (start, v) => scheduleKick(ctx, destination, start, v)],
    ['snare', (start, v) => scheduleSnare(ctx, destination, start, v, noise)],
    ['hat', (start, v) => scheduleHat(ctx, destination, start, v, noise)],
    ['tabla', (start, v) => scheduleTabla(ctx, destination, start, v, noise)],
  ];
  for (const [name, trigger] of rows) {
    drums[name].forEach((velocity, step) => {
      if (velocity > 0) trigger(barStart + step * stepDuration, velocity);
    });
  }
}

function scheduleNotes(
  ctx: OfflineAudioContext,
  destination: AudioNode,
  notes: TrackNote[],
  barStart: number,
  stepDuration: number,
  timbre: 'chord' | 'bass' | 'melody',
): void {
  for (const note of notes) {
    const start = barStart + (note.step + note.offset) * stepDuration;
    scheduleTone(ctx, destination, note.midi, start, note.length * stepDuration, note.velocity, timbre);
  }
}

function normalize(buffer: AudioBuffer, target = 0.89): [Float32Array, Float32Array] {
  const sourceLeft = buffer.getChannelData(0);
  const sourceRight = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : sourceLeft;
  let peak = 0;
  for (let i = 0; i < sourceLeft.length; i++) {
    peak = Math.max(peak, Math.abs(sourceLeft[i]), Math.abs(sourceRight[i]));
  }
  const scale = peak > 1e-6 ? target / peak : 1;
  const left = new Float32Array(sourceLeft.length);
  const right = new Float32Array(sourceRight.length);
  for (let i = 0; i < sourceLeft.length; i++) {
    left[i] = sourceLeft[i] * scale;
    right[i] = sourceRight[i] * scale;
  }
  return [left, right];
}

export function arrangementLengthSeconds(arrangement: Arrangement, bars = 4): number {
  return (60 / arrangement.bpm) * 4 * bars;
}

export interface RenderedPcm {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export async function renderArrangementPcm(
  arrangement: Arrangement,
  target: ExportTarget = 'master',
  bars = 4,
): Promise<RenderedPcm> {
  const OfflineCtor =
    typeof window !== 'undefined'
      ? window.OfflineAudioContext ??
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext
      : undefined;
  if (!OfflineCtor) throw new Error('Offline rendering is not supported in this browser.');

  const sampleRate = 44100;
  const secondsPerBar = (60 / arrangement.bpm) * 4;
  const duration = secondsPerBar * bars + 0.6;
  const ctx = new OfflineCtor(2, Math.ceil(duration * sampleRate), sampleRate);
  const stepDuration = secondsPerBar / arrangement.steps;
  const noise = createNoise(ctx);

  const master = ctx.createGain();
  master.gain.value = 0.8;
  master.connect(ctx.destination);

  const partGain = (value: number): GainNode => {
    const gain = ctx.createGain();
    gain.gain.value = value;
    gain.connect(master);
    return gain;
  };

  const drumsBus = partGain(0.85);
  const bassBus = partGain(0.9);
  const chordBus = partGain(0.85);
  const melodyBus = partGain(0.8);

  const include = (part: ExportTarget): boolean => target === 'master' || target === part;

  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * secondsPerBar;
    if (include('drums')) scheduleDrums(ctx, drumsBus, arrangement.drums, barStart, stepDuration, noise);
    if (include('bass')) scheduleNotes(ctx, bassBus, arrangement.bass, barStart, stepDuration, 'bass');
    if (include('chords')) scheduleNotes(ctx, chordBus, arrangement.chords, barStart, stepDuration, 'chord');
    if (include('melody')) scheduleNotes(ctx, melodyBus, arrangement.melody, barStart, stepDuration, 'melody');
  }

  const rendered = await ctx.startRendering();
  const [left, right] = normalize(rendered);
  return { left, right, sampleRate };
}

export async function renderArrangementWav(
  arrangement: Arrangement,
  target: ExportTarget = 'master',
  bars = 4,
): Promise<Blob> {
  const pcm = await renderArrangementPcm(arrangement, target, bars);
  return new Blob([encodeWav([pcm.left, pcm.right], pcm.sampleRate)], { type: 'audio/wav' });
}

export async function renderSongPcm(
  sections: Array<{ arrangement: Arrangement; repeats: number }>,
): Promise<RenderedPcm> {
  if (sections.length === 0) {
    return { left: new Float32Array(0), right: new Float32Array(0), sampleRate: 44100 };
  }
  const parts: RenderedPcm[] = [];
  for (const section of sections) {
    parts.push(await renderArrangementPcm(section.arrangement, 'master', Math.max(1, section.repeats)));
  }
  const sampleRate = parts[0].sampleRate;
  const total = parts.reduce((sum, part) => sum + part.left.length, 0);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  let offset = 0;
  for (const part of parts) {
    left.set(part.left, offset);
    right.set(part.right, offset);
    offset += part.left.length;
  }

  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  if (peak > 0.9) {
    const scale = 0.89 / peak;
    for (let i = 0; i < total; i++) {
      left[i] *= scale;
      right[i] *= scale;
    }
  }
  return { left, right, sampleRate };
}
