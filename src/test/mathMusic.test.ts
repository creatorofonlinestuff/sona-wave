import { describe, expect, it } from 'vitest';
import {
  MATH_MODELS,
  euclideanRhythm,
  expandLSystem,
  fibonacci,
  generateMathArrangement,
  goldenPositions,
  logisticSequence,
  markovWalk,
} from '../lib/mathMusic';
import { mulberry32 } from '../lib/random';

describe('mathematical primitives', () => {
  it('distributes Euclidean onsets evenly', () => {
    expect(euclideanRhythm(4, 16)).toEqual([
      1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0,
    ]);
    const count = (pattern: number[]) => pattern.reduce((sum, value) => sum + value, 0);
    expect(count(euclideanRhythm(3, 8))).toBe(3);
    expect(count(euclideanRhythm(5, 16))).toBe(5);
  });

  it('keeps the Markov walk in range and deterministic', () => {
    const a = markovWalk(7, 32, mulberry32(42));
    const b = markovWalk(7, 32, mulberry32(42));
    expect(a).toEqual(b);
    expect(a.every((degree) => degree >= 0 && degree < 7)).toBe(true);
  });

  it('keeps the logistic map bounded and sensitive to r', () => {
    const a = logisticSequence(0.21, 3.5, 20);
    const b = logisticSequence(0.21, 3.99, 20);
    expect(a.every((value) => value > 0 && value < 1)).toBe(true);
    expect(a).not.toEqual(b);
  });

  it('expands an L-system deterministically', () => {
    expect(expandLSystem('M', { M: 'M L M', L: 'R M' }, 1)).toBe('M L M');
    expect(expandLSystem('M', { M: 'M L M', L: 'R M' }, 2)).toBe('M L M R M M L M');
  });

  it('keeps golden positions inside the bar and Fibonacci exact', () => {
    expect(fibonacci(10)).toBe(55);
    expect(goldenPositions(12, 16).every((position) => position >= 0 && position < 16)).toBe(true);
  });
});

describe('math music maker', () => {
  it('is deterministic for every model', () => {
    for (const { id } of MATH_MODELS) {
      const params = { model: id, seed: 9, density: 0.6, chaos: 0.45 };
      const a = generateMathArrangement(params);
      const b = generateMathArrangement(params);
      expect(a.arrangement.melody).toEqual(b.arrangement.melody);
      expect(a.formula.length).toBeGreaterThan(0);
    }
  });

  it('produces playable 16-step material', () => {
    for (const { id } of MATH_MODELS) {
      const result = generateMathArrangement({ model: id, seed: 3, density: 0.5, chaos: 0.5 });
      expect(result.arrangement.melody.length).toBeGreaterThan(0);
      for (const row of Object.values(result.arrangement.drums)) expect(row).toHaveLength(16);
      for (const note of result.arrangement.melody) {
        expect(note.step).toBeGreaterThanOrEqual(0);
        expect(note.step).toBeLessThan(16);
      }
    }
  });

  it('changes when the seed changes', () => {
    const a = generateMathArrangement({ model: 'markov', seed: 1, density: 0.5, chaos: 0.5 });
    const b = generateMathArrangement({ model: 'markov', seed: 2, density: 0.5, chaos: 0.5 });
    expect(JSON.stringify(a.arrangement.melody)).not.toEqual(
      JSON.stringify(b.arrangement.melody),
    );
  });
});
