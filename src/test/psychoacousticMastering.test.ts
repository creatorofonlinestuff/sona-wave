import { describe, expect, it } from 'vitest';
import {
  ERB_CENTER_FREQUENCIES_HZ,
  computeIso226LoudnessDelta,
  computeWasserstein1Spectrum,
  detectStemCollisions,
  solveMinimaxDeviceMastering,
  type StemBandProfile,
  type StemRole,
} from '../lib/physics/psychoacousticMastering';

function bandProfile(options: {
  stemId: string;
  role: StemRole;
  baseDb: number;
  peakFrom: number;
  peakTo: number;
  peakDb: number;
  peakBars?: number[];
}): StemBandProfile {
  const bandDb = ERB_CENTER_FREQUENCIES_HZ.map((_, i) =>
    i >= options.peakFrom && i <= options.peakTo ? options.peakDb : options.baseDb,
  );
  return {
    stemId: options.stemId,
    role: options.role,
    bandDb,
    peakBars: options.peakBars,
  };
}

const stems: StemBandProfile[] = [
  bandProfile({ stemId: 'lead', role: 'lead', baseDb: -34, peakFrom: 10, peakTo: 14, peakDb: -4, peakBars: [8, 16] }),
  bandProfile({ stemId: 'keys', role: 'harmony', baseDb: -36, peakFrom: 8, peakTo: 13, peakDb: 0 }),
  bandProfile({ stemId: 'bass', role: 'bass', baseDb: -40, peakFrom: 0, peakTo: 7, peakDb: -8 }),
  bandProfile({ stemId: 'drums', role: 'percussion', baseDb: -38, peakFrom: 6, peakTo: 10, peakDb: -12 }),
];

describe('psychoacoustic mastering', () => {
  it('exposes 24 ascending ERB centers', () => {
    expect(ERB_CENTER_FREQUENCIES_HZ.length).toBe(24);
    for (let i = 1; i < ERB_CENTER_FREQUENCIES_HZ.length; i++) {
      expect(ERB_CENTER_FREQUENCIES_HZ[i]).toBeGreaterThan(ERB_CENTER_FREQUENCIES_HZ[i - 1]);
    }
  });

  it('is flat at the 85-phon reference and lifts the low end when quiet', () => {
    for (const delta of computeIso226LoudnessDelta(85)) {
      expect(delta).toBeCloseTo(0, 10);
    }
    const quiet = computeIso226LoudnessDelta(55);
    expect(quiet[0]).toBeCloseTo(36.2 - 24.5, 5);
    expect(quiet[0]).toBeGreaterThan(0);

    // Clamping outside the tabulated range.
    expect(computeIso226LoudnessDelta(20)).toEqual(computeIso226LoudnessDelta(45));
    expect(computeIso226LoudnessDelta(120)).toEqual(computeIso226LoudnessDelta(90));

    // A loud reference needs less bass compensation than a quiet one.
    expect(computeIso226LoudnessDelta(55)[0]).toBeGreaterThan(
      computeIso226LoudnessDelta(70)[0],
    );
  });

  it('measures Wasserstein-1 distance with the expected invariants', () => {
    const a = [0, -10, -20, -30, -40, -50, -60, -60, -60, -60];
    const shifted = [-60, 0, -10, -20, -30, -40, -50, -60, -60, -60];

    expect(computeWasserstein1Spectrum(a, a)).toBeCloseTo(0, 12);
    expect(computeWasserstein1Spectrum(a, shifted)).toBeGreaterThan(0);
    expect(computeWasserstein1Spectrum(a, shifted)).toBeCloseTo(
      computeWasserstein1Spectrum(shifted, a),
      12,
    );

    const silence = new Array<number>(a.length).fill(-60);
    expect(computeWasserstein1Spectrum(silence, a)).toBe(0);
  });

  it('ranks and deduplicates inter-stem collisions', () => {
    const collisions = detectStemCollisions(stems);
    expect(collisions.length).toBeGreaterThan(0);
    expect(collisions.length).toBeLessThanOrEqual(3);

    for (let i = 0; i < collisions.length; i++) {
      const c = collisions[i];
      expect(c.centerHz).toBe(ERB_CENTER_FREQUENCIES_HZ[c.bandIndex]);
      expect(c.maskingMarginDb).toBeGreaterThan(1.5);
      expect(c.suggestedBar).toBeGreaterThanOrEqual(1);
      expect(c.maskerStemId).not.toBe(c.maskedStemId);
      if (i > 0) {
        expect(collisions[i - 1].maskingMarginDb).toBeGreaterThanOrEqual(c.maskingMarginDb);
      }
    }

    expect(detectStemCollisions([stems[0]])).toEqual([]);
  });

  it('returns bounded EQ and a non-negative true-peak ceiling', () => {
    const result = solveMinimaxDeviceMastering(stems, 24);

    expect(Object.keys(result.stemEqAdjustmentsDb).sort()).toEqual([
      'bass',
      'drums',
      'keys',
      'lead',
    ]);
    for (const offsets of Object.values(result.stemEqAdjustmentsDb)) {
      expect(offsets.length).toBe(24);
      for (const db of offsets) {
        expect(db).toBeGreaterThanOrEqual(-6);
        expect(db).toBeLessThanOrEqual(4.5);
      }
    }

    expect(result.truePeakDbfs).toBeLessThanOrEqual(0);
    expect(result.consistencyScore).toBeGreaterThanOrEqual(0);
    expect(result.consistencyScore).toBeLessThanOrEqual(100);
    expect(result.initialDeviceDrift.studio).toBeCloseTo(0, 12);
  });

  it('does not increase the worst-case device drift', () => {
    const result = solveMinimaxDeviceMastering(stems, 24);
    const targets = ['phone', 'earbuds', 'laptop', 'car'] as const;
    const worst = (drift: Record<string, number>) =>
      Math.max(...targets.map((d) => drift[d]));

    expect(worst(result.optimizedDeviceDrift)).toBeLessThanOrEqual(
      worst(result.initialDeviceDrift) + 1e-9,
    );
  });

  it('limits an over-hot mix below 0 dBFS', () => {
    const hot: StemBandProfile[] = stems.map((s) => ({
      ...s,
      bandDb: s.bandDb.map((db) => db + 40),
    }));
    const result = solveMinimaxDeviceMastering(hot, 4);
    expect(result.truePeakDbfs).toBeLessThanOrEqual(0);
    expect(result.truePeakDbfs).toBeGreaterThan(-2);
  });
});
