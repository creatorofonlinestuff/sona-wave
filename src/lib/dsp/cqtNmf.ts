/**
 * Constant-Q analysis, KL-divergence NMF source separation, compact spectral
 * mask hints and a phase-vocoder pitch/time engine.
 *
 * The CQT gives log-frequency bins whose resolution matches musical pitch, so
 * three NMF components line up naturally with bass, vocal and percussion.
 * Masks are quantised onto a coarse grid for the < 1.5 KB hint channel and can
 * be upsample-reconstructed or applied to an STFT for overlap-add resynthesis.
 */

import { fft, ifft } from './fft';

export interface CqtOptions {
  binsPerOctave?: number;
  fmin?: number;
  fmax?: number;
  hop?: number;
  maxBins?: number;
  maxWindow?: number;
}

export interface CqtResult {
  bins: number;
  frames: number;
  hop: number;
  sampleRate: number;
  frequencies: Float32Array;
  /** frames x bins, row major */
  magnitudes: Float32Array;
  /** frames x bins, row major (real part) */
  real: Float32Array;
  /** frames x bins, row major (imaginary part) */
  imaginary: Float32Array;
}

function hannWindow(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  return window;
}

/**
 * Direct constant-Q transform. Each band has its own FFT-free complex kernel
 * (windowed exponential) precomputed once, so frames cost O(sum N_k).
 */
export function cqt(samples: Float32Array, sampleRate: number, options: CqtOptions = {}): CqtResult {
  const binsPerOctave = options.binsPerOctave ?? 12;
  const fmin = options.fmin ?? 55;
  const nyquist = sampleRate / 2;
  const fmax = Math.min(options.fmax ?? 4000, nyquist * 0.95);
  const hop = Math.max(32, options.hop ?? 256);
  const maxWindow = options.maxWindow ?? 4096;
  const q = 1 / (Math.pow(2, 1 / binsPerOctave) - 1);
  const totalBins = Math.max(1, Math.floor(binsPerOctave * Math.log2(fmax / fmin)) + 1);
  const bins = Math.min(totalBins, options.maxBins ?? 64);

  const frequencies = new Float32Array(bins);
  const cosines: Float64Array[] = [];
  const sines: Float64Array[] = [];
  const norms: number[] = [];

  for (let bin = 0; bin < bins; bin++) {
    const frequency = fmin * Math.pow(2, bin / binsPerOctave);
    frequencies[bin] = frequency;
    const length = Math.max(16, Math.min(maxWindow, Math.ceil((q * sampleRate) / frequency)));
    const window = hannWindow(length);
    const cos = new Float64Array(length);
    const sin = new Float64Array(length);
    const omega = (-2 * Math.PI * frequency) / sampleRate;
    for (let n = 0; n < length; n++) {
      cos[n] = window[n] * Math.cos(omega * n);
      sin[n] = window[n] * Math.sin(omega * n);
    }
    let sum = 0;
    for (let n = 0; n < length; n++) sum += window[n];
    cosines.push(cos);
    sines.push(sin);
    norms.push(2 / Math.max(1, sum));
  }

  const frames = Math.max(1, Math.ceil(samples.length / hop));
  const magnitudes = new Float32Array(frames * bins);
  const real = new Float32Array(frames * bins);
  const imaginary = new Float32Array(frames * bins);

  for (let frame = 0; frame < frames; frame++) {
    const start = frame * hop;
    for (let bin = 0; bin < bins; bin++) {
      const cos = cosines[bin];
      const sin = sines[bin];
      const length = cos.length;
      const end = Math.min(samples.length, start + length);
      let re = 0;
      let im = 0;
      for (let n = 0; n + start < end; n++) {
        const sample = samples[start + n];
        re += sample * cos[n];
        im += sample * sin[n];
      }
      re *= norms[bin];
      im *= norms[bin];
      real[frame * bins + bin] = re;
      imaginary[frame * bins + bin] = im;
      magnitudes[frame * bins + bin] = Math.hypot(re, im);
    }
  }

  return { bins, frames, hop, sampleRate, frequencies, magnitudes, real, imaginary };
}

export interface NmfOptions {
  iterations?: number;
  seed?: number;
  epsilon?: number;
  /** Optional per-iteration KL trace for telemetry and convergence tests. */
  onIteration?: (iteration: number, divergence: number) => void;
}

