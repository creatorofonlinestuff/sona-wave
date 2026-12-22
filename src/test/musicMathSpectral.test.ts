import { describe, expect, it } from 'vitest';
import {
  analyseSamples,
  chromagramFromMagnitudes,
  estimatePitchFromSpectrum,
  harmonicToNoiseRatio,
  nextPowerOfTwo,
  parabolicPeak,
  parsevalError,
  spectralCentroid,
  spectralFlux,
  spectrumEnergy,
  stft,
  timeEnergy,
  windowFunction,
} from '../lib/musicMath/spectralAnalyzer';
import { fft } from '../lib/dsp/fft';

const SAMPLE_RATE = 48000;

function sine(frequency: number, length: number, sampleRate = SAMPLE_RATE, amplitude = 0.8): Float32Array {
  const samples = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return samples;
}

function noise(length: number, seed = 7): Float32Array {
  const samples = new Float32Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    samples[i] = (state / 0xffffffff) * 2 - 1;
  }
  return samples;
}

function argmax(values: number[]): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}

describe('STFT windows and framing', () => {
  it('builds symmetric Hann, Blackman-Harris and rectangular windows', () => {
    const hann = windowFunction('hann', 1024);
    expect(hann[0]).toBe(0);
    expect(hann[1023]).toBeCloseTo(0, 12);
    expect(Math.max(...hann)).toBeCloseTo(1, 2);
    for (let i = 0; i < 512; i++) expect(hann[i]).toBeCloseTo(hann[1023 - i], 10);

    const bh = windowFunction('blackman-harris', 1024);
    expect(bh[0]).toBeCloseTo(0.00006, 6);
    expect(Math.max(...bh)).toBeGreaterThan(0.99);
    expect(windowFunction('rectangular', 4)).toEqual(new Float64Array([1, 1, 1, 1]));
  });

  it('rounds up to a power of two', () => {
    expect(nextPowerOfTwo(1)).toBe(1);
    expect(nextPowerOfTwo(1000)).toBe(1024);
    expect(nextPowerOfTwo(4096)).toBe(4096);
    expect(nextPowerOfTwo(4097)).toBe(8192);
  });

  it('frames with 75% overlap and zero-pads when asked', () => {
    const samples = sine(440, 8192);
    const result = stft(samples, SAMPLE_RATE, { fftSize: 4096, hopSize: 1024 });
    expect(result.frames).toHaveLength(5);
    expect(result.frames[0].startSample).toBe(0);
    expect(result.frames[1].startSample).toBe(1024);
    expect(result.frames[1].timeSeconds).toBeCloseTo(1024 / SAMPLE_RATE, 12);
    expect(result.fftLength).toBe(4096);

    const padded = stft(samples, SAMPLE_RATE, { fftSize: 4096, zeroPad: true });
    expect(padded.fftLength).toBe(8192);
    expect(padded.frames[0].magnitudes).toHaveLength(4096);
  });
});

describe('parabolic interpolation and spectral descriptors', () => {
  it('refines a symmetric peak to the centre bin', () => {
    const peak = parabolicPeak([0, 0, 1, 2, 3, 2, 1, 0], 4);
    expect(peak.bin).toBeCloseTo(4, 12);
    expect(peak.magnitude).toBeCloseTo(3, 12);
  });

  it('leans toward the taller neighbour for an asymmetric peak', () => {
    const peak = parabolicPeak([0, 0, 1, 2, 4, 1, 0], 4);
    expect(peak.bin).toBeGreaterThan(3.5);
    expect(peak.bin).toBeLessThan(4);
  });

  it('computes centroid, flux and energy descriptors', () => {
    expect(spectralCentroid([0, 1, 0], 100)).toBeCloseTo(100, 12);
    expect(spectralCentroid([0, 0, 0], 100)).toBe(0);
    expect(spectralFlux([1, 0, 0], [1, 0, 0])).toBe(0);
    expect(spectralFlux([0, 0], [1, 2])).toBeGreaterThan(0);
    expect(timeEnergy([0.5, 0.5])).toBe(0.5);
  });

  it('conserves energy between time and frequency domains (Parseval)', () => {
    const samples = noise(1024);
    expect(parsevalError(samples)).toBeLessThan(1e-10);

    const re = new Float64Array([1, 0, 0, 0]);
    const im = new Float64Array(4);
    fft(re, im);
    expect(spectrumEnergy(re, im)).toBeCloseTo(timeEnergy([1, 0, 0, 0]), 12);
  });
});

