import { describe, expect, it } from 'vitest';
import { jetDriveBore, tanhSaturate, waveguideString } from '../lib/physics/waveguideModels';
import { magnitudeSpectrum, spectralCentroid } from '../lib/physics/spectralAnalysis';

function rms(values: Float32Array, start: number, end: number): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += values[i] * values[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

/** Crude autocorrelation pitch estimate over a plausible musical range. */
function estimatePitch(samples: Float32Array, sampleRate: number): number {
  const minLag = Math.floor(sampleRate / 1200);
  const maxLag = Math.floor(sampleRate / 80);
  const windowSize = Math.min(samples.length, Math.floor(sampleRate * 0.4));
  let bestLag = minLag;
  let bestScore = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = 0; i + lag < windowSize; i++) score += samples[i] * samples[i + lag];
    score /= windowSize - lag;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  return sampleRate / bestLag;
}

function centroidOf(samples: Float32Array): number {
  return spectralCentroid(magnitudeSpectrum(samples, 8192), 44100, 8192);
}

describe('waveguide models', () => {
  it('renders a deterministic, bounded string that decays', () => {
    const a = waveguideString({ frequency: 220, sampleRate: 44100, duration: 1.2, seed: 5 });
    const b = waveguideString({ frequency: 220, sampleRate: 44100, duration: 1.2, seed: 5 });
    expect(Array.from(a.subarray(0, 2048))).toEqual(Array.from(b.subarray(0, 2048)));
    for (const value of a) {
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value)).toBeLessThanOrEqual(0.81);
    }
    expect(rms(a, 0, a.length / 10)).toBeGreaterThan(rms(a, a.length * 0.9, a.length));
  });

  it('tunes near the requested pitch', () => {
    const samples = waveguideString({ frequency: 220, sampleRate: 44100, duration: 1, brightness: 0.7 });
    const pitch = estimatePitch(samples, 44100);
    expect(pitch).toBeGreaterThan(220 * 0.85);
    expect(pitch).toBeLessThan(220 * 1.18);
  });

  it('gets brighter with the loop filter setting', () => {
    const dark = centroidOf(waveguideString({ frequency: 196, sampleRate: 44100, brightness: 0.12, duration: 0.6 }));
    const bright = centroidOf(waveguideString({ frequency: 196, sampleRate: 44100, brightness: 0.92, duration: 0.6 }));
    expect(bright).toBeGreaterThan(dark);
  });

  it('bounds the jet saturation', () => {
    expect(Math.abs(tanhSaturate(10, 2))).toBeLessThanOrEqual(1);
    expect(tanhSaturate(0.5, 2)).toBeGreaterThan(tanhSaturate(0.5, 1));
    expect(tanhSaturate(-3, 2)).toBeCloseTo(-tanhSaturate(3, 2), 12);
  });

  it('renders a deterministic, bounded flute bore', () => {
    const a = jetDriveBore({ frequency: 261.6, sampleRate: 44100, duration: 1, seed: 9 });
    const b = jetDriveBore({ frequency: 261.6, sampleRate: 44100, duration: 1, seed: 9 });
    expect(Array.from(a.subarray(0, 2048))).toEqual(Array.from(b.subarray(0, 2048)));
    for (const value of a) {
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value)).toBeLessThanOrEqual(0.71);
    }
    expect(rms(a, 0, a.length / 10)).toBeGreaterThan(1e-4);
  });

  it('overblows brighter as breath pressure rises', () => {
    const soft = centroidOf(jetDriveBore({ frequency: 261.6, sampleRate: 44100, pressure: 0.5, duration: 0.7 }));
    const blown = centroidOf(jetDriveBore({ frequency: 261.6, sampleRate: 44100, pressure: 1.8, duration: 0.7 }));
    expect(blown).toBeGreaterThan(soft);
  });
});
