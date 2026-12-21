import { describe, expect, it } from 'vitest';
import {
  CountMinSketch,
  HyperLogLog,
  StreamTelemetry,
  murmur3,
} from '../lib/sync/sketches';

describe('MurmurHash3', () => {
  it('is deterministic and sensitive to input', () => {
    expect(murmur3('sonawave')).toBe(murmur3('sonawave'));
    expect(murmur3('sonawave')).not.toBe(murmur3('sonawavf'));
    expect(murmur3('sonawave', 7)).not.toBe(murmur3('sonawave', 8));
    expect(murmur3(new Uint8Array([1, 2, 3]))).toBe(murmur3(new TextEncoder().encode('\u0001\u0002\u0003')));
    expect(murmur3('')).toBeGreaterThanOrEqual(0);
  });
});

describe('HyperLogLog', () => {
  it('counts small cardinalities accurately', () => {
    const sketch = new HyperLogLog(12);
    for (let i = 0; i < 100; i++) sketch.add(`id-${i}`);
    expect(Math.abs(sketch.count() - 100) / 100).toBeLessThan(0.15);
  });

  it('counts 20k distinct values within 5%', () => {
    const sketch = new HyperLogLog(12);
    for (let i = 0; i < 20000; i++) sketch.add(`listener-${i}`);
    const estimate = sketch.count();
    expect(Math.abs(estimate - 20000) / 20000).toBeLessThan(0.05);
  });

  it('merges to the union and round-trips through bytes', () => {
    const a = new HyperLogLog(12);
    const b = new HyperLogLog(12);
    for (let i = 0; i < 8000; i++) a.add(`x-${i}`);
    for (let i = 4000; i < 12000; i++) b.add(`x-${i}`);
    a.merge(b);
    expect(Math.abs(a.count() - 12000) / 12000).toBeLessThan(0.06);
    const restored = HyperLogLog.fromBytes(a.toBytes());
    expect(restored.count()).toBeCloseTo(a.count(), 5);
  });

  it('handles duplicates and empty sketches', () => {
    const sketch = new HyperLogLog(8);
    expect(sketch.count()).toBe(0);
    for (let i = 0; i < 50; i++) sketch.add('same');
    expect(sketch.count()).toBeLessThan(3);
  });
});

describe('Count-Min Sketch', () => {
  it('never underestimates and ranks heavy hitters', () => {
    const sketch = new CountMinSketch(512, 5);
    for (let i = 0; i < 100; i++) sketch.add('heavy');
    for (let i = 0; i < 40; i++) sketch.add('medium');
    for (let i = 0; i < 5000; i++) sketch.add(`noise-${i % 300}`);
    expect(sketch.estimate('heavy')).toBeGreaterThanOrEqual(100);
    expect(sketch.estimate('medium')).toBeGreaterThanOrEqual(40);
    expect(sketch.estimate('heavy')).toBeGreaterThan(sketch.estimate('medium'));
    expect(sketch.estimate('missing')).toBeLessThan(sketch.estimate('medium'));
    const error = sketch.estimate('heavy') - 100;
    expect(error).toBeLessThanOrEqual(sketch.total / 512 + 5);
  });

  it('supports conservative updates, merge and decay', () => {
    const a = new CountMinSketch(256, 4);
    const b = new CountMinSketch(256, 4);
    a.addConservative('x', 10);
    b.addConservative('x', 6);
    expect(a.estimate('x')).toBeGreaterThanOrEqual(10);
    a.merge(b);
    expect(a.estimate('x')).toBeGreaterThanOrEqual(16);
    const before = a.estimate('x');
    a.decay(0.5);
    expect(a.estimate('x')).toBeLessThanOrEqual(before);
    const restored = CountMinSketch.fromBytes(a.toBytes());
    expect(restored.estimate('x')).toBe(a.estimate('x'));
  });
});

describe('StreamTelemetry', () => {
  it('estimates unique listeners and merges sessions', () => {
    const first = new StreamTelemetry(10, 256, 4);
    const second = new StreamTelemetry(10, 256, 4);
    for (let i = 0; i < 640; i++) {
      (i % 2 === 0 ? first : second).record(`listener-${i % 120}`, [64, 128, 192, 256][i % 4], 1024);
    }
    first.merge(second);
    const snapshot = first.snapshot();
    expect(Math.abs(snapshot.uniqueListeners - 120) / 120).toBeLessThan(0.1);
    expect(snapshot.totalEvents).toBe(640);
    expect(snapshot.topBitrate).not.toBeNull();
  });
});
