/**
 * Real-time spectral and pitch-tracking analyser.
 *
 * Windowed STFT (Hann / Blackman-Harris, 75% overlap, optional zero padding)
 * with parabolic peak interpolation, spectral centroid / flux, harmonic-to-noise
 * ratio and 12- or 22-bin chromagrams. Pure typed-array maths: no AudioContext.
 */

import { fft } from '../dsp/fft';
import { hzToMidi, nearestShrutiDegree } from './pitchAlgebra';

export type WindowKind = 'hann' | 'blackman-harris' | 'rectangular';
export type FftSize = 1024 | 2048 | 4096;

export function windowFunction(kind: WindowKind, size: number): Float64Array {
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    if (kind === 'rectangular') {
      window[i] = 1;
    } else if (kind === 'blackman-harris') {
      const t = (2 * Math.PI * i) / Math.max(1, size - 1);
      window[i] = 0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    } else {
      window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, size - 1));
    }
  }
  return window;
}

export function nextPowerOfTwo(value: number): number {
  let size = 1;
  while (size < value) size <<= 1;
  return size;
}

export interface StftOptions {
  fftSize?: FftSize;
  hopSize?: number;
  window?: WindowKind;
  zeroPad?: boolean;
  maxFrames?: number;
  minPitchHz?: number;
  maxPitchHz?: number;
}

export interface SpectrumFrame {
  index: number;
  startSample: number;
  timeSeconds: number;
  magnitudes: Float64Array;
  rms: number;
  centroidHz: number;
  flux: number;
  hnrDb: number;
  pitchHz: number;
  pitchCents: number;
}

export interface StftResult {
  sampleRate: number;
  fftSize: number;
  fftLength: number;
  hopSize: number;
  window: WindowKind;
  frames: SpectrumFrame[];
  chroma12: number[];
  chroma22: number[];
}

function magnitudeSpectrum(
  samples: Float32Array,
  offset: number,
  window: Float64Array,
  fftLength: number,
): { magnitudes: Float64Array; rms: number } {
  const re = new Float64Array(fftLength);
  const im = new Float64Array(fftLength);
  let energy = 0;
  for (let i = 0; i < window.length; i++) {
    const value = samples[offset + i] ?? 0;
    re[i] = value * window[i];
    energy += value * value;
  }
  fft(re, im);
  const half = fftLength / 2;
  const magnitudes = new Float64Array(half);
  for (let bin = 0; bin < half; bin++) magnitudes[bin] = Math.hypot(re[bin], im[bin]);
  return { magnitudes, rms: Math.sqrt(energy / Math.max(1, window.length)) };
}

/** Parabolic interpolation around a local maximum: sub-bin peak estimate. */
export function parabolicPeak(
  magnitudes: ArrayLike<number>,
  bin: number,
): { bin: number; magnitude: number } {
  if (bin <= 0 || bin >= magnitudes.length - 1) {
    return { bin, magnitude: magnitudes[bin] ?? 0 };
  }
  const left = magnitudes[bin - 1];
  const center = magnitudes[bin];
  const right = magnitudes[bin + 1];
  const denominator = left - 2 * center + right;
  const shift = Math.abs(denominator) > 1e-12 ? (0.5 * (left - right)) / denominator : 0;
  const clamped = Math.max(-0.5, Math.min(0.5, shift));
  return { bin: bin + clamped, magnitude: center - 0.25 * (left - right) * clamped };
}

/** Parabolic interpolation in the log-magnitude domain: lower bias for Hann peaks. */
export function logParabolicPeak(
  magnitudes: ArrayLike<number>,
  bin: number,
): { bin: number; magnitude: number } {
  if (bin <= 0 || bin >= magnitudes.length - 1) {
    return { bin, magnitude: magnitudes[bin] ?? 0 };
  }
  const epsilon = 1e-18;
  const left = Math.log((magnitudes[bin - 1] ?? 0) + epsilon);
  const center = Math.log((magnitudes[bin] ?? 0) + epsilon);
  const right = Math.log((magnitudes[bin + 1] ?? 0) + epsilon);
  const denominator = left - 2 * center + right;
  const shift = Math.abs(denominator) > 1e-12 ? (0.5 * (left - right)) / denominator : 0;
  const clamped = Math.max(-0.5, Math.min(0.5, shift));
  return { bin: bin + clamped, magnitude: magnitudes[bin] ?? 0 };
}

function localPeakBin(magnitudes: ArrayLike<number>, around: number): number {
  let best = around;
  for (let bin = Math.max(1, around - 2); bin <= Math.min(magnitudes.length - 2, around + 2); bin++) {
    if (magnitudes[bin] > magnitudes[best]) best = bin;
  }
  return best;
}

export function spectralCentroid(magnitudes: ArrayLike<number>, binHz: number): number {
  let weighted = 0;
  let total = 0;
  for (let bin = 0; bin < magnitudes.length; bin++) {
    const magnitude = magnitudes[bin];
    weighted += bin * binHz * magnitude;
    total += magnitude;
  }
  return total > 0 ? weighted / total : 0;
}