export interface NmfResult {
  rows: number;
  cols: number;
  rank: number;
  /** rows x rank */
  W: Float64Array;
  /** rank x cols */
  H: Float64Array;
  iterations: number;
  divergence: number;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function klDivergence(V: Float64Array, WH: Float64Array, epsilon: number): number {
  let divergence = 0;
  for (let i = 0; i < V.length; i++) {
    const model = WH[i] + epsilon;
    if (V[i] > 0) divergence += V[i] * Math.log(V[i] / model);
    divergence += model - V[i];
  }
  return divergence;
}

/**
 * NMF with the generalised KL multiplicative updates:
 *   H <- H * (W^T (V / WH)) / (W^T 1)
 *   W <- W * ((V / WH) H^T) / (1 H^T)
 */
export function nmfKl(
  V: Float32Array | Float64Array,
  rows: number,
  cols: number,
  rank: number,
  options: NmfOptions = {},
): NmfResult {
  const iterations = options.iterations ?? 80;
  const epsilon = options.epsilon ?? 1e-9;
  const random = mulberry32(options.seed ?? 17);
  const source = Float64Array.from(V);
  let mean = 0;
  for (let i = 0; i < source.length; i++) mean += source[i];
  mean /= Math.max(1, source.length);
  const scale = Math.sqrt(Math.max(1e-6, mean));

  const W = new Float64Array(rows * rank);
  const H = new Float64Array(rank * cols);
  for (let i = 0; i < W.length; i++) W[i] = scale * (0.5 + random());
  for (let i = 0; i < H.length; i++) H[i] = scale * (0.5 + random());

  const WH = new Float64Array(rows * cols);
  const ratio = new Float64Array(rows * cols);
  const numeratorH = new Float64Array(rank * cols);
  const denominatorH = new Float64Array(rank * cols);
  const numeratorW = new Float64Array(rows * rank);
  const denominatorW = new Float64Array(rows * rank);

  for (let iteration = 0; iteration < iterations; iteration++) {
    // WH
    WH.fill(0);
    for (let row = 0; row < rows; row++) {
      for (let component = 0; component < rank; component++) {
        const w = W[row * rank + component];
        for (let col = 0; col < cols; col++) {
          WH[row * cols + col] += w * H[component * cols + col];
        }
      }
    }
    for (let i = 0; i < ratio.length; i++) ratio[i] = source[i] / (WH[i] + epsilon);

    // H update
    numeratorH.fill(0);
    denominatorH.fill(0);
    for (let component = 0; component < rank; component++) {
      for (let row = 0; row < rows; row++) {
        const w = W[row * rank + component];
        for (let col = 0; col < cols; col++) numeratorH[component * cols + col] += w * ratio[row * cols + col];
      }
      for (let row = 0; row < rows; row++) {
        const w = W[row * rank + component];
        for (let col = 0; col < cols; col++) denominatorH[component * cols + col] += w;
      }
    }
    for (let i = 0; i < H.length; i++) H[i] *= numeratorH[i] / (denominatorH[i] + epsilon);

    // Recompute the model after the H step: the W update must use the current
    // residual or it is not a valid majorisation-minimisation step and KL can
    // oscillate between two factorisations.
    WH.fill(0);
    for (let row = 0; row < rows; row++) {
      for (let component = 0; component < rank; component++) {
        const w = W[row * rank + component];
        for (let col = 0; col < cols; col++) WH[row * cols + col] += w * H[component * cols + col];
      }
    }
    for (let i = 0; i < ratio.length; i++) ratio[i] = source[i] / (WH[i] + epsilon);

    // W update
    numeratorW.fill(0);
    denominatorW.fill(0);
    for (let row = 0; row < rows; row++) {
      for (let component = 0; component < rank; component++) {
        for (let col = 0; col < cols; col++) {
          const h = H[component * cols + col];
          numeratorW[row * rank + component] += ratio[row * cols + col] * h;
          denominatorW[row * rank + component] += h;
        }
      }
    }
    for (let i = 0; i < W.length; i++) W[i] *= numeratorW[i] / (denominatorW[i] + epsilon);

    // Column normalisation keeps the factors comparable across runs.
    for (let component = 0; component < rank; component++) {
      let sum = 0;
      for (let row = 0; row < rows; row++) sum += W[row * rank + component];
      if (sum <= epsilon) continue;
      for (let row = 0; row < rows; row++) W[row * rank + component] /= sum;
      for (let col = 0; col < cols; col++) H[component * cols + col] *= sum;
    }

    if (options.onIteration) {
      const trace = new Float64Array(rows * cols);
      for (let row = 0; row < rows; row++) {
        for (let component = 0; component < rank; component++) {
          const w = W[row * rank + component];
          for (let col = 0; col < cols; col++) trace[row * cols + col] += w * H[component * cols + col];
        }
      }
      options.onIteration(iteration, klDivergence(source, trace, epsilon));
    }
  }

  WH.fill(0);
  for (let row = 0; row < rows; row++) {
    for (let component = 0; component < rank; component++) {
      const w = W[row * rank + component];
      for (let col = 0; col < cols; col++) WH[row * cols + col] += w * H[component * cols + col];
    }
  }

  return {
    rows,
    cols,
    rank,
    W,
    H,
    iterations,
    divergence: klDivergence(source, WH, epsilon),
  };
}

export type StemLabel = 'vocal' | 'bass' | 'percussion';

export interface ComponentProfile {
  component: number;
  centroidHz: number;
  spreadHz: number;
  flatness: number;
  flux: number;
  energy: number;
  label: StemLabel;
}

/** Map NMF components to vocal/bass/percussion with a unique greedy assignment. */
export function profileComponents(
  nmf: NmfResult,
  frequencies: Float32Array,
): ComponentProfile[] {
  const { rows, cols, rank, W, H } = nmf;
  const profiles: ComponentProfile[] = [];
  for (let component = 0; component < rank; component++) {
    let weight = 0;
    let centroid = 0;
    let logSum = 0;
    let arithmetic = 0;
    let energy = 0;
    for (let row = 0; row < rows; row++) {
      const value = W[row * rank + component];
      weight += value;
      centroid += value * frequencies[Math.min(row, frequencies.length - 1)];
      logSum += Math.log(value + 1e-9);
      arithmetic += value;
    }
    centroid = weight > 0 ? centroid / weight : 0;
    let spread = 0;
    for (let row = 0; row < rows; row++) {
      const value = W[row * rank + component];
      spread += value * (frequencies[Math.min(row, frequencies.length - 1)] - centroid) ** 2;
    }
    spread = weight > 0 ? Math.sqrt(spread / weight) : 0;
    const flatness = arithmetic > 0 ? Math.exp(logSum / Math.max(1, rows)) / (arithmetic / rows + 1e-9) : 0;
    let flux = 0;
    let hMean = 0;
    for (let col = 0; col < cols; col++) {
      const value = H[component * cols + col];
      hMean += value;
      if (col > 0) flux += Math.abs(value - H[component * cols + col - 1]);
    }
    hMean /= Math.max(1, cols);
    flux = hMean > 0 ? flux / Math.max(1, cols - 1) / hMean : 0;
    for (let col = 0; col < cols; col++) energy += H[component * cols + col];
    profiles.push({
      component,
      centroidHz: centroid,
      spreadHz: spread,
      flatness,
      flux,
      energy,
      label: 'vocal',
    });
  }

  // Cost to be each stem; low is better.
  const stems: StemLabel[] = ['vocal', 'bass', 'percussion'];
  const costs = profiles.map((profile) => ({
    vocal:
      Math.abs(Math.log2((profile.centroidHz + 1) / 700)) +
      profile.flux * 0.4 +
      (1 - profile.flatness) * 0.2,
    bass: Math.abs(Math.log2((profile.centroidHz + 1) / 90)) + profile.flux * 0.2,
    percussion: (1 - profile.flux) + (1 - profile.flatness) + Math.max(0, Math.log2((profile.centroidHz + 1) / 1500)),
  }));
  const used = new Set<StemLabel>();
  for (let round = 0; round < Math.min(profiles.length, stems.length); round++) {
    let bestComponent = -1;
    let bestStem: StemLabel = 'vocal';
    let bestCost = Number.POSITIVE_INFINITY;
    for (let component = 0; component < profiles.length; component++) {
      if (profiles[component].component < 0) continue;
      for (const stem of stems) {
        if (used.has(stem)) continue;
        const cost = costs[component][stem];
        if (cost < bestCost) {
          bestCost = cost;
          bestStem = stem;
          bestComponent = component;
        }
      }
    }
    if (bestComponent < 0) break;
    profiles[bestComponent].label = bestStem;
    used.add(bestStem);
    costs[bestComponent].vocal = costs[bestComponent].bass = costs[bestComponent].percussion = Number.POSITIVE_INFINITY;
  }
  return profiles;
}

export interface StemMasks {
  bins: number;
  frames: number;
  vocal: Float32Array;
  bass: Float32Array;
  percussion: Float32Array;
}

export function componentMasks(nmf: NmfResult, profiles: ComponentProfile[]): StemMasks {
  const { rows, cols, rank, W, H } = nmf;
  const masks: StemMasks = {
    bins: rows,
    frames: cols,
    vocal: new Float32Array(rows * cols),
    bass: new Float32Array(rows * cols),
    percussion: new Float32Array(rows * cols),
  };
  const total = new Float32Array(rows * cols);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let sum = 0;
      for (let component = 0; component < rank; component++) {
        sum += W[row * rank + component] * H[component * cols + col];
      }
      total[row * cols + col] = sum + 1e-12;
    }
  }
  for (const profile of profiles) {
    const target = masks[profile.label];
    for (let row = 0; row < rows; row++) {
      const w = W[row * rank + profile.component];
      for (let col = 0; col < cols; col++) {
        target[row * cols + col] += (w * H[profile.component * cols + col]) / total[row * cols + col];
      }
    }
  }
  return masks;
}

