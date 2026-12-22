import { describe, expect, it } from 'vitest';
import {
  VoiceAllocator,
  clickFreeEnvelope,
  dcBlocker,
  fadeEdges,
  maxSampleDelta,
  peakLimit,
} from '../lib/dsp/voiceSafety';

function mean(values: Float32Array): number {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i];
  return values.length > 0 ? total / values.length : 0;
}

describe('click-free voice safety', () => {
  it('ramps buffer edges without touching the body', () => {
    const signal = new Float32Array(1000).fill(1);
    const faded = fadeEdges(signal, 48000, 2, 8);
    expect(faded).toHaveLength(1000);
    expect(faded[0]).toBe(0);
    expect(faded[999]).toBe(0);
    expect(faded[500]).toBe(1);
    expect(faded[95]).toBeLessThan(1);
  });

  it('removes DC while preserving the first sample', () => {
    const constant = new Float32Array(48000).fill(1);
    const blocked = dcBlocker(constant, 48000, 20);
    expect(blocked[0]).toBe(1);
    expect(Math.abs(mean(blocked.subarray(24000)))).toBeLessThan(0.01);
  });

  it('limits peaks with a static, click-free gain', () => {
    const loud = new Float32Array(1000);
    for (let i = 0; i < loud.length; i++) loud[i] = 2 * Math.sin((2 * Math.PI * i) / 64);
    const limited = peakLimit(loud, 0.9);
    expect(limited.peak).toBeLessThanOrEqual(0.9 + 1e-6);
    expect(limited.gainReductionDb).toBeGreaterThan(0);

    const quiet = peakLimit(new Float32Array([0.1, -0.2]));
    expect(quiet.samples[0]).toBeCloseTo(0.1, 6);
    expect(quiet.samples[1]).toBeCloseTo(-0.2, 6);
    expect(quiet.gainReductionDb).toBe(0);
  });

  it('builds a cosine attack/release envelope', () => {
    const envelope = clickFreeEnvelope(1000, 100, 100);
    expect(envelope[0]).toBe(0);
    expect(envelope[999]).toBe(0);
    expect(envelope[500]).toBe(1);
    expect(Math.max(...envelope)).toBe(1);
    expect(envelope[50]).toBeCloseTo(0.5, 6);
    expect(clickFreeEnvelope(0, 10, 10)).toHaveLength(0);
  });

  it('detects discontinuities', () => {
    expect(maxSampleDelta(new Float32Array([0, 0, 1, 1]))).toBe(1);
    const smooth = fadeEdges(new Float32Array(256).fill(1), 48000, 5, 5);
    expect(maxSampleDelta(smooth)).toBeLessThan(0.05);
  });
});

describe('voice allocator', () => {
  it('steals the oldest voice at the polyphony ceiling', () => {
    const allocator = new VoiceAllocator(3);
    expect(allocator.allocate(60)).toEqual({ stolen: null, active: [60] });
    allocator.allocate(62);
    allocator.allocate(64);
    expect(allocator.allocate(65)).toEqual({ stolen: 60, active: [62, 64, 65] });
  });

  it('refreshes a repeated note without stealing', () => {
    const allocator = new VoiceAllocator(3);
    allocator.allocate(60);
    allocator.allocate(62);
    allocator.allocate(64);
    expect(allocator.allocate(62)).toEqual({ stolen: null, active: [60, 64, 62] });
  });

  it('releases notes and clears the pool', () => {
    const allocator = new VoiceAllocator(2);
    allocator.allocate(1);
    allocator.allocate(2);
    allocator.release(1);
    expect(allocator.voices).toEqual([2]);
    allocator.releaseAll();
    expect(allocator.voices).toEqual([]);
    const single = new VoiceAllocator(1);
    single.allocate(1);
    expect(single.allocate(2).stolen).toBe(1);
  });
});
