/**
 * ITU-R BS.1770-4 loudness measurement.
 *
 * Two-stage K-weighting (head-diffraction shelf + RLB high-pass), 400 ms
 * blocks with 75% overlap, and the -70 LKFS absolute plus -10 LU relative
 * gates. Coefficients are derived from the analog prototypes used by
 * libebur128, so any Web Audio sample rate is supported.
 */

import { ERB_CENTER_FREQUENCIES_HZ } from '../physics/psychoacousticMastering';

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export interface LoudnessMeasurement {
  /** Gated integrated loudness, -Infinity for silence. */
  integratedLufs: number;
  /** Loudest 3-second window (or whole signal when shorter). */
  shortTermLufs: number;
  /** Absolute-gated 400 ms block loudness values. */
  blockLufs: readonly number[];
  /** Blocks that survive both gates. */
  gatedBlockCount: number;
}

const ABSOLUTE_GATE_LUFS = -70;
const RELATIVE_GATE_LU = -10;
const LOUDNESS_OFFSET = -0.691;

/** Stage 1: head-diffraction high shelf. */
export function kWeightingPreFilter(sampleRate: number): BiquadCoefficients {
  const f0 = 1681.974450955533;
  const gainDb = 3.999843853973347;
  const q = 0.7071752369554196;
  const k = Math.tan((Math.PI * f0) / sampleRate);
  const vh = Math.pow(10, gainDb / 20);
  const vb = Math.pow(vh, 0.4996667741545416);
  const a0 = 1 + k / q + k * k;
  return {
    b0: (vh + (vb * k) / q + k * k) / a0,
    b1: (2 * (k * k - vh)) / a0,
    b2: (vh - (vb * k) / q + k * k) / a0,
    a1: (2 * (k * k - 1)) / a0,
    a2: (1 - k / q + k * k) / a0,
  };
}

/** Stage 2: RLB high-pass. */
export function kWeightingRlbFilter(sampleRate: number): BiquadCoefficients {
  const f0 = 38.13547087602444;
  const q = 0.5003270373238773;
  const k = Math.tan((Math.PI * f0) / sampleRate);
  const denominator = 1 + k / q + k * k;
  return {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (k * k - 1)) / denominator,
    a2: (1 - k / q + k * k) / denominator,
  };
}

export function kWeightingCoefficients(sampleRate: number): {
  preFilter: BiquadCoefficients;
  rlbFilter: BiquadCoefficients;
} {
  const rate = Math.max(8_000, sampleRate);
  return {
    preFilter: kWeightingPreFilter(rate),
    rlbFilter: kWeightingRlbFilter(rate),
  };
}

/** Direct-form II transposed biquad, returning a new buffer. */
export function processBiquad(
  input: Float32Array,
  coefficients: BiquadCoefficients,
): Float32Array {
  const { b0, b1, b2, a1, a2 } = coefficients;
  const output = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let index = 0; index < input.length; index++) {
    const x = input[index];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    output[index] = y;
  }
  return output;
}

/** Apply the full K-weighting cascade to one channel. */
export function kWeightChannel(input: Float32Array, sampleRate: number): Float32Array {
  const { preFilter, rlbFilter } = kWeightingCoefficients(sampleRate);
  return processBiquad(processBiquad(input, preFilter), rlbFilter);
}

function channelWeight(index: number, channelCount: number): number {
  if (channelCount <= 2) return 1;
  if (index === 3) return 0; // LFE is excluded by BS.1770
  return index < 3 ? 1 : 1.41; // L, R, C then surround channels
}

/**
 * Weighted mean-square energy of K-weighted channels, the quantity the
 * loudness equation is built from.
 */
export function weightedMeanSquare(
  channels: readonly Float32Array[],
  sampleRate: number,
): number {
  if (channels.length === 0) return 0;
  let sum = 0;
  channels.forEach((channel, index) => {
    if (channel.length === 0) return;
    const weighted = kWeightChannel(channel, sampleRate);
    let energy = 0;
    for (let i = 0; i < weighted.length; i++) energy += weighted[i] * weighted[i];
    sum += channelWeight(index, channels.length) * (energy / weighted.length);
  });
  return sum;
}