const HINT_MAGIC = 0x484d; // "MH"
const HINT_VERSION = 1;

export interface MaskHintOptions {
  quantBits?: number;
  maxBytes?: number;
}

/**
 * Pack three stem masks as nibbles on a downsampled grid.
 * Header: magic u16 | version u8 | bins u8 | frames u8 | factor u8 | bits u8
 */
export function encodeMaskHints(
  masks: StemMasks,
  options: MaskHintOptions = {},
): Uint8Array {
  const quantBits = 4; // nibble packing; decodeMaskHints mirrors this
  const maxBytes = options.maxBytes ?? 1500;
  let factor = 2;
  const levels = (1 << quantBits) - 1;
  const pack = (): { bytes: Uint8Array; hintBins: number; hintFrames: number } => {
    const hintBins = Math.max(1, Math.ceil(masks.bins / factor));
    const hintFrames = Math.max(1, Math.ceil(masks.frames / factor));
    const cells = hintBins * hintFrames;
    const out = new Uint8Array(6 + 3 * Math.ceil((cells * quantBits) / 8));
    const view = new DataView(out.buffer);
    view.setUint16(0, HINT_MAGIC, true);
    out[2] = HINT_VERSION;
    out[3] = Math.min(255, masks.bins);
    out[4] = Math.min(255, masks.frames);
    out[5] = factor;
    const stems: Float32Array[] = [masks.vocal, masks.bass, masks.percussion];
    let bit = 0;
    for (const stem of stems) {
      for (let hb = 0; hb < hintBins; hb++) {
        for (let hf = 0; hf < hintFrames; hf++) {
          let sum = 0;
          let count = 0;
          for (let b = hb * factor; b < Math.min(masks.bins, (hb + 1) * factor); b++) {
            for (let f = hf * factor; f < Math.min(masks.frames, (hf + 1) * factor); f++) {
              sum += stem[b * masks.frames + f];
              count += 1;
            }
          }
          const value = Math.round((sum / Math.max(1, count)) * levels);
          const byte = 6 + (bit >> 3);
          out[byte] |= (value & levels) << (bit & 7);
          if ((bit & 7) + quantBits > 8) out[byte + 1] |= (value & levels) >>> (8 - (bit & 7));
          bit += quantBits;
        }
      }
    }
    return { bytes: out, hintBins, hintFrames };
  };

  let result = pack();
  while (result.bytes.length > maxBytes && factor < 16) {
    factor += 1;
    result = pack();
  }
  return result.bytes;
}

