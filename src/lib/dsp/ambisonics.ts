/**
 * Third-order ambisonics and partitioned-FFT binaural HRTF decoding.
 *
 * Coordinate convention (matches `spatialStage`): x = right, y = front,
 * z = up. Azimuth is measured from front toward the right, elevation upward.
 *
 * - Real spherical harmonics use the AmbiX convention: ACN channel order and
 *   SN3D normalisation (Y_00 = 1, first order are the direction cosines).
 * - Encoding a mono source is B_lm(t) = s(t) · Y_l^m(θ, φ).
 * - A synthetic spherical-head HRTF supplies ITD (Woodworth), a
 *   frequency-dependent ILD/head-shadow low-pass and a pinna reflection.
 * - HRIR convolution uses uniform partitioned overlap-save (UPOLS): the input
 *   block is transformed once and multiplied against every filter partition in
 *   the frequency domain, with overlap-add reconstruction.
 *
 * The decoder projects the ambisonic field onto a Fibonacci speaker set with
 * max-rE weights, combines each speaker HRIR into one filter per ambisonic
 * channel and ear, and runs both ears through a shared-FFT convolution bank.
 */

import { fft, ifft } from './fft';
import { ildDb, woodworthItd } from './spatialStage';
import { clamp } from '../random';

export const AMBISONIC_ORDER = 3;
export const AMBISONIC_CHANNELS = (AMBISONIC_ORDER + 1) ** 2;

export interface SphereDirection {
  azimuth: number;
  elevation: number;
}

/**
 * Real spherical harmonics in ACN order, SN3D normalised, up to `order`.
 * Index = l² + l + m.
 */
export function sphericalHarmonics(
  azimuth: number,
  elevation: number,
  order = AMBISONIC_ORDER,
): Float64Array {
  const safeOrder = clamp(Math.round(order), 0, 3);
  const out = new Float64Array((safeOrder + 1) ** 2);
  const cosElevation = Math.cos(elevation);
  const x = Math.sin(azimuth) * cosElevation;
  const y = Math.cos(azimuth) * cosElevation;
  const z = Math.sin(elevation);

  out[0] = 1;
  if (safeOrder >= 1) {
    out[1] = y;
    out[2] = z;
    out[3] = x;
  }
  if (safeOrder >= 2) {
    out[4] = Math.sqrt(3) * x * y;
    out[5] = Math.sqrt(3) * y * z;
    out[6] = (3 * z * z - 1) / 2;
    out[7] = Math.sqrt(3) * x * z;
    out[8] = (Math.sqrt(3) / 2) * (x * x - y * y);
  }
  if (safeOrder >= 3) {
    out[9] = Math.sqrt(5 / 8) * y * (3 * x * x - y * y);
    out[10] = Math.sqrt(15) * x * y * z;
    out[11] = Math.sqrt(3 / 8) * y * (5 * z * z - 1);
    out[12] = (5 * z * z * z - 3 * z) / 2;
    out[13] = Math.sqrt(3 / 8) * x * (5 * z * z - 1);
    out[14] = (Math.sqrt(15) / 2) * z * (x * x - y * y);
    out[15] = Math.sqrt(5 / 8) * x * (x * x - 3 * y * y);
  }
  return out;
}

/** B_lm(t) = s(t) · Y_l^m(θ, φ): one plane-wave encoded into ACN channels. */
export function encodeAmbisonic(
  samples: Float32Array,
  azimuth: number,
  elevation: number,
  order = AMBISONIC_ORDER,
): Float32Array[] {
  const harmonics = sphericalHarmonics(azimuth, elevation, order);
  return Array.from({ length: harmonics.length }, (_, channel) => {
    const out = new Float32Array(samples.length);
    const weight = harmonics[channel];
    for (let i = 0; i < samples.length; i++) out[i] = samples[i] * weight;
    return out;
  });
}

/** Evenly distributed directions on the sphere (golden-angle spiral). */
export function fibonacciSphere(count: number): SphereDirection[] {
  const n = Math.max(1, Math.round(count));
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const out: SphereDirection[] = [];
  for (let i = 0; i < n; i++) {
    const z = 1 - (2 * i + 1) / n;
    const radius = Math.sqrt(Math.max(0, 1 - z * z));
    const theta = goldenAngle * i;
    const x = Math.cos(theta) * radius;
    const y = Math.sin(theta) * radius;
    out.push({ azimuth: Math.atan2(x, y), elevation: Math.asin(clamp(z, -1, 1)) });
  }
  return out;
}

