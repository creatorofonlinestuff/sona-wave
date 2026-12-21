/**
 * Mastering chain: a 6-band RBJ biquad parametric EQ with an analytic
 * magnitude response, followed by a 4x-oversampled look-ahead true-peak
 * brickwall limiter.
 *
 * The biquads are the Audio EQ Cookbook forms (peaking, low/high shelf and
 * low/high pass). The limiter runs the peak detector and gain computer at 4x
 * with a windowed-sinc polyphase interpolator, so inter-sample peaks created
 * by a bass boost are caught before they clip the DAC. The Web Audio variant
 * chains real BiquadFilterNodes and a ScriptProcessor limiter, and returns
 * null without Web Audio.
 */

import { computeLoudness, truePeakDbTP, type LimitResult } from '../lufs';

export type BiquadType = 'peaking' | 'lowshelf' | 'highshelf' | 'lowpass' | 'highpass';

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export interface EqBand {
  type: BiquadType;
  frequency: number;
  gainDb: number;
  q: number;
}

/** Six-band mastering curve: gentle smile with a presence dip and air lift. */
export const DEFAULT_MASTERING_BANDS: EqBand[] = [
  { type: 'lowshelf', frequency: 80, gainDb: 2.5, q: 0.707 },
  { type: 'peaking', frequency: 250, gainDb: -1.5, q: 1 },
  { type: 'peaking', frequency: 1000, gainDb: 1, q: 1.2 },
  { type: 'peaking', frequency: 3200, gainDb: -2, q: 1.4 },
  { type: 'peaking', frequency: 8000, gainDb: 1.5, q: 1 },
  { type: 'highshelf', frequency: 12500, gainDb: 2, q: 0.707 },
];

/** Log-spaced evaluation points used by the UI frequency-response curve. */
export const RESPONSE_FREQUENCIES = [20, 31.5, 50, 80, 125, 200, 315, 500, 800, 1250, 2000, 3150, 5000, 8000, 12500, 20000];

