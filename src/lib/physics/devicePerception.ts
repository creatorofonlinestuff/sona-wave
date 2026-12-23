/**
 * Playback-device acoustics and perception.
 *
 * A device is a cascade of biquad filters (RBJ cookbook coefficients,
 * evaluated exactly with complex.js), plus saturation, mono summing and a
 * noise floor. The song's voices are spread into ERB excitation patterns,
 * masked against each other and the device noise, and compared with the
 * studio reference using Wasserstein-1 drift and Terhardt virtual-pitch
 * weights. That is how "the bass disappears on a phone" becomes a measurable
 * statement: the fundamental is inaudible, but the 2nd/3rd harmonics still
 * support a virtual pitch, so a small upper-harmonic lift restores the note.
 *
 * The one-click shine fix solves a regularised least-squares problem with
 * ml-matrix for the added harmonic amplitudes, so the boost is the minimum
 * that restores perceived bass without clipping.
 */

import Complex from 'complex.js';
import { Matrix, solve } from 'ml-matrix';
import type { StudioSong, StudioTrack } from '../songStudio';
import { midiToHz } from '../songStudio';
import {
  audibilityIndex,
  buildErbGrid,
  erbRate,
  excitationDistribution,
  excitationPattern,
  maskedThreshold,
  wasserstein1,
  type SpectralPeak,
  type WeightedPoint,
} from './optimalTransportMasking';

export type DeviceId = 'phone' | 'earbuds' | 'laptop' | 'car' | 'studio';

export interface BiquadStage {
  type: 'highpass' | 'lowpass' | 'peaking' | 'lowshelf' | 'highshelf';
  frequency: number;
  q?: number;
  gainDb?: number;
}

export interface DeviceProfile {
  id: DeviceId;
  label: string;
  shortLabel: string;
  summary: string;
  stages: BiquadStage[];
  /** Collapses the stereo field into one channel. */
  mono: boolean;
  /** Soft-clipping drive, 0..1. */
  saturation: number;
  /** Broadband noise floor in dB SPL. */
  noiseFloorDb: number;
  /** Noise tilt in dB/octave; negative means more low-frequency rumble. */
  noiseTilt: number;
  /** Stereo bleed between channels, 0..1. */
  crosstalk: number;
  /** Maximum comfortable output in dB SPL. */
  maxSpl: number;
}

const HIGHPASS = (frequency: number, q = 0.707): BiquadStage => ({
  type: 'highpass',
  frequency,
  q,
});
const LOWPASS = (frequency: number, q = 0.707): BiquadStage => ({
  type: 'lowpass',
  frequency,
  q,
});
const PEAK = (frequency: number, gainDb: number, q = 1): BiquadStage => ({
  type: 'peaking',
  frequency,
  gainDb,
  q,
});
const SHELF = (
  type: 'lowshelf' | 'highshelf',
  frequency: number,
  gainDb: number,
): BiquadStage => ({ type, frequency, gainDb });

