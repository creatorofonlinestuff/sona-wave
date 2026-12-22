import { describe, expect, it } from 'vitest';
import {
  groupNoteEvents,
  parallelPerfects,
  runLiveMusicCheck,
  timingJitter,
  tuningDrift,
  vivadiNotes,
  voiceLeadingDistance,
} from '../lib/musicMath/liveMusicCheck';

const MAJOR = [0, 2, 4, 5, 7, 9, 11];

describe('vivadi / off-scale detection', () => {
  it('flags pitch classes outside the scale', () => {
    expect(vivadiNotes([0, 4, 6, 9], MAJOR, 0)).toEqual([6]);
    expect(vivadiNotes([0, 2, 4, 5, 7, 9, 11], MAJOR, 0)).toEqual([]);
  });

  it('transposes the allowed set to the tonic', () => {
    expect(vivadiNotes([2, 6, 9], MAJOR, 2)).toEqual([]);
    expect(vivadiNotes([3], MAJOR, 2)).toEqual([3]);
  });
});

describe('parallel perfect intervals', () => {
  it('finds parallel fifths and octaves', () => {
    expect(parallelPerfects([[60, 64, 67], [62, 66, 69]]).some((item) => item.kind === 'fifth')).toBe(
      true,
    );
    const octaves = parallelPerfects([[60, 72], [62, 74]]);
    expect(octaves[0]?.kind).toBe('octave');
    expect(octaves[0]?.fromInterval).toBe(0);
  });

  it('ignores oblique motion and non-perfect intervals', () => {
    expect(parallelPerfects([[60, 67], [60, 69]])).toEqual([]);
    expect(parallelPerfects([[60, 64], [62, 66]])).toEqual([]);
    expect(parallelPerfects([[60, 64, 67]])).toEqual([]);
  });
});

describe('voice leading, tuning and timing', () => {
  it('measures leap distance per voice', () => {
    const report = voiceLeadingDistance([60, 64, 67], [62, 65, 69]);
    expect(report.leaps).toEqual([2, 1, 2]);
    expect(report.total).toBe(5);
    expect(report.maxLeap).toBe(2);
    expect(report.average).toBeCloseTo(5 / 3, 12);
    expect(voiceLeadingDistance([], []).maxLeap).toBe(0);
  });

  it('reports tuning drift in cents', () => {
    const drift = tuningDrift([440, 441], [440, 440]);
    expect(drift.deviations[0]).toBeCloseTo(0, 9);
    expect(drift.deviations[1]).toBeCloseTo(1200 * Math.log2(441 / 440), 6);
    expect(drift.meanCents).toBeGreaterThan(0);
    expect(drift.maxCents).toBeGreaterThan(drift.meanCents);
    expect(tuningDrift([], []).deviations).toEqual([]);
  });

  it('reports rhythmic offsets against a grid', () => {
    const jitter = timingJitter([0, 250, 505, 750], 250);
    expect(jitter.offsets).toEqual([0, 0, 5, 0]);
    expect(jitter.meanOffsetMs).toBeCloseTo(1.25, 9);
    expect(jitter.meanAbsoluteMs).toBeCloseTo(1.25, 9);
    expect(jitter.maxMs).toBe(5);
    expect(jitter.stdMs).toBeGreaterThan(0);
    expect(timingJitter([1, 2], 0).offsets).toEqual([]);
  });

  it('groups simultaneous notes into chords', () => {
    expect(
      groupNoteEvents([
        { midi: 60, timeMs: 0 },
        { midi: 64, timeMs: 10 },
        { midi: 67, timeMs: 100 },
      ]),
    ).toEqual([[60, 64], [67]]);
  });
});

describe('live music check aggregation', () => {
  it('asks for input when idle', () => {
    const issues = runLiveMusicCheck({ notes: [], scaleIntervals: MAJOR });
    expect(issues).toHaveLength(1);
    expect(issues[0].id).toBe('live-idle');
  });

  it('passes an in-scale phrase', () => {
    const issues = runLiveMusicCheck({
      notes: [
        { midi: 60, timeMs: 0 },
        { midi: 64, timeMs: 200 },
        { midi: 67, timeMs: 400 },
      ],
      scaleIntervals: MAJOR,
    });
    expect(issues.some((issue) => issue.id === 'live-in-scale')).toBe(true);
    expect(issues.some((issue) => issue.id === 'live-vivadi')).toBe(false);
  });

  it('offers one-click fixes for vivadi notes and parallel perfects', () => {
    const issues = runLiveMusicCheck({
      notes: [
        { midi: 60, timeMs: 0 },
        { midi: 64, timeMs: 2 },
        { midi: 67, timeMs: 4 },
        { midi: 62, timeMs: 100 },
        { midi: 66, timeMs: 102 },
        { midi: 69, timeMs: 104 },
      ],
      heldNotes: [61],
      scaleIntervals: MAJOR,
    });
    const vivadi = issues.find((issue) => issue.id === 'live-vivadi');
    expect(vivadi?.fix?.kind).toBe('snap-scale');
    const parallels = issues.find((issue) => issue.id === 'live-parallels');
    expect(parallels?.fix?.kind).toBe('revoice');
  });

  it('warns on a large leap, tuning drift and timing jitter', () => {
    const issues = runLiveMusicCheck({
      notes: [
        { midi: 60, timeMs: 0 },
        { midi: 84, timeMs: 200 },
        { midi: 62, timeMs: 320 },
        { midi: 86, timeMs: 500 },
        { midi: 64, timeMs: 790 },
      ],
      scaleIntervals: MAJOR,
      gridMs: 250,
      measuredHz: [445],
      expectedHz: [440],
    });
    expect(issues.some((issue) => issue.id === 'live-leap')).toBe(true);
    expect(issues.find((issue) => issue.id === 'live-tuning')?.fix?.kind).toBe('retune');
    expect(issues.find((issue) => issue.id === 'live-jitter')?.fix?.kind).toBe('quantize');
  });
});