/**
 * max-rE shelf weights g_l = P_l(r_E) with r_E = cos(137.9° / (order + 1)).
 * They trade localisation sharpness against side-lobe energy.
 */
export function maxReWeights(order: number): Float64Array {
  const safeOrder = clamp(Math.round(order), 0, 3);
  const r = Math.cos((137.9 * Math.PI) / 180 / (safeOrder + 1));
  const weights = new Float64Array(safeOrder + 1);
  weights[0] = 1;
  if (safeOrder === 0) return weights;
  weights[1] = r;
  let previousPrevious = 1;
  let previous = r;
  for (let degree = 2; degree <= safeOrder; degree++) {
    const current = ((2 * degree - 1) * r * previous - (degree - 1) * previousPrevious) / degree;
    weights[degree] = current;
    previousPrevious = previous;
    previous = current;
  }
  return weights;
}

export interface IntensityEstimate {
  azimuth: number;
  elevation: number;
  /** 1 for a plane wave, 0 for a fully diffuse field. */
  directivity: number;
  energy: number;
}

/** First-order acoustic intensity vector, normalised so a plane wave is 1. */
export function ambisonicIntensity(channels: Float32Array[]): IntensityEstimate {
  if (channels.length < 4 || channels[0].length === 0) {
    return { azimuth: 0, elevation: 0, directivity: 0, energy: 0 };
  }
  const length = channels[0].length;
  const w = channels[0];
  const y = channels[1];
  const z = channels[2];
  const x = channels[3];
  let energy = 0;
  let ix = 0;
  let iy = 0;
  let iz = 0;
  for (let i = 0; i < length; i++) {
    energy += (w[i] * w[i] + x[i] * x[i] + y[i] * y[i] + z[i] * z[i]) / length;
    ix += (w[i] * x[i]) / length;
    iy += (w[i] * y[i]) / length;
    iz += (w[i] * z[i]) / length;
  }
  const magnitude = Math.hypot(ix, iy, iz);
  return {
    azimuth: Math.atan2(ix, iy),
    elevation: Math.atan2(iz, Math.hypot(ix, iy)),
    directivity: energy > 0 ? clamp((2 * magnitude) / energy, 0, 1) : 0,
    energy,
  };
}

function onePoleLowpass(samples: Float32Array, cutoffHz: number, sampleRate: number): Float32Array {
  const safeCutoff = clamp(cutoffHz, 20, sampleRate * 0.45);
  const alpha = Math.exp((-2 * Math.PI * safeCutoff) / sampleRate);
  const out = new Float32Array(samples.length);
  let state = 0;
  for (let i = 0; i < samples.length; i++) {
    state = (1 - alpha) * samples[i] + alpha * state;
    out[i] = state;
  }
  return out;
}

export interface StereoHrir {
  left: Float32Array;
  right: Float32Array;
}

/**
 * Synthetic spherical-head HRTF: Woodworth ITD, ILD plus a far-ear shadow
 * low-pass, and an elevation-dependent pinna reflection. Both ears share one
 * normalisation so the interaural level difference is preserved.
 */
