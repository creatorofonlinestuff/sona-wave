import { describe, expect, it } from 'vitest';
import {
  harmonicTension,
  neoRiemannianDistance,
  optimizeVoiceLeading,
  planSpaceCarving,
  solveSpectralRegisterShifts,
} from '../lib/musicMath/spectralVoiceOptimizer';
import type { StemBandProfile } from '../lib/physics/psychoacousticMastering';
import { STUDIO_JARGON } from '../lib/songStudio';

function profile(id: string, role: StemBandProfile['role'], peaks: Record<number, number>): StemBandProfile {
  const bandDb = new Array<number>(24).fill(-80);
  for (const [band, level] of Object.entries(peaks)) bandDb[Number(band)] = level;
  return { stemId: id, role, bandDb };
}

describe('spectralVoiceOptimizer', () => {
  it('shifts colliding stems into separate registers without exceeding bounds', () => {
    const stems = [
      profile('lead', 'lead', { 6: -12, 7: -16 }),
      profile('keys', 'harmony', { 6: -10, 7: -14 }),
      profile('bass', 'bass', { 3: -8 }),
    ];
    const solved = solveSpectralRegisterShifts(stems);

    expect(solved.afterOverlap).toBeLessThanOrEqual(solved.beforeOverlap);
    for (const shift of Object.values(solved.shifts)) {
      expect(Math.abs(shift)).toBeLessThanOrEqual(3);
    }
    expect(Object.keys(solved.shifts)).toHaveLength(3);
  });

  it('plans bounded gains and plain-English guidance', () => {
    const plan = planSpaceCarving([
      profile('lead', 'lead', { 6: -12 }),
      profile('keys', 'harmony', { 6: -10 }),
    ]);

    for (const scale of Object.values(plan.perStemGainScale)) {
      expect(scale).toBeGreaterThanOrEqual(0.55);
      expect(scale).toBeLessThanOrEqual(1);
    }
    const lower = plan.summary.toLowerCase();
    for (const banned of STUDIO_JARGON) expect(lower).not.toContain(banned.toLowerCase());
    expect(plan.afterOverlap).toBeLessThanOrEqual(plan.beforeOverlap);
  });

  it('measures minimal semitone motion between chords', () => {
    expect(neoRiemannianDistance([60, 64, 67], [60, 64, 67])).toBe(0);
    expect(neoRiemannianDistance([60, 64, 67], [62, 65, 69])).toBe(5);
    expect(neoRiemannianDistance([], [60])).toBe(0);
    expect(neoRiemannianDistance([60, 64], [60, 64, 67])).toBe(3);
  });

  it('rates consonant intervals as lower tension than harsh ones', () => {
    expect(harmonicTension([60, 67])).toBeLessThan(harmonicTension([60, 61]));
    expect(harmonicTension([60])).toBe(0);
    expect(harmonicTension([60, 64, 67])).toBeGreaterThanOrEqual(0);
  });

  it('chooses the closest voicing while keeping tension close', () => {
    const previous = { symbol: 'home', midiNotes: [60, 64, 67] };
    const choice = optimizeVoiceLeading(previous, [
      { symbol: 'far', midiNotes: [84, 88, 91] },
      { symbol: 'near', midiNotes: [59, 62, 67] },
    ]);

    expect(choice?.best.symbol).toBe('near');
    expect(choice?.distance).toBeLessThan(6);
    expect(choice?.tensionRetained).toBeGreaterThanOrEqual(0);
    expect(optimizeVoiceLeading(previous, [])).toBeNull();
  });
});
