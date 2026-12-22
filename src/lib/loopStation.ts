/**
 * Four-track acoustic loop station.
 *
 * Pure sample-domain model: tempo/tala sync, grid quantisation, mute/solo/gain
 * mixing, wrapped overdub and lossless WAV packing. No AudioContext is needed,
 * so the timing and export paths are fully unit-testable; the React panel owns
 * playback and microphone capture.
 */

import {
  additivePiano,
  bansuri,
  fmVoice,
  safeTanpura,
  sitar,
} from './musicMath/proceduralSynth';
import { tetFrequency } from './tuning';
import { WavBitDepth, encodeWavPcm } from './wav';
import { ZipEntry, createZip } from './zip';

export const LOOP_TRACK_COUNT = 4;
export type LoopTrackId = 'tanpura' | 'tala' | 'melody' | 'overdub';

export interface LoopTrack {
  id: LoopTrackId;
  name: string;
  role: string;
  muted: boolean;
  soloed: boolean;
  gainDb: number;
  clip: Float32Array | null;
}

export interface LoopStationState {
  bpm: number;
  bars: number;
  beatsPerBar: number;
  sampleRate: number;
  tracks: LoopTrack[];
}

const TRACK_DEFS: Array<Pick<LoopTrack, 'id' | 'name' | 'role'>> = [
  { id: 'tanpura', name: 'Tanpura', role: 'Drone' },
  { id: 'tala', name: 'Tala', role: 'Percussion' },
  { id: 'melody', name: 'Melody', role: 'Guitar / Piano' },
  { id: 'overdub', name: 'Overdub', role: 'Mic / Synth' },
];

export function createLoopStation(
  options: { bpm?: number; bars?: number; beatsPerBar?: number; sampleRate?: number } = {},
): LoopStationState {
  return {
    bpm: options.bpm ?? 96,
    bars: options.bars ?? 2,
    beatsPerBar: options.beatsPerBar ?? 4,
    sampleRate: options.sampleRate ?? 44100,
    tracks: TRACK_DEFS.map((track) => ({
      ...track,
      muted: false,
      soloed: false,
      gainDb: 0,
      clip: null,
    })),
  };
}

export function secondsPerBeat(bpm: number): number {
  return 60 / Math.max(20, Math.min(320, bpm));
}

/** Loop length in whole samples: bars × beats × seconds-per-beat × rate. */
export function loopLengthSamples(
  bpm: number,
  bars: number,
  sampleRate: number,
  beatsPerBar = 4,
): number {
  return Math.max(
    1,
    Math.round(secondsPerBeat(bpm) * Math.max(1, beatsPerBar) * Math.max(1, bars) * sampleRate),
  );
}

/** Snap a sample position to the nearest 16th-note grid point. */
export function quantizeLoopSample(
  sample: number,
  bpm: number,
  sampleRate: number,
  subdivision = 4,
): number {
  const grid = (secondsPerBeat(bpm) / Math.max(1, subdivision)) * sampleRate;
  return Math.max(0, Math.round(Math.round(sample / grid) * grid));
}

export function trackGainLinear(gainDb: number): number {
  return Math.pow(10, Math.max(-60, Math.min(12, gainDb)) / 20);
}

export function trackIsAudible(track: LoopTrack, anySolo: boolean): boolean {
  return !track.muted && (!anySolo || track.soloed);
}

/** Sum audible tracks with gain, then hard-limit to the PCM rails. */
export function mixLoopTracks(tracks: LoopTrack[], length: number): Float32Array {
  const output = new Float32Array(Math.max(1, length));
  const anySolo = tracks.some((track) => track.soloed);
  for (const track of tracks) {
    if (!track.clip || !trackIsAudible(track, anySolo)) continue;
    const gain = trackGainLinear(track.gainDb);
    const clip = track.clip;
    for (let i = 0; i < output.length; i++) {
      output[i] += (clip[i % clip.length] ?? 0) * gain;
    }
  }
  for (let i = 0; i < output.length; i++) {
    output[i] = Math.max(-1, Math.min(1, output[i]));
  }
  return output;
}

