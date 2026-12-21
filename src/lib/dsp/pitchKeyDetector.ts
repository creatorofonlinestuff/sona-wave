/**
 * pYIN pitch tracking and Krumhansl-Schmuckler key detection.
 *
 * YIN's cumulative mean normalised difference function gives aperiodicity
 * candidates; a sparse-state Viterbi pass (pYIN) smooths them with a
 * log-frequency transition prior so octave errors and one-frame glitches are
 * suppressed. Chroma is folded from an FFT magnitude spectrum and correlated
 * against the 24 Krumhansl-Kessler major/minor profiles to produce a musical
 * key, mapped onto the Camelot wheel for `spectralRadio`.
 */

import { camelotCode, type MusicalMode } from '../audio/spectralRadio';
import { fft, ifft } from './fft';

export interface YinOptions {
  windowSize?: number;
  hop?: number;
  minFrequency?: number;
  maxFrequency?: number;
  /** CMNDF ceiling for candidate minima. */
  threshold?: number;
  maxCandidates?: number;
  /** Transition width in semitones for the Viterbi prior. */
  transitionSigma?: number;
}

export interface PitchFrame {
  frequency: number;
  probability: number;
  aperiodicity: number;
  voiced: boolean;
}

export interface PitchTrack {
  f0: Float32Array;
  probability: Float32Array;
  voiced: Uint8Array;
  times: Float32Array;
  hop: number;
  sampleRate: number;
}

export interface KeyEstimate {
  tonic: number;
  mode: MusicalMode;
  camelot: string;
  correlation: number;
  confidence: number;
  alternatives: Array<{ tonic: number; mode: MusicalMode; camelot: string; correlation: number }>;
}

export interface TempoEstimate {
  bpm: number;
  confidence: number;
}

export interface PitchKeyAnalysis {
  pitch: PitchTrack;
  key: KeyEstimate;
  tempo: TempoEstimate;
  chroma: Float32Array;
}

export const KRUMHANSL_MAJOR = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
export const KRUMHANSL_MINOR = [
  6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];

const DEFAULT_WINDOW = 1024;

function rms(samples: Float32Array, start: number, length: number): number {
  let sum = 0;
  const end = Math.min(samples.length, start + length);
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

/**
 * YIN difference function:
 *   d(tau) = sum_j (x_j - x_{j+tau})^2
 * O(window * maxLag) direct implementation.
 */
export function differenceFunctionDirect(
  samples: Float32Array,
  windowSize: number,
  maxLag: number,
): Float64Array {
  const difference = new Float64Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    for (let j = 0; j < windowSize; j++) {
      const delta = samples[j] - samples[j + tau];
      sum += delta * delta;
    }
    difference[tau] = sum;
  }
  return difference;
}

function nextPowerOfTwo(value: number): number {
  let size = 1;
  while (size < value) size <<= 1;
  return size;
}

/**
 * Difference function with an exact FFT cross-correlation fast path:
 *   d(tau) = e0 + e(tau) - 2 * sum_j x_j x_{j+tau}
 * where the correlation is IFFT(A · conj(B)) over the first
 * `windowSize + maxLag` samples. Falls back to the direct loop for tiny lags.
 */
export function differenceFunction(
  samples: Float32Array,
  windowSize: number,
  maxLag: number,
): Float64Array {
  const needed = windowSize + maxLag;
  if (maxLag < 32 || samples.length < needed) {
    return differenceFunctionDirect(samples, windowSize, maxLag);
  }
  const size = nextPowerOfTwo(needed);
  const aRe = new Float64Array(size);
  const aIm = new Float64Array(size);
  const bRe = new Float64Array(size);
  const bIm = new Float64Array(size);
  for (let i = 0; i < windowSize; i++) aRe[i] = samples[i];
  for (let i = 0; i < needed; i++) bRe[i] = samples[i];
  fft(aRe, aIm);
  fft(bRe, bIm);
  for (let k = 0; k < size; k++) {
    // conj(A) * B yields c[tau] = sum_j a[j] * b[j + tau].
    const re = aRe[k] * bRe[k] + aIm[k] * bIm[k];
    const im = aRe[k] * bIm[k] - aIm[k] * bRe[k];
    aRe[k] = re;
    aIm[k] = im;
  }
  ifft(aRe, aIm);

  const prefix = new Float64Array(needed + 1);
  for (let i = 0; i < needed; i++) prefix[i + 1] = prefix[i] + samples[i] * samples[i];
  const energy0 = prefix[windowSize];
  const difference = new Float64Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    const energyTau = prefix[tau + windowSize] - prefix[tau];
    difference[tau] = Math.max(0, energy0 + energyTau - 2 * aRe[tau]);
  }
  return difference;
}