export function spectralFlux(previous: ArrayLike<number>, current: ArrayLike<number>): number {
  const length = Math.min(previous.length, current.length);
  let sum = 0;
  for (let i = 0; i < length; i++) {
    const delta = current[i] - previous[i];
    if (delta > 0) sum += delta * delta;
  }
  return Math.sqrt(sum / Math.max(1, length));
}

export function normalisedMagnitudes(magnitudes: ArrayLike<number>): number[] {  let norm = 0;
  for (let i = 0; i < magnitudes.length; i++) norm += magnitudes[i] * magnitudes[i];
  norm = Math.sqrt(norm) || 1;
  return Array.from(magnitudes, (value) => value / norm);
}

export interface PitchEstimate {
  frequency: number;
  confidence: number;
  cents: number;
}

/**
 * Harmonic-summation pitch estimate with parabolic refinement. The cents field
 * is the deviation from the nearest 12-TET note, so a perfectly tuned A4 is 0.
 */
export function estimatePitchFromSpectrum(
  magnitudes: ArrayLike<number>,
  sampleRate: number,
  fftLength: number,
  minHz = 55,
  maxHz = 2000,
): PitchEstimate {
  const binHz = sampleRate / fftLength;
  const minBin = Math.max(1, Math.floor(minHz / binHz));
  const maxBin = Math.min(magnitudes.length - 2, Math.ceil(maxHz / binHz));
  if (maxBin <= minBin) return { frequency: 0, confidence: 0, cents: 0 };

  let bestBin = minBin;
  let bestScore = 0;
  for (let bin = minBin; bin <= maxBin; bin++) {
    let score = 0;
    let weight = 0;
    for (let harmonic = 1; harmonic <= 6; harmonic++) {
      const target = Math.round(bin * harmonic);
      if (target >= magnitudes.length) break;
      const local = Math.max(
        magnitudes[target - 1] ?? 0,
        magnitudes[target] ?? 0,
        magnitudes[target + 1] ?? 0,
      );
      const harmonicWeight = 1 / harmonic;
      score += local * harmonicWeight;
      weight += harmonicWeight;
    }
    score /= weight || 1;
    if (score > bestScore) {
      bestScore = score;
      bestBin = bin;
    }
  }
  if (bestScore <= 1e-12) return { frequency: 0, confidence: 0, cents: 0 };

  const peak = logParabolicPeak(magnitudes, localPeakBin(magnitudes, bestBin));
  const frequency = peak.bin * binHz;
  let neighbour = 0;
  for (let bin = Math.max(1, bestBin - 3); bin <= Math.min(magnitudes.length - 1, bestBin + 3); bin++) {
    neighbour = Math.max(neighbour, magnitudes[bin]);
  }
  const confidence = neighbour > 0 ? Math.max(0, Math.min(1, peak.magnitude / neighbour)) : 0;
  const midi = hzToMidi(frequency);
  const cents = Number.isFinite(midi) ? (midi - Math.round(midi)) * 100 : 0;
  return { frequency, confidence, cents };
}

/**
 * Harmonic-to-noise ratio in dB. Harmonic power is summed in ±1 bin windows
 * around f0's first partials; everything else counts as noise.
 */
export function harmonicToNoiseRatio(
  magnitudes: ArrayLike<number>,
  f0: number,
  binHz: number,
  harmonics = 8,
): number {
  if (!(f0 > 0) || !(binHz > 0)) return 0;
  let total = 0;
  for (let bin = 1; bin < magnitudes.length; bin++) total += magnitudes[bin] * magnitudes[bin];
  if (total <= 1e-18) return 0;
  let harmonic = 0;
  for (let h = 1; h <= harmonics; h++) {
    const center = Math.round((h * f0) / binHz);
    if (center >= magnitudes.length) break;
    for (let bin = Math.max(1, center - 2); bin <= Math.min(magnitudes.length - 1, center + 2); bin++) {
      harmonic += magnitudes[bin] * magnitudes[bin];
    }
  }
  harmonic = Math.min(harmonic, total);
  const noise = Math.max(total - harmonic, 1e-18);
  if (noise <= 1e-15) return 120;
  return Math.max(-60, Math.min(120, 10 * Math.log10(harmonic / noise)));
}

/** Fold a magnitude spectrum into 12 equal-tempered or 22-shruti bins. */
export function chromagramFromMagnitudes(
  magnitudes: ArrayLike<number>,
  binHz: number,
  bins: 12 | 22 = 12,
  tonicHz = 261.625565,
  minHz = 55,
  maxHz = 5000,
): number[] {
  const chroma = new Array<number>(bins).fill(0);
  for (let bin = 1; bin < magnitudes.length; bin++) {
    const frequency = bin * binHz;
    if (frequency < minHz || frequency > maxHz) continue;
    const power = magnitudes[bin] * magnitudes[bin];
    if (bins === 12) {
      const midi = hzToMidi(frequency);
      if (!Number.isFinite(midi)) continue;
      const pc = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pc] += power;
    } else {
      const cents = 1200 * Math.log2(frequency / tonicHz);
      const { degree } = nearestShrutiDegree(cents);
      chroma[degree.index] += power;
    }
  }
  const max = Math.max(...chroma, 1e-18);
  return chroma.map((value) => value / max);
}