/** Wrapped overdub: input is summed into the loop at a sample offset. */
export function overdubLoop(
  existing: Float32Array | null,
  input: Float32Array,
  offset = 0,
  gain = 0.8,
): Float32Array {
  const length = existing && existing.length > 0 ? existing.length : Math.max(1, input.length);
  const output = new Float32Array(length);
  if (existing) output.set(existing.subarray(0, Math.min(existing.length, length)));
  for (let i = 0; i < input.length; i++) {
    const index = (((Math.round(offset) + i) % length) + length) % length;
    output[index] = Math.max(-1, Math.min(1, output[index] + input[i] * gain));
  }
  return output;
}

/** Fit a clip to a new loop length: truncate or zero-pad. */
export function trimLoop(clip: Float32Array | null, length: number): Float32Array | null {
  if (!clip) return null;
  const output = new Float32Array(Math.max(1, length));
  output.set(clip.subarray(0, Math.min(clip.length, output.length)));
  return output;
}

function normaliseTo(output: Float32Array, peak: number): Float32Array {
  let max = 0;
  for (let i = 0; i < output.length; i++) max = Math.max(max, Math.abs(output[i]));
  if (max <= 1e-9) return output;
  const scale = peak / max;
  for (let i = 0; i < output.length; i++) output[i] *= scale;
  return output;
}

/** Deterministic tabla-like membrane loop from a tala accent vector. */
export function renderTalaLoop(
  pattern: number[],
  bpm: number,
  bars: number,
  sampleRate: number,
): Float32Array {
  const length = loopLengthSamples(bpm, bars, sampleRate);
  const output = new Float32Array(length);
  const matras = Math.max(1, pattern.length);
  const samplesPerMatra = length / matras;
  pattern.forEach((accent, matra) => {
    if (!(accent > 0)) return;
    const start = Math.round(matra * samplesPerMatra);
    const tail = Math.min(Math.round(samplesPerMatra * 1.8), length);
    for (let n = 0; n < tail; n++) {
      const t = n / sampleRate;
      const envelope = Math.exp(-t * 5.2);
      const body =
        0.55 * Math.sin(2 * Math.PI * 146.8 * t) +
        0.3 * Math.sin(2 * Math.PI * 224 * t) +
        0.15 * Math.sin(2 * Math.PI * 361 * t);
      const click = Math.exp(-t * 70) * Math.sin(2 * Math.PI * 2900 * t);
      output[(start + n) % length] += accent * (body * envelope + 0.18 * click);
    }
  });
  return normaliseTo(output, 0.8);
}

export type MelodyVoice = 'piano' | 'bansuri' | 'sitar';

/** Deterministic melody loop over the active scale, voiced by piano, bansuri or sitar. */
export function renderMelodyLoop(
  pitchClasses: number[],
  rootMidi: number,
  bpm: number,
  bars: number,
  sampleRate: number,
  melodyVoice: MelodyVoice = 'piano',
): Float32Array {
  const length = loopLengthSamples(bpm, bars, sampleRate);
  const output = new Float32Array(length);
  const pcs = pitchClasses.length > 0 ? pitchClasses : [0, 2, 4, 7, 9];
  const contour = [...pcs, ...[...pcs].reverse().slice(1)];
  const step = Math.max(1, Math.round((secondsPerBeat(bpm) / 2) * sampleRate));
  for (let index = 0; index * step < length; index++) {
    const pc = contour[index % contour.length];
    const frequency = tetFrequency(rootMidi + pc);
    const duration = Math.min(1.6, (step * 1.8) / sampleRate);
    const voice =
      melodyVoice === 'bansuri'
        ? bansuri({
            frequency,
            sampleRate,
            duration,
            breath: 0.32,
            vibratoCents: 11,
            meendCents: index % 2 === 0 ? 35 : -20,
            meendTime: 0.18,
            seed: index + 1,
          })
        : melodyVoice === 'sitar'
          ? sitar({
              frequency,
              sampleRate,
              duration,
              tarabPcs: pcs,
              tarabRootHz: tetFrequency(rootMidi),
              jivari: 0.42,
              tarabGain: 0.3,
              seed: index + 1,
            })
          : additivePiano({
              frequency,
              sampleRate,
              duration,
              velocity: 0.62,
              partials: 10,
            });
    const start = index * step;
    for (let n = 0; n < voice.length; n++) output[(start + n) % length] += voice[n] * 0.55;
  }
  return normaliseTo(output, 0.7);
}

