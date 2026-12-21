/**
 * Laroche-Dolson identity phase-locked vocoder with transient phase reset.
 *
 * A plain phase vocoder propagates every bin independently. Around a spectral
 * peak the bins then drift apart, which is heard as the metallic "phasiness"
 * and sideband smearing documented as a caveat in d658e39. Identity phase
 * locking keeps the analysis phase relation inside each peak region rigid:
 *
 *   theta_k^syn = theta_k0^syn + (theta_k^ana - theta_k0^ana)
 *
 * Only the peak's synthesis phase is propagated with its instantaneous
 * frequency. Spectral-flux onsets reset the phase accumulator to the analysis
 * phases, so drum attacks and vocal consonants keep their transient shape.
 */

import { fft, ifft } from './fft';

export interface PhaseLockedOptions {
  frameSize?: number;
  hop?: number;
  /** Enable Laroche-Dolson identity phase locking (default true). */
  phaseLock?: boolean;
  /** Reset phases on detected onsets (default true). */
  transientReset?: boolean;
  /** Flux threshold in standard deviations above the running mean. */
  transientSensitivity?: number;
}

export interface TransientFrame {
  frame: number;
  flux: number;
  threshold: number;
  isTransient: boolean;
}

function hann(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  return window;
}

function wrapPhase(value: number): number {
  return value - 2 * Math.PI * Math.round(value / (2 * Math.PI));
}

/** Local magnitude maxima, used as the rigid phase-locking anchors. */
export function findSpectralPeaks(magnitude: Float64Array, floor = 0.01): number[] {
  let maximum = 0;
  for (let i = 1; i < magnitude.length - 1; i++) if (magnitude[i] > maximum) maximum = magnitude[i];
  if (maximum <= 0) return [];
  const threshold = maximum * floor;
  const peaks: number[] = [];
  for (let bin = 1; bin < magnitude.length - 1; bin++) {
    if (magnitude[bin] < threshold) continue;
    if (magnitude[bin] >= magnitude[bin - 1] && magnitude[bin] > magnitude[bin + 1]) peaks.push(bin);
  }
  return peaks;
}

/**
 * Spectral-flux transient detector over the analysis grid. Returns one entry
 * per analysed frame with an adaptive mean + k·sigma threshold.
 */
export function detectTransients(
  samples: Float32Array,
  options: PhaseLockedOptions = {},
): TransientFrame[] {
  const frameSize = options.frameSize ?? 1024;
  const hop = options.hop ?? frameSize / 4;
  const sensitivity = options.transientSensitivity ?? 1.5;
  const bins = frameSize / 2 + 1;
  const frames = samples.length >= frameSize ? 1 + Math.floor((samples.length - frameSize) / hop) : 0;
  const window = hann(frameSize);
  const previous = new Float64Array(bins);
  const fluxHistory: number[] = [];
  const out: TransientFrame[] = [];
  let lastTransient = -99;

  for (let frame = 0; frame < frames; frame++) {
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    const start = frame * hop;
    for (let i = 0; i < frameSize; i++) re[i] = samples[start + i] * window[i];
    fft(re, im);
    let flux = 0;
    let energy = 0;
    for (let bin = 0; bin < bins; bin++) {
      const magnitude = Math.hypot(re[bin], im[bin]);
      const rise = magnitude - previous[bin];
      if (rise > 0) flux += rise;
      energy += magnitude;
      previous[bin] = magnitude;
    }
    flux = energy > 1e-9 ? flux / energy : 0;
    fluxHistory.push(flux);
    if (fluxHistory.length > 16) fluxHistory.shift();
    const mean = fluxHistory.reduce((sum, value) => sum + value, 0) / fluxHistory.length;
    const variance =
      fluxHistory.reduce((sum, value) => sum + (value - mean) ** 2, 0) / fluxHistory.length;
    const threshold = mean + sensitivity * Math.sqrt(variance);
    const isTransient =
      frame - lastTransient >= 3 && (frame > 3 ? flux > Math.max(0.06, threshold) : flux > 0.2);
    if (isTransient) lastTransient = frame;
    out.push({ frame, flux, threshold, isTransient });
  }
  return out;
}