export function decodeMaskHints(bytes: Uint8Array): StemMasks {
  if (bytes.length < 6) return { bins: 0, frames: 0, vocal: new Float32Array(0), bass: new Float32Array(0), percussion: new Float32Array(0) };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, true) !== HINT_MAGIC) {
    return { bins: 0, frames: 0, vocal: new Float32Array(0), bass: new Float32Array(0), percussion: new Float32Array(0) };
  }
  const bins = bytes[3];
  const frames = bytes[4];
  const factor = bytes[5];
  const hintBins = Math.max(1, Math.ceil(bins / factor));
  const hintFrames = Math.max(1, Math.ceil(frames / factor));
  const levels = 15;
  const stems = [new Float32Array(bins * frames), new Float32Array(bins * frames), new Float32Array(bins * frames)];
  let bit = 0;
  for (let s = 0; s < 3; s++) {
    for (let hb = 0; hb < hintBins; hb++) {
      for (let hf = 0; hf < hintFrames; hf++) {
        const byte = 6 + (bit >> 3);
        let value = (bytes[byte] ?? 0) >> (bit & 7);
        if ((bit & 7) + 4 > 8) value |= (bytes[byte + 1] ?? 0) << (8 - (bit & 7));
        value &= levels;
        bit += 4;
        for (let b = hb * factor; b < Math.min(bins, (hb + 1) * factor); b++) {
          for (let f = hf * factor; f < Math.min(frames, (hf + 1) * factor); f++) {
            stems[s][b * frames + f] = value / levels;
          }
        }
      }
    }
  }
  return { bins, frames, vocal: stems[0], bass: stems[1], percussion: stems[2] };
}