/** Cumulative mean normalised difference: d'(0)=1, d'(tau)=d(tau)/mean(d(1..tau)). */
export function cumulativeMeanNormalizedDifference(difference: Float64Array): Float64Array {
  const normalized = new Float64Array(difference.length);
  normalized[0] = 1;
  let running = 0;
  for (let tau = 1; tau < difference.length; tau++) {
    running += difference[tau];
    normalized[tau] = running > 0 ? (difference[tau] * tau) / running : 1;
  }
  return normalized;
}

function parabolicMinimum(values: Float64Array, index: number): { tau: number; value: number } {
  if (index <= 0 || index >= values.length - 1) return { tau: index, value: values[index] };
  const left = values[index - 1];
  const centre = values[index];
  const right = values[index + 1];
  const denominator = left - 2 * centre + right;
  const shift = Math.abs(denominator) > 1e-12 ? (0.5 * (left - right)) / denominator : 0;
  return {
    tau: index + Math.max(-0.5, Math.min(0.5, shift)),
    value: centre - 0.25 * (left - right) * shift,
  };
}

/** Candidate pitches for a single analysis window. */
export function yinCandidates(
  samples: Float32Array,
  sampleRate: number,
  options: YinOptions = {},
): PitchFrame[] {
  const windowSize = Math.min(options.windowSize ?? DEFAULT_WINDOW, samples.length);
  if (windowSize < 32 || rms(samples, 0, windowSize) < 1e-5) return [];
  const minFrequency = options.minFrequency ?? 55;
  const maxFrequency = options.maxFrequency ?? 1200;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFrequency));
  const maxLag = Math.min(windowSize - 1, Math.ceil(sampleRate / minFrequency));
  // The difference function reads x[j + tau], so the usable integration
  // window shrinks by maxLag when the caller supplies a short buffer.
  const integration = Math.min(windowSize, samples.length - maxLag);
  if (maxLag <= minLag || integration < 32) return [];
  const difference = differenceFunction(samples, integration, maxLag);
  const normalized = cumulativeMeanNormalizedDifference(difference);
  const threshold = options.threshold ?? 0.6;
  const minima: Array<{ tau: number; value: number }> = [];
  for (let tau = minLag + 1; tau < maxLag; tau++) {
    if (normalized[tau] > threshold) continue;
    if (normalized[tau] > normalized[tau - 1] || normalized[tau] > normalized[tau + 1]) continue;
    const refined = parabolicMinimum(normalized, tau);
    if (refined.tau <= 0) continue;
    minima.push(refined);
  }
  // Keep the fundamental and reject integer multiples of an accepted period:
  // CMNDF drifts toward zero at large lags, so without this the octave below
  // often looks "better" than the true pitch.
  minima.sort((a, b) => a.tau - b.tau);
  const accepted: Array<{ tau: number; value: number }> = [];
  for (const minimum of minima) {
    const subharmonic = accepted.some((fundamental) => {
      const ratio = minimum.tau / fundamental.tau;
      const nearest = Math.round(ratio);
      return nearest >= 2 && Math.abs(ratio - nearest) < 0.08;
    });
    if (!subharmonic) accepted.push(minimum);
  }
  const candidates: PitchFrame[] = accepted.map((minimum) => ({
    frequency: sampleRate / minimum.tau,
    probability: Math.max(0.02, 1 - minimum.value / threshold),
    aperiodicity: minimum.value,
    voiced: minimum.value < 0.45,
  }));
  candidates.sort((a, b) => b.probability - a.probability || a.aperiodicity - b.aperiodicity);
  const limited = candidates.slice(0, options.maxCandidates ?? 5);
  if (limited.length > 0) return limited;

  // No candidate under the threshold: fall back to the global CMNDF minimum.
  let best = minLag;
  for (let tau = minLag + 1; tau <= maxLag; tau++) if (normalized[tau] < normalized[best]) best = tau;
  const refined = parabolicMinimum(normalized, best);
  return [
    {
      frequency: sampleRate / refined.tau,
      probability: 0.1,
      aperiodicity: refined.value,
      voiced: refined.value < 0.5,
    },
  ];
}

