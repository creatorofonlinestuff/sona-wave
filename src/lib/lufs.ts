/**
 * ITU-R BS.1770-4 loudness metering, true-peak detection and a true-peak limiter.
 *
 * The K-weighting chain is the standard two-stage pre-filter:
 *   1. a +4 dB high shelf at ~1682 Hz,
 *   2. the RLB high-pass at ~38 Hz.
 * Coefficients are re-derived for every sample rate with the RBJ cookbook so the
 * meter behaves correctly at 22.05, 44.1, 48 and 96 kHz.
 */

export interface LoudnessStats {
  integratedLufs: number;
  truePeakDbtp: number;
  rangeDb: number;
}

export interface LoudnessOptions {
  /** Per-channel weights (BS.1770 uses 1.0 for L/R/C and 1.41 for surrounds). */
  channelWeights?: number[];
}

export const LUFS_ABSOLUTE_GATE = -70;
export const LUFS_RELATIVE_GATE = -10;
export const LUFS_OFFSET = -0.691;

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** RBJ high-shelf used for K-weighting stage 1. */
function highShelf(f0: number, gainDb: number, q: number, sampleRate: number): Biquad {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = (sin / 2) * Math.sqrt(2);
  const sqrtA = Math.sqrt(A);
  const a0 = A + 1 - (A - 1) * cos + 2 * sqrtA * alpha;
  return {
    b0: (A * (A + 1 + (A - 1) * cos + 2 * sqrtA * alpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
    b2: (A * (A + 1 + (A - 1) * cos - 2 * sqrtA * alpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cos)) / a0,
    a2: (A + 1 - (A - 1) * cos - 2 * sqrtA * alpha) / a0,
  };
}

/** RBJ high-pass used for K-weighting stage 2 (RLB). */
function highpass(f0: number, q: number, sampleRate: number): Biquad {
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyBiquad(input: Float32Array, coeff: Biquad): Float32Array {
  const output = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = coeff.b0 * x0 + coeff.b1 * x1 + coeff.b2 * x2 - coeff.a1 * y1 - coeff.a2 * y2;
    output[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return output;
}

/** K-weighting (BS.1770 pre-filter + RLB high-pass). */
export function kWeight(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length === 0 || sampleRate <= 0) return new Float32Array(0);
  const shelved = applyBiquad(samples, highShelf(1681.974450955533, 3.999843853973347, 0.7071752369554196, sampleRate));
  return applyBiquad(shelved, highpass(38.13547087602444, 0.5003270373238773, sampleRate));
}

function blockEnergy(channels: Float32Array[], weights: number[], start: number, size: number): number {
  let energy = 0;
  for (let c = 0; c < channels.length; c++) {
    const channel = channels[c];
    const end = Math.min(start + size, channel.length);
    let sum = 0;
    for (let i = start; i < end; i++) sum += channel[i] * channel[i];
    energy += weights[c] * (sum / size);
  }
  return energy;
}

function energyToLufs(energy: number): number {
  return LUFS_OFFSET + 10 * Math.log10(energy + 1e-20);
}

/**
 * 4x oversampled true peak with a windowed-sinc polyphase interpolator.
 * Returns dBTP, or -Infinity for silence.
 */
export function truePeakDbTP(channels: Float32Array[], _sampleRate = 48000): number {
  const usable = channels.filter((channel) => channel.length > 0);
  if (usable.length === 0) return -Infinity;
  const phases = 4;
  const halfTaps = 12;
  const coefficients: Float32Array[] = [];
  for (let phase = 1; phase < phases; phase++) {
    const coeffs = new Float32Array(halfTaps * 2);
    let sum = 0;
    for (let tap = -halfTaps; tap < halfTaps; tap++) {
      const x = tap - phase / phases;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const t = (x + halfTaps) / (2 * halfTaps);
      const window =
        0.35875 - 0.48829 * Math.cos(2 * Math.PI * t) + 0.14128 * Math.cos(4 * Math.PI * t) - 0.01168 * Math.cos(6 * Math.PI * t);
      const value = sinc * window;
      coeffs[tap + halfTaps] = value;
      sum += value;
    }
    for (let i = 0; i < coeffs.length; i++) coeffs[i] /= sum;
    coefficients.push(coeffs);
  }

  let peak = 0;
  for (const channel of usable) {
    const length = channel.length;
    for (let i = 0; i < length; i++) {
      const direct = Math.abs(channel[i]);
      if (direct > peak) peak = direct;
      for (let phase = 0; phase < coefficients.length; phase++) {
        const coeffs = coefficients[phase];
        let sum = 0;
        for (let tap = 0; tap < coeffs.length; tap++) {
          const index = i + tap - halfTaps;
          if (index >= 0 && index < length) sum += channel[index] * coeffs[tap];
        }
        const value = Math.abs(sum);
        if (value > peak) peak = value;
      }
    }
  }
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}

/**
 * Gated integrated loudness. Blocks are 400 ms with 75 % overlap, first gated
 * at -70 LUFS and then at -10 LU below the absolute-gated mean.
 */
export function computeLoudness(
  channels: Float32Array[],
  sampleRate: number,
  options: LoudnessOptions = {},
): LoudnessStats {
  const usable = channels.filter((channel) => channel.length > 0);
  if (usable.length === 0 || sampleRate <= 0) {
    return { integratedLufs: -Infinity, truePeakDbtp: -Infinity, rangeDb: 0 };
  }

  const weights = usable.map((_, index) => options.channelWeights?.[index] ?? 1);
  const weighted = usable.map((channel) => kWeight(channel, sampleRate));
  const blockSize = Math.max(1, Math.round(0.4 * sampleRate));
  const step = Math.max(1, Math.round(0.1 * sampleRate));
  const totalLength = Math.max(...weighted.map((channel) => channel.length));

  const blockLoudnesses: number[] = [];
  const blockEnergies: number[] = [];
  for (let start = 0; start + blockSize <= totalLength; start += step) {
    const energy = blockEnergy(weighted, weights, start, blockSize);
    blockEnergies.push(energy);
    blockLoudnesses.push(energyToLufs(energy));
  }

  // Short signals still get one centred block so a 50 ms click can be measured.
  if (blockLoudnesses.length === 0) {
    const size = totalLength;
    const energy = blockEnergy(weighted, weights, 0, size);
    blockEnergies.push(energy);
    blockLoudnesses.push(energyToLufs(energy));
  }

  const absolute = blockLoudnesses
    .map((value, index) => ({ value, energy: blockEnergies[index] }))
    .filter((block) => block.value > LUFS_ABSOLUTE_GATE);

  let integrated = -Infinity;
  if (absolute.length > 0) {
    const meanEnergy = absolute.reduce((sum, block) => sum + block.energy, 0) / absolute.length;
    const relativeThreshold = energyToLufs(meanEnergy) + LUFS_RELATIVE_GATE;
    const gated = absolute.filter((block) => block.value > relativeThreshold);
    const final = gated.length > 0 ? gated : absolute;
    integrated = energyToLufs(final.reduce((sum, block) => sum + block.energy, 0) / final.length);
  }

  const peak = truePeakDbTP(usable, sampleRate);
  const rangeDb =
    Number.isFinite(integrated) && Number.isFinite(peak) ? Math.max(0, Math.min(40, peak - integrated)) : 0;

  return { integratedLufs: integrated, truePeakDbtp: peak, rangeDb };
}

export interface LimitResult {
  channels: Float32Array[];
  truePeakDbtp: number;
  /** Maximum gain reduction applied, in dB (positive number). */
  maxReductionDb: number;
}

/**
 * Look-ahead true-peak limiter. A sliding minimum of the required gain gives
 * instantaneous attack; a one-pole release restores gain smoothly. A final
 * verified trim guarantees the ceiling even between sample peaks.
 */
export function limitTruePeak(
  channels: Float32Array[],
  ceilingDb = -1,
  sampleRate = 48000,
  options: { releaseMs?: number; lookaheadMs?: number } = {},
): LimitResult {
  const usable = channels.filter((channel) => channel.length > 0);
  if (usable.length === 0) return { channels: channels.map(() => new Float32Array(0)), truePeakDbtp: -Infinity, maxReductionDb: 0 };

  const ceiling = Math.pow(10, ceilingDb / 20);
  const length = Math.max(...usable.map((channel) => channel.length));
  const lookahead = Math.max(1, Math.round(((options.lookaheadMs ?? 5) * sampleRate) / 1000));
  const release = Math.max(1, Math.round(((options.releaseMs ?? 80) * sampleRate) / 1000));

  // Oversampled peak magnitude per input sample, shared across channels.
  const envelope = new Float32Array(length);
  const halfTaps = 12;
  const phases = 4;
  const coeffs: Float32Array[] = [];
  for (let phase = 1; phase < phases; phase++) {
    const table = new Float32Array(halfTaps * 2);
    let sum = 0;
    for (let tap = -halfTaps; tap < halfTaps; tap++) {
      const x = tap - phase / phases;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const t = (x + halfTaps) / (2 * halfTaps);
      const window =
        0.35875 - 0.48829 * Math.cos(2 * Math.PI * t) + 0.14128 * Math.cos(4 * Math.PI * t) - 0.01168 * Math.cos(6 * Math.PI * t);
      table[tap + halfTaps] = sinc * window;
      sum += sinc * window;
    }
    for (let i = 0; i < table.length; i++) table[i] /= sum;
    coeffs.push(table);
  }

  for (const channel of usable) {
    for (let i = 0; i < channel.length; i++) {
      const direct = Math.abs(channel[i]);
      if (direct > envelope[i]) envelope[i] = direct;
      for (let phase = 0; phase < coeffs.length; phase++) {
        const table = coeffs[phase];
        let sum = 0;
        for (let tap = 0; tap < table.length; tap++) {
          const index = i + tap - halfTaps;
          if (index >= 0 && index < channel.length) sum += channel[index] * table[tap];
        }
        const value = Math.abs(sum);
        if (value > envelope[i]) envelope[i] = value;
      }
    }
  }

  const required = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    required[i] = envelope[i] > ceiling ? ceiling / envelope[i] : 1;
  }

  // Sliding minimum over the look-ahead window (monotonic deque).
  const windowMin = new Float32Array(length);
  const deque: number[] = [];
  for (let i = 0; i < length; i++) {
    while (deque.length > 0 && required[deque[deque.length - 1]] >= required[i]) deque.pop();
    deque.push(i);
    while (deque[0] < i - lookahead) deque.shift();
    windowMin[i] = required[deque[0]];
  }

  const gain = new Float32Array(length);
  let current = 1;
  const releaseCoefficient = 1 - Math.exp(-1 / release);
  for (let i = 0; i < length; i++) {
    const target = windowMin[i];
    current = target < current ? target : current + (target - current) * releaseCoefficient;
    gain[i] = current;
  }

  const apply = (extra: number): Float32Array[] =>
    usable.map((channel) => {
      const output = new Float32Array(channel.length);
      for (let i = 0; i < channel.length; i++) output[i] = channel[i] * gain[i] * extra;
      return output;
    });

  let limited = apply(1);
  let peak = truePeakDbTP(limited, sampleRate);
  let extra = 1;
  for (let pass = 0; pass < 3 && peak > ceilingDb + 0.01; pass++) {
    extra *= Math.pow(10, (ceilingDb - peak) / 20);
    limited = apply(extra);
    peak = truePeakDbTP(limited, sampleRate);
  }

  let minGain = 1;
  for (let i = 0; i < length; i++) if (gain[i] * extra < minGain) minGain = gain[i] * extra;

  return {
    channels: limited,
    truePeakDbtp: peak,
    maxReductionDb: minGain < 1 ? -20 * Math.log10(minGain) : 0,
  };
}

export interface ExtendedLoudnessStats extends LoudnessStats {
  /** EBU R128 short-term loudness (3 s window), last available window. */
  shortTermLufs: number;
  shortTermMaxLufs: number;
  momentaryMaxLufs: number;
  /** EBU Tech 3342 loudness range in LU (10th–95th percentile, gated). */
  loudnessRangeLu: number;
}

function percentile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return -Infinity;
  if (sorted.length === 1) return sorted[0];
  const position = clamp(fraction, 0, 1) * (sorted.length - 1);
  const low = Math.floor(position);
  const high = Math.min(sorted.length - 1, low + 1);
  const t = position - low;
  return sorted[low] * (1 - t) + sorted[high] * t;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * ITU-R BS.1770-4 integrated loudness plus EBU R128 short-term loudness and
 * EBU Tech 3342 loudness range. The short-term window is 3 s with a 100 ms hop;
 * LRA is the 95th minus 10th percentile of the short-term values after the
 * -70 LUFS absolute gate and the -20 LU relative gate.
 */
export function computeExtendedLoudness(
  channels: Float32Array[],
  sampleRate: number,
  options: LoudnessOptions = {},
): ExtendedLoudnessStats {
  const base = computeLoudness(channels, sampleRate, options);
  const usable = channels.filter((channel) => channel.length > 0);
  if (usable.length === 0 || sampleRate <= 0) {
    return {
      ...base,
      shortTermLufs: -Infinity,
      shortTermMaxLufs: -Infinity,
      momentaryMaxLufs: -Infinity,
      loudnessRangeLu: 0,
    };
  }

  const weights = usable.map((_, index) => options.channelWeights?.[index] ?? 1);
  const weighted = usable.map((channel) => kWeight(channel, sampleRate));
  const length = Math.max(...weighted.map((channel) => channel.length));
  const step = Math.max(1, Math.round(0.1 * sampleRate));

  const windowLoudness = (windowSeconds: number): number[] => {
    const size = Math.max(1, Math.round(windowSeconds * sampleRate));
    const values: number[] = [];
    const push = (energy: number): void => {
      const value = energyToLufs(energy);
      values.push(value > -120 ? value : -Infinity);
    };
    if (length < size) {
      push(blockEnergy(weighted, weights, 0, length));
      return values;
    }
    for (let start = 0; start + size <= length; start += step) {
      push(blockEnergy(weighted, weights, start, size));
    }
    return values;
  };

  const momentary = windowLoudness(0.4);
  const shortTerm = windowLoudness(3);
  const maxOf = (values: number[]): number => values.reduce((max, value) => Math.max(max, value), -Infinity);
  const shortTermMax = maxOf(shortTerm);
  const momentaryMax = maxOf(momentary);
  const shortTermLufs = shortTerm.length > 0 ? shortTerm[shortTerm.length - 1] : -Infinity;

  const absoluteGated = shortTerm.filter((value) => value > LUFS_ABSOLUTE_GATE);
  let loudnessRange = 0;
  if (absoluteGated.length > 0) {
    const meanEnergy =
      absoluteGated.reduce((sum, value) => sum + Math.pow(10, value / 10), 0) / absoluteGated.length;
    const relativeGate = energyToLufs(meanEnergy) - 20;
    const gated = absoluteGated.filter((value) => value > relativeGate).sort((a, b) => a - b);
    if (gated.length > 0) {
      loudnessRange = Math.max(0, percentile(gated, 0.95) - percentile(gated, 0.1));
    }
  }

  return {
    ...base,
    shortTermLufs,
    shortTermMaxLufs: shortTermMax,
    momentaryMaxLufs: momentaryMax,
    loudnessRangeLu: loudnessRange,
  };
}

export function formatLufs(value: number): string {
  return Number.isFinite(value) ? value.toFixed(1) : '−∞';
}

export function formatDb(value: number): string {
  return Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(1)}` : '−∞';
}