export function synthesizeHrtf(
  azimuth: number,
  elevation: number,
  sampleRate: number,
  length = 128,
): StereoHrir {
  const taps = Math.max(8, Math.round(length));
  const left = new Float32Array(taps);
  const right = new Float32Array(taps);
  const itd = woodworthItd(azimuth);
  const level = ildDb(azimuth, 1500);
  const leftGain = Math.pow(10, -level / 40);
  const rightGain = Math.pow(10, level / 40);
  const leftDelay = Math.max(0, itd) * sampleRate;
  const rightDelay = Math.max(0, -itd) * sampleRate;
  const pinnaDelay = (0.00022 + 0.00012 * (1 - Math.sin(elevation))) * sampleRate;
  const pinnaGain = 0.16 + 0.1 * clamp(elevation / (Math.PI / 2), -1, 1);

  const add = (target: Float32Array, delay: number, gain: number): void => {
    const whole = Math.floor(delay);
    const fraction = delay - whole;
    if (whole < taps) target[whole] += gain * (1 - fraction);
    if (whole + 1 < taps) target[whole + 1] += gain * fraction;
    const reflected = delay + pinnaDelay;
    const reflectedWhole = Math.floor(reflected);
    const reflectedFraction = reflected - reflectedWhole;
    if (reflectedWhole < taps) target[reflectedWhole] += pinnaGain * gain * (1 - reflectedFraction);
    if (reflectedWhole + 1 < taps) target[reflectedWhole + 1] += pinnaGain * gain * reflectedFraction;
  };
  add(left, leftDelay, leftGain);
  add(right, rightDelay, rightGain);

  const leftCutoff = 1800 + 4200 * clamp((azimuth + Math.PI / 2) / Math.PI, 0, 1);
  const rightCutoff = 1800 + 4200 * clamp((Math.PI / 2 - azimuth) / Math.PI, 0, 1);
  const leftShadowed = onePoleLowpass(left, leftCutoff, sampleRate);
  const rightShadowed = onePoleLowpass(right, rightCutoff, sampleRate);

  let leftEnergy = 0;
  let rightEnergy = 0;
  for (let i = 0; i < taps; i++) {
    leftEnergy += leftShadowed[i] * leftShadowed[i];
    rightEnergy += rightShadowed[i] * rightShadowed[i];
  }
  const scale = 1 / Math.sqrt(Math.max(leftEnergy, rightEnergy, 1e-12));
  for (let i = 0; i < taps; i++) {
    left[i] = leftShadowed[i] * scale;
    right[i] = rightShadowed[i] * scale;
  }
  return { left, right };
}

/**
 * Uniform partitioned overlap-save convolution. State persists across calls,
 * so streaming blocks produce exactly the same result as one long buffer.
 */
export class PartitionedConvolver {
  private readonly blockSize: number;
  private readonly fftSize: number;
  private readonly partitions: number;
  private readonly filterRe: Float64Array[];
  private readonly filterIm: Float64Array[];
  private readonly historyRe: Float64Array[];
  private readonly historyIm: Float64Array[];
  private readonly overlap: Float64Array;
  private cursor = 0;

  constructor(impulse: Float32Array, blockSize = 256) {
    this.blockSize = Math.max(16, 1 << Math.round(Math.log2(blockSize)));
    this.fftSize = this.blockSize * 2;
    this.partitions = Math.max(1, Math.ceil(impulse.length / this.blockSize));
    this.filterRe = [];
    this.filterIm = [];
    for (let partition = 0; partition < this.partitions; partition++) {
      const re = new Float64Array(this.fftSize);
      const im = new Float64Array(this.fftSize);
      for (let i = 0; i < this.blockSize; i++) {
        const index = partition * this.blockSize + i;
        if (index < impulse.length) re[i] = impulse[index];
      }
      fft(re, im);
      this.filterRe.push(re);
      this.filterIm.push(im);
    }
    this.historyRe = Array.from({ length: this.partitions }, () => new Float64Array(this.fftSize));
    this.historyIm = Array.from({ length: this.partitions }, () => new Float64Array(this.fftSize));
    this.overlap = new Float64Array(this.blockSize);
  }

  process(input: Float32Array): Float32Array {
    const output = new Float32Array(input.length);
    for (let start = 0; start < input.length; start += this.blockSize) {
      const blockRe = new Float64Array(this.fftSize);
      const blockIm = new Float64Array(this.fftSize);
      for (let i = 0; i < this.blockSize && start + i < input.length; i++) blockRe[i] = input[start + i];
      fft(blockRe, blockIm);
      this.historyRe[this.cursor] = blockRe;
      this.historyIm[this.cursor] = blockIm;

      const accRe = new Float64Array(this.fftSize);
      const accIm = new Float64Array(this.fftSize);
      for (let partition = 0; partition < this.partitions; partition++) {
        const slot = (this.cursor - partition + this.partitions) % this.partitions;
        const historyRe = this.historyRe[slot];
        const historyIm = this.historyIm[slot];
        const filterRe = this.filterRe[partition];
        const filterIm = this.filterIm[partition];
        for (let bin = 0; bin < this.fftSize; bin++) {
          accRe[bin] += historyRe[bin] * filterRe[bin] - historyIm[bin] * filterIm[bin];
          accIm[bin] += historyRe[bin] * filterIm[bin] + historyIm[bin] * filterRe[bin];
        }
      }
      ifft(accRe, accIm);
      for (let i = 0; i < this.blockSize && start + i < input.length; i++) {
        output[start + i] = accRe[i] + this.overlap[i];
      }
      for (let i = 0; i < this.blockSize; i++) this.overlap[i] = accRe[this.blockSize + i];
      this.cursor = (this.cursor + 1) % this.partitions;
    }
    return output;
  }