/** Single-window YIN estimate (the < 3 ms hot path benchmarked in tests). */
export function yinPitch(
  samples: Float32Array,
  sampleRate: number,
  options: YinOptions = {},
): PitchFrame {
  const candidates = yinCandidates(samples, sampleRate, options);
  if (candidates.length === 0) return { frequency: 0, probability: 0, aperiodicity: 1, voiced: false };
  return candidates[0];
}

function viterbi(
  candidates: PitchFrame[][],
  start: number,
  end: number,
  sigma: number,
): PitchFrame[] {
  const states: PitchFrame[][] = [];
  const back: number[][] = [];
  const scores: number[][] = [];
  for (let frame = start; frame < end; frame++) {
    const current = candidates[frame];
    const score: number[] = new Array(current.length).fill(-Infinity);
    const backIndex: number[] = new Array(current.length).fill(-1);
    for (let k = 0; k < current.length; k++) {
      const emission = Math.log(current[k].probability + 1e-9) - current[k].aperiodicity * 2;
      if (frame === start) {
        score[k] = emission;
        continue;
      }
      const previousScores = scores[scores.length - 1];
      const previousStates = states[states.length - 1];
      for (let j = 0; j < previousStates.length; j++) {
        const semitones = 12 * Math.log2(current[k].frequency / previousStates[j].frequency);
        let transition = -0.5 * (semitones / sigma) ** 2;
        if (Math.abs(Math.abs(semitones) - 12) < 1.5) transition -= 2.5; // octave-jump prior
        const total = previousScores[j] + transition;
        if (total > score[k]) {
          score[k] = total;
          backIndex[k] = j;
        }
      }
      score[k] += emission;
    }
    states.push(current);
    back.push(backIndex);
    scores.push(score);
  }

  const path: PitchFrame[] = [];
  let bestIndex = 0;
  const lastScores = scores[scores.length - 1];
  for (let k = 1; k < lastScores.length; k++) if (lastScores[k] > lastScores[bestIndex]) bestIndex = k;
  for (let t = scores.length - 1; t >= 0; t--) {
    path.push(states[t][bestIndex]);
    bestIndex = back[t][bestIndex];
    if (bestIndex < 0) bestIndex = 0;
  }
  return path.reverse();
}

/** Full pYIN track with HMM smoothing over sparse YIN candidates. */
export function pYinTrack(
  samples: Float32Array,
  sampleRate: number,
  options: YinOptions = {},
): PitchTrack {
  const windowSize = options.windowSize ?? DEFAULT_WINDOW;
  const hop = options.hop ?? Math.max(64, Math.floor(windowSize / 4));
  const frames = samples.length >= windowSize ? 1 + Math.floor((samples.length - windowSize) / hop) : 0;
  const candidates: PitchFrame[][] = [];
  for (let frame = 0; frame < frames; frame++) {
    candidates.push(
      yinCandidates(
        samples.subarray(
          frame * hop,
          Math.min(samples.length, frame * hop + windowSize * 2),
        ),
        sampleRate,
        { ...options, windowSize },
      ),
    );
  }

  const chosen: PitchFrame[] = new Array(frames);
  let frame = 0;
  while (frame < frames) {
    if (candidates[frame].length === 0) {
      chosen[frame] = { frequency: 0, probability: 0, aperiodicity: 1, voiced: false };
      frame += 1;
      continue;
    }
    let end = frame;
    while (end < frames && candidates[end].length > 0) end += 1;
    const path = viterbi(candidates, frame, end, options.transitionSigma ?? 0.8);
    for (let i = 0; i < path.length; i++) chosen[frame + i] = path[i];
    frame = end;
  }

  const f0 = new Float32Array(frames);
  const probability = new Float32Array(frames);
  const voiced = new Uint8Array(frames);
  const times = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const value = chosen[i];
    f0[i] = value.voiced ? value.frequency : 0;
    probability[i] = value.probability;
    voiced[i] = value.voiced ? 1 : 0;
    times[i] = (i * hop + windowSize / 2) / sampleRate;
  }
  return { f0, probability, voiced, times, hop, sampleRate };
}

