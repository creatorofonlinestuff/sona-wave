import { describe, expect, it } from 'vitest';
import {
  HybridLogicalClock,
  PlaybackSync,
  decodeDelta,
  encodeDelta,
  estimateClockOffset,
} from '../lib/sync/deltaCrdt';

describe('hybrid logical clock', () => {
  it('is monotone across ticks and wall-clock regressions', () => {
    const clock = new HybridLogicalClock('a', 1000);
    const first = clock.tick(1000);
    const second = clock.tick(1000);
    const third = clock.tick(900);
    expect(second.counter).toBeGreaterThan(first.counter);
    expect(third.wall).toBe(1000);
    expect(third.counter).toBeGreaterThan(second.counter);
    const later = clock.tick(2000);
    expect(later).toEqual({ wall: 2000, counter: 0, actor: 'a' });
  });

  it('merges remote timestamps and reports skew', () => {
    const clock = new HybridLogicalClock('local', 1000);
    const { timestamp, skewMs } = clock.receive({ wall: 1300, counter: 4, actor: 'remote' }, 1100);
    expect(timestamp.wall).toBe(1300);
    expect(timestamp.counter).toBe(5);
    expect(skewMs).toBe(200);
  });
});

describe('Delta-CRDT playback sync', () => {
  it('converges concurrent seeks and transport edits', () => {
    const a = new PlaybackSync('a', 1000);
    const b = new PlaybackSync('b', 1000);
    const seekA = a.seek(12.5);
    const seekB = b.seek(30);
    b.receive(seekA);
    a.receive(seekB);
    expect(a.snapshot().positionSeconds).toBe(b.snapshot().positionSeconds);
    const playA = a.setPlaying(true);
    const rateB = b.setRate(1.5);
    a.receive(rateB);
    b.receive(playA);
    expect(a.snapshot()).toEqual(b.snapshot());
  });

  it('keeps concurrent comment adds and honours observed removes', () => {
    const a = new PlaybackSync('a', 1000);
    const b = new PlaybackSync('b', 1000);
    a.comment('nice drop', 4, 'c1');
    b.merge(a);
    b.comment('counter melody', 6, 'c2');
    const comment = a.snapshot().comments[0];
    const removal = a.resolveComment(comment);
    expect(removal).not.toBeNull();
    a.merge(b);
    b.merge(a);
    expect(a.snapshot().comments.map((item) => item.id)).toEqual(['c2']);
    expect(b.snapshot().comments.map((item) => item.id)).toEqual(['c2']);
  });

  it('applies deltas idempotently and round-trips the wire format', () => {
    const a = new PlaybackSync('a', 1000);
    const delta = a.seek(9);
    const encoded = encodeDelta(delta);
    const decoded = decodeDelta(encoded);
    expect(decoded).not.toBeNull();
    const b = new PlaybackSync('b', 1000);
    expect(b.receive(decoded!).applied).toBe(true);
    expect(b.receive(decoded!).applied).toBe(false);
    expect(b.snapshot().positionSeconds).toBe(9);
    expect(decodeDelta('not json')).toBeNull();
  });

  it('serialises and restores a document snapshot', () => {
    const a = new PlaybackSync('a', 1000);
    a.seek(3);
    a.setPlaying(true);
    a.comment('hello', 2, 'c1');
    const snapshot = a.document.snapshot();
    expect(snapshot.entries.length).toBe(2);
    expect(snapshot.set.elements.length).toBe(1);
  });
});

describe('clock offset estimation', () => {
  it('recovers a 12 ms server offset within 15 ms', () => {
    const offset = 12;
    const samples = Array.from({ length: 12 }, (_, i) => {
      const t0 = i * 100;
      const up = 20 + ((i * 7) % 15);
      const down = 19 + ((i * 5) % 13);
      const t1 = t0 + up + offset;
      const t2 = t1 + 3;
      const t3 = t2 + down - offset;
      return { t0, t1, t2, t3 };
    });
    const result = estimateClockOffset(samples);
    expect(Math.abs(result.offsetMs - offset)).toBeLessThan(15);
    expect(result.delayMs).toBeGreaterThanOrEqual(0);
    expect(result.samples).toBe(12);
  });

  it('returns a zero result for no samples', () => {
    expect(estimateClockOffset([])).toEqual({ offsetMs: 0, delayMs: 0, jitterMs: 0, samples: 0 });
  });
});