  reset(): void {
    for (const buffer of this.historyRe) buffer.fill(0);
    for (const buffer of this.historyIm) buffer.fill(0);
    this.overlap.fill(0);
    this.cursor = 0;
  }
}

export interface AmbisonicDecoderOptions {
  order?: number;
  sampleRate?: number;
  speakerCount?: number;
  hrirLength?: number;
  blockSize?: number;
}

export interface AmbisonicDecoderFilters {
  left: Float32Array[];
  right: Float32Array[];
  order: number;
  channels: number;
  hrirTaps: number;
}

/** Combine each virtual-speaker HRIR into one filter per ACN channel and ear. */
export function buildAmbisonicDecoderFilters(
  options: AmbisonicDecoderOptions = {},
): AmbisonicDecoderFilters {
  const order = clamp(Math.round(options.order ?? AMBISONIC_ORDER), 0, 3);
  const sampleRate = options.sampleRate ?? 48000;
  const speakerCount = Math.max(4, Math.round(options.speakerCount ?? 24));
  const hrirTaps = Math.max(16, Math.round(options.hrirLength ?? 128));
  const channels = (order + 1) ** 2;
  const directions = fibonacciSphere(speakerCount);
  const weights = maxReWeights(order);
  const left = Array.from({ length: channels }, () => new Float32Array(hrirTaps));
  const right = Array.from({ length: channels }, () => new Float32Array(hrirTaps));

  for (const direction of directions) {
    const harmonics = sphericalHarmonics(direction.azimuth, direction.elevation, order);
    const hrir = synthesizeHrtf(direction.azimuth, direction.elevation, sampleRate, hrirTaps);
    for (let channel = 0; channel < channels; channel++) {
      const degree = Math.floor(Math.sqrt(channel));
      const decode = harmonics[channel] * weights[degree] * ((4 * Math.PI) / speakerCount);
      for (let tap = 0; tap < hrirTaps; tap++) {
        left[channel][tap] += decode * hrir.left[tap];
        right[channel][tap] += decode * hrir.right[tap];
      }
    }
  }
  return { left, right, order, channels, hrirTaps };
}

export interface AmbisonicBinauralResult {
  left: Float32Array;
  right: Float32Array;
  order: number;
  channels: number;
  hrirTaps: number;
  decoderGain: number;
  direction: IntensityEstimate;
}

/**
 * Decode ACN/SN3D ambisonic channels to binaural with a shared-FFT UPOLS bank:
 * each input block is transformed once, accumulated against the left and right
 * filter spectra, and inverse-transformed twice.
 */