/** FFT chroma folded to the 12 pitch classes, normalised to sum to one. */
export function chromaVector(
  samples: Float32Array,
  sampleRate: number,
  options: { frameSize?: number; hop?: number } = {},
): Float32Array {
  const frameSize = options.frameSize ?? 4096;
  const hop = options.hop ?? frameSize / 2;
  const chroma = new Float64Array(12);
  if (samples.length === 0) return new Float32Array(12);
  const window = new Float64Array(frameSize);
  for (let i = 0; i < frameSize; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frameSize);
  const bins = frameSize / 2;
  const frames = samples.length >= frameSize ? 1 + Math.floor((samples.length - frameSize) / hop) : 1;
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * hop;
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    for (let i = 0; i < frameSize; i++) {
      const index = start + i;
      re[i] = (index < samples.length ? samples[index] : 0) * window[i];
    }
    fft(re, im);
    for (let bin = 1; bin < bins; bin++) {
      const frequency = (bin * sampleRate) / frameSize;
      if (frequency < 55 || frequency > 2200) continue;
      const magnitude = Math.hypot(re[bin], im[bin]);
      if (magnitude < 1e-6) continue;
      const midi = 69 + 12 * Math.log2(frequency / 440);
      const pitchClass = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pitchClass] += magnitude * magnitude;
    }
  }
  let sum = 0;
  for (const value of chroma) sum += value;
  return Float32Array.from(chroma, (value) => (sum > 0 ? value / sum : 0));
}

function correlation(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const length = Math.min(a.length, b.length);
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < length; i++) {
    meanA += a[i];
    meanB += b[i];
  }
  meanA /= length;
  meanB /= length;
  let numerator = 0;
  let varianceA = 0;
  let varianceB = 0;
  for (let i = 0; i < length; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    numerator += da * db;
    varianceA += da * da;
    varianceB += db * db;
  }
  return varianceA > 0 && varianceB > 0 ? numerator / Math.sqrt(varianceA * varianceB) : 0;
}

/** 24-key Krumhansl-Schmuckler correlation with Camelot tagging. */
export function detectKey(chroma: Float32Array): KeyEstimate {
  const scores: Array<{ tonic: number; mode: MusicalMode; camelot: string; correlation: number }> = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    const aligned = new Float64Array(12);
    for (let degree = 0; degree < 12; degree++) aligned[degree] = chroma[(degree + tonic) % 12];
    scores.push({
      tonic,
      mode: 'major',
      camelot: camelotCode(tonic, 'major'),
      correlation: correlation(aligned, KRUMHANSL_MAJOR),
    });
    scores.push({
      tonic,
      mode: 'minor',
      camelot: camelotCode(tonic, 'minor'),
      correlation: correlation(aligned, KRUMHANSL_MINOR),
    });
  }
  scores.sort((a, b) => b.correlation - a.correlation);
  const best = scores[0];
  const second = scores[1];
  return {
    tonic: best.tonic,
    mode: best.mode,
    camelot: best.camelot,
    correlation: best.correlation,
    confidence: Math.max(0, best.correlation - second.correlation),
    alternatives: scores.slice(1, 5),
  };
}

/**
 * Tempo from the spectral-flux onset envelope: autocorrelation with harmonic
 * summation, folded into 70-180 BPM.
 */
export function estimateTempo(
  samples: Float32Array,
  sampleRate: number,
  options: { frameSize?: number; hop?: number; minBpm?: number; maxBpm?: number } = {},
): TempoEstimate {
  const { envelope, frameRate } = onsetEnvelope(samples, sampleRate, options);
  return tempoFromEnvelope(envelope, frameRate, options);
}

export interface OnsetEnvelope {
  envelope: Float32Array;
  frameRate: number;
  hopSeconds: number;
}