/** Resample with Catmull-Rom interpolation. */
export function resampleCubic(input: Float32Array, toLength: number): Float32Array {
  const length = Math.max(0, Math.floor(toLength));
  const out = new Float32Array(length);
  if (length === 0) return out;
  if (input.length === 0) return out;
  if (input.length === 1) return out.fill(input[0]);
  const step = (input.length - 1) / Math.max(1, length - 1);
  return resampleByStep(input, step, length);
}

function cubicAt(input: Float32Array, position: number): number {
  const index = Math.floor(position);
  const fraction = position - index;
  const p0 = input[Math.max(0, index - 1)];
  const p1 = input[Math.min(input.length - 1, index)];
  const p2 = input[Math.min(input.length - 1, index + 1)];
  const p3 = input[Math.min(input.length - 1, index + 2)];
  return (
    p1 +
    0.5 *
      fraction *
      (p2 - p0 +
        fraction * (2 * p0 - 5 * p1 + 4 * p2 - p3 + fraction * (3 * (p1 - p2) + p3 - p0)))
  );
}

/** Cubic read at a fixed step; used to resample by an exact pitch ratio. */
function resampleByStep(input: Float32Array, step: number, length: number): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const position = i * step;
    out[i] = position > input.length - 1 ? 0 : cubicAt(input, position);
  }
  return out;
}

/**
 * Phase-locked time stretch. `factor > 1` lengthens without changing pitch.
 */