/** Deterministic tanpura bed trimmed to the loop. */
export function renderTanpuraLoop(
  saHz: number,
  bpm: number,
  bars: number,
  sampleRate: number,
  mode: 'sa-pa' | 'sa-ma' = 'sa-pa',
): Float32Array {
  const length = loopLengthSamples(bpm, bars, sampleRate);
  const drone = safeTanpura({ saHz, mode, duration: length / sampleRate + 0.05, sampleRate });
  return trimLoop(drone, length) ?? new Float32Array(length);
}

/** Short FM phrase for the synth-overdub demo slot. */
export function renderSynthOverdubLoop(
  rootMidi: number,
  bpm: number,
  bars: number,
  sampleRate: number,
): Float32Array {
  const length = loopLengthSamples(bpm, bars, sampleRate);
  const output = new Float32Array(length);
  const step = Math.round((secondsPerBeat(bpm) / 2) * sampleRate);
  const notes = [0, 3, 5, 7, 10, 7, 5, 3];
  notes.forEach((pc, index) => {
    const voice = fmVoice({
      carrierHz: tetFrequency(rootMidi + 12 + pc),
      sampleRate,
      duration: Math.min(1.2, (step * 1.5) / sampleRate),
      ratio: 2,
      index: 1.8,
      amplitude: 0.4,
    });
    const start = index * step;
    for (let n = 0; n < voice.length; n++) output[(start + n) % length] += voice[n];
  });
  return normaliseTo(output, 0.6);
}

export interface LoopPatternSnapshot {
  bpm: number;
  bars: number;
  sampleRate: number;
  tracks: Array<{
    id: LoopTrackId;
    muted: boolean;
    soloed: boolean;
    gainDb: number;
    envelope: number[] | null;
  }>;
}

/** Quantise a clip into a compact 0..15 per-step groove envelope. */
export function envelopeForClip(clip: Float32Array | null, steps = 32): number[] | null {
  if (!clip || clip.length === 0) return null;
  const count = Math.max(4, Math.min(128, steps));
  const raw = new Array<number>(count).fill(0);
  let max = 0;
  for (let step = 0; step < count; step++) {
    const start = Math.floor((step / count) * clip.length);
    const end = Math.max(start + 1, Math.floor(((step + 1) / count) * clip.length));
    let energy = 0;
    for (let i = start; i < Math.min(end, clip.length); i++) energy += clip[i] * clip[i];
    const rms = Math.sqrt(energy / Math.max(1, end - start));
    raw[step] = rms;
    max = Math.max(max, rms);
  }
  if (max <= 1e-9) return raw.map(() => 0);
  return raw.map((value) => Math.round(15 * Math.sqrt(value / max)));
}

/** Compact, URL-safe description of the current loop groove. */
export function loopPatternFromTracks(
  tracks: LoopTrack[],
  bpm: number,
  bars: number,
  sampleRate: number,
  steps = 32,
): LoopPatternSnapshot {
  return {
    bpm,
    bars,
    sampleRate,
    tracks: tracks.map((track) => ({
      id: track.id,
      muted: track.muted,
      soloed: track.soloed,
      gainDb: track.gainDb,
      envelope: envelopeForClip(track.clip, steps),
    })),
  };
}