/** Positive spectral flux, one value per STFT frame. */
export function onsetEnvelope(
  samples: Float32Array,
  sampleRate: number,
  options: { frameSize?: number; hop?: number } = {},
): OnsetEnvelope {
  const frameSize = options.frameSize ?? 1024;
  const hop = options.hop ?? 256;
  const bins = frameSize / 2 + 1;
  const frames = samples.length >= frameSize ? 1 + Math.floor((samples.length - frameSize) / hop) : 0;
  if (frames === 0) {
    return { envelope: new Float32Array(0), frameRate: sampleRate / hop, hopSeconds: hop / sampleRate };
  }
  const window = new Float64Array(frameSize);
  for (let i = 0; i < frameSize; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frameSize);
  const envelope = new Float32Array(frames);
  const previous = new Float64Array(bins);
  for (let frame = 0; frame < frames; frame++) {
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    for (let i = 0; i < frameSize; i++) re[i] = samples[frame * hop + i] * window[i];
    fft(re, im);
    let flux = 0;
    for (let bin = 0; bin < bins; bin++) {
      const magnitude = Math.hypot(re[bin], im[bin]);
      const rise = magnitude - previous[bin];
      if (rise > 0) flux += rise;
      previous[bin] = magnitude;
    }
    envelope[frame] = flux;
  }
  return { envelope, frameRate: sampleRate / hop, hopSeconds: hop / sampleRate };
}

/** Autocorrelate an onset envelope into a BPM estimate. */
export function tempoFromEnvelope(
  envelope: ArrayLike<number>,
  frameRate: number,
  options: { minBpm?: number; maxBpm?: number } = {},
): TempoEstimate {
  const frames = envelope.length;
  if (frames < 4) return { bpm: 0, confidence: 0 };
  const minBpm = options.minBpm ?? 60;
  const maxBpm = options.maxBpm ?? 200;
  const centred = new Float64Array(frames);
  let mean = 0;
  for (let i = 0; i < frames; i++) mean += envelope[i];
  mean /= frames;
  for (let i = 0; i < frames; i++) centred[i] = Math.max(0, envelope[i] - mean);

  const minLag = Math.max(2, Math.round((60 / maxBpm) * frameRate));
  const maxLag = Math.min(frames - 2, Math.round((60 / minBpm) * frameRate));
  if (maxLag <= minLag) return { bpm: 0, confidence: 0 };
  const scores = new Float64Array(maxLag + 1);
  let bestLag = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let count = 0;
    for (let i = 0; i + lag < frames; i++) {
      sum += centred[i] * centred[i + lag];
      count += 1;
    }
    scores[lag] = count > 0 ? sum / count : 0;
    if (scores[lag] > scores[bestLag]) bestLag = lag;
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (lag * 2 <= maxLag) scores[lag] += scores[lag * 2] * 0.5;
    if (lag * 3 <= maxLag) scores[lag] += scores[lag * 3] * 0.25;
    if (scores[lag] > scores[bestLag]) bestLag = lag;
  }
  const left = scores[bestLag - 1] ?? 0;
  const centre = scores[bestLag];
  const right = scores[bestLag + 1] ?? 0;
  const denominator = left - 2 * centre + right;
  const shift = Math.abs(denominator) > 1e-12 ? (0.5 * (left - right)) / denominator : 0;
  let bpm = 60 / ((bestLag + Math.max(-0.5, Math.min(0.5, shift))) / frameRate);
  while (bpm < 70) bpm *= 2;
  while (bpm > 180) bpm /= 2;
  let total = 0;
  for (let lag = minLag; lag <= maxLag; lag++) total += Math.max(0, scores[lag]);
  return { bpm, confidence: total > 0 ? Math.max(0, centre) / total : 0 };
}

/** One-call analysis used by the lab panel and auto-tagging. */
export function analyzePitchKey(
  samples: Float32Array,
  sampleRate: number,
  options: YinOptions & { chromaFrameSize?: number } = {},
): PitchKeyAnalysis {
  const pitch = pYinTrack(samples, sampleRate, options);
  const chroma = chromaVector(samples, sampleRate, { frameSize: options.chromaFrameSize ?? 4096 });
  const key = detectKey(chroma);
  const tempo = estimateTempo(samples, sampleRate);
  return { pitch, key, tempo, chroma };
}