export interface StemIsolationResult {
  stems: Record<StemLabel, Float32Array>;
  profiles: ComponentProfile[];
  hints: Uint8Array;
  masks: StemMasks;
  divergence: number;
  sampleRate: number;
}

interface StftResult {
  frames: number;
  bins: number;
  hop: number;
  frameSize: number;
  real: Float64Array[];
  imaginary: Float64Array[];
}

function stft(samples: Float32Array, frameSize: number, hop: number): StftResult {
  const bins = frameSize / 2 + 1;
  // Pad by one frame on each side so every output sample has full window
  // overlap; without this the Hann edges divide by a near-zero norm.
  const pad = frameSize;
  const paddedLength = samples.length + pad * 2;
  const frames = Math.max(0, 1 + Math.floor((paddedLength - frameSize) / hop));
  const window = hannWindow(frameSize);
  const real: Float64Array[] = [];
  const imaginary: Float64Array[] = [];
  for (let frame = 0; frame < frames; frame++) {
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    const start = frame * hop - pad;
    for (let i = 0; i < frameSize; i++) {
      const index = start + i;
      re[i] = (index >= 0 && index < samples.length ? samples[index] : 0) * window[i];
    }
    fft(re, im);
    real.push(re.subarray(0, bins));
    imaginary.push(im.subarray(0, bins));
  }
  return { frames, bins, hop, frameSize, real, imaginary };
}

function istft(stftResult: StftResult, length: number): Float32Array {
  const { frames, hop, frameSize } = stftResult;
  const pad = frameSize;
  const paddedLength = length + pad * 2;
  const output = new Float32Array(paddedLength + frameSize);
  const window = hannWindow(frameSize);
  const norm = new Float32Array(paddedLength + frameSize);
  for (let frame = 0; frame < frames; frame++) {
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    const sourceRe = stftResult.real[frame];
    const sourceIm = stftResult.imaginary[frame];
    re.set(sourceRe);
    im.set(sourceIm);
    // Mirror the conjugate half for a real inverse transform.
    for (let bin = 1; bin < frameSize / 2; bin++) {
      re[frameSize - bin] = sourceRe[bin];
      im[frameSize - bin] = -sourceIm[bin];
    }
    ifft(re, im);
    const start = frame * hop;
    for (let i = 0; i < frameSize; i++) {
      output[start + i] += re[i] * window[i];
      norm[start + i] += window[i] * window[i];
    }
  }
  const result = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const at = i + pad;
    result[i] = norm[at] > 0.1 ? output[at] / norm[at] : 0;
  }
  return result;
}

function nearestBin(frequencies: Float32Array, frequency: number): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < frequencies.length; i++) {
    const distance = Math.abs(frequencies[i] - frequency);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}

/**
 * Real-time-ish stem isolation: CQT -> NMF -> soft masks -> STFT resynthesis.
 * Guards degenerate/quiet input and returns silent stems instead of NaN.
 */
