import { NOTE_NAMES } from './harmony';
import { LoudnessStats, computeLoudness } from './lufs';
import { detectPitch } from './pitch';

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tempRe = re[i];
      re[i] = re[j];
      re[j] = tempRe;
      const tempIm = im[i];
      im[i] = im[j];
      im[j] = tempIm;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len;
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const aRe = re[i + j];
        const aIm = im[i + j];
        const bRe = re[i + j + len / 2] * curRe - im[i + j + len / 2] * curIm;
        const bIm = re[i + j + len / 2] * curIm + im[i + j + len / 2] * curRe;
        re[i + j] = aRe + bRe;
        im[i + j] = aIm + bIm;
        re[i + j + len / 2] = aRe - bRe;
        im[i + j + len / 2] = aIm - bIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }
}

export function computeChroma(
  samples: Float32Array,
  sampleRate: number,
  maxFrames = 240,
): Float32Array {
  const size = 4096;
  const chroma = new Float32Array(12);
  if (samples.length < size || sampleRate <= 0) return chroma;

  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));

  const hop = 2048;
  const frames = Math.min(maxFrames, Math.floor((samples.length - size) / hop) + 1);
  for (let frame = 0; frame < frames; frame++) {
    const offset = frame * hop;
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[offset + i] * window[i];
    fftInPlace(re, im);
    for (let bin = 1; bin < size / 2; bin++) {
      const frequency = (bin * sampleRate) / size;
      if (frequency < 55 || frequency > 5000) continue;
      const magnitude = Math.hypot(re[bin], im[bin]);
      const midi = 69 + 12 * Math.log2(frequency / 440);
      const pitchClass = ((Math.round(midi) % 12) + 12) % 12;
      chroma[pitchClass] += magnitude / Math.sqrt(frequency);
    }
  }

  let max = 1e-9;
  for (let i = 0; i < 12; i++) max = Math.max(max, chroma[i]);
  for (let i = 0; i < 12; i++) chroma[i] /= max;
  return chroma;
}

const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlate(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += a[i];
    meanB += b[i];
  }
  meanA /= n;
  meanB /= n;
  let numerator = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    numerator += da * db;
    varA += da * da;
    varB += db * db;
  }
  return numerator / (Math.sqrt(varA * varB) || 1);
}

export function circularMeanCents(deviations: number[], weights?: number[]): number {
  let sin = 0;
  let cos = 0;
  let total = 0;
  deviations.forEach((cents, index) => {
    const weight = weights?.[index] ?? 1;
    const angle = (2 * Math.PI * cents) / 100;
    sin += Math.sin(angle) * weight;
    cos += Math.cos(angle) * weight;
    total += weight;
  });
  if (total === 0) return 0;
  return (Math.atan2(sin, cos) / (2 * Math.PI)) * 100;
}

export function estimateTuningCents(
  samples: Float32Array,
  sampleRate: number,
  maxFrames = 120,
): number {
  const size = 4096;
  if (samples.length < size || sampleRate <= 0) return 0;
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));

  const deviations: number[] = [];
  const weights: number[] = [];
  const frames = Math.min(maxFrames, Math.floor((samples.length - size) / size) + 1);
  for (let frame = 0; frame < frames; frame++) {
    const offset = frame * size;
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[offset + i] * window[i];
    fftInPlace(re, im);

    const magnitudes = new Float64Array(size / 2);
    let maximum = 0;
    for (let bin = 1; bin < size / 2; bin++) {
      magnitudes[bin] = Math.hypot(re[bin], im[bin]);
      maximum = Math.max(maximum, magnitudes[bin]);
    }
    for (let bin = 2; bin < size / 2 - 1; bin++) {
      const magnitude = magnitudes[bin];
      if (magnitude < maximum * 0.12) continue;
      if (magnitude <= magnitudes[bin - 1] || magnitude < magnitudes[bin + 1]) continue;
      const denominator = magnitudes[bin - 1] - 2 * magnitude + magnitudes[bin + 1];
      const shift =
        Math.abs(denominator) > 1e-9
          ? (0.5 * (magnitudes[bin - 1] - magnitudes[bin + 1])) / denominator
          : 0;
      const frequency = ((bin + Math.max(-0.5, Math.min(0.5, shift))) * sampleRate) / size;
      if (frequency < 55 || frequency > 5000) continue;
      const midiFloat = 69 + 12 * Math.log2(frequency / 440);
      deviations.push((midiFloat - Math.round(midiFloat)) * 100);
      weights.push(magnitude / Math.sqrt(frequency));
    }
  }
  return circularMeanCents(deviations, weights);
}