function lufsFromMeanSquare(meanSquare: number): number {
  if (!(meanSquare > 0)) return -Infinity;
  return LOUDNESS_OFFSET + 10 * Math.log10(meanSquare);
}

/**
 * Full gated integrated loudness plus short-term value.
 */
export function measureLoudness(
  channels: readonly Float32Array[],
  sampleRate: number,
): LoudnessMeasurement {
  const rate = Math.max(8_000, sampleRate);
  if (channels.length === 0 || channels.every((channel) => channel.length === 0)) {
    return { integratedLufs: -Infinity, shortTermLufs: -Infinity, blockLufs: [], gatedBlockCount: 0 };
  }

  const weighted = channels.map((channel) => kWeightChannel(channel, rate));
  const length = Math.max(...weighted.map((channel) => channel.length));
  const blockSize = Math.max(1, Math.round(0.4 * rate));
  const stepSize = Math.max(1, Math.round(0.1 * rate));

  const blockEnergy: number[] = [];
  const blockLufs: number[] = [];
  for (let start = 0; start + blockSize <= length; start += stepSize) {
    let energy = 0;
    weighted.forEach((channel, index) => {
      if (start >= channel.length) return;
      let sum = 0;
      const end = Math.min(channel.length, start + blockSize);
      for (let i = start; i < end; i++) sum += channel[i] * channel[i];
      energy += channelWeight(index, weighted.length) * (sum / (end - start));
    });
    blockEnergy.push(energy);
    blockLufs.push(lufsFromMeanSquare(energy));
  }

  if (blockEnergy.length === 0) {
    // Shorter than one 400 ms block: measure the whole signal as one block.
    const energy =
      weighted.reduce((sum, channel, index) => {
        let channelEnergy = 0;
        for (let i = 0; i < channel.length; i++) channelEnergy += channel[i] * channel[i];
        return sum + channelWeight(index, weighted.length) * (channelEnergy / Math.max(1, channel.length));
      }, 0);
    const lufs = lufsFromMeanSquare(energy);
    return { integratedLufs: lufs, shortTermLufs: lufs, blockLufs: [lufs], gatedBlockCount: 1 };
  }

  const absoluteGated = blockEnergy.filter((_, index) => blockLufs[index] > ABSOLUTE_GATE_LUFS);
  if (absoluteGated.length === 0) {
    return { integratedLufs: -Infinity, shortTermLufs: lufsFromMeanSquare(Math.max(...blockEnergy)), blockLufs, gatedBlockCount: 0 };
  }

  const absoluteMean = absoluteGated.reduce((sum, value) => sum + value, 0) / absoluteGated.length;
  const relativeThreshold = lufsFromMeanSquare(absoluteMean) + RELATIVE_GATE_LU;

  let finalEnergy = 0;
  let gatedBlockCount = 0;
  blockEnergy.forEach((energy, index) => {
    if (blockLufs[index] > ABSOLUTE_GATE_LUFS && blockLufs[index] > relativeThreshold) {
      finalEnergy += energy;
      gatedBlockCount++;
    }
  });

  const integratedLufs =
    gatedBlockCount > 0 ? lufsFromMeanSquare(finalEnergy / gatedBlockCount) : -Infinity;

  const shortTermBlocks = Math.max(1, Math.round(3 / 0.1));
  let shortTermLufs = -Infinity;
  for (let start = 0; start < blockEnergy.length; start++) {
    const window = blockEnergy.slice(start, start + shortTermBlocks);
    if (window.length === 0) continue;
    const mean = window.reduce((sum, value) => sum + value, 0) / window.length;
    shortTermLufs = Math.max(shortTermLufs, lufsFromMeanSquare(mean));
  }

  return { integratedLufs, shortTermLufs, blockLufs, gatedBlockCount };
}

/** Linear gain that moves `sourceLufs` onto `targetLufs`. */
export function gainForLoudnessMatch(sourceLufs: number, targetLufs: number): number {
  if (!Number.isFinite(sourceLufs) || !Number.isFinite(targetLufs)) return 1;
  return Math.pow(10, (targetLufs - sourceLufs) / 20);
}