/**
 * Rebuild a deterministic groove clip from an envelope. Each step is a short
 * decaying harmonic hit (sustained for the drone), scaled by the stored 0..15
 * amplitude, so a shared link restores the same rhythmic shape and mix state.
 */
export function clipFromEnvelope(
  id: LoopTrackId,
  envelope: number[] | null,
  length: number,
  sampleRate: number,
): Float32Array | null {
  if (!envelope || envelope.length === 0) return null;
  const frames = Math.max(1, Math.round(length));
  const output = new Float32Array(frames);
  const base =
    id === 'tanpura' ? 146.83 : id === 'tala' ? 196 : id === 'melody' ? 329.63 : 246.94;
  const stepLength = frames / envelope.length;
  envelope.forEach((amplitude, step) => {
    if (!(amplitude > 0)) return;
    const start = Math.round(step * stepLength);
    const span = Math.min(frames, Math.round(stepLength * 1.4));
    for (let n = 0; n < span; n++) {
      const t = n / sampleRate;
      const decay = id === 'tanpura' ? 0.4 : Math.exp(-t * 7);
      const tone =
        0.6 * Math.sin(2 * Math.PI * base * t) +
        0.25 * Math.sin(2 * Math.PI * 2 * base * t) +
        0.15 * Math.sin(2 * Math.PI * 3 * base * t);
      output[(start + n) % frames] += (amplitude / 15) * decay * tone;
    }
  });
  return normaliseTo(output, 0.6);
}

export interface LoopWavPackOptions {
  state: LoopStationState;
  bitDepth?: WavBitDepth;
  title?: string;
}

/** Files inside the loop-station ZIP: master, four stems, manifest and README. */
export function buildLoopWavEntries({
  state,
  bitDepth = 24,
  title = 'SonaWave Loop Session',
}: LoopWavPackOptions): ZipEntry[] {
  const length = loopLengthSamples(state.bpm, state.bars, state.sampleRate, state.beatsPerBar);
  const tracks = state.tracks.map((track) => ({ ...track, clip: trimLoop(track.clip, length) }));
  const master = mixLoopTracks(tracks, length);
  const entries: ZipEntry[] = [];
  const encoder = new TextEncoder();
  const addWav = (name: string, samples: Float32Array) => {
    // DAWs expect stereo files; duplicate the mono loop into both channels.
    const wav = encodeWavPcm([samples, samples], state.sampleRate, bitDepth);
    entries.push({ name, data: new Uint8Array(wav) });
  };
  addWav('master.wav', master);
  for (const track of tracks) {
    if (track.clip) addWav(`stems/${track.id}.wav`, track.clip);
  }
  entries.push({
    name: 'loop.json',
    data: encoder.encode(
      JSON.stringify(
        {
          app: 'SonaWave',
          title,
          schema: 'sonawave.loop.v1',
          bpm: state.bpm,
          bars: state.bars,
          beatsPerBar: state.beatsPerBar,
          sampleRate: state.sampleRate,
          bitDepth,
          lengthSamples: length,
          lengthSeconds: length / state.sampleRate,
          tracks: tracks.map((track) => ({
            id: track.id,
            name: track.name,
            muted: track.muted,
            soloed: track.soloed,
            gainDb: track.gainDb,
            captured: Boolean(track.clip),
            file: track.clip ? `stems/${track.id}.wav` : null,
          })),
        },
        null,
        2,
      ),
    ),
  });
  entries.push({
    name: 'README.txt',
    data: encoder.encode(
      `${title}\n${state.bpm} BPM · ${state.bars} bars · ${bitDepth}-bit PCM\n\nmaster.wav is the stereo mix. stems/ contains every captured track at the same length, so the files align sample-for-sample in Ableton, Logic or Reaper.\n`,
    ),
  });
  return entries;
}

export function buildLoopWavPack(options: LoopWavPackOptions): Uint8Array {
  return createZip(buildLoopWavEntries(options));
}
