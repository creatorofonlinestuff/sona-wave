import { describe, expect, it } from 'vitest';
import {
  ALL_RAGAS,
  JANYA_RAGAS,
  MELAKARTA_RAGAS,
  WESTERN_RAGA_GRAPHS,
  chordPcSet,
  cosineSimilarity,
  getRagaGraph,
  intervalVector,
  melakartaScale,
  parseRoman,
  ragaChordCompatibility,
  ragaGraphStats,
  rankRagasByChord,
  romanProgression,
  romanRoot,
  romanToPitchClasses,
  tonnetzDistance,
  tonnetzPath,
  tritoneSubstitute,
  validateRagaGraph,
} from '../lib/musicMath/ragaHarmonyGraph';

describe('72 melakarta janaka ragas', () => {
  it('generates all 72 unique seven-note scales', () => {
    expect(MELAKARTA_RAGAS).toHaveLength(72);
    const names = new Set(MELAKARTA_RAGAS.map((raga) => raga.name));
    expect(names.size).toBe(72);
    for (const raga of MELAKARTA_RAGAS) {
      expect(raga.scale).toHaveLength(7);
      expect(new Set(raga.scale).size).toBe(7);
      expect(raga.scale).toContain(0);
      expect(raga.scale).toContain(7);
    }
  });

  it('reproduces known melakarta scales', () => {
    expect(melakartaScale(15)).toEqual([0, 1, 4, 5, 7, 8, 11]); // Mayamalavagowla
    expect(melakartaScale(29)).toEqual([0, 2, 4, 5, 7, 9, 11]); // Shankarabharanam
    expect(melakartaScale(65)).toEqual([0, 2, 4, 6, 7, 9, 11]); // Kalyani
    expect(melakartaScale(72)).toEqual([0, 3, 4, 6, 7, 10, 11]); // Rasikapriya
  });

  it('builds connected graphs with valid arohana and avarohana', () => {
    for (const raga of MELAKARTA_RAGAS) {
      const validation = validateRagaGraph(raga);
      expect(validation.issues, `${raga.name}: ${validation.issues.join(', ')}`).toEqual([]);
      expect(validation.valid).toBe(true);
      expect(ragaGraphStats(raga).connected).toBe(true);
      expect(raga.edges.some((edge) => edge.direction === 'arohana')).toBe(true);
      expect(raga.edges.some((edge) => edge.direction === 'avarohana')).toBe(true);
    }
  });

  it('keeps curated janya and Western graphs valid', () => {
    expect(JANYA_RAGAS.length).toBeGreaterThanOrEqual(8);
    expect(WESTERN_RAGA_GRAPHS).toHaveLength(7);
    for (const raga of [...JANYA_RAGAS, ...WESTERN_RAGA_GRAPHS]) {
      expect(validateRagaGraph(raga).valid, raga.name).toBe(true);
    }
    expect(getRagaGraph('hamsadhwani')?.scale).toEqual([0, 2, 4, 7, 11]);
    expect(getRagaGraph('yaman')?.vadi).toBe(4);
  });
});

describe('Roman numerals and secondary dominants', () => {
  it('parses numerals, qualities and extensions', () => {
    expect(parseRoman('I')?.degree).toBe(0);
    expect(parseRoman('vi')?.quality).toBe('minor');
    expect(parseRoman('V7')?.extension).toBe('7');
    expect(parseRoman('vii°')?.quality).toBe('dim');
    expect(parseRoman('V7/V')?.secondary?.degree).toBe(4);
    expect(parseRoman('bII7')?.accidental).toBe(-1);
    expect(parseRoman('nonsense')).toBeNull();
  });

  it('spells diatonic and secondary chords in a key', () => {
    expect(romanToPitchClasses('I', 0)).toEqual([0, 4, 7]);
    expect(romanToPitchClasses('IV', 0)).toEqual([0, 5, 9]);
    expect(romanToPitchClasses('V', 0)).toEqual([2, 7, 11]);
    expect(romanToPitchClasses('vi', 0)).toEqual([0, 4, 9]);
    expect(romanToPitchClasses('V7', 0)).toEqual([2, 5, 7, 11]);
    expect(romanToPitchClasses('V7/V', 0)).toEqual([0, 2, 6, 9]);
    expect(romanToPitchClasses('bII7', 0)).toEqual([1, 5, 8, 11]);
    expect(romanRoot('vi', 0)).toBe(9);
  });

  it('is transposition-equivariant', () => {
    for (const roman of ['I', 'IV', 'V7', 'vi', 'V7/V', 'bII7']) {
      const inC = romanToPitchClasses(roman, 0);
      const inD = romanToPitchClasses(roman, 2);
      expect(inD).toEqual(inC.map((pc) => (pc + 2) % 12).sort((a, b) => a - b));
    }
  });

  it('maps a I-IV-V-vi progression to pitch-class sets', () => {
    expect(romanProgression(['I', 'IV', 'V', 'vi'], 0)).toEqual([
      [0, 4, 7],
      [0, 5, 9],
      [2, 7, 11],
      [0, 4, 9],
    ]);
  });

  it('tritone-substitutes a dominant seventh', () => {
    expect(tritoneSubstitute(romanToPitchClasses('V7', 0))).toEqual([1, 5, 8, 11]);
  });
});

