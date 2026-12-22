import { describe, expect, it } from 'vitest';
import {
  analyzeSpectralFrames,
  brightnessIndex,
  hannWindow,
  harmonicPartials,
  magnitudeSpectrum,
  maskingOverlap,
  nextPowerOfTwo,
  spectralCentroid,
  spectralFlux,
} from '../lib/physics/spectralAnalysis';

function sine(frequency: number, sampleRate = 44100, length = 4096): Float64Array {
  const samples = new Float64Array(length);
  for (let i = 0; i < length; i++) samples[i] = Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  return samples;
}

function argmax(values: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  return best;
}

describe('spectral analysis', () => {
  it('builds a periodic Hann window and rounds FFT sizes to powers of two', () => {
    const window = hannWindow(16);
    expect(window[0]).toBeCloseTo(0, 12);
    expect(Math.max(...window)).toBeGreaterThan(0.95);
    expect(nextPowerOfTwo(1000)).toBe(1024);
    expect(nextPowerOfTwo(1024)).toBe(1024);
    expect(nextPowerOfTwo(3)).toBe(4);
  });

  it('puts a 440 Hz sine in the expected FFT bin with unit-ish magnitude', () => {
    const fftSize = 4096;
    const magnitudes = magnitudeSpectrum(sine(440), fftSize);
    const expectedBin = Math.round((440 / 44100) * fftSize);
    expect(Math.abs(argmax(magnitudes) - expectedBin)).toBeLessThanOrEqual(1);
    expect(magnitudes[argmax(magnitudes)]).toBeGreaterThan(0.5);
  });

  it('measures brightness as the spectral centroid', () => {
    const fftSize = 4096;
    const low = spectralCentroid(magnitudeSpectrum(sine(220), fftSize), 44100, fftSize);
    const high = spectralCentroid(magnitudeSpectrum(sine(1760), fftSize), 44100, fftSize);
    expect(low).toBeCloseTo(220, -1);
    expect(high).toBeCloseTo(1760, -1);
    expect(high).toBeGreaterThan(low);
    expect(brightnessIndex(5000)).toBe(1);
    expect(brightnessIndex(0)).toBe(0);
  });

  it('detects transients with spectral flux', () => {
    const steady = magnitudeSpectrum(sine(330), 2048);
    expect(spectralFlux(steady, steady)).toBe(0);
    const attack = magnitudeSpectrum(new Float64Array(2048).map(() => Math.random() * 2 - 1), 2048);
    expect(spectralFlux(steady, attack)).toBeGreaterThan(0);
    expect(spectralFlux(steady, steady.map((value) => value * 0.5))).toBe(0);
  });

  it('summarises sliding frames with centroid, flux and RMS', () => {
    const frames = analyzeSpectralFrames(sine(440, 44100, 8192), { fftSize: 1024, hopSize: 512 });
    expect(frames.length).toBeGreaterThan(4);
    expect(frames[0].flux).toBe(0);
    for (const frame of frames) {
      expect(Number.isFinite(frame.centroidHz)).toBe(true);
      expect(Number.isFinite(frame.flux)).toBe(true);
      expect(frame.rms).toBeGreaterThan(0);
    }
    expect(Math.abs(frames[2].centroidHz - 440)).toBeLessThan(60);
  });

  it('finds critical-band collisions between voices', () => {
    const crowded = maskingOverlap([
      { id: 'bass', level: 0.8, frequencies: harmonicPartials(110, 8) },
      { id: 'sitar', level: 0.6, frequencies: harmonicPartials(220, 8) },
      { id: 'pad', level: 0.5, frequencies: harmonicPartials(330, 8) },
    ]);
    expect(crowded.overlap).toBeGreaterThan(0.2);
    expect(crowded.mudZone).toBeGreaterThan(0.1);
    expect(crowded.pairs.length).toBeGreaterThan(0);

    const separated = maskingOverlap([
      { id: 'sub', level: 0.8, frequencies: harmonicPartials(55, 3) },
      { id: 'air', level: 0.6, frequencies: harmonicPartials(6000, 3) },
    ]);
    expect(separated.overlap).toBeLessThan(crowded.overlap);
    expect(separated.overlap).toBeLessThan(0.05);
    expect(maskingOverlap([]).overlap).toBe(0);
  });

  it('is deterministic', () => {
    const tracks = [
      { id: 'a', level: 0.7, frequencies: harmonicPartials(196, 6) },
      { id: 'b', level: 0.7, frequencies: harmonicPartials(294, 6) },
    ];
    expect(maskingOverlap(tracks)).toEqual(maskingOverlap(tracks));
  });
});
