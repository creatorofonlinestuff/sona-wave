import { describe, expect, it } from 'vitest';
import { getScale } from '../lib/harmony';
import type { Chord } from '../lib/harmony';
import { checkHarmony, checkMelody, checkMix, spectralBands } from '../lib/musicCheck';
import type { MixStats } from '../lib/musicCheck';
import type { TrackNote } from '../lib/producer';

function chord(notes: number[], root = notes[0]): Chord {
  return {
    degree: 0,
    name: 'test',
    roman: 'I',
    swara: 'Sa',
    rootMidi: root,
    notes,
    inversion: 0,
    tension: 0,
  };
}

describe('Music Check', () => {
  it('flags parallel fifths and low-end clashes', () => {
    const issues = checkHarmony([chord([60, 67]), chord([62, 69])]);
    expect(issues.some((issue) => issue.id === 'parallels')).toBe(true);
    const low = checkHarmony([chord([40, 43])]);
    expect(low.some((issue) => issue.id === 'low-intervals')).toBe(true);
  });

  it('notes an unresolved leading tone', () => {
    const scale = getScale('major');
    const issues = checkHarmony([chord([59, 62, 65]), chord([55, 59, 62])], {
      scale,
      tonicMidi: 60,
    });
    expect(issues.some((issue) => issue.id === 'leading-tone')).toBe(true);
  });

  it('judges melody range and leap balance', () => {
    const melody: TrackNote[] = [
      { step: 0, midi: 60, length: 1, velocity: 80, offset: 0 },
      { step: 1, midi: 72, length: 1, velocity: 80, offset: 0 },
      { step: 2, midi: 85, length: 1, velocity: 80, offset: 0 },
    ];
    const issues = checkMelody(melody);
    expect(issues.some((issue) => issue.id === 'melody-range' && issue.severity === 'warn')).toBe(true);
    expect(issues.some((issue) => issue.id === 'melody-leaps')).toBe(true);
  });

  it('aggregates log-spectrum bands', () => {
    const spectrum = new Array(48).fill(0);
    spectrum[0] = 1;
    spectrum[20] = 1;
    const bands = spectralBands(spectrum);
    expect(bands.sub).toBeCloseTo(0.5, 5);
    expect(bands.mid).toBeCloseTo(0.5, 5);
    expect(bands.air).toBe(0);
  });

  it('catches clipping, mono risk and over-compression', () => {
    const stats: MixStats = {
      momentaryLufs: -8,
      shortTermLufs: -8,
      integratedLufs: -8,
      truePeakDbtp: 0.4,
      correlation: -0.4,
      crestFactor: 3,
      bands: { sub: 0.4, low: 0.3, mid: 0.2, presence: 0.08, air: 0.02 },
    };
    const issues = checkMix(stats);
    expect(issues.some((issue) => issue.id === 'mix-clipping')).toBe(true);
    expect(issues.some((issue) => issue.id === 'mix-phase')).toBe(true);
    expect(issues.some((issue) => issue.id === 'mix-crest')).toBe(true);
    expect(issues.some((issue) => issue.id === 'mix-low-heavy')).toBe(true);
  });
});