export const DEVICE_PROFILES: Record<DeviceId, DeviceProfile> = {
  phone: {
    id: 'phone',
    label: 'Phone speaker',
    shortLabel: 'Phone',
    summary: 'A tiny mono driver: no deep bass, a bright boxy peak, and everything summed to one channel.',
    stages: [
      HIGHPASS(220, 0.54),
      HIGHPASS(220, 1.31),
      PEAK(3200, 5, 1.2),
      LOWPASS(11000, 0.7),
    ],
    mono: true,
    saturation: 0.35,
    noiseFloorDb: 40,
    noiseTilt: -1,
    crosstalk: 1,
    maxSpl: 82,
  },
  earbuds: {
    id: 'earbuds',
    label: 'Commuter earbuds',
    shortLabel: 'Earbuds',
    summary: 'Budget in-ears: thick sub-bass, a recessed low middle, a sharp hiss in the upper presence and a soft top.',
    stages: [
      SHELF('lowshelf', 90, 6),
      PEAK(420, -3, 1),
      PEAK(5500, 5, 2.2),
      LOWPASS(14000, 0.7),
    ],
    mono: false,
    saturation: 0.12,
    noiseFloorDb: 32,
    noiseTilt: 0,
    crosstalk: 0.08,
    maxSpl: 96,
  },
  laptop: {
    id: 'laptop',
    label: 'Laptop speakers',
    shortLabel: 'Laptop',
    summary: 'Small stereo speakers with a boxy chassis resonance and almost no deep low end.',
    stages: [HIGHPASS(160, 0.7), PEAK(650, 4, 1.4), PEAK(2200, -2, 1), LOWPASS(12000, 0.7)],
    mono: false,
    saturation: 0.08,
    noiseFloorDb: 36,
    noiseTilt: 1,
    crosstalk: 0.45,
    maxSpl: 84,
  },
  car: {
    id: 'car',
    label: 'Car cabin',
    shortLabel: 'Car',
    summary: 'Road rumble and engine noise cover the quiet low middle, so vocals and detail need presence.',
    stages: [HIGHPASS(70, 0.7), PEAK(180, -3, 1), PEAK(2800, 2, 1), LOWPASS(9000, 0.7)],
    mono: false,
    saturation: 0.18,
    noiseFloorDb: 68,
    noiseTilt: -3,
    crosstalk: 0.2,
    maxSpl: 100,
  },
  studio: {
    id: 'studio',
    label: 'Studio reference',
    shortLabel: 'Studio',
    summary: 'Flat, wide and quiet: the neutral reference every other device is compared against.',
    stages: [],
    mono: false,
    saturation: 0,
    noiseFloorDb: 6,
    noiseTilt: 0,
    crosstalk: 0,
    maxSpl: 110,
  },
};

export const DEVICE_IDS: DeviceId[] = ['phone', 'earbuds', 'laptop', 'car', 'studio'];

export function deviceProfile(id: DeviceId): DeviceProfile {
  return DEVICE_PROFILES[id] ?? DEVICE_PROFILES.studio;
}

/** RBJ cookbook coefficients [b0,b1,b2,a0,a1,a2]. */
export function biquadCoefficients(
  stage: BiquadStage,
  sampleRate = 48000,
): [number, number, number, number, number, number] {
  const frequency = Math.max(10, Math.min(sampleRate * 0.49, stage.frequency));
  const q = Math.max(0.05, stage.q ?? 0.707);
  const gainDb = stage.gainDb ?? 0;
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * frequency) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  switch (stage.type) {
    case 'highpass': {
      const b0 = (1 + cos) / 2;
      const b1 = -(1 + cos);
      const b2 = (1 + cos) / 2;
      const a0 = 1 + alpha;
      const a1 = -2 * cos;
      const a2 = 1 - alpha;
      return [b0, b1, b2, a0, a1, a2];
    }
    case 'lowpass': {
      const b0 = (1 - cos) / 2;
      const b1 = 1 - cos;
      const b2 = (1 - cos) / 2;
      const a0 = 1 + alpha;
      const a1 = -2 * cos;
      const a2 = 1 - alpha;
      return [b0, b1, b2, a0, a1, a2];
    }
    case 'peaking': {
      const b0 = 1 + alpha * A;
      const b1 = -2 * cos;
      const b2 = 1 - alpha * A;
      const a0 = 1 + alpha / A;
      const a1 = -2 * cos;
      const a2 = 1 - alpha / A;
      return [b0, b1, b2, a0, a1, a2];
    }
    case 'lowshelf': {
      const sqrtA = Math.sqrt(A);
      const twoSqrtAAlpha = 2 * sqrtA * alpha;
      const b0 = A * (A + 1 - (A - 1) * cos + twoSqrtAAlpha);
      const b1 = 2 * A * (A - 1 - (A + 1) * cos);
      const b2 = A * (A + 1 - (A - 1) * cos - twoSqrtAAlpha);
      const a0 = A + 1 + (A - 1) * cos + twoSqrtAAlpha;
      const a1 = -2 * (A - 1 + (A + 1) * cos);
      const a2 = A + 1 + (A - 1) * cos - twoSqrtAAlpha;
      return [b0, b1, b2, a0, a1, a2];
    }
    case 'highshelf': {
      const sqrtA = Math.sqrt(A);
      const twoSqrtAAlpha = 2 * sqrtA * alpha;
      const b0 = A * (A + 1 + (A - 1) * cos + twoSqrtAAlpha);
      const b1 = -2 * A * (A - 1 + (A + 1) * cos);
      const b2 = A * (A + 1 + (A - 1) * cos - twoSqrtAAlpha);
      const a0 = A + 1 - (A - 1) * cos + twoSqrtAAlpha;
      const a1 = 2 * (A - 1 - (A + 1) * cos);
      const a2 = A + 1 - (A - 1) * cos - twoSqrtAAlpha;
      return [b0, b1, b2, a0, a1, a2];
    }
  }
}