export function isolateStems(
  samples: Float32Array,
  sampleRate: number,
  options: { binsPerOctave?: number; maxBins?: number; rank?: number; iterations?: number; hop?: number } = {},
): StemIsolationResult {
  const analysis = cqt(samples, sampleRate, {
    binsPerOctave: options.binsPerOctave ?? 12,
    hop: options.hop ?? 256,
    maxBins: options.maxBins ?? 36,
    fmax: 4000,
  });
  const rows = analysis.bins;
  const cols = analysis.frames;
  const V = new Float32Array(rows * cols);
  for (let frame = 0; frame < cols; frame++) {
    for (let bin = 0; bin < rows; bin++) {
      V[bin * cols + frame] = analysis.magnitudes[frame * rows + bin];
    }
  }
  const nmf = nmfKl(V, rows, cols, options.rank ?? 3, {
    iterations: options.iterations ?? 60,
    seed: 11,
  });
  const profiles = profileComponents(nmf, analysis.frequencies);
  const masks = componentMasks(nmf, profiles);

  const frameSize = 1024;
  const hop = 256;
  const spectrum = stft(samples, frameSize, hop);
  const labels: StemLabel[] = ['vocal', 'bass', 'percussion'];
  const stemData: Record<StemLabel, Float32Array> = {
    vocal: new Float32Array(samples.length),
    bass: new Float32Array(samples.length),
    percussion: new Float32Array(samples.length),
  };
  const binMap = new Int32Array(spectrum.bins);
  for (let bin = 0; bin < spectrum.bins; bin++) {
    binMap[bin] = nearestBin(analysis.frequencies, (bin * sampleRate) / frameSize);
  }

  for (const label of labels) {
    const filtered: StftResult = {
      ...spectrum,
      real: spectrum.real.map((real, frame) => {
        const cqtFrame = Math.max(0, Math.min(cols - 1, Math.round((frame * hop - frameSize / 2) / analysis.hop)));
        const out = new Float64Array(real.length);
        for (let bin = 0; bin < real.length; bin++) {
          const mask = masks[label][binMap[bin] * cols + cqtFrame] ?? 0;
          out[bin] = real[bin] * mask;
        }
        return out;
      }),
      imaginary: spectrum.imaginary.map((imaginary, frame) => {
        const cqtFrame = Math.max(0, Math.min(cols - 1, Math.round((frame * hop - frameSize / 2) / analysis.hop)));
        const out = new Float64Array(imaginary.length);
        for (let bin = 0; bin < imaginary.length; bin++) {
          const mask = masks[label][binMap[bin] * cols + cqtFrame] ?? 0;
          out[bin] = imaginary[bin] * mask;
        }
        return out;
      }),
    };
    stemData[label] = istft(filtered, samples.length);
  }

  return {
    stems: stemData,
    profiles,
    hints: encodeMaskHints(masks),
    masks,
    divergence: nmf.divergence,
    sampleRate,
  };
}

/** Linear resampling; `toLength` is clamped to at least one sample. */
export function resampleLinear(samples: Float32Array, toLength: number): Float32Array {
  const length = Math.max(1, Math.floor(toLength));
  const out = new Float32Array(length);
  if (samples.length === 0) return out;
  if (samples.length === 1) return out.fill(samples[0]);
  const step = (samples.length - 1) / Math.max(1, length - 1);
  for (let i = 0; i < length; i++) {
    const position = i * step;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = samples[Math.min(samples.length - 1, index)];
    const b = samples[Math.min(samples.length - 1, index + 1)];
    out[i] = a + (b - a) * fraction;
  }
  return out;
}

export interface PhaseVocoderOptions {
  frameSize?: number;
  hop?: number;
}

function wrapPhase(value: number): number {
  return value - 2 * Math.PI * Math.round(value / (2 * Math.PI));
}

/**
 * Phase-vocoder time stretch. `factor > 1` lengthens the signal while keeping
 * its pitch; the phase accumulator propagates instantaneous frequency.
 */
