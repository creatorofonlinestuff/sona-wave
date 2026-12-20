import { describe, expect, it } from 'vitest';
import { karplusStrong } from '../lib/audio/karplus';
import { detectPitch } from '../lib/pitch';

const SAMPLE_RATE = 44100;

function rms(data: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += data[i] * data[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

describe('Karplus-Strong plucked string', () => {
  it('is deterministic and normalized', () => {
    const a = karplusStrong({ frequency: 220, sampleRate: SAMPLE_RATE, seed: 7 });
    const b = karplusStrong({ frequency: 220, sampleRate: SAMPLE_RATE, seed: 7 });
    expect(a).toEqual(b);
    expect(a).toHaveLength(Math.floor(2.4 * SAMPLE_RATE));
    const peak = a.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
    expect(peak).toBeCloseTo(0.8, 2);
  });

  it('rings near the requested pitch', () => {
    const data = karplusStrong({ frequency: 220, sampleRate: SAMPLE_RATE, seed: 3 });
    const detected = detectPitch(data.subarray(4000, 4000 + 4096), SAMPLE_RATE);
    expect(detected).not.toBeNull();
    expect(detected!).toBeGreaterThan(210);
    expect(detected!).toBeLessThan(230);
  });

  it('decays over time', () => {
    const data = karplusStrong({ frequency: 110, sampleRate: SAMPLE_RATE, damping: 0.994, seed: 5 });
    const early = rms(data, 0, SAMPLE_RATE / 2);
    const late = rms(data, SAMPLE_RATE, SAMPLE_RATE * 1.5);
    expect(early).toBeGreaterThan(late);
  });
});