/** |H(e^{jω})| of one biquad, evaluated with complex.js. */
export function biquadResponse(stage: BiquadStage, hz: number, sampleRate = 48000): number {
  if (!(hz > 0)) return 0;
  const [b0, b1, b2, a0, a1, a2] = biquadCoefficients(stage, sampleRate);
  const w = (2 * Math.PI * Math.min(hz, sampleRate * 0.49)) / sampleRate;
  const z1 = new Complex(Math.cos(w), -Math.sin(w));
  const z2 = z1.mul(z1);
  const numerator = new Complex(b0, 0).add(z1.mul(b1)).add(z2.mul(b2));
  const denominator = new Complex(a0, 0).add(z1.mul(a1)).add(z2.mul(a2));
  if (denominator.abs() < 1e-15) return 0;
  return numerator.div(denominator).abs();
}

/** Total linear magnitude of the device at a frequency. */
export function deviceMagnitude(deviceId: DeviceId, hz: number, sampleRate = 48000): number {
  const device = deviceProfile(deviceId);
  let magnitude = 1;
  for (const stage of device.stages) magnitude *= biquadResponse(stage, hz, sampleRate);
  return magnitude;
}

/** Total device magnitude in dB. */
export function deviceMagnitudeDb(deviceId: DeviceId, hz: number): number {
  return 20 * Math.log10(Math.max(1e-9, deviceMagnitude(deviceId, hz)));
}

/** Magnitude response over a frequency list, useful for drawing a curve. */
export function deviceResponseCurve(deviceId: DeviceId, frequencies: number[]): number[] {
  return frequencies.map((hz) => deviceMagnitudeDb(deviceId, hz));
}

/** Broadband noise level of the device at a frequency, dB SPL. */
export function deviceNoiseDb(deviceId: DeviceId, hz: number): number {
  const device = deviceProfile(deviceId);
  const octaves = Math.log2(Math.max(20, hz) / 1000);
  return device.noiseFloorDb + device.noiseTilt * octaves;
}

/** Apply the device magnitude to a set of partials. */
export function applyDeviceToPartials(deviceId: DeviceId, partials: SpectralPeak[]): SpectralPeak[] {
  return partials
    .filter((partial) => partial.frequency > 0 && partial.frequency < 20000)
    .map((partial) => ({
      frequency: partial.frequency,
      levelDb: partial.levelDb + deviceMagnitudeDb(deviceId, partial.frequency),
    }));
}

/**
 * Soft-clipping harmonic generation: the fundamental is compressed while
 * 2nd/3rd harmonics appear, which is exactly what a small speaker does when
 * it is pushed. Amplitudes stay bounded so the model never adds energy.
 */
export function saturatePartials(partials: SpectralPeak[], drive: number): SpectralPeak[] {
  const amount = Math.max(0, Math.min(1, drive));
  if (amount <= 0) return partials;
  // Levels are dB SPL: 84 dB is the reference pressure the driver handles
  // linearly, so amplitude 1 means "already loud" rather than "full scale".
  const reference = 84;
  const output: SpectralPeak[] = [];
  for (const partial of partials) {
    const amplitude = Math.pow(10, (partial.levelDb - reference) / 20);
    const compressed = amplitude / (1 + amount * amplitude);
    output.push({
      frequency: partial.frequency,
      levelDb: reference + 20 * Math.log10(compressed + 1e-12),
    });
    if (partial.frequency * 2 < 20000) {
      output.push({
        frequency: partial.frequency * 2,
        levelDb: reference + 20 * Math.log10(compressed * amount * 0.32 + 1e-12),
      });
    }
    if (partial.frequency * 3 < 20000) {
      output.push({
        frequency: partial.frequency * 3,
        levelDb: reference + 20 * Math.log10(compressed * amount * amount * 0.14 + 1e-12),
      });
    }
  }
  return output;
}