export function stft(
  samples: Float32Array,
  sampleRate: number,
  options: StftOptions = {},
): StftResult {
  const fftSize: FftSize = options.fftSize ?? 2048;
  const hopSize = options.hopSize ?? Math.max(1, Math.floor(fftSize / 4));
  const windowKind = options.window ?? 'hann';
  const fftLength = options.zeroPad ? nextPowerOfTwo(fftSize * 2) : nextPowerOfTwo(fftSize);
  const binHz = sampleRate / fftLength;
  const window = windowFunction(windowKind, fftSize);
  const frames: SpectrumFrame[] = [];
  const maxFrames = options.maxFrames ?? 512;
  const chroma12 = new Array<number>(12).fill(0);
  const chroma22 = new Array<number>(22).fill(0);
  let previous: number[] | null = null;

  for (
    let offset = 0, index = 0;
    offset + fftSize <= samples.length && frames.length < maxFrames;
    offset += hopSize, index++
  ) {
    const { magnitudes, rms } = magnitudeSpectrum(samples, offset, window, fftLength);
    const pitch = estimatePitchFromSpectrum(
      magnitudes,
      sampleRate,
      fftLength,
      options.minPitchHz ?? 55,
      options.maxPitchHz ?? 2000,
    );
    const current = normalisedMagnitudes(magnitudes);
    const flux = previous ? spectralFlux(previous, current) : 0;
    previous = current;
    const frameChroma12 = chromagramFromMagnitudes(magnitudes, binHz, 12);
    const frameChroma22 = chromagramFromMagnitudes(magnitudes, binHz, 22);
    for (let i = 0; i < 12; i++) chroma12[i] += frameChroma12[i];
    for (let i = 0; i < 22; i++) chroma22[i] += frameChroma22[i];
    frames.push({
      index,
      startSample: offset,
      timeSeconds: offset / sampleRate,
      magnitudes,
      rms,
      centroidHz: spectralCentroid(magnitudes, binHz),
      flux,
      hnrDb: harmonicToNoiseRatio(magnitudes, pitch.frequency, binHz),
      pitchHz: pitch.frequency,
      pitchCents: pitch.cents,
    });
  }

  const normalise = (values: number[]) => {
    const max = Math.max(...values, 1e-18);
    return values.map((value) => value / max);
  };
  return {
    sampleRate,
    fftSize,
    fftLength,
    hopSize,
    window: windowKind,
    frames,
    chroma12: normalise(chroma12),
    chroma22: normalise(chroma22),
  };
}

export interface SpectralSummary {
  centroidHz: number;
  flux: number;
  hnrDb: number;
  pitchHz: number;
  pitchCents: number;
  chroma12: number[];
  chroma22: number[];
}

export function analyseSamples(
  samples: Float32Array,
  sampleRate: number,
  options: StftOptions = {},
): SpectralSummary {
  const result = stft(samples, sampleRate, options);
  if (result.frames.length === 0) {
    return {
      centroidHz: 0,
      flux: 0,
      hnrDb: 0,
      pitchHz: 0,
      pitchCents: 0,
      chroma12: new Array(12).fill(0),
      chroma22: new Array(22).fill(0),
    };
  }
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  // Pick the frame with the strongest pitch confidence for the pitch readout.
  const strongest = result.frames.reduce((best, frame) =>
    frame.hnrDb > best.hnrDb ? frame : best,
  );
  return {
    centroidHz: mean(result.frames.map((frame) => frame.centroidHz)),
    flux: mean(result.frames.map((frame) => frame.flux)),
    hnrDb: mean(result.frames.map((frame) => frame.hnrDb)),
    pitchHz: strongest.pitchHz,
    pitchCents: strongest.pitchCents,
    chroma12: result.chroma12,
    chroma22: result.chroma22,
  };
}

/** Time-domain energy sum |x[n]|^2. */
export function timeEnergy(samples: ArrayLike<number>): number {
  let total = 0;
  for (let i = 0; i < samples.length; i++) total += samples[i] * samples[i];
  return total;
}

/** Frequency-domain energy (1/N) sum |X[k]|^2 for an unnormalised FFT. */
export function spectrumEnergy(re: ArrayLike<number>, im: ArrayLike<number>): number {
  let total = 0;
  const n = re.length;
  for (let i = 0; i < n; i++) total += re[i] * re[i] + im[i] * im[i];
  return n > 0 ? total / n : 0;
}

/** Parseval check helper: returns the relative energy error of a real signal. */
export function parsevalError(samples: Float32Array): number {
  const n = nextPowerOfTwo(samples.length);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < samples.length; i++) re[i] = samples[i];
  const time = timeEnergy(samples);
  fft(re, im);
  const frequency = spectrumEnergy(re, im);
  const denominator = Math.max(time, 1e-18);
  return Math.abs(frequency - time) / denominator;
}