export function decodeAmbisonicToBinaural(
  ambisonic: Float32Array[],
  options: AmbisonicDecoderOptions = {},
): AmbisonicBinauralResult {
  const filters = buildAmbisonicDecoderFilters(options);
  const channels = Math.min(ambisonic.length, filters.channels);
  const length = channels > 0 ? ambisonic[0].length : 0;
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const direction = ambisonicIntensity(ambisonic);
  if (length === 0 || channels === 0) {
    return { left, right, order: filters.order, channels, hrirTaps: filters.hrirTaps, decoderGain: 1, direction };
  }

  const blockSize = Math.max(32, 1 << Math.round(Math.log2(options.blockSize ?? 256)));
  const fftSize = blockSize * 2;
  const partitions = Math.max(1, Math.ceil(filters.hrirTaps / blockSize));

  const filterSpectra = (ears: Float32Array[]): Array<{ re: Float64Array; im: Float64Array }> => {
    const spectra: Array<{ re: Float64Array; im: Float64Array }> = [];
    for (let channel = 0; channel < channels; channel++) {
      for (let partition = 0; partition < partitions; partition++) {
        const re = new Float64Array(fftSize);
        const im = new Float64Array(fftSize);
        for (let i = 0; i < blockSize; i++) {
          const index = partition * blockSize + i;
          if (index < filters.hrirTaps) re[i] = ears[channel][index];
        }
        fft(re, im);
        spectra.push({ re, im });
      }
    }
    return spectra;
  };
  const leftSpectra = filterSpectra(filters.left);
  const rightSpectra = filterSpectra(filters.right);

  const historyRe = Array.from({ length: channels * partitions }, () => new Float64Array(fftSize));
  const historyIm = Array.from({ length: channels * partitions }, () => new Float64Array(fftSize));
  const overlapLeft = new Float64Array(blockSize);
  const overlapRight = new Float64Array(blockSize);
  let cursor = 0;

  for (let start = 0; start < length; start += blockSize) {
    for (let channel = 0; channel < channels; channel++) {
      const re = new Float64Array(fftSize);
      const im = new Float64Array(fftSize);
      for (let i = 0; i < blockSize && start + i < length; i++) re[i] = ambisonic[channel][start + i];
      fft(re, im);
      historyRe[channel * partitions + cursor] = re;
      historyIm[channel * partitions + cursor] = im;
    }

    const accLeftRe = new Float64Array(fftSize);
    const accLeftIm = new Float64Array(fftSize);
    const accRightRe = new Float64Array(fftSize);
    const accRightIm = new Float64Array(fftSize);
    for (let channel = 0; channel < channels; channel++) {
      for (let partition = 0; partition < partitions; partition++) {
        const slot = (cursor - partition + partitions) % partitions;
        const historyAt = channel * partitions + slot;
        const hRe = historyRe[historyAt];
        const hIm = historyIm[historyAt];
        const filterAt = channel * partitions + partition;
        const lRe = leftSpectra[filterAt].re;
        const lIm = leftSpectra[filterAt].im;
        const rRe = rightSpectra[filterAt].re;
        const rIm = rightSpectra[filterAt].im;
        for (let bin = 0; bin < fftSize; bin++) {
          accLeftRe[bin] += hRe[bin] * lRe[bin] - hIm[bin] * lIm[bin];
          accLeftIm[bin] += hRe[bin] * lIm[bin] + hIm[bin] * lRe[bin];
          accRightRe[bin] += hRe[bin] * rRe[bin] - hIm[bin] * rIm[bin];
          accRightIm[bin] += hRe[bin] * rIm[bin] + hIm[bin] * rRe[bin];
        }
      }
    }
    ifft(accLeftRe, accLeftIm);
    ifft(accRightRe, accRightIm);
    for (let i = 0; i < blockSize && start + i < length; i++) {
      left[start + i] = accLeftRe[i] + overlapLeft[i];
      right[start + i] = accRightRe[i] + overlapRight[i];
    }
    for (let i = 0; i < blockSize; i++) {
      overlapLeft[i] = accLeftRe[blockSize + i];
      overlapRight[i] = accRightRe[blockSize + i];
    }
    cursor = (cursor + 1) % partitions;
  }

  // Level calibration: W (ACN0) is the source itself under SN3D, so match the
  // binaural RMS to the W RMS. One gain for both ears preserves ITD and ILD.
  let inputEnergy = 0;
  let outputEnergy = 0;
  for (let i = 0; i < length; i++) {
    inputEnergy += ambisonic[0][i] * ambisonic[0][i];
    outputEnergy += (left[i] * left[i] + right[i] * right[i]) / 2;
  }
  const decoderGain = clamp(
    Math.sqrt(inputEnergy / Math.max(outputEnergy, 1e-12)),
    0.01,
    100,
  );
  for (let i = 0; i < length; i++) {
    left[i] *= decoderGain;
    right[i] *= decoderGain;
  }

  return {
    left,
    right,
    order: filters.order,
    channels,
    hrirTaps: filters.hrirTaps,
    decoderGain,
    direction,
  };
}