export interface VirtualPitchComponent {
  harmonic: number;
  weight: number;
}

/**
 * Terhardt-style virtual-pitch weights for harmonics 2..N. The fundamental is
 * deliberately absent: the ear reconstructs it from the upper partials.
 */
export function missingFundamentalWeights(partialCount = 8): VirtualPitchComponent[] {
  const count = Math.max(2, Math.min(16, Math.round(partialCount)));
  const raw: VirtualPitchComponent[] = [];
  let total = 0;
  for (let harmonic = 2; harmonic <= count; harmonic++) {
    const weight = Math.exp(-0.2 * (harmonic - 2)) / harmonic;
    raw.push({ harmonic, weight });
    total += weight;
  }
  return raw.map((component) => ({ ...component, weight: component.weight / (total || 1) }));
}

/**
 * Best virtual fundamental from surviving partials: every candidate is a
 * subharmonic of the lowest partial, scored by how many partials it explains.
 */
export function virtualFundamental(
  frequencies: number[],
  options: { minHz?: number; maxHz?: number } = {},
): { hz: number; score: number } {
  const usable = frequencies.filter((hz) => hz > 0 && hz < 20000).sort((a, b) => a - b);
  if (usable.length === 0) return { hz: 0, score: 0 };
  const minHz = Math.max(20, options.minHz ?? 40);
  const maxHz = Math.min(2000, options.maxHz ?? 500);
  const weights = missingFundamentalWeights(12);
  let best = { hz: 0, score: 0 };
  for (let divisor = 2; divisor <= 10; divisor++) {
    const candidate = usable[0] / divisor;
    if (candidate < minHz || candidate > maxHz) continue;
    let score = 0;
    for (const component of weights) {
      const target = candidate * component.harmonic;
      const match = usable.some((hz) => Math.abs(hz - target) / target < 0.035);
      if (match) score += component.weight;
    }
    if (score > best.score) best = { hz: candidate, score };
  }
  return best;
}

export interface DeviceVoice {
  id: string;
  fundamentalHz: number;
  levelDb?: number;
  partials?: number;
  /** Percussive or transient voices are judged more gently. */
  transient?: boolean;
}

export interface VoicePerception {
  id: string;
  audibility: number;
  lossDb: number;
  survivingPartials: number;
  perceivedFundamentalHz: number;
  virtualPitchScore: number;
  maskedBy: string[];
}

export interface DevicePerception {
  device: DeviceProfile;
  voices: VoicePerception[];
  overallDrift: number;
  /** Extra crowding caused by summing to mono, 0..1. */
  monoCrowding: number;
}

function voicePartials(voice: DeviceVoice): SpectralPeak[] {
  const fundamental = Math.max(0, voice.fundamentalHz);
  if (fundamental <= 0) return [];
  const count = Math.max(1, Math.min(16, voice.partials ?? 10));
  const level = voice.levelDb ?? 60;
  const partials: SpectralPeak[] = [];
  for (let harmonic = 1; harmonic <= count; harmonic++) {
    const frequency = fundamental * harmonic;
    if (frequency > 20000) break;
    partials.push({ frequency, levelDb: level + 20 * Math.log10(1 / harmonic) });
  }
  return partials;
}

function devicePartials(deviceId: DeviceId, voice: DeviceVoice): SpectralPeak[] {
  const device = deviceProfile(deviceId);
  const shaped = applyDeviceToPartials(deviceId, voicePartials(voice));
  return saturatePartials(shaped, device.saturation);
}

function maskerFor(
  patterns: Float64Array[],
  index: number,
  noise: Float64Array,
  grid: Float64Array,
): { maskers: Float64Array; maskedBy: string[] } {
  const maskers = new Float64Array(grid.length);
  const maskedBy: string[] = [];
  for (let j = 0; j < patterns.length; j++) {
    if (j === index) continue;
    for (let i = 0; i < grid.length; i++) {
      if (patterns[j][i] > maskers[i]) maskers[i] = patterns[j][i];
      if (patterns[j][i] > noise[i] + 6 && !maskedBy.includes(String(j))) maskedBy.push(String(j));
    }
  }
  for (let i = 0; i < grid.length; i++) maskers[i] = Math.max(maskers[i], noise[i]);
  return { maskers, maskedBy };
}

