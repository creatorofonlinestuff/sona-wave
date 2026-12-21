import { describe, expect, it } from 'vitest';
import {
  SchedulingGuard,
  createWorkletGuard,
  createWorkletGuardProcessorSource,
  simulateSchedulingGuard,
} from '../lib/audio/workletGuard';
import { LookaheadScheduler } from '../lib/audio/scheduler';

describe('scheduling guard', () => {
  it('starts locked with an empty window', () => {
    const metrics = new SchedulingGuard().metrics();
    expect(metrics).toMatchObject({
      ticks: 0,
      underruns: 0,
      health: 'locked',
      recommendedLookaheadMs: 20,
    });
  });

  it('measures lateness in milliseconds', () => {
    const guard = new SchedulingGuard();
    guard.record(1, 1.005, { blockDuration: 0.0116 });
    const metrics = guard.metrics();
    expect(metrics.ticks).toBe(1);
    expect(metrics.lateTicks).toBe(1);
    expect(metrics.underruns).toBe(0);
    expect(metrics.p95JitterMs).toBeCloseTo(5, 6);
    expect(metrics.driftMs).toBeCloseTo(5, 6);
    expect(metrics.health).toBe('drifting');
  });

  it('flags a missed render quantum as an underrun', () => {
    const guard = new SchedulingGuard();
    guard.record(1, 1.02, { blockDuration: 0.0116 });
    const metrics = guard.metrics();
    expect(metrics.underruns).toBe(1);
    expect(metrics.health).toBe('starved');
    expect(metrics.recommendedLookaheadMs).toBeGreaterThanOrEqual(20);
    expect(metrics.recommendedLookaheadMs).toBeLessThanOrEqual(500);
  });

  it('keeps a bounded ring buffer and ignores non-finite timestamps', () => {
    const guard = new SchedulingGuard({ capacity: 8 });
    for (let index = 0; index < 40; index++) guard.record(index, index + 0.001);
    guard.record(Number.NaN, 1);
    expect(guard.size).toBe(8);
    expect(guard.metrics().ticks).toBe(8);
    guard.reset();
    expect(guard.size).toBe(0);
  });

  it('simulates a deterministic, dropout-free trace', () => {
    const first = simulateSchedulingGuard(7);
    const second = simulateSchedulingGuard(7);
    const other = simulateSchedulingGuard(11);
    expect(second).toEqual(first);
    expect(first.ticks).toBe(96);
    expect(first.underruns).toBe(0);
    expect(first.health).not.toBe('starved');
    expect(first.recommendedLookaheadMs).toBeGreaterThanOrEqual(20);
    expect(first.recommendedLookaheadMs).toBeLessThanOrEqual(500);
    expect(other.p95JitterMs).not.toBe(first.p95JitterMs);
  });

  it('exposes guard metrics from the look-ahead scheduler', () => {
    const scheduler = new LookaheadScheduler(
      () => 0,
      () => 0.1,
      () => undefined,
    );
    expect(scheduler.getGuardMetrics().ticks).toBe(0);
    expect(scheduler.getGuardMetrics().health).toBe('locked');
  });
});

describe('AudioWorklet bridge', () => {
  it('emits a processor that registers itself', () => {
    const source = createWorkletGuardProcessorSource();
    expect(source).toContain('registerProcessor');
    expect(source).toContain('sona-guard');
    expect(source).toContain('extends AudioWorkletProcessor');
  });

  it('returns null without Web Audio', async () => {
    await expect(createWorkletGuard(null)).resolves.toBeNull();
  });
});
