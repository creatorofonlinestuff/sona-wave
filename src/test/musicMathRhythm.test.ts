import { describe, expect, it } from 'vitest';
import {
  TALAS,
  bjorklund,
  getTala,
  isMaximallyEven,
  onsetGaps,
  polyrhythm,
  rotatePattern,
  talaAccents,
  talaPattern,
  talaWithEuclidean,
  vibhagaStarts,
} from '../lib/musicMath/rhythmLattice';

describe('Bjorklund Euclidean rhythms', () => {
  it('reproduces canonical necklaces', () => {
    expect(bjorklund(3, 8)).toEqual([1, 0, 0, 1, 0, 0, 1, 0]);
    expect(bjorklund(5, 8)).toEqual([1, 0, 1, 1, 0, 1, 1, 0]);
    expect(bjorklund(2, 5)).toEqual([1, 0, 1, 0, 0]);
    expect(bjorklund(4, 16)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
    expect(bjorklund(0, 7)).toEqual(new Array(7).fill(0));
    expect(bjorklund(7, 7)).toEqual(new Array(7).fill(1));
    expect(bjorklund(0, 0)).toEqual([]);
  });

  it('always returns k onsets in n steps, maximally even', () => {
    for (let steps = 1; steps <= 24; steps++) {
      for (let pulses = 0; pulses <= steps; pulses++) {
        const pattern = bjorklund(pulses, steps);
        expect(pattern).toHaveLength(steps);
        expect(pattern.reduce((sum, value) => sum + value, 0)).toBe(pulses);
        expect(isMaximallyEven(pattern), `E(${pulses},${steps})`).toBe(true);
      }
    }
  });

  it('rotates without changing the number of onsets', () => {
    const pattern = bjorklund(5, 13);
    for (let rotation = 0; rotation < 13; rotation++) {
      const rotated = rotatePattern(pattern, rotation);
      expect(rotated.reduce((sum, value) => sum + value, 0)).toBe(5);
      expect(isMaximallyEven(rotated)).toBe(true);
    }
    expect(rotatePattern(pattern, 13)).toEqual(pattern);
    expect(rotatePattern(pattern, -1)).toEqual(rotatePattern(pattern, 12));
  });

  it('reports cyclic onset gaps', () => {
    expect(onsetGaps([1, 0, 0, 1, 0, 0, 1, 0])).toEqual([3, 3, 2]);
    expect(onsetGaps(new Array(4).fill(0))).toEqual([]);
  });
});

describe('tala cycles', () => {
  it('defines the requested Hindustani talas with consistent vibhagas', () => {
    expect(TALAS.map((tala) => [tala.name, tala.matras])).toEqual([
      ['Teental', 16],
      ['Jhoomra', 14],
      ['Rupak', 7],
      ['Jhaptal', 10],
      ['Dadra', 6],
    ]);
    for (const tala of TALAS) {
      expect(tala.vibhagas.reduce((sum, size) => sum + size, 0)).toBe(tala.matras);
      expect(tala.bols).toHaveLength(tala.matras);
      expect(vibhagaStarts(tala)[0]).toBe(0);
      for (const matra of [...tala.tali, ...tala.khali]) {
        expect(matra).toBeLessThan(tala.matras);
      }
    }
    expect(getTala('teental').matras).toBe(16);
    expect(getTala('missing').id).toBe('teental');
  });

  it('accentuates sam, tali, khali and ordinary matras in order', () => {
    for (const tala of TALAS) {
      const accents = talaAccents(tala);
      expect(accents).toHaveLength(tala.matras);
      expect(accents[tala.sam]).toBe(1);
      for (const matra of tala.tali) expect(accents[matra]).toBeGreaterThanOrEqual(0.72);
      for (const matra of tala.khali) expect(accents[matra]).toBeGreaterThanOrEqual(0.45);
    }
    expect(talaPattern(getTala('dadra'), 2)).toHaveLength(12);
  });

  it('combines Euclidean gates with tala accents', () => {
    const teental = getTala('teental');
    const result = talaWithEuclidean(teental, 4);
    expect(result.steps).toBe(16);
    expect(result.euclid).toEqual(bjorklund(4, 16));
    expect(result.combined.filter((value) => value > 0)).toHaveLength(4);
    result.combined.forEach((value, index) => {
      if (!result.euclid[index]) expect(value).toBe(0);
      else expect(value).toBe(result.accents[index]);
    });
  });
});

describe('polyrhythm lattice', () => {
  it('spaces 3:4 and 4:5 on their LCM grid', () => {
    const threeFour = polyrhythm(3, 4);
    expect(threeFour.grid).toBe(12);
    expect(threeFour.onsetsA).toEqual([0, 4, 8]);
    expect(threeFour.onsetsB).toEqual([0, 3, 6, 9]);
    expect(threeFour.combined[0]).toBe(3);

    const fourFive = polyrhythm(4, 5);
    expect(fourFive.grid).toBe(20);
    expect(fourFive.onsetsA).toEqual([0, 5, 10, 15]);
    expect(fourFive.onsetsB).toEqual([0, 4, 8, 12, 16]);
  });

  it('coincides at the start of every polyrhythm', () => {
    for (let a = 1; a <= 9; a++) {
      for (let b = 1; b <= 9; b++) {
        const result = polyrhythm(a, b);
        expect(result.onsetsA[0]).toBe(0);
        expect(result.onsetsB[0]).toBe(0);
        expect(result.grid % a).toBe(0);
        expect(result.grid % b).toBe(0);
      }
    }
  });
});
