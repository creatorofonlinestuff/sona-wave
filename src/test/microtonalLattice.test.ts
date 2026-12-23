import { describe, expect, it } from 'vitest';
import {
  RAGA_INTONATION,
  centsOfRatio,
  droneRatios,
  dyadRoughness,
  fareySequence,
  harmonicEntropy,
  harmonicRoughness,
  ratioFromCents,
  resonatorDrive,
  shrutiLabel,
  solveShrutiIntonation,
  tenneyHeight,
} from '../lib/physics/microtonalLattice';

describe('microtonal shruti lattice', () => {
  it('recovers exact rational cents for the 22-Shruti ratios', () => {
    expect(centsOfRatio(1)).toBeCloseTo(0, 9);
    expect(centsOfRatio(3 / 2)).toBeCloseTo(1200 * Math.log2(1.5), 12);
    expect(centsOfRatio(5 / 4)).toBeCloseTo(386.3137, 4);
    expect(centsOfRatio(45 / 32)).toBeCloseTo(590.2237, 3);
    expect(ratioFromCents(1200)).toBeCloseTo(2, 12);
    expect(tenneyHeight(3, 2)).toBeCloseTo(Math.log2(6), 12);
    expect(tenneyHeight(5, 4)).toBeGreaterThan(tenneyHeight(3, 2));
  });

  it('makes octaves and fifths rougher-free than a semitone cluster', () => {
    expect(dyadRoughness(220, 440)).toBeLessThan(dyadRoughness(220, 233));
    expect(dyadRoughness(220, 330)).toBeLessThan(dyadRoughness(220, 311));
    expect(harmonicRoughness([440])).toBe(0);
    expect(harmonicRoughness([0, -1, Number.NaN])).toBe(0);
    expect(harmonicRoughness([220, 330])).toBe(dyadRoughness(220, 330));
  });

  it('evaluates a driven resonator response with complex.js', () => {
    const atResonance = resonatorDrive(220, [220], 30);
    const farAway = resonatorDrive(220, [880], 30);
    expect(atResonance).toBeGreaterThan(10);
    expect(atResonance).toBeGreaterThan(farAway * 20);
    expect(resonatorDrive(220, [110, 220, 330], 30)).toBeGreaterThan(0);
  });

  it('builds a Farey lattice and an entropy field that dips at simple ratios', () => {
    const farey = fareySequence(8);
    expect(farey[0]).toEqual([0, 1]);
    expect(farey[farey.length - 1]).toEqual([1, 1]);
    expect(farey.some(([p, q]) => p === 3 && q === 2)).toBe(false);
    expect(farey.length).toBeGreaterThan(15);

    const atFifth = harmonicEntropy(centsOfRatio(3 / 2));
    const between = harmonicEntropy(centsOfRatio(3 / 2) + 55);
    expect(atFifth).toBeLessThan(between);
    expect(atFifth).toBeGreaterThanOrEqual(0);
    expect(between).toBeLessThanOrEqual(1);
    expect(harmonicEntropy(centsOfRatio(2))).toBeLessThan(harmonicEntropy(650));
  });

  it('exposes both classic drone ratios', () => {
    expect(droneRatios('sa-pa')).toEqual([1, 1.5, 2]);
    expect(droneRatios('sa-ma')[1]).toBeCloseTo(4 / 3, 12);
    expect(droneRatios('none')).toEqual([]);
  });

  it('keeps every solved shruti inside the +/-50 cent window', () => {
    const result = solveShrutiIntonation({ ragaId: 'darbari', droneMode: 'sa-pa', saHz: 220 });
    expect(result.swaras.length).toBe(RAGA_INTONATION.darbari.targets.length);
    for (const swara of result.swaras) {
      expect(Math.abs(swara.offsetCents)).toBeLessThanOrEqual(50 + 1e-9);
      expect(swara.solvedCents).toBeGreaterThanOrEqual(swara.baseCents - 50 - 1e-9);
      expect(swara.solvedCents).toBeLessThanOrEqual(swara.baseCents + 50 + 1e-9);
      expect(swara.entropy).toBeGreaterThanOrEqual(0);
      expect(swara.entropy).toBeLessThanOrEqual(1);
    }
    expect(result.meanAbsOffset).toBeGreaterThanOrEqual(0);
    expect(result.objective).toBeGreaterThanOrEqual(0);
  });

  it('pulls a single swara to its raga target when nothing else pulls', () => {
    const plain = solveShrutiIntonation({
      ragaId: 'yaman',
      droneMode: 'none',
      shrutiIndices: [13],
      intervalCoupling: 0,
    });
    expect(plain.swaras).toHaveLength(1);
    expect(plain.swaras[0].solvedCents).toBeCloseTo(centsOfRatio(3 / 2), 0);

    const raised = solveShrutiIntonation({
      ragaId: 'yaman',
      droneMode: 'none',
      shrutiIndices: [13],
      intervalCoupling: 0,
      targetWeight: 4,
    });
    expect(Math.abs(raised.swaras[0].offsetCents)).toBeLessThanOrEqual(1.5);
  });

  it('is deterministic and labels shrutis in plain language', () => {
    const a = solveShrutiIntonation({ ragaId: 'bhairavi', droneMode: 'sa-pa' });
    const b = solveShrutiIntonation({ ragaId: 'bhairavi', droneMode: 'sa-pa' });
    expect(a.swaras.map((swara) => swara.solvedCents)).toEqual(
      b.swaras.map((swara) => swara.solvedCents),
    );
    expect(shrutiLabel(13)).toMatch(/Pa/);
    expect(shrutiLabel(13)).toContain('3/2');
  });
});
