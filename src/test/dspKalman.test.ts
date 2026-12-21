import { describe, expect, it } from 'vitest';
import { BITRATE_LADDER } from '../lib/kalmanAbr';
import {
  KalmanBucy,
  LyapunovJitterBuffer,
  simulateJitterBuffer,
} from '../lib/dsp/kalmanAbr';

describe('Kalman-Bucy bandwidth estimator', () => {
  it('locks onto a steady bandwidth', () => {
    const filter = new KalmanBucy({ initialBandwidth: 128, measurementNoise: 100 });
    let estimate = filter.estimate();
    for (let i = 0; i < 60; i++) estimate = filter.step(500, 0.1);
    expect(estimate.bandwidth).toBeGreaterThan(470);
    expect(estimate.bandwidth).toBeLessThan(530);
    expect(estimate.uncertainty).toBeGreaterThan(0);
  });

  it('re-locks after a bandwidth cliff', () => {
    const filter = new KalmanBucy({ initialBandwidth: 128, measurementNoise: 80 });
    for (let i = 0; i < 40; i++) filter.step(600, 0.1);
    for (let i = 0; i < 40; i++) filter.step(90, 0.1);
    expect(filter.estimate().bandwidth).toBeLessThan(180);
  });

  it('stays below the 0.05 ms/chunk budget', () => {
    const filter = new KalmanBucy();
    const buffer = new LyapunovJitterBuffer({ chunkSeconds: 0.05 });
    const iterations = 4000;
    const started = performance.now();
    for (let i = 0; i < iterations; i++) {
      const estimate = filter.step(180 + 60 * Math.sin(i / 17), 0.05);
      buffer.regulate(estimate, 0.05);
    }
    const perChunk = (performance.now() - started) / iterations;
    expect(perChunk).toBeLessThan(0.05);
  });
});

describe('Lyapunov drift-plus-penalty jitter buffer', () => {
  it('picks a rung from the bitrate ladder and reports a bounded objective', () => {
    const buffer = new LyapunovJitterBuffer();
    const decision = buffer.regulate({ bandwidth: 300, trend: 2, uncertainty: 20 });
    expect(BITRATE_LADDER).toContain(decision.bitrate as (typeof BITRATE_LADDER)[number]);
    expect(Number.isFinite(decision.drift)).toBe(true);
    expect(decision.stallRisk).toBeGreaterThanOrEqual(0);
    expect(decision.stallRisk).toBeLessThanOrEqual(1);
  });

  it('prefetches on a rising link when the queue has headroom', () => {
    const buffer = new LyapunovJitterBuffer({ targetSeconds: 2, capacitySeconds: 30 });
    for (let i = 0; i < 24; i++) buffer.push(0.25);
    const decision = buffer.regulate({ bandwidth: 900, trend: 40, uncertainty: 10 });
    expect(decision.action).toBe('prefetch');
    expect(decision.prefetchChunks).toBeGreaterThan(0);
  });

  it('goes into emergency mode when the queue is nearly empty', () => {
    const buffer = new LyapunovJitterBuffer();
    for (let i = 0; i < 40; i++) buffer.pull(0.25);
    const decision = buffer.regulate({ bandwidth: 200, trend: 0, uncertainty: 30 });
    expect(decision.action).toBe('emergency');
    expect(decision.bitrate).toBe(BITRATE_LADDER[0]);
    expect(buffer.snapshot().underruns).toBeGreaterThan(0);
  });

  it('never exceeds capacity and simulates a tunnel burst without NaN', () => {
    const buffer = new LyapunovJitterBuffer({ capacitySeconds: 5 });
    buffer.push(100);
    expect(buffer.snapshot().bufferSeconds).toBe(5);
    const simulation = simulateJitterBuffer({ seconds: 24, burstAt: 8, burstFactor: 2.6 });
    expect(simulation.samples.length).toBe(240);
    expect(simulation.finalEstimate).toBeGreaterThan(0);
    for (const sample of simulation.samples) {
      expect(Number.isFinite(sample.buffer)).toBe(true);
      expect(Number.isFinite(sample.estimate)).toBe(true);
    }
  });
});
