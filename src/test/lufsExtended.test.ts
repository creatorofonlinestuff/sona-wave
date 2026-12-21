import { describe, expect, it } from 'vitest';
import { computeExtendedLoudness, computeLoudness } from '../lib/lufs';

function sine(frequency: number, seconds: number, amplitude = 0.5, sampleRate = 48000, phase = 0): Float32Array {
  const length = Math.floor(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate + phase);
  return out;
}

describe('EBU R128 short-term loudness and LRA', () => {
  it('keeps a steady tone at a near-zero loudness range', () => {
    const stats = computeExtendedLoudness([sine(997, 4, 0.4)], 48000);
    expect(Number.isFinite(stats.integratedLufs)).toBe(true);
    expect(Number.isFinite(stats.shortTermLufs)).toBe(true);
    expect(Math.abs(stats.shortTermLufs - stats.integratedLufs)).toBeLessThan(1.5);
    expect(stats.loudnessRangeLu).toBeLessThan(1);
    expect(stats.shortTermMaxLufs).toBeGreaterThanOrEqual(stats.shortTermLufs - 0.5);
    expect(stats.momentaryMaxLufs).toBeGreaterThan(stats.integratedLufs - 2);
  });

  it('reports a wide LRA for a quiet-then-loud programme', () => {
    const quiet = sine(500, 3.5, 0.01);
    const loud = sine(500, 4, 0.7);
    const program = new Float32Array(quiet.length + loud.length);
    program.set(quiet, 0);
    program.set(loud, quiet.length);
    const stats = computeExtendedLoudness([program], 48000);
    expect(stats.loudnessRangeLu).toBeGreaterThan(5);
    expect(stats.shortTermMaxLufs).toBeGreaterThan(stats.shortTermLufs - 0.5);
  });

  it('gates silence out', () => {
    const stats = computeExtendedLoudness([new Float32Array(48000 * 2)], 48000);
    expect(stats.integratedLufs).toBe(-Infinity);
    expect(stats.shortTermLufs).toBe(-Infinity);
    expect(stats.loudnessRangeLu).toBe(0);
  });

  it('still describes a signal shorter than the 3 s short-term window', () => {
    const stats = computeExtendedLoudness([sine(440, 0.5, 0.3)], 48000);
    expect(Number.isFinite(stats.shortTermLufs)).toBe(true);
    expect(stats.loudnessRangeLu).toBe(0);
  });

  it('keeps the BS.1770 integrated and true-peak values identical to the base meter', () => {
    const channels = [sine(330, 2, 0.35), sine(330, 2, 0.2, 48000, 0.4)];
    const base = computeLoudness(channels, 48000);
    const extended = computeExtendedLoudness(channels, 48000);
    expect(extended.integratedLufs).toBe(base.integratedLufs);
    expect(extended.truePeakDbtp).toBe(base.truePeakDbtp);
    expect(extended.rangeDb).toBe(base.rangeDb);
  });
});
