import { describe, expect, it } from 'vitest';
import {
  allRagaCount,
  nearestInScaleMidi,
  ragaGroups,
  revoicePhrase,
  shrutiRowsForScale,
} from '../components/studio/TheoryWorkbench';
import {
  lissajousNodeCount,
  lissajousPath,
  ratioToIntegers,
} from '../components/studio/HarmonicLissajous';

describe('theory workbench helpers', () => {
  it('snaps notes to the nearest scale pitch class', () => {
    const major = [0, 2, 4, 5, 7, 9, 11];
    expect(nearestInScaleMidi(61, major, 60)).toBe(60);
    expect(nearestInScaleMidi(63, major, 60)).toBe(62);
    expect(nearestInScaleMidi(60, major, 60)).toBe(60);
    expect(nearestInScaleMidi(66, major, 60)).toBe(65);
    // Tonic transposition: F# is in G major.
    expect(nearestInScaleMidi(66, major, 67)).toBe(66);
  });

  it('lowers the top voice of alternating chord groups', () => {
    const phrase = [
      { midi: 60, timeMs: 0 },
      { midi: 64, timeMs: 0 },
      { midi: 67, timeMs: 0 },
      { midi: 62, timeMs: 100 },
      { midi: 65, timeMs: 100 },
      { midi: 69, timeMs: 100 },
    ];
    const revoiced = revoicePhrase(phrase);
    expect(revoiced[0].midi).toBe(60);
    expect(revoiced[3].midi).toBe(62);
    expect(revoiced[5].midi).toBe(57);
  });

  it('builds shruti rows for a scale', () => {
    const rows = shrutiRowsForScale([0, 2, 4, 5, 7, 9, 11]);
    expect(rows).toHaveLength(7);
    expect(rows[0].justLabel).toBe('1/1');
    expect(rows[4].justLabel).toBe('3/2');
    expect(rows[4].tetCents).toBe(700);
    expect(Math.abs(rows[4].shrutiDeviation)).toBeLessThan(5);
  });

  it('exposes all 88 raga graphs grouped by tradition', () => {
    const groups = ragaGroups();
    expect(groups.map((group) => group.label)).toEqual([
      'Carnatic · 72 Melakarta',
      'Janya & Hindustani',
      'Western modes',
    ]);
    expect(groups[0].ragas).toHaveLength(72);
    expect(allRagaCount()).toBe(88);
  });
});

describe('harmonic Lissajous identity', () => {
  it('snaps intervals to small integer ratios', () => {
    expect(ratioToIntegers(1.5)).toEqual({ a: 3, b: 2 });
    expect(ratioToIntegers(1.25)).toEqual({ a: 5, b: 4 });
    expect(ratioToIntegers(2)).toEqual({ a: 2, b: 1 });
    expect(ratioToIntegers(0)).toEqual({ a: 1, b: 1 });
  });

  it('counts nodes and emits a closed SVG path', () => {
    expect(lissajousNodeCount(3, 2)).toBe(4);
    expect(lissajousNodeCount(1, 1)).toBe(1);
    const path = lissajousPath(3, 2, 0.4, { samples: 64 });
    expect(path.startsWith('M')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
    expect(path.split('L')).toHaveLength(65);
  });
});
