/**
 * Spectral masking and brightness analysis.
 *
 * fft.js performs the Hann-windowed real transform; everything above it is
 * plain arithmetic: spectral centroid (perceived brightness), spectral flux
 * (transient punch) and critical-band masking between concurrent voices.
 *
 * The masking model is deliberately simple and deterministic: two partials
 * mask each other when they fall inside one critical band, weighted by their
 * levels and by how close they are. A bass note, a sitar jivari partial and a
 * pad chord that all sit in the 250-800 Hz mud zone therefore produce a high
 * overlap even though their fundamentals are far apart.
 */

import FFT from 'fft.js';
import { criticalBandwidth } from './consonancePhysics';
import { clamp } from '../random';

/** Periodic Hann window; energy-normalised by the spectrum helper. */
export function hannWindow(size: number): Float64Array {
  const length = Math.max(2, Math.floor(size));
  const window = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (length - 1)));
  }
  return window;
}

/** Nearest power of two so fft.js always gets a valid radix-2 size. */
export function nextPowerOfTwo(value: number): number {
  let size = 2;
  const target = Math.max(2, Math.floor(value));
  while (size < target && size < 1 << 20) size <<= 1;
  return size;
}

/**
 * Half-spectrum magnitudes of `samples`, zero-padded/truncated to `fftSize`.
 * The scaling makes a full-scale sine read ~1 at its bin.
 */
export function magnitudeSpectrum(
  samples: ArrayLike<number>,
  fftSize = 2048,
  window?: Float64Array,
): Float64Array {
  const size = nextPowerOfTwo(fftSize);
  const win = window && window.length === size ? window : hannWindow(size);
  const input = new Array<number>(size).fill(0);
  const count = Math.min(size, samples.length);
  for (let i = 0; i < count; i++) input[i] = Number(samples[i]) || 0;
  for (let i = 0; i < size; i++) input[i] *= win[i];

  const transform = new FFT(size);
  const out = transform.createComplexArray();
  transform.realTransform(out, input);
  transform.completeSpectrum(out);

  let windowSum = 0;
  for (let i = 0; i < size; i++) windowSum += win[i];
  const normalization = windowSum > 0 ? 2 / windowSum : 0;

  const bins = size / 2;
  const magnitudes = new Float64Array(bins);
  for (let bin = 0; bin < bins; bin++) {
    const re = Number(out[2 * bin]) || 0;
    const im = Number(out[2 * bin + 1]) || 0;
    magnitudes[bin] = Math.hypot(re, im) * normalization;
  }
  return magnitudes;
}

/** Level-weighted mean frequency: the perceived brightness of a frame. */
export function spectralCentroid(
  magnitudes: ArrayLike<number>,
  sampleRate = 44100,
  fftSize = magnitudes.length * 2,
): number {
  let weighted = 0;
  let total = 0;
  for (let bin = 0; bin < magnitudes.length; bin++) {
    const level = Math.abs(Number(magnitudes[bin]) || 0);
    weighted += ((bin * sampleRate) / Math.max(2, fftSize)) * level;
    total += level;
  }
  return total > 0 ? weighted / total : 0;
}

/**
 * Normalised positive spectral difference: 0 for a steady tone, near 1 for a
 * sharp attack. Frames of different sizes compare as 0.
 */
export function spectralFlux(previous: ArrayLike<number>, current: ArrayLike<number>): number {
  if (previous.length !== current.length || current.length === 0) return 0;
  let positive = 0;
  let total = 0;
  for (let bin = 0; bin < current.length; bin++) {
    const now = Math.abs(Number(current[bin]) || 0);
    const before = Math.abs(Number(previous[bin]) || 0);
    if (now > before) positive += now - before;
    total += now;
  }
  return total > 0 ? clamp(positive / total, 0, 1) : 0;
}

export interface SpectralFrame {
  index: number;
  time: number;
  centroidHz: number;
  flux: number;
  rms: number;
  magnitudes: Float64Array;
}

export interface FrameOptions {
  fftSize?: number;
  hopSize?: number;
  sampleRate?: number;
}