/**
 * Per-voice audibility under the device transfer, cross-voice masking and
 * noise floor, plus the drift from the studio reference.
 */
export function perceiveVoices(voices: DeviceVoice[], deviceId: DeviceId): DevicePerception {
  const device = deviceProfile(deviceId);
  const grid = buildErbGrid({ points: 96 });
  const shaped = voices.map((voice) => ({
    voice,
    partials: devicePartials(deviceId, voice),
  }));
  const patterns = shaped.map((entry) => excitationPattern(entry.partials, grid));
  const noise = new Float64Array(grid.length);
  for (let i = 0; i < grid.length; i++) noise[i] = deviceNoiseDb(deviceId, grid[i]);
  const silence = new Float64Array(grid.length);

  const studioPatterns = voices.map((voice) => excitationPattern(voicePartials(voice), grid));

  const results: VoicePerception[] = shaped.map((entry, index) => {
    const { maskers, maskedBy: maskedIds } = maskerFor(patterns, index, noise, grid);
    const maskedBy = maskedIds
      .map((id) => shaped[Number(id)]?.voice.id)
      .filter((id): id is string => Boolean(id));
    const threshold = maskedThreshold(maskers, grid);
    const audibility = audibilityIndex(patterns[index], threshold);

    const surviving = entry.partials
      .filter((partial) => {
        const at = nearestGridIndex(grid, partial.frequency);
        return partial.levelDb > threshold[at] + 3;
      })
      .map((partial) => partial.frequency);
    const virtual = virtualFundamental(surviving);

    const studioMaskers = maskerFor(studioPatterns, index, silence, grid).maskers;
    const studioThreshold = maskedThreshold(studioMaskers, grid);
    const studioAudibility = audibilityIndex(studioPatterns[index], studioThreshold);
    const lossDb = Math.max(
      0,
      10 * Math.log10((studioAudibility + 1e-6) / (audibility + 1e-6)),
    );
    return {
      id: entry.voice.id,
      audibility,
      lossDb,
      survivingPartials: surviving.length,
      perceivedFundamentalHz: virtual.hz,
      virtualPitchScore: virtual.score,
      maskedBy,
    };
  });

  const deviceDistribution = mergeDistributions(
    shaped.map((entry) => excitationDistribution(excitationPattern(entry.partials, grid), grid)),
  );
  const studioDistribution = mergeDistributions(
    voices.map((voice) => excitationDistribution(excitationPattern(voicePartials(voice), grid), grid)),
  );
  const overallDrift = wasserstein1(studioDistribution, deviceDistribution);

  let monoCrowding = 0;
  if (device.mono && voices.length > 1) {
    const stereoDistance = meanPairDistance(patterns, grid);
    // Mono summing removes the spatial separation that kept voices apart.
    const monoDistance = stereoDistance * (1 - 0.8 * device.crosstalk);
    monoCrowding = clamp01(1 / (1 + monoDistance) - 1 / (1 + stereoDistance));
  }

  return { device, voices: results, overallDrift, monoCrowding };
}

function mergeDistributions(distributions: WeightedPoint[][]): WeightedPoint[] {
  const merged = new Map<number, number>();
  for (const distribution of distributions) {
    for (const point of distribution) {
      merged.set(point.value, (merged.get(point.value) ?? 0) + point.weight);
    }
  }
  const total = [...merged.values()].reduce((sum, value) => sum + value, 0);
  return [...merged.entries()].map(([value, weight]) => ({
    value,
    weight: total > 0 ? weight / total : 0,
  }));
}

function meanPairDistance(patterns: Float64Array[], grid: Float64Array): number {
  if (patterns.length < 2) return 0;
  let total = 0;
  let count = 0;
  for (let i = 0; i < patterns.length; i++) {
    for (let j = i + 1; j < patterns.length; j++) {
      const a = excitationDistribution(patterns[i], grid);
      const b = excitationDistribution(patterns[j], grid);
      total += wasserstein1(a, b);
      count++;
    }
  }
  return count > 0 ? total / count : 0;
}

