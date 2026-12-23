import { describe, expect, it } from 'vitest';
import {
  absoluteThresholdDb,
  audibilityIndex,
  buildErbGrid,
  erbBandwidth,
  erbInverse,
  erbRate,
  excitationDistribution,
  excitationPattern,
  maskedThreshold,
  optimizeVoicing,
  pairwiseTransport,
  wasserstein1,
  wasserstein1Grid,
} from '../lib/physics/optimalTransportMasking';

function point(value: number, weight = 1): { value: number; weight: number } {
  return { value, weight };
}

describe('ERB auditory filtering and Wasserstein masking', () => {
  it('implements the Glasberg-Moore ERB scale', () => {
    expect(erbBandwidth(1000)).toBeCloseTo(24.7 * (4.37 + 1), 9);
    expect(erbRate(0)).toBe(0);
    expect(erbRate(1000)).toBeCloseTo(21.4 * Math.log10(5.37), 12);
    expect(erbRate(4000)).toBeGreaterThan(erbRate(1000));
    for (const hz of [100, 1000, 8000]) expect(erbInverse(erbRate(hz))).toBeCloseTo(hz, 6);
    const grid = buildErbGrid();
    expect(grid.length).toBe(72);
    expect(grid[0]).toBeLessThan(grid[grid.length - 1]);
  });

  it('spreads excitation further upward than downward from a partial', () => {
    const grid = buildErbGrid({ lowHz: 100, highHz: 8000, points: 160 });
    const peak = { frequency: 1000, levelDb: 70 };
    const pattern = excitationPattern([peak], grid);
    const centre = erbRate(1000);
    const findAt = (rate: number): number => {
      let bestIndex = 0;
      let bestDistance = Infinity;
      for (let i = 0; i < grid.length; i++) {
        const distance = Math.abs(erbRate(grid[i]) - rate);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = i;
        }
      }
      return pattern[bestIndex];
    };
    const above = findAt(centre + 4);
    const below = findAt(centre - 4);
    expect(above).toBeGreaterThan(below);
    expect(findAt(centre)).toBeGreaterThan(68);
    expect(findAt(centre)).toBeLessThanOrEqual(70);
    expect(pattern.length).toBe(grid.length);
  });

  it('raises the masked threshold with a louder masker', () => {
    const grid = buildErbGrid({ points: 64 });
    const quiet = maskedThreshold(excitationPattern([{ frequency: 1000, levelDb: 40 }], grid), grid);
    const loud = maskedThreshold(excitationPattern([{ frequency: 1000, levelDb: 90 }], grid), grid);
    const middle = Math.floor(grid.length / 2);
    expect(loud[middle]).toBeGreaterThan(quiet[middle]);
    expect(quiet[middle]).toBeGreaterThanOrEqual(absoluteThresholdDb(grid[middle]) - 1e-9);
    expect(absoluteThresholdDb(3500)).toBeLessThan(absoluteThresholdDb(60));
  });

  it('reports audibility between fully masked and fully open', () => {
    const grid = buildErbGrid({ points: 64 });
    const voice = excitationPattern([{ frequency: 1200, levelDb: 65 }], grid);
    const open = maskedThreshold(excitationPattern([], grid), grid);
    const crowded = maskedThreshold(excitationPattern([{ frequency: 1200, levelDb: 95 }], grid), grid);
    const audibleAlone = audibilityIndex(voice, open);
    const audibleUnderMasker = audibilityIndex(voice, crowded);
    expect(audibleAlone).toBeGreaterThan(audibleUnderMasker);
    expect(audibleAlone).toBeLessThanOrEqual(1);
    expect(audibleUnderMasker).toBeGreaterThanOrEqual(0);
  });

  it('computes the exact 1-D Wasserstein distance on empirical distributions', () => {
    expect(wasserstein1([point(0)], [point(0)])).toBe(0);
    expect(wasserstein1([point(0)], [point(1)])).toBeCloseTo(1, 12);
    expect(wasserstein1([point(0), point(1)], [point(0.25), point(1.25)])).toBeCloseTo(0.25, 12);
    // Equal masses on a uniform support: W1 is the shift.
    const a = [point(1), point(2), point(3)];
    const b = [point(4), point(5), point(6)];
    expect(wasserstein1(a, b)).toBeCloseTo(3, 12);
    // Symmetry and triangle inequality.
    const c = [point(0.5), point(2.5), point(5)];
    expect(wasserstein1(b, a)).toBeCloseTo(wasserstein1(a, b), 12);
    expect(wasserstein1(a, c)).toBeLessThanOrEqual(wasserstein1(a, b) + wasserstein1(b, c) + 1e-9);
    expect(wasserstein1([], a)).toBe(0);
  });

  it('matches the grid form to the empirical form', () => {
    const a = [0, 0.5, 0.5, 0];
    const b = [0, 0, 0.5, 0.5];
    // CDF differences over one unit: |0| + |0.5| + |0.5| = 1
    expect(wasserstein1Grid(a, b)).toBeCloseTo(1, 12);
    const shifted = [0, 0, 0.5, 0.5];
    expect(wasserstein1Grid(b, shifted)).toBe(0);
    expect(wasserstein1Grid([1, 0], [0, 1])).toBeCloseTo(1, 12);
  });

  it('turns excitation into a normalised ERB distribution', () => {
    const grid = buildErbGrid({ points: 48 });
    const pattern = excitationPattern([{ frequency: 440, levelDb: 60 }], grid);
    const distribution = excitationDistribution(pattern, grid);
    const mass = distribution.reduce((sum, entry) => sum + entry.weight, 0);
    expect(distribution.length).toBeGreaterThan(10);
    expect(mass).toBeCloseTo(1, 6);
  });

  it('optimises octave placement without moving the anchor', () => {
    const voices = [
      { id: 'tanpura', fundamentalHz: 130.81, anchor: true },
      { id: 'bansuri', fundamentalHz: 261.63 },
      { id: 'sitar', fundamentalHz: 293.66 },
      { id: 'piano', fundamentalHz: 329.63 },
    ];
    const result = optimizeVoicing(voices, { octaveRange: 1 });
    expect(result.shifts.tanpura).toBe(0);
    expect(result.after).toBeGreaterThanOrEqual(result.before - 1e-12);
    for (const shift of Object.values(result.shifts)) {
      expect(Math.abs(shift)).toBeLessThanOrEqual(1);
    }
    const again = optimizeVoicing(voices, { octaveRange: 1 });
    expect(again.shifts).toEqual(result.shifts);
    const pairs = pairwiseTransport(voices);
    expect(pairs.length).toBe(6);
    expect(pairs[0].distance).toBeLessThanOrEqual(pairs[pairs.length - 1].distance);
  });
});