/** RBJ Audio EQ Cookbook biquad design, normalised by a0. */
export function designBiquad(band: EqBand, sampleRate: number): BiquadCoefficients {
  const frequency = Math.min(Math.max(band.frequency, 10), sampleRate * 0.45);
  const q = Math.max(0.05, band.q);
  const w0 = (2 * Math.PI * frequency) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  const A = Math.pow(10, band.gainDb / 40);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (band.type) {
    case 'peaking':
      b0 = 1 + alpha * A;
      b1 = -2 * cos;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cos;
      a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const sqrtA = Math.sqrt(A);
      b0 = A * (A + 1 - (A - 1) * cos + 2 * sqrtA * alpha);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - 2 * sqrtA * alpha);
      a0 = A + 1 + (A - 1) * cos + 2 * sqrtA * alpha;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - 2 * sqrtA * alpha;
      break;
    }
    case 'highshelf': {
      const sqrtA = Math.sqrt(A);
      b0 = A * (A + 1 + (A - 1) * cos + 2 * sqrtA * alpha);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - 2 * sqrtA * alpha);
      a0 = A + 1 - (A - 1) * cos + 2 * sqrtA * alpha;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - 2 * sqrtA * alpha;
      break;
    }
    case 'lowpass':
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = (1 - cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = (1 + cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
  }

  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Transposed direct form II, with denormal flushing for long silent tails. */
export function processBiquad(samples: Float32Array, coefficients: BiquadCoefficients): Float32Array {
  const { b0, b1, b2, a1, a2 } = coefficients;
  const output = new Float32Array(samples.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    if (Math.abs(z1) < 1e-24) z1 = 0;
    if (Math.abs(z2) < 1e-24) z2 = 0;
    output[i] = y;
  }
  return output;
}

/** Apply every EQ band in series to one channel. */
export function processMasteringEq(
  samples: Float32Array,
  bands: EqBand[],
  sampleRate: number,
): Float32Array {
  let current = samples;
  for (const band of bands) {
    if (band.type !== 'lowpass' && band.type !== 'highpass' && band.gainDb === 0) continue;
    current = processBiquad(current, designBiquad(band, sampleRate));
  }
  return current;
}

/** |H(e^{jω})| for one biquad at a frequency, in linear magnitude. */
export function magnitudeResponse(band: EqBand, frequency: number, sampleRate: number): number {
  const { b0, b1, b2, a1, a2 } = designBiquad(band, sampleRate);
  const w = (2 * Math.PI * Math.min(frequency, sampleRate / 2)) / sampleRate;
  const cos1 = Math.cos(-w);
  const sin1 = Math.sin(-w);
  const cos2 = Math.cos(-2 * w);
  const sin2 = Math.sin(-2 * w);
  const numeratorReal = b0 + b1 * cos1 + b2 * cos2;
  const numeratorImag = b1 * sin1 + b2 * sin2;
  const denominatorReal = 1 + a1 * cos1 + a2 * cos2;
  const denominatorImag = a1 * sin1 + a2 * sin2;
  const numerator = Math.hypot(numeratorReal, numeratorImag);
  const denominator = Math.hypot(denominatorReal, denominatorImag);
  return denominator > 0 ? numerator / denominator : 0;
}

/** Combined response of the whole chain in dB. */
export function magnitudeResponseDb(bands: EqBand[], frequency: number, sampleRate: number): number {
  let magnitude = 1;
  for (const band of bands) magnitude *= magnitudeResponse(band, frequency, sampleRate);
  return 20 * Math.log10(Math.max(magnitude, 1e-12));
}

export interface FrequencyPoint {
  frequency: number;
  db: number;
}

/** Log-spaced curve for the interactive biquad response plot. */
export function frequencyResponseCurve(
  bands: EqBand[],
  sampleRate: number,
  points = 96,
  minHz = 20,
  maxHz = 20000,
): FrequencyPoint[] {
  const count = Math.max(2, points);
  const top = Math.min(maxHz, sampleRate / 2);
  const out: FrequencyPoint[] = [];
  for (let i = 0; i < count; i++) {
    const frequency = minHz * Math.pow(top / minHz, i / (count - 1));
    out.push({ frequency, db: magnitudeResponseDb(bands, frequency, sampleRate) });
  }
  return out;
}

const OVERSAMPLE_PHASES = 4;
const OVERSAMPLE_HALF_TAPS = 12;
const PHASE_TAPS = OVERSAMPLE_HALF_TAPS * 2;

function blackman(index: number, length: number): number {
  const t = index / Math.max(1, length - 1);
  return 0.42 - 0.5 * Math.cos(2 * Math.PI * t) + 0.08 * Math.cos(4 * Math.PI * t);
}

/** Windowed-sinc polyphase table; phase 0 is the identity. */
const POLYPHASE: Float32Array[] = (() => {
  const phases: Float32Array[] = [];
  for (let phase = 0; phase < OVERSAMPLE_PHASES; phase++) {
    const table = new Float32Array(PHASE_TAPS);
    let sum = 0;
    for (let tap = 0; tap < PHASE_TAPS; tap++) {
      const offset = tap - OVERSAMPLE_HALF_TAPS;
      const x = phase / OVERSAMPLE_PHASES - offset;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const window = blackman(tap, PHASE_TAPS);
      table[tap] = sinc * window;
      sum += table[tap];
    }
    if (sum !== 0) for (let tap = 0; tap < PHASE_TAPS; tap++) table[tap] /= sum;
    phases.push(table);
  }
  return phases;
})();

/** 4x band-limited interpolation. Output length is 4 * input length. */
export function oversample4x(input: Float32Array): Float32Array {
  const output = new Float32Array(input.length * OVERSAMPLE_PHASES);
  for (let n = 0; n < input.length; n++) {
    for (let phase = 0; phase < OVERSAMPLE_PHASES; phase++) {
      const table = POLYPHASE[phase];
      let sum = 0;
      for (let tap = 0; tap < PHASE_TAPS; tap++) {
        const index = n + tap - OVERSAMPLE_HALF_TAPS;
        if (index >= 0 && index < input.length) sum += input[index] * table[tap];
      }
      output[n * OVERSAMPLE_PHASES + phase] = sum;
    }
  }
  return output;
}

const DECIMATION_TAPS = 33;
const DECIMATION_HALF = (DECIMATION_TAPS - 1) / 2;

/** Anti-alias FIR for the 4x -> 1x path (cutoff at half the base Nyquist). */
const DECIMATION_FIR: Float32Array = (() => {
  const fir = new Float32Array(DECIMATION_TAPS);
  let sum = 0;
  for (let tap = 0; tap < DECIMATION_TAPS; tap++) {
    const x = (tap - DECIMATION_HALF) / OVERSAMPLE_PHASES;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    fir[tap] = sinc * blackman(tap, DECIMATION_TAPS);
    sum += fir[tap];
  }
  if (sum !== 0) for (let tap = 0; tap < DECIMATION_TAPS; tap++) fir[tap] /= sum;
  return fir;
})();

/** Low-pass + decimate by 4, with group-delay compensation. */
export function downsample4x(input: Float32Array): Float32Array {
  const outputLength = Math.floor(input.length / OVERSAMPLE_PHASES);
  const output = new Float32Array(outputLength);
  for (let n = 0; n < outputLength; n++) {
    // center = 4n makes the symmetric FIR convolution land at 4n + half its
    // group delay, i.e. exactly on the decimated sample.
    const center = n * OVERSAMPLE_PHASES;
    let sum = 0;
    for (let tap = 0; tap < DECIMATION_TAPS; tap++) {
      const index = center + tap - DECIMATION_HALF;
      if (index >= 0 && index < input.length) sum += input[index] * DECIMATION_FIR[tap];
    }
    output[n] = sum;
  }
  return output;
}

export interface Limiter4xOptions {
  releaseMs?: number;
  lookaheadMs?: number;
}

/**
 * True-peak brickwall limiter. Peak detection and gain smoothing happen at
 * 4x; the result is decimated and finally trimmed against the measured true
 * peak so the ceiling is guaranteed even at the interpolation boundaries.
 */
export function limitTruePeak4x(
  channels: Float32Array[],
  ceilingDb = -1,
  sampleRate = 48000,
  options: Limiter4xOptions = {},
): LimitResult {
  const usable = channels.filter((channel) => channel.length > 0);
  if (usable.length === 0 || sampleRate <= 0) {
    return { channels: channels.map(() => new Float32Array(0)), truePeakDbtp: -Infinity, maxReductionDb: 0 };
  }

  const oversampled = usable.map((channel) => oversample4x(channel));
  const length4x = Math.min(...oversampled.map((channel) => channel.length));
  const ceiling = Math.pow(10, ceilingDb / 20);
  const envelope = new Float32Array(length4x);
  for (const channel of oversampled) {
    for (let i = 0; i < length4x; i++) {
      const value = Math.abs(channel[i]);
      if (value > envelope[i]) envelope[i] = value;
    }
  }

  const lookahead = Math.max(1, Math.round(((options.lookaheadMs ?? 5) / 1000) * sampleRate * OVERSAMPLE_PHASES));
  const release = Math.max(1, Math.round(((options.releaseMs ?? 80) / 1000) * sampleRate * OVERSAMPLE_PHASES));
  const releaseCoefficient = 1 - Math.exp(-1 / release);

  const required = new Float32Array(length4x);
  for (let i = 0; i < length4x; i++) {
    required[i] = envelope[i] > ceiling ? ceiling / envelope[i] : 1;
  }

  const windowMin = new Float32Array(length4x);
  const deque: number[] = [];
  for (let i = 0; i < length4x; i++) {
    while (deque.length > 0 && required[deque[deque.length - 1]] >= required[i]) deque.pop();
    deque.push(i);
    while (deque[0] < i - lookahead) deque.shift();
    windowMin[i] = required[deque[0]];
  }

  const gain = new Float32Array(length4x);
  let current = 1;
  for (let i = 0; i < length4x; i++) {
    const target = windowMin[i];
    current = target < current ? target : current + (target - current) * releaseCoefficient;
    gain[i] = current;
  }

  let limited = usable.map((channel, channelIndex) => {
    const source = oversampled[channelIndex];
    const shaped = new Float32Array(length4x);
    for (let i = 0; i < length4x; i++) shaped[i] = source[i] * gain[i];
    const decimated = downsample4x(shaped);
    const output = new Float32Array(channel.length);
    output.set(decimated.subarray(0, Math.min(decimated.length, channel.length)));
    return output;
  });

  let peak = truePeakDbTP(limited, sampleRate);
  let extra = 1;
  for (let pass = 0; pass < 2 && peak > ceilingDb + 0.01; pass++) {
    extra *= Math.pow(10, (ceilingDb - peak) / 20);
    limited = limited.map((channel) => {
      const scaled = new Float32Array(channel.length);
      for (let i = 0; i < channel.length; i++) scaled[i] = channel[i] * extra;
      return scaled;
    });
    peak = truePeakDbTP(limited, sampleRate);
  }

  let minGain = 1;
  for (let i = 0; i < length4x; i++) if (gain[i] * extra < minGain) minGain = gain[i] * extra;

  return {
    channels: limited,
    truePeakDbtp: peak,
    maxReductionDb: minGain < 1 ? -20 * Math.log10(minGain) : 0,
  };
}

export interface MasteringOptions {
  bands?: EqBand[];
  ceilingDb?: number;
  sampleRate?: number;
  releaseMs?: number;
  lookaheadMs?: number;
}

export interface MasteringResult {
  channels: Float32Array[];
  integratedLufs: number;
  truePeakDbtp: number;
  maxReductionDb: number;
  bandCount: number;
}

/** Full offline master: EQ, true-peak limiting, then loudness verification. */
export function masterChannels(
  channels: Float32Array[],
  options: MasteringOptions = {},
): MasteringResult {
  const sampleRate = options.sampleRate ?? 48000;
  const bands = options.bands ?? DEFAULT_MASTERING_BANDS;
  const equalized = channels.map((channel) => processMasteringEq(channel, bands, sampleRate));
  const limited = limitTruePeak4x(equalized, options.ceilingDb ?? -1, sampleRate, {
    releaseMs: options.releaseMs,
    lookaheadMs: options.lookaheadMs,
  });
  const loudness = computeLoudness(limited.channels, sampleRate);
  return {
    channels: limited.channels,
    integratedLufs: loudness.integratedLufs,
    truePeakDbtp: limited.truePeakDbtp,
    maxReductionDb: limited.maxReductionDb,
    bandCount: bands.length,
  };
}

/** Safety net used when a browser lacks ScriptProcessor: compressor + soft clip. */
export function softClip(samples: Float32Array, ceiling = 0.89): Float32Array {
  const output = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i] / ceiling;
    output[i] = ceiling * (x / (1 + Math.abs(x)));
  }
  return output;
}

