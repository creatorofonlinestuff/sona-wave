import { describe, expect, it } from 'vitest';
import { GUITAR_TUNINGS, findChordVoicing, fretMidi, noteAtFret } from '../lib/guitar';
import { pitchClassMask, maskToPcs } from '../lib/tuning';

describe('guitar fretboard model', () => {
  it('ships standard, alternate and Carnatic tunings', () => {
    expect(GUITAR_TUNINGS.map((tuning) => tuning.id)).toEqual(
      expect.arrayContaining(['standard', 'drop-d', 'dadgad', 'open-g', 'sa-pa']),
    );
    const standard = GUITAR_TUNINGS[0];
    expect(standard.strings).toEqual([40, 45, 50, 55, 59, 64]);
    expect(fretMidi(standard, 0, 3)).toBe(43);
    expect(noteAtFret(standard, 0, 3)).toBe('G2');
  });

  it('finds a compact C major voicing rooted in the bass', () => {
    const standard = GUITAR_TUNINGS[0];
    const pcs = maskToPcs(pitchClassMask([0, 4, 7]));
    const voicing = findChordVoicing(pcs, 0, standard);
    expect(voicing).not.toBeNull();
    expect(voicing!.sounded).toBeGreaterThanOrEqual(4);
    const played = voicing!.frets
      .map((fret, stringIndex) => (fret >= 0 ? (standard.strings[stringIndex] + fret) % 12 : null))
      .filter((pc): pc is number => pc !== null);
    expect(played.every((pc) => pcs.includes(pc))).toBe(true);
    expect(played[0]).toBe(0);
  });

  it('returns null for impossible pitch collections', () => {
    const standard = GUITAR_TUNINGS[0];
    expect(findChordVoicing([11], 11, standard, 2)).toBeNull();
  });
});