export interface KeyGuess {
  tonic: string;
  mode: 'major' | 'minor';
  confidence: number;
  centsOffset: number;
}

export function detectKey(channels: Float32Array[], sampleRate: number): KeyGuess | null {
  const mono = channels[0];
  if (!mono) return null;
  const chroma = computeChroma(mono, sampleRate);
  let energy = 0;
  for (let i = 0; i < 12; i++) energy += chroma[i];
  if (energy < 1e-4) return null;

  let bestScore = -2;
  let bestTonic = 0;
  let bestMode: 'major' | 'minor' = 'major';
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const [mode, profile] of [
      ['major', MAJOR_PROFILE],
      ['minor', MINOR_PROFILE],
    ] as const) {
      const rotated = profile.map((_, index) => profile[(index - tonic + 12) % 12]);
      const score = correlate(chroma, rotated);
      if (score > bestScore) {
        bestScore = score;
        bestTonic = tonic;
        bestMode = mode;
      }
    }
  }

  return {
    tonic: NOTE_NAMES[bestTonic],
    mode: bestMode,
    confidence: Math.max(0, Math.min(1, bestScore)),
    centsOffset: estimateTuningCents(mono, sampleRate),
  };
}

export function detectBpm(samples: Float32Array, sampleRate: number): number {
  const hop = Math.max(128, Math.floor(sampleRate / 100));
  if (samples.length < hop * 8) return 0;

  const envelope: number[] = [];
  for (let i = 0; i + hop <= samples.length; i += hop) {
    let sum = 0;
    for (let j = 0; j < hop; j++) {
      const value = samples[i + j];
      sum += value * value;
    }
    envelope.push(Math.sqrt(sum / hop));
  }

  const flux = envelope.map((value, index) => Math.max(0, value - (envelope[index - 1] ?? 0)));
  const mean = flux.reduce((sum, value) => sum + value, 0) / flux.length || 1;
  const normalized = flux.map((value) => value / mean);
  const framesPerSecond = sampleRate / hop;

  let bestBpm = 0;
  let bestScore = 0;
  for (let bpm = 60; bpm <= 200; bpm += 0.5) {
    const lag = Math.round((60 / bpm) * framesPerSecond);
    if (lag < 2 || lag >= normalized.length / 2) continue;
    let score = 0;
    for (let i = lag; i < normalized.length; i++) score += normalized[i] * normalized[i - lag];
    score /= normalized.length - lag;
    const tempoPrior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.4, 2));
    score *= tempoPrior;
    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }
  return Math.round(bestBpm);
}

export function averageSpectrum(
  samples: Float32Array,
  sampleRate: number,
  bands = 48,
): number[] {
  const size =
    samples.length >= 4096 ? 4096 : samples.length >= 2048 ? 2048 : samples.length >= 1024 ? 1024 : 0;
  if (size === 0 || sampleRate <= 0) return new Array(bands).fill(0);
  const frames = Math.min(48, Math.floor(samples.length / size));
  const spectrum = new Float64Array(size / 2);
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));

  for (let frame = 0; frame < frames; frame++) {
    const offset = frame * size;
    const re = new Float64Array(size);
    const im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = samples[offset + i] * window[i];
    fftInPlace(re, im);
    for (let bin = 1; bin < size / 2; bin++) spectrum[bin] += Math.hypot(re[bin], im[bin]);
  }

  let max = 1e-9;
  for (let i = 0; i < spectrum.length; i++) max = Math.max(max, spectrum[i]);

  const result: number[] = [];
  const usable = Math.floor((size / 2) * 0.75);
  for (let band = 0; band < bands; band++) {
    const start = Math.floor(Math.pow(band / bands, 1.7) * usable);
    const end = Math.max(start + 1, Math.floor(Math.pow((band + 1) / bands, 1.7) * usable));
    let sum = 0;
    for (let i = start; i < end; i++) sum += spectrum[i];
    result.push(Math.min(1, (sum / (end - start) / max) * 2.4));
  }
  return result;
}