/** Sliding Hann-windowed frames with centroid, flux and RMS per frame. */
export function analyzeSpectralFrames(
  samples: ArrayLike<number>,
  options: FrameOptions = {},
): SpectralFrame[] {
  const sampleRate = Math.max(8000, options.sampleRate ?? 44100);
  const fftSize = nextPowerOfTwo(options.fftSize ?? 2048);
  const hopSize = Math.max(1, Math.floor(options.hopSize ?? fftSize / 2));
  const frames: SpectralFrame[] = [];
  const window = hannWindow(fftSize);
  let previous: Float64Array | null = null;
  for (let start = 0; start + fftSize <= samples.length; start += hopSize) {
    const slice = new Float64Array(fftSize);
    let energy = 0;
    for (let i = 0; i < fftSize; i++) {
      const value = Number(samples[start + i]) || 0;
      slice[i] = value;
      energy += value * value;
    }
    const magnitudes = magnitudeSpectrum(slice, fftSize, window);
    frames.push({
      index: frames.length,
      time: start / sampleRate,
      centroidHz: spectralCentroid(magnitudes, sampleRate, fftSize),
      flux: previous ? spectralFlux(previous, magnitudes) : 0,
      rms: Math.sqrt(energy / fftSize),
      magnitudes,
    });
    previous = magnitudes;
    if (frames.length >= 4096) break;
  }
  return frames;
}

/** 0..1 brightness summary that is stable enough to drive a colour or label. */
export function brightnessIndex(centroidHz: number): number {
  return clamp(centroidHz / 5000, 0, 1);
}

// --- Critical-band masking between voices --------------------------------

export interface PartialSet {
  id: string;
  /** Overall voice level, 0..1. */
  level: number;
  /** Partial frequencies in Hz (fundamental first is conventional, not required). */
  frequencies: number[];
}

export interface MaskingPair {
  a: string;
  b: string;
  overlap: number;
}

export interface MaskingReport {
  /** Total normalised overlap, 0..1. */
  overlap: number;
  /** Overlap restricted to the 250-800 Hz mud zone, 0..1. */
  mudZone: number;
  pairs: MaskingPair[];
}

/** Harmonic series k*f0 with a 1/sqrt(k) amplitude roll-off. */
export function harmonicPartials(fundamentalHz: number, count = 8): number[] {
  if (!(fundamentalHz > 0) || !Number.isFinite(fundamentalHz)) return [];
  const partials: number[] = [];
  for (let k = 1; k <= Math.max(1, Math.min(24, Math.round(count))); k++) {
    partials.push(fundamentalHz * k);
  }
  return partials;
}

function partialAmplitude(level: number, index: number): number {
  return Math.max(0, level) / Math.sqrt(index + 1);
}

function overlapBetween(
  a: PartialSet,
  b: PartialSet,
  lowHz: number,
  highHz: number,
): number {
  let overlap = 0;
  a.frequencies.forEach((fa, i) => {
    if (!(fa > 0) || fa < lowHz || fa > highHz) return;
    const levelA = partialAmplitude(a.level, i);
    b.frequencies.forEach((fb, j) => {
      if (!(fb > 0) || fb < lowHz || fb > highHz) return;
      const bandwidth = criticalBandwidth((fa + fb) / 2);
      const distance = Math.abs(fa - fb);
      if (distance >= bandwidth) return;
      overlap += Math.min(levelA, partialAmplitude(b.level, j)) * (1 - distance / bandwidth);
    });
  });
  return overlap;
}

function normalizer(tracks: PartialSet[]): number {
  let total = 0;
  for (const track of tracks) {
    track.frequencies.forEach((frequency, index) => {
      if (frequency > 0) total += partialAmplitude(track.level, index);
    });
  }
  return total > 0 ? total : 1;
}

/**
 * Pairwise critical-band overlap for concurrent voices. The result is
 * normalised by the total partial energy so 0 means "nothing collides" and 1
 * means "everything masks everything".
 */
export function maskingOverlap(
  tracks: PartialSet[],
  options: { rangeHz?: [number, number]; mudZoneHz?: [number, number] } = {},
): MaskingReport {
  const usable = tracks.filter((track) => track.frequencies.some((value) => value > 0));
  const [low, high] = options.rangeHz ?? [20, 20000];
  const [mudLow, mudHigh] = options.mudZoneHz ?? [250, 800];
  const scale = normalizer(usable);
  const pairs: MaskingPair[] = [];
  let overlap = 0;
  let mudZone = 0;
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const amount = overlapBetween(usable[i], usable[j], low, high) / scale;
      const mud = overlapBetween(usable[i], usable[j], mudLow, mudHigh) / scale;
      overlap += amount;
      mudZone += mud;
      if (amount > 0.001) {
        pairs.push({ a: usable[i].id, b: usable[j].id, overlap: amount });
      }
    }
  }
  pairs.sort((x, y) => y.overlap - x.overlap);
  return { overlap: clamp(overlap, 0, 1), mudZone: clamp(mudZone, 0, 1), pairs };
}