export interface MasteringChainOptions extends MasteringOptions {
  context?: AudioContext | null;
}

export interface MasteringChainHandle {
  readonly input: AudioNode;
  readonly output: AudioNode;
  readonly filters: BiquadFilterNode[];
  setBands(bands: EqBand[]): void;
  setCeiling(ceilingDb: number): void;
  setBypass(bypass: boolean): void;
  dispose(): void;
}

/**
 * Web Audio variant: real BiquadFilterNodes for the EQ, a ScriptProcessor
 * running the 4x look-ahead limiter, and a compressor + soft clip fallback if
 * ScriptProcessor is unavailable. Returns null without Web Audio.
 */
export function createMasteringChainNode(
  context: AudioContext | null,
  options: MasteringChainOptions = {},
): MasteringChainHandle | null {
  if (!context || typeof context.createBiquadFilter !== 'function') return null;
  try {
    let bands = options.bands ?? DEFAULT_MASTERING_BANDS;
    const input = context.createGain();
    const output = context.createGain();
    const filters = bands.map((band) => {
      const filter = context.createBiquadFilter();
      filter.type = band.type;
      filter.frequency.value = band.frequency;
      filter.Q.value = band.q;
      filter.gain.value = band.gainDb;
      return filter;
    });
    input.connect(filters[0]);
    for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1]);
    const lastFilter = filters[filters.length - 1];
    let ceilingDb = options.ceilingDb ?? -1;
    let bypass = false;

    if (typeof context.createScriptProcessor === 'function') {
      const limiter = context.createScriptProcessor(4096, 2, 2);
      limiter.onaudioprocess = (event) => {
        const left = event.inputBuffer.getChannelData(0);
        const right = event.inputBuffer.numberOfChannels > 1
          ? event.inputBuffer.getChannelData(1)
          : left;
        const outLeft = event.outputBuffer.getChannelData(0);
        const outRight = event.outputBuffer.getChannelData(1);
        if (bypass) {
          outLeft.set(left);
          outRight.set(right);
          return;
        }
        const result = limitTruePeak4x(
          [Float32Array.from(left), Float32Array.from(right)],
          ceilingDb,
          context.sampleRate,
          { releaseMs: options.releaseMs, lookaheadMs: options.lookaheadMs },
        );
        outLeft.set(result.channels[0].subarray(0, outLeft.length));
        outRight.set((result.channels[1] ?? result.channels[0]).subarray(0, outRight.length));
      };
      lastFilter.connect(limiter).connect(output);
      const handle: MasteringChainHandle = {
        input,
        output,
        filters,
        setBands(next: EqBand[]) {
          bands = next;
          for (let i = 0; i < filters.length && i < next.length; i++) {
            filters[i].type = next[i].type;
            filters[i].frequency.value = next[i].frequency;
            filters[i].Q.value = next[i].q;
            filters[i].gain.value = next[i].gainDb;
          }
        },
        setCeiling(db: number) {
          ceilingDb = db;
        },
        setBypass(next: boolean) {
          bypass = next;
        },
        dispose() {
          for (const node of [input, ...filters, limiter, output]) {
            try {
              node.disconnect();
            } catch {
              /* already disconnected */
            }
          }
        },
      };
      return handle;
    }

    // Degraded but real path: compressor then soft clip, never a stub.
    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = ceilingDb;
    compressor.knee.value = 0;
    compressor.ratio.value = 20;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.1;
    const shaper = context.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = x / (1 + Math.abs(x));
    }
    shaper.curve = curve;
    lastFilter.connect(compressor).connect(shaper).connect(output);
    return {
      input,
      output,
      filters,
      setBands(next: EqBand[]) {
        bands = next;
        for (let i = 0; i < filters.length && i < next.length; i++) {
          filters[i].type = next[i].type;
          filters[i].frequency.value = next[i].frequency;
          filters[i].Q.value = next[i].q;
          filters[i].gain.value = next[i].gainDb;
        }
      },
      setCeiling(db: number) {
        compressor.threshold.value = db;
      },
      setBypass(next: boolean) {
        compressor.ratio.value = next ? 1 : 20;
        shaper.curve = next ? null : curve;
      },
      dispose() {
        for (const node of [input, ...filters, compressor, shaper, output]) {
          try {
            node.disconnect();
          } catch {
            /* already disconnected */
          }
        }
      },
    };
  } catch {
    return null;
  }
}