describe('pitch tracking, HNR and chromagrams', () => {
  it('tracks A4 within a few cents for a pure sine', () => {
    const samples = sine(440, 8192);
    const result = stft(samples, SAMPLE_RATE, { fftSize: 4096, hopSize: 1024 });
    const frame = result.frames[0];
    expect(Math.abs(frame.pitchHz - 440)).toBeLessThan(1.5);
    expect(Math.abs(frame.pitchCents)).toBeLessThan(5);
    expect(frame.hnrDb).toBeGreaterThan(20);
    expect(frame.centroidHz).toBeGreaterThan(420);
    expect(frame.centroidHz).toBeLessThan(460);
  });

  it('tracks a lower note with the same interpolation', () => {
    const samples = sine(220, 8192);
    const result = stft(samples, SAMPLE_RATE, { fftSize: 4096, hopSize: 1024 });
    expect(Math.abs(result.frames[0].pitchHz - 220)).toBeLessThan(1);
  });

  it('separates harmonic from noisy spectra', () => {
    const pure = stft(sine(440, 8192), SAMPLE_RATE, { fftSize: 2048, hopSize: 1024 });
    const noisy = stft(noise(8192), SAMPLE_RATE, { fftSize: 2048, hopSize: 1024 });
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean(pure.frames.map((frame) => frame.hnrDb))).toBeGreaterThan(15);
    expect(mean(noisy.frames.map((frame) => frame.hnrDb))).toBeLessThan(10);
  });

  it('folds spectra into 12-bin and 22-bin chromagrams', () => {
    const samples = sine(440, 8192);
    const result = stft(samples, SAMPLE_RATE, { fftSize: 4096, hopSize: 1024 });
    expect(result.chroma12).toHaveLength(12);
    expect(result.chroma22).toHaveLength(22);
    expect(argmax(result.chroma12)).toBe(9); // A

    const binHz = SAMPLE_RATE / 4096;
    const magnitudes = new Float64Array(2048);
    magnitudes[Math.round(440 / binHz)] = 1;
    expect(argmax(chromagramFromMagnitudes(magnitudes, binHz, 12))).toBe(9);
    expect(chromagramFromMagnitudes(magnitudes, binHz, 22)).toHaveLength(22);
  });

  it('summarises a buffer with pitch and chroma', () => {
    const summary = analyseSamples(sine(440, 8192), SAMPLE_RATE);
    expect(summary.pitchHz).toBeGreaterThan(430);
    expect(summary.pitchHz).toBeLessThan(450);
    expect(summary.chroma12).toHaveLength(12);
    expect(summary.hnrDb).toBeGreaterThan(10);
  });

  it('is empty-safe on silence and short buffers', () => {
    const silent = stft(new Float32Array(8192), SAMPLE_RATE, { fftSize: 1024 });
    expect(silent.frames.length).toBeGreaterThan(0);
    expect(estimatePitchFromSpectrum(silent.frames[0].magnitudes, SAMPLE_RATE, 1024).frequency).toBe(0);
    expect(harmonicToNoiseRatio([0, 0, 0], 440, 10)).toBe(0);
    const short = analyseSamples(new Float32Array(8), SAMPLE_RATE);
    expect(short.chroma12).toHaveLength(12);
    expect(short.pitchHz).toBe(0);
  });
});