function nearestGridIndex(grid: Float64Array, hz: number): number {
  let best = 0;
  let bestDistance = Infinity;
  const target = erbRate(hz);
  for (let i = 0; i < grid.length; i++) {
    const distance = Math.abs(erbRate(grid[i]) - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

// --- Song-level diagnosis ------------------------------------------------

const VOICE_LABELS: Record<string, string> = {
  bansuri: 'flute',
  sitar: 'sitar',
  piano: 'piano',
  bass: 'bass',
  percussion: 'tabla',
  tanpura: 'tanpura',
};

function songVoices(song: StudioSong): DeviceVoice[] {
  const voices: DeviceVoice[] = [];
  for (const track of song.tracks) {
    const note = track.notes[0];
    if (!note) continue;
    const average =
      track.notes.reduce((sum, entry) => sum + entry.midi, 0) / Math.max(1, track.notes.length);
    voices.push({
      id: track.voice,
      fundamentalHz: midiToHz(average),
      levelDb: -12 + note.velocity * 18 + track.gainDb * 0.4,
      transient: track.voice === 'percussion',
    });
  }
  return voices;
}

export interface DeviceFinding {
  id: string;
  tone: 'ok' | 'info' | 'warn';
  title: string;
  detail: string;
}

/** Plain-English device diagnosis for a song. */
export function diagnoseDevice(song: StudioSong, deviceId: DeviceId): DeviceFinding[] {
  const device = deviceProfile(deviceId);
  const voices = songVoices(song);
  if (voices.length === 0) {
    return [
      {
        id: 'empty',
        tone: 'info',
        title: 'Nothing to listen to yet',
        detail: 'Write a song first, then check how it survives on each device.',
      },
    ];
  }
  const perception = perceiveVoices(voices, deviceId);
  const findings: DeviceFinding[] = [];
  const label = (id: string) => VOICE_LABELS[id] ?? id;

  if (deviceId === 'studio') {
    findings.push({
      id: 'studio-reference',
      tone: 'ok',
      title: 'Studio reference: the full picture',
      detail: 'Flat and wide, with every voice in its place. This is the baseline the other devices are measured against.',
    });
  }

  const quiet = perception.voices.filter((voice) => voice.audibility < 0.12);
  if (quiet.length > 0) {
    findings.push({
      id: 'quiet-voices',
      tone: 'warn',
      title: `${quiet.map((voice) => label(voice.id)).join(' and ')} nearly disappear on ${device.shortLabel.toLowerCase()}`,
      detail:
        deviceId === 'phone'
          ? 'The small speaker cannot move enough air for the low notes. A little upper warmth lets the ear still hear them.'
          : deviceId === 'car'
            ? 'Road rumble covers the quiet notes. Lift presence rather than turning everything up.'
            : 'These voices sit under the device noise floor. Give them a clearer register or a touch more level.',
    });
  }

  const virtual = perception.voices.filter(
    (voice) => voice.audibility < 0.2 && voice.virtualPitchScore > 0.25,
  );
  if (virtual.length > 0) {
    findings.push({
      id: 'virtual-pitch',
      tone: 'info',
      title: `You can still feel the ${virtual.map((voice) => label(voice.id)).join(' and ')} note`,
      detail: 'The lowest part is gone, but the ear rebuilds it from the upper harmonics. Warming those harmonics makes the illusion stronger.',
    });
  }

  if (perception.voices.some((voice) => voice.maskedBy.length > 0)) {
    const masked = perception.voices.filter((voice) => voice.maskedBy.length > 0);
    findings.push({
      id: 'masking',
      tone: 'info',
      title: `${masked.map((voice) => label(voice.id)).join(' and ')} share the same air`,
      detail: 'Spreading them across octaves or panning them apart keeps both voices readable on every device.',
    });
  }

  if (device.mono && perception.monoCrowding > 0.35) {
    findings.push({
      id: 'mono-collapse',
      tone: 'warn',
      title: 'The wide parts fold together in mono',
      detail: 'A phone sums both channels. Voices an octave apart stay clear; voices in the same range get twice as crowded.',
    });
  }

  if (device.noiseFloorDb >= 60) {
    findings.push({
      id: 'noise-floor',
      tone: 'info',
      title: 'The cabin is louder than the quiet parts',
      detail: 'Keep the vocal and the attack of the tabla forward; deep bass will never win against road noise.',
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: 'holding-up',
      tone: 'ok',
      title: `Holding up well on ${device.shortLabel.toLowerCase()}`,
      detail: 'Every voice stays readable and nothing is fighting for the same space.',
    });
  }
  return findings;
}

// --- One-click shine fix -------------------------------------------------

export interface ShineFixResult {
  song: StudioSong;
  addedNotes: number;
  trimmedTracks: string[];
  bassAudibilityBefore: number;
  bassAudibilityAfter: number;
  summary: string;
}

function harmonicGainsForBass(fundamentalHz: number, deviceId: DeviceId): number[] {
  // Candidate additions: the 2nd and 3rd harmonics above the fundamental.
  const candidates = [2, 3];
  const rows = candidates.length;
  const A = Matrix.zeros(rows, candidates.length);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < candidates.length; column++) {
      const frequency = fundamentalHz * candidates[column];
      A.set(row, column, deviceMagnitude(deviceId, frequency));
    }
  }
  const target = Matrix.zeros(rows, 1);
  for (let row = 0; row < rows; row++) {
    target.set(row, 0, 0.35 / (row + 2));
  }
  const lambda = 0.02;
  const AtA = A.transpose().mmul(A).add(Matrix.eye(candidates.length).mul(lambda));
  const Atb = A.transpose().mmul(target);
  let solution: Matrix;
  try {
    solution = solve(AtA, Atb);
  } catch {
    return candidates.map(() => 0);
  }
  return candidates.map((_, index) => {
    const value = solution.get(index, 0);
    return Number.isFinite(value) ? Math.max(0, Math.min(0.26, value)) : 0;
  });
}

/**
 * Add the minimum upper-harmonic warmth that restores perceived bass on a
 * phone, and trim voices that sit on the speaker's bright resonance.
 */
export function shineFix(song: StudioSong): ShineFixResult {
  const before = perceiveVoices(songVoices(song), 'phone');
  const bassBefore = Math.max(
    0,
    ...before.voices.filter((voice) => voice.id === 'bass' || voice.id === 'tanpura').map((voice) => voice.audibility),
  );
  let addedNotes = 0;
  const trimmedTracks: string[] = [];
  const tracks: StudioTrack[] = song.tracks.map((track) => {
    if (track.voice === 'bass' || track.voice === 'tanpura') {
      const notes = [...track.notes];
      for (const note of track.notes) {
        const gains = harmonicGainsForBass(midiToHz(note.midi), 'phone');
        const harmonics: Array<[number, number]> = [
          [12, gains[0] ?? 0],
          [19, gains[1] ?? 0],
        ];
        for (const [interval, gain] of harmonics) {
          if (gain < 0.02) continue;
          notes.push({
            step: note.step,
            midi: Math.min(127, note.midi + interval),
            length: note.length,
            velocity: Math.min(0.3, gain),
          });
          addedNotes++;
        }
      }
      notes.sort((a, b) => a.step - b.step || a.midi - b.midi);
      return { ...track, notes };
    }
    if (track.voice === 'sitar' || track.voice === 'bansuri' || track.voice === 'piano') {
      const notes = track.notes;
      const averageMidi = notes.reduce((sum, note) => sum + note.midi, 0) / Math.max(1, notes.length);
      const hz = midiToHz(averageMidi);
      if (hz >= 2200 && hz <= 3800 && track.gainDb > -6) {
        trimmedTracks.push(track.voice);
        return { ...track, gainDb: track.gainDb - 1 };
      }
    }
    return track;
  });
  const next: StudioSong = { ...song, tracks };
  const after = perceiveVoices(songVoices(next), 'phone');
  const bassAfter = Math.max(
    0,
    ...after.voices.filter((voice) => voice.id === 'bass' || voice.id === 'tanpura').map((voice) => voice.audibility),
  );
  const summary =
    addedNotes > 0
      ? `Added ${addedNotes} soft upper-harmonic notes so the bass still reads on a phone${trimmedTracks.length > 0 ? `, and eased ${[...new Set(trimmedTracks)].join(' and ')} away from the harsh speaker peak` : ''}.`
      : 'The song already carries its low end on a phone; no warmth was needed.';
  return {
    song: next,
    addedNotes,
    trimmedTracks: [...new Set(trimmedTracks)],
    bassAudibilityBefore: bassBefore,
    bassAudibilityAfter: bassAfter,
    summary,
  };
}