export function phaseLockedTimeStretch(
  samples: Float32Array,
  factor: number,
  options: PhaseLockedOptions = {},
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  const stretch = Math.max(0.25, Math.min(4, factor));
  if (Math.abs(stretch - 1) < 1e-4) return samples.slice();
  const frameSize = options.frameSize ?? 1024;
  const hopA = options.hop ?? frameSize / 4;
  const hopS = Math.max(1, Math.round(hopA * stretch));
  const bins = frameSize / 2 + 1;
  const frames = Math.max(1, 1 + Math.floor((samples.length - frameSize) / hopA));
  const outLength = (frames - 1) * hopS + frameSize;
  const output = new Float32Array(outLength);
  const norm = new Float32Array(outLength);
  const window = hann(frameSize);
  const previousPhase = new Float64Array(bins);
  const previousMagnitude = new Float64Array(bins);
  const synthesisPhase = new Float64Array(bins);
  const expected = new Float64Array(bins);
  for (let bin = 0; bin < bins; bin++) expected[bin] = (2 * Math.PI * bin * hopA) / frameSize;

  const phaseLock = options.phaseLock ?? true;
  const transientReset = options.transientReset ?? true;
  const fluxHistory: number[] = [];
  let lastTransient = -99;

  for (let frame = 0; frame < frames; frame++) {
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    const start = frame * hopA;
    for (let i = 0; i < frameSize; i++) {
      const index = start + i;
      re[i] = (index < samples.length ? samples[index] : 0) * window[i];
    }
    fft(re, im);

    const magnitude = new Float64Array(bins);
    const phase = new Float64Array(bins);
    const instantaneous = new Float64Array(bins);
    let energy = 0;
    for (let bin = 0; bin < bins; bin++) {
      magnitude[bin] = Math.hypot(re[bin], im[bin]);
      phase[bin] = Math.atan2(im[bin], re[bin]);
      const delta = wrapPhase(phase[bin] - previousPhase[bin] - expected[bin]);
      instantaneous[bin] = expected[bin] + delta;
      energy += magnitude[bin];
    }
    let flux = 0;
    if (frame > 0) {
      for (let bin = 0; bin < bins; bin++) {
        const rise = magnitude[bin] - previousMagnitude[bin];
        if (rise > 0) flux += rise;
      }
      flux = energy > 1e-9 ? flux / energy : 0;
    }
    fluxHistory.push(flux);
    if (fluxHistory.length > 16) fluxHistory.shift();
    const mean = fluxHistory.reduce((sum, value) => sum + value, 0) / fluxHistory.length;
    const variance = fluxHistory.reduce((sum, value) => sum + (value - mean) ** 2, 0) / fluxHistory.length;
    const threshold = mean + 1.5 * Math.sqrt(variance);
    const isTransient =
      transientReset &&
      frame - lastTransient >= 3 &&
      (frame > 3 ? flux > Math.max(0.06, threshold) : flux > 0.2);
    if (isTransient) lastTransient = frame;

    const peaks = findSpectralPeaks(magnitude);
    if (isTransient) {
      // Hard reset: the attack's own phase relation is the most faithful.
      for (let bin = 0; bin < bins; bin++) synthesisPhase[bin] = phase[bin];
    } else {
      if (peaks.length === 0) {
        for (let bin = 0; bin < bins; bin++) synthesisPhase[bin] += instantaneous[bin] * (hopS / hopA);
      } else {
        for (const peak of peaks) synthesisPhase[peak] += instantaneous[peak] * (hopS / hopA);
        if (phaseLock) {
          let region = 0;
          for (let bin = 0; bin < bins; bin++) {
            while (
              region + 1 < peaks.length &&
              bin > (peaks[region] + peaks[region + 1]) / 2
            ) {
              region += 1;
            }
            const anchor = peaks[region];
            synthesisPhase[bin] = synthesisPhase[anchor] + (phase[bin] - phase[anchor]);
          }
        } else {
          for (let bin = 0; bin < bins; bin++) synthesisPhase[bin] += instantaneous[bin] * (hopS / hopA);
        }
      }
    }

    const outRe = new Float64Array(frameSize);
    const outIm = new Float64Array(frameSize);
    for (let bin = 0; bin < bins; bin++) {
      outRe[bin] = magnitude[bin] * Math.cos(synthesisPhase[bin]);
      outIm[bin] = magnitude[bin] * Math.sin(synthesisPhase[bin]);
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

    previousPhase.set(phase);
    previousMagnitude.set(magnitude);
  }

  for (let i = 0; i < outLength; i++) if (norm[i] > 1e-6) output[i] /= norm[i];
  return output;
}

/** Pitch shift in semitones: phase-locked stretch by the ratio, then resample. */
export function phaseLockedPitchShift(
  samples: Float32Array,
  semitones: number,
  options: PhaseLockedOptions = {},
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  const ratio = Math.pow(2, semitones / 12);
  if (Math.abs(ratio - 1) < 1e-4) return samples.slice();
  const stretched = phaseLockedTimeStretch(samples, ratio, options);
  // Read at exactly `ratio` so the pitch transposition is exact; resampling to
  // the original length would fold the fixed STFT-frame remainder into a
  // slightly wrong ratio (e.g. 1.92x instead of 2x for an octave).
  return resampleByStep(stretched, ratio, samples.length);
}

/**
 * Fraction of spectral energy in the main lobe (±2 bins) of the strongest
 * peak. A phase-coherent output scores higher than a smeared one; used by the
 * UI and coherence tests.
 */
export function spectralPeakConcentration(magnitude: ArrayLike<number>): number {
  const values = Float64Array.from(magnitude);
  let strongest = 0;
  for (let bin = 1; bin < values.length; bin++) if (values[bin] > values[strongest]) strongest = bin;
  let total = 0;
  for (let bin = 0; bin < values.length; bin++) total += values[bin] * values[bin];
  if (total <= 0) return 0;
  let mainLobe = 0;
  for (let bin = Math.max(0, strongest - 2); bin <= Math.min(values.length - 1, strongest + 2); bin++) {
    mainLobe += values[bin] * values[bin];
  }
  return mainLobe / total;
}