describe('Tonnetz geodesics', () => {
  it('is a metric on the pitch-class Tonnetz', () => {
    for (let a = 0; a < 12; a++) {
      expect(tonnetzDistance(a, a)).toBe(0);
      for (let b = 0; b < 12; b++) {
        expect(tonnetzDistance(a, b)).toBe(tonnetzDistance(b, a));
        expect(tonnetzDistance(a, b)).toBeLessThanOrEqual(6);
      }
    }
    for (let a = 0; a < 12; a++) {
      for (let b = 0; b < 12; b++) {
        for (let c = 0; c < 12; c++) {
          expect(tonnetzDistance(a, c)).toBeLessThanOrEqual(
            tonnetzDistance(a, b) + tonnetzDistance(b, c),
          );
        }
      }
    }
  });

  it('moves by fifths and major thirds in one step', () => {
    expect(tonnetzDistance(0, 7)).toBe(1);
    expect(tonnetzDistance(0, 4)).toBe(1);
    expect(tonnetzDistance(0, 2)).toBe(2);
    const path = tonnetzPath(0, 2);
    expect(path[0]).toBe(0);
    expect(path[path.length - 1]).toBe(2);
    expect(path.length - 1).toBe(tonnetzDistance(0, 2));
  });
});

describe('interval vectors and raga-chord compatibility', () => {
  it('counts interval classes of a major triad', () => {
    expect(intervalVector([0, 4, 7])).toEqual([0, 0, 1, 1, 1, 0]);
    expect(intervalVector([0, 4, 7, 11])).toEqual([1, 0, 1, 2, 2, 0]);
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 12);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  });

  it('scores an exact raga collection as a perfect match', () => {
    const kalyani = getRagaGraph('melakarta-65');
    expect(kalyani).toBeDefined();
    const chord = kalyani?.scale ?? [];
    const result = ragaChordCompatibility(kalyani!, chord);
    expect(result.weightedJaccard).toBeCloseTo(1, 12);
    expect(result.intervalCosine).toBeCloseTo(1, 12);
    expect(result.score).toBeCloseTo(1, 12);
    expect(result.chordCoverage).toBe(1);
  });

  it('prefers scale tones over chromatic outsiders', () => {
    const kalyani = getRagaGraph('melakarta-65')!;
    const inside = ragaChordCompatibility(kalyani, [0, 4, 7]);
    const outside = ragaChordCompatibility(kalyani, [1, 5, 8]);
    expect(inside.score).toBeGreaterThan(outside.score);
    expect(inside.sharedPcs).toEqual([0, 4, 7]);
    expect(outside.chordCoverage).toBe(0);
  });

  it('ranks all ragas by descending compatibility', () => {
    const ranked = rankRagasByChord([0, 4, 7], 8);
    expect(ranked).toHaveLength(8);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].compatibility.score).toBeGreaterThanOrEqual(
        ranked[i].compatibility.score,
      );
    }
    expect(ALL_RAGAS.length).toBe(72 + JANYA_RAGAS.length + 7);
  });

  it('normalises chord pitch classes', () => {
    expect(chordPcSet([60, 64, 67, 72])).toEqual([0, 4, 7]);
  });
});