export interface HybridPitch {
  frequency: number;
  method: 'yin' | 'hps' | 'combined';
}

export function harmonicProductSpectrum(
  samples: Float32Array,
  sampleRate: number,
): number | null {
  const size = 4096;
  if (samples.length < size || sampleRate <= 0) return null;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    re[i] = samples[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
  }
  fftInPlace(re, im);

  const magnitudes = new Float64Array(size / 2);
  for (let bin = 1; bin < size / 2; bin++) {
    magnitudes[bin] = Math.hypot(re[bin], im[bin]);
  }

  const minBin = Math.max(2, Math.floor((55 * size) / sampleRate));
  const maxBin = Math.min(Math.floor(size / 2 / 5), Math.ceil((1600 * size) / sampleRate));
  if (maxBin <= minBin) return null;

  const scoreAt = (bin: number): number => {
    let product = 1;
    for (let harmonic = 1; harmonic <= 5; harmonic++) {
      product *= magnitudes[Math.floor(bin * harmonic)] ?? 0;
    }
    return Math.pow(Math.max(0, product), 1 / 5);
  };

  let bestBin = -1;
  let bestScore = 0;
  let total = 0;
  let count = 0;
  for (let bin = minBin; bin <= maxBin; bin++) {
    const score = scoreAt(bin);
    total += score;
    count += 1;
    if (score > bestScore) {
      bestScore = score;
      bestBin = bin;
    }
  }
  if (bestBin < 0 || bestScore <= 0 || bestScore < (total / Math.max(1, count)) * 1.6) {
    return null;
  }

  const left = Math.log(scoreAt(bestBin - 1) + 1e-12);
  const center = Math.log(bestScore + 1e-12);
  const right = Math.log(scoreAt(bestBin + 1) + 1e-12);
  const denominator = left - 2 * center + right;
  const shift = Math.abs(denominator) > 1e-9 ? (0.5 * (left - right)) / denominator : 0;
  const refined = bestBin + Math.max(-0.5, Math.min(0.5, shift));
  return (refined * sampleRate) / size;
}

export function detectPitchHybrid(samples: Float32Array, sampleRate: number): HybridPitch | null {
  const yin = detectPitch(samples, sampleRate);
  const hps = harmonicProductSpectrum(samples, sampleRate);
  if (yin !== null && hps !== null) {
    if (Math.abs(Math.log2(hps / yin)) < 0.03) {
      return { frequency: (yin + hps) / 2, method: 'combined' };
    }
    return { frequency: yin, method: 'yin' };
  }
  if (yin !== null) return { frequency: yin, method: 'yin' };
  if (hps !== null) return { frequency: hps, method: 'hps' };
  return null;
}

export interface AudioFileAnalysis {
  duration: number;
  bpm: number;
  key: KeyGuess | null;
  loudness: LoudnessStats;
  spectrum: number[];
}

export function analyzeAudioBuffer(buffer: AudioBuffer): AudioFileAnalysis {
  const channels: Float32Array[] = [buffer.getChannelData(0)];
  if (buffer.numberOfChannels > 1) channels.push(buffer.getChannelData(1));
  return {
    duration: buffer.duration,
    bpm: detectBpm(channels[0], buffer.sampleRate),
    key: detectKey(channels, buffer.sampleRate),
    loudness: computeLoudness(channels, buffer.sampleRate),
    spectrum: averageSpectrum(channels[0], buffer.sampleRate),
  };
}