export function phaseVocoderTimeStretch(
  samples: Float32Array,
  factor: number,
  options: PhaseVocoderOptions = {},
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  const stretch = Math.max(0.1, Math.min(10, factor));
  if (Math.abs(stretch - 1) < 1e-4) return samples.slice();
  const frameSize = options.frameSize ?? 1024;
  const hopA = options.hop ?? frameSize / 4;
  const hopS = Math.max(1, Math.round(hopA * stretch));
  const bins = frameSize / 2 + 1;
  const frames = Math.max(1, 1 + Math.floor((samples.length - frameSize) / hopA));
  const outFrames = frames;
  const outLength = (outFrames - 1) * hopS + frameSize;
  const output = new Float32Array(outLength);
  const norm = new Float32Array(outLength);
  const window = hannWindow(frameSize);
  const previousPhase = new Float64Array(bins);
  const synthesisPhase = new Float64Array(bins);
  const expected = new Float64Array(bins);
  for (let bin = 0; bin < bins; bin++) expected[bin] = (2 * Math.PI * bin * hopA) / frameSize;

  for (let frame = 0; frame < frames; frame++) {
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    const start = frame * hopA;
    for (let i = 0; i < frameSize; i++) {
      const index = start + i;
      re[i] = (index < samples.length ? samples[index] : 0) * window[i];
    }
    fft(re, im);
    const outRe = new Float64Array(frameSize);
    const outIm = new Float64Array(frameSize);
    for (let bin = 0; bin < bins; bin++) {
      const magnitude = Math.hypot(re[bin], im[bin]);
      const phase = Math.atan2(im[bin], re[bin]);
      const delta = wrapPhase(phase - previousPhase[bin] - expected[bin]);
      previousPhase[bin] = phase;
      const instantaneous = expected[bin] + delta;
      synthesisPhase[bin] += instantaneous * (hopS / hopA);
      outRe[bin] = magnitude * Math.cos(synthesisPhase[bin]);
      outIm[bin] = magnitude * Math.sin(synthesisPhase[bin]);
      if (bin > 0 && bin < frameSize / 2) {
        outRe[frameSize - bin] = outRe[bin];
        outIm[frameSize - bin] = -outIm[bin];
      }
    }
    ifft(outRe, outIm);
    const outStart = frame * hopS;
    for (let i = 0; i < frameSize; i++) {
      output[outStart + i] += outRe[i] * window[i];
      norm[outStart + i] += window[i] * window[i];
    }
  }
  for (let i = 0; i < outLength; i++) {
    if (norm[i] > 1e-6) output[i] /= norm[i];
  }
  return output;
}

/** Pitch shift in semitones: stretch by r, then resample by r. */
export function phaseVocoderPitchShift(
  samples: Float32Array,
  semitones: number,
  options: PhaseVocoderOptions = {},
): Float32Array {
  const ratio = Math.pow(2, semitones / 12);
  if (Math.abs(ratio - 1) < 1e-4) return samples.slice();
  const stretched = phaseVocoderTimeStretch(samples, ratio, options);
  return resampleLinear(stretched, Math.round(samples.length));
}

export interface PhaseVocoderHandle {
  input: AudioNode;
  output: AudioNode;
  setPitch(semitones: number): void;
  setRate(rate: number): void;
  dispose(): void;
}

/**
 * Web Audio phase-vocoder node. Uses a ScriptProcessor (universally available)
 * and the same tested STFT engine as the offline path; returns null when the
 * runtime has no AudioContext.
 */
export function createPhaseVocoderNode(
  context: AudioContext | null,
  options: { blockSize?: number } = {},
): PhaseVocoderHandle | null {
  if (!context || typeof context.createScriptProcessor !== 'function') return null;
  const blockSize = options.blockSize ?? 4096;
  const node = context.createScriptProcessor(blockSize, 2, 2);
  const input = context.createGain();
  const output = context.createGain();
  input.connect(node);
  node.connect(output);
  let pitch = 0;
  let rate = 1;
  let previousTail: [Float32Array, Float32Array] = [new Float32Array(blockSize / 4), new Float32Array(blockSize / 4)];

  node.onaudioprocess = (event) => {
    const channels = Math.min(2, event.inputBuffer.numberOfChannels);
    for (let channel = 0; channel < channels; channel++) {
      const data = event.inputBuffer.getChannelData(channel);
      const shifted = phaseVocoderPitchShift(new Float32Array(data), pitch);
      const sped = rate === 1 ? shifted : resampleLinear(shifted, Math.round(shifted.length / rate));
      const tail = previousTail[channel];
      const out = event.outputBuffer.getChannelData(channel);
      const crossfade = Math.min(tail.length, out.length);
      for (let i = 0; i < out.length; i++) {
        const value = i < sped.length ? sped[i] : 0;
        if (i < crossfade) {
          const mix = i / crossfade;
          out[i] = tail[i] * (1 - mix) + value * mix;
        } else {
          out[i] = value;
        }
      }
      previousTail[channel] = sped.slice(Math.max(0, sped.length - crossfade));
    }
  };

  return {
    input,
    output,
    setPitch(semitones: number) {
      pitch = semitones;
    },
    setRate(value: number) {
      rate = Math.max(0.25, Math.min(4, value));
    },
    dispose() {
      node.onaudioprocess = null;
      input.disconnect();
      node.disconnect();
      output.disconnect();
    },
  };
}