/** RBJ peaking EQ, used to shape the deterministic loudness probe. */
export function peakingCoefficients(
  frequencyHz: number,
  q: number,
  gainDb: number,
  sampleRate: number,
): BiquadCoefficients {
  const a = Math.pow(10, gainDb / 40);
  const omega = (2 * Math.PI * Math.min(frequencyHz, sampleRate * 0.45)) / sampleRate;
  const alpha = Math.sin(omega) / (2 * Math.max(0.1, q));
  const a0 = 1 + alpha / a;
  return {
    b0: (1 + alpha * a) / a0,
    b1: (-2 * Math.cos(omega)) / a0,
    b2: (1 - alpha * a) / a0,
    a1: (-2 * Math.cos(omega)) / a0,
    a2: (1 - alpha / a) / a0,
  };
}

/** Deterministic broadband probe: equal-amplitude partials across the ERB centers. */
export function loudnessProbe(sampleRate = 48_000, durationSec = 0.5): Float32Array {
  const length = Math.max(1, Math.round(sampleRate * durationSec));
  const probe = new Float32Array(length);
  const amplitude = 0.6 / ERB_CENTER_FREQUENCIES_HZ.length;
  ERB_CENTER_FREQUENCIES_HZ.forEach((frequency, index) => {
    const phase = ((Math.sin(index * 12.9898) * 43758.5453) % 1) * Math.PI * 2;
    const omega = (2 * Math.PI * frequency) / sampleRate;
    for (let i = 0; i < length; i++) probe[i] += amplitude * Math.sin(omega * i + phase);
  });
  return probe;
}

/** Render a 24-band shaping curve over program channels. */
export function applyCurveToChannels(
  channels: readonly Float32Array[],
  curveDb: readonly number[],
  sampleRate = 48_000,
): Float32Array[] {
  return channels.map((channel) => {
    let shaped = channel;
    curveDb.forEach((gainDb, index) => {
      if (!Number.isFinite(gainDb) || Math.abs(gainDb) < 1e-4) return;
      shaped = processBiquad(
        shaped,
        peakingCoefficients(
          ERB_CENTER_FREQUENCIES_HZ[index] ?? 1000,
          2.2,
          Math.max(-9, Math.min(9, gainDb)),
          sampleRate,
        ),
      );
    });
    return shaped;
  });
}

/**
 * Program-accurate makeup gain: measure the actual material dry and through
 * the shaping curve, then return the gain that restores its loudness.
 */
export function programLoudnessMatchGain(
  channels: readonly Float32Array[],
  curveDb: readonly number[],
  sampleRate = 48_000,
): number {
  if (channels.length === 0 || channels.every((channel) => channel.length === 0)) {
    return loudnessMatchGainForCurve(curveDb, sampleRate);
  }
  const dry = measureLoudness(channels, sampleRate).integratedLufs;
  const wet = measureLoudness(
    applyCurveToChannels(channels, curveDb, sampleRate),
    sampleRate,
  ).integratedLufs;
  return gainForLoudnessMatch(wet, dry);
}

/**
 * Soft-knee peak guard. Below the knee it is transparent; above it the curve
 * bends smoothly to the ceiling, which is never exceeded.
 */
export function softKneeLimiterCurve(ceilingDbfs = -1, samples = 2048): Float32Array {
  const size = Math.max(16, Math.round(samples));
  const ceiling = Math.pow(10, Math.min(0, ceilingDbfs) / 20);
  const knee = ceiling * 0.7;
  const curve = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    const magnitude = Math.abs(x);
    const shaped =
      magnitude <= knee
        ? magnitude
        : knee + (ceiling - knee) * Math.tanh((magnitude - knee) / (ceiling - knee));
    curve[i] = Math.sign(x) * Math.min(ceiling, shaped);
  }
  return curve;
}

/**
 * BS.1770-measured makeup gain for a 24-band shaping curve: the probe is
 * rendered through the same peaking cascade and the loudness difference
 * becomes the compensating gain.
 */
export function loudnessMatchGainForCurve(
  curveDb: readonly number[],
  sampleRate = 48_000,
): number {
  if (curveDb.length === 0) return 1;
  const probe = loudnessProbe(sampleRate);
  const before = measureLoudness([probe], sampleRate).integratedLufs;
  const shaped = applyCurveToChannels([probe], curveDb, sampleRate)[0];
  const after = measureLoudness([shaped], sampleRate).integratedLufs;
  return gainForLoudnessMatch(after, before);
}
