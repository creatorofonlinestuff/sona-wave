import { describe, expect, it } from 'vitest';
import { fft } from '../lib/dsp/fft';
import {
  detectTransients,
  findSpectralPeaks,
  phaseLockedPitchShift,
  phaseLockedTimeStretch,
  resampleCubic,
  spectralPeakConcentration,
} from '../lib/dsp/phaseLockedVocoder';

const RATE = 22050;

function sine(frequency: number, seconds: number, amplitude = 0.5, phase = 0): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  for (let i = 0; i < out.length; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / RATE + phase);
  }
  return out;
}

function harmonicTone(fundamental: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    out[i] =
      0.4 * Math.sin(2 * Math.PI * fundamental * t) +
      0.22 * Math.sin(2 * Math.PI * fundamental * 2 * t) +
      0.12 * Math.sin(2 * Math.PI * fundamental * 3 * t);
  }
  return out;
}

function clickTrain(count: number, spacing = 4096): Float32Array {
  const out = new Float32Array(count * spacing + 2048);
  for (let click = 0; click < count; click++) {
    for (let i = 0; i < 180; i++) {
      out[click * spacing + i] += Math.exp(-i / 22) * Math.sin((i / 22) * 40) * 0.8;
    }
  }
  return out;
}

function magnitudeSpectrum(samples: Float32Array, frameSize = 4096): Float64Array {
  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);
  const start = Math.max(0, Math.floor((samples.length - frameSize) / 2));
  for (let i = 0; i < frameSize; i++) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frameSize);
    re[i] = (samples[start + i] ?? 0) * window;
  }
  fft(re, im);
  const bins = frameSize / 2;
  const out = new Float64Array(bins);
  for (let bin = 0; bin < bins; bin++) out[bin] = Math.hypot(re[bin], im[bin]);
  return out;
}

function bandEnergy(magnitude: Float64Array, low: number, high: number, frameSize = 4096): number {
  const binHz = RATE / frameSize;
  let energy = 0;
  for (let bin = Math.max(1, Math.floor(low / binHz)); bin <= Math.min(magnitude.length - 1, Math.ceil(high / binHz)); bin++) {
    energy += magnitude[bin] * magnitude[bin];
  }
  return energy;
}

describe('phase-locked vocoder', () => {
  it('finds local spectral maxima', () => {
    expect(findSpectralPeaks(Float64Array.from([0, 0, 1, 0, 0, 2, 0, 0]))).toEqual([2, 5]);
    expect(findSpectralPeaks(Float64Array.from([0, 0, 0]))).toEqual([]);
  });

  it('detects transient onsets from spectral flux', () => {
    const frames = detectTransients(clickTrain(5), { frameSize: 1024, hop: 256 });
    const onsets = frames.filter((frame) => frame.isTransient);
    expect(onsets.length).toBeGreaterThanOrEqual(4);
    expect(onsets[0].frame).toBeLessThan(8);
  });

  it('stretches by 0.5x, 1.5x and 2.0x with proportional length', () => {
    const tone = sine(440, 0.6);
    for (const factor of [0.5, 1.5, 2]) {
      const stretched = phaseLockedTimeStretch(tone, factor);
      expect(stretched.length / tone.length).toBeGreaterThan(factor * 0.85);
      expect(stretched.length / tone.length).toBeLessThan(factor * 1.15);
      for (const value of stretched) expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('preserves length for +/-12 semitone shifts', () => {
    const tone = sine(440, 0.5);
    for (const semitones of [-12, -7, 7, 12]) {
      expect(phaseLockedPitchShift(tone, semitones).length).toBe(tone.length);
    }
  });

  it('is an identity for factor 1 and zero semitones', () => {
    const tone = sine(330, 0.2);
    expect(phaseLockedTimeStretch(tone, 1).length).toBe(tone.length);
    expect(phaseLockedTimeStretch(tone, 1)[100]).toBe(tone[100]);
    expect(phaseLockedPitchShift(tone, 0)[100]).toBe(tone[100]);
  });

  it('handles empty input and silence without NaN', () => {
    expect(phaseLockedTimeStretch(new Float32Array(0), 2).length).toBe(0);
    expect(phaseLockedPitchShift(new Float32Array(0), 12).length).toBe(0);
    const silence = phaseLockedTimeStretch(new Float32Array(4096), 1.5);
    for (const value of silence) expect(Number.isFinite(value)).toBe(true);
  });

  it('locks phases more tightly than the unlocked vocoder', () => {
    const tone = sine(440, 0.8, 0.6);
    const locked = spectralPeakConcentration(magnitudeSpectrum(phaseLockedPitchShift(tone, 12, { phaseLock: true })));
    const unlocked = spectralPeakConcentration(magnitudeSpectrum(phaseLockedPitchShift(tone, 12, { phaseLock: false })));
    expect(locked).toBeGreaterThanOrEqual(unlocked);
    expect(locked).toBeGreaterThan(0.5);
  });

  it('concentrates octave-shifted energy around 880 Hz', () => {
    const tone = sine(440, 0.8, 0.6);
    const shifted = phaseLockedPitchShift(tone, 12);
    const magnitude = magnitudeSpectrum(shifted);
    const target = bandEnergy(magnitude, 840, 920);
    const sidebands = bandEnergy(magnitude, 700, 840) + bandEnergy(magnitude, 920, 1060);
    expect(target).toBeGreaterThan(sidebands * 1.5);
  });

  it('moves harmonic partials by the requested interval', () => {
    const tone = harmonicTone(220, 0.8);
    const shifted = phaseLockedPitchShift(tone, 7);
    const magnitude = magnitudeSpectrum(shifted);
    const expected = 220 * Math.pow(2, 7 / 12);
    expect(bandEnergy(magnitude, expected * 0.96, expected * 1.04)).toBeGreaterThan(
      bandEnergy(magnitude, 200, 240) * 2,
    );
  });

  it('keeps transients detectable after stretching', () => {
    const clicks = clickTrain(4);
    const before = detectTransients(clicks, { frameSize: 1024, hop: 256 }).filter((frame) => frame.isTransient).length;
    const stretched = phaseLockedTimeStretch(clicks, 1.5);
    const after = detectTransients(stretched, { frameSize: 1024, hop: 256 }).filter((frame) => frame.isTransient).length;
    expect(before).toBeGreaterThanOrEqual(3);
    expect(after).toBeGreaterThanOrEqual(3);
  });

  it('resamples cubically while preserving endpoints', () => {
    const input = Float32Array.from([0, 1, 0, -1]);
    const out = resampleCubic(input, 9);
    expect(out.length).toBe(9);
    expect(out[0]).toBeCloseTo(0, 5);
    expect(out[8]).toBeCloseTo(-1, 5);
    expect(resampleCubic(new Float32Array(0), 4).length).toBe(4);
    expect(resampleCubic(Float32Array.from([0.5]), 4).every((value) => value === 0.5)).toBe(true);
  });

  it('scores a pure tone above broadband noise', () => {
    const tone = magnitudeSpectrum(sine(440, 0.5));
    let seed = 11;
    const noiseSamples = Float32Array.from({ length: 22050 }, () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 4294967296) * 1.2 - 0.6;
    });
    const noise = magnitudeSpectrum(noiseSamples);
    expect(spectralPeakConcentration(tone)).toBeGreaterThan(spectralPeakConcentration(noise));
  });
});
