import { describe, expect, it } from 'vitest';
import {
  computeLoudness,
  formatDb,
  formatLufs,
  kWeight,
  limitTruePeak,
  truePeakDbTP,
} from '../lib/lufs';

function sine(frequency: number, seconds: number, amplitude = 0.5, sampleRate = 48000, phase = 0): Float32Array {
  const length = Math.floor(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate + phase);
  }
  return out;
}

describe('ITU-R BS.1770 loudness', () => {
  it('K-weights away DC and keeps 1 kHz nearly flat', () => {
    const dc = new Float32Array(48000).fill(0.5);
    const weightedDc = kWeight(dc, 48000);
    const dcTail = weightedDc.subarray(24000).reduce((sum, value) => sum + Math.abs(value), 0) / 24000;
    expect(dcTail).toBeLessThan(0.01);

    const tone = sine(1000, 1, 0.5);
    const weighted = kWeight(tone, 48000);
    const rms = Math.sqrt(weighted.reduce((sum, value) => sum + value * value, 0) / weighted.length);
    const originalRms = Math.sqrt(tone.reduce((sum, value) => sum + value * value, 0) / tone.length);
    expect(rms / originalRms).toBeGreaterThan(0.85);
    expect(rms / originalRms).toBeLessThan(1.2);
  });

  it('measures a 1 kHz tone near the analytic loudness', () => {
    const stats = computeLoudness([sine(997, 2, 0.5)], 48000);
    // -0.691 + 10 log10(0.5^2 / 2) = -9.72 LUFS for a mono tone.
    expect(stats.integratedLufs).toBeGreaterThan(-10.2);
    expect(stats.integratedLufs).toBeLessThan(-9.2);
    expect(stats.truePeakDbtp).toBeGreaterThan(-6.3);
    expect(stats.truePeakDbtp).toBeLessThan(-5.8);
  });

  it('gates silence out of the integrated measurement', () => {
    const tone = computeLoudness([sine(997, 2, 0.5)], 48000);
    const padded = new Float32Array(48000 * 8);
    padded.set(sine(997, 2, 0.5), 48000 * 3);
    const gated = computeLoudness([padded], 48000);
    expect(Math.abs(gated.integratedLufs - tone.integratedLufs)).toBeLessThan(1);
  });

  it('stereo programme is louder than the same signal in mono', () => {
    const mono = computeLoudness([sine(500, 1, 0.4)], 44100);
    const stereo = computeLoudness([sine(500, 1, 0.4), sine(500, 1, 0.4)], 44100);
    expect(stereo.integratedLufs).toBeGreaterThan(mono.integratedLufs);
  });

  it('returns -Infinity for silence and empty input', () => {
    const silent = computeLoudness([new Float32Array(44100)], 44100);
    expect(silent.integratedLufs).toBe(-Infinity);
    expect(silent.truePeakDbtp).toBe(-Infinity);
    expect(computeLoudness([], 44100).integratedLufs).toBe(-Infinity);
  });

  it('detects inter-sample peaks above the sample peak', () => {
    // fs/4 tone at 45 degrees: samples hit +/-0.707 but the analog peak is 1.0.
    const tone = sine(12000, 0.25, 1, 48000, Math.PI / 4);
    let samplePeak = 0;
    for (const value of tone) samplePeak = Math.max(samplePeak, Math.abs(value));
    const truePeak = truePeakDbTP([tone], 48000);
    expect(20 * Math.log10(samplePeak)).toBeLessThan(-2.5);
    expect(truePeak).toBeGreaterThan(-0.6);
  });

  it('limits true peaks to the ceiling while preserving length', () => {
    const hot = sine(997, 0.5, 1.4, 48000);
    const result = limitTruePeak([hot], -1, 48000);
    expect(result.channels[0].length).toBe(hot.length);
    expect(result.truePeakDbtp).toBeLessThanOrEqual(-0.9);
    expect(result.maxReductionDb).toBeGreaterThan(0);
    const quiet = limitTruePeak([sine(997, 0.5, 0.1, 48000)], -1, 48000);
    expect(quiet.maxReductionDb).toBe(0);
  });

  it('formats finite and infinite values', () => {
    expect(formatLufs(-14.2)).toBe('-14.2');
    expect(formatLufs(-Infinity)).toBe('−∞');
    expect(formatDb(2.5)).toBe('+2.5');
    expect(formatDb(-Infinity)).toBe('−∞');
  });
});
