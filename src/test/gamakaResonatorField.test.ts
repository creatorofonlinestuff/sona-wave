import { describe, expect, it } from 'vitest';
import {
  ACOUSTIC_BODY_MODES,
  buildTanpuraSpectrum,
  computeTanpuraRoughness,
  evaluateBodyFrequencyResponse,
  solveGamakaTrajectory,
  type GamakaConstraintSpec,
  type GamakaTrajectoryParams,
} from '../lib/physics/gamakaResonatorField';

const constraints: GamakaConstraintSpec = {
  allowedCents: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100],
  varjyaCents: [200],
  vadiCents: 0,
  samvadiCents: 700,
};

function makeParams(overrides: Partial<GamakaTrajectoryParams> = {}): GamakaTrajectoryParams {
  return {
    type: 'meend',
    startCents: 0,
    targetCents: 400,
    durationSec: 1.2,
    oscillationHz: 5,
    depthCents: 30,
    dampingZeta: 0.18,
    cubicStiffness: 0.02,
    constraints,
    ...overrides,
  };
}

describe('gamaka resonator field', () => {
  it('integrates at the 240 Hz control rate with finite frames', () => {
    const frames = solveGamakaTrajectory(makeParams({ durationSec: 0.5 }));
    expect(frames.length).toBe(Math.ceil(0.5 * 240) + 1);
    expect(frames[0].timeSec).toBe(0);
    expect(frames[1].timeSec).toBeCloseTo(1 / 240, 10);
    for (const f of frames) {
      expect(Number.isFinite(f.cents)).toBe(true);
      expect(Number.isFinite(f.velocityCentsPerSec)).toBe(true);
      expect(Number.isFinite(f.frequencyHz)).toBe(true);
      expect(Number.isFinite(f.tanpuraRoughness)).toBe(true);
      expect(f.tanpuraRoughness).toBeGreaterThanOrEqual(0);
      expect(f.tanpuraRoughness).toBeLessThanOrEqual(1);
      expect(f.isZeroBeatPocket).toBe(
        f.tanpuraRoughness < 0.14 && Math.abs(f.velocityCentsPerSec) < 180,
      );
    }
  });

  it('is deterministic for identical input', () => {
    const a = solveGamakaTrajectory(makeParams());
    const b = solveGamakaTrajectory(makeParams());
    expect(a).toEqual(b);
  });

  it('lands a meend on its target', () => {
    const frames = solveGamakaTrajectory(makeParams({ startCents: 0, targetCents: 400 }));
    const last = frames[frames.length - 1];
    expect(Math.abs(last.cents - 400)).toBeLessThan(20);
  });

  it('keeps glides across Sa continuous instead of snapping an octave', () => {
    const frames = solveGamakaTrajectory(makeParams({ startCents: 1150, targetCents: 50 }));
    const last = frames[frames.length - 1];
    // 50 cents unwraps to 1250 relative to 1150.
    expect(Math.abs(last.cents - 1250)).toBeLessThan(20);
    for (let i = 1; i < frames.length; i++) {
      expect(Math.abs(frames[i].cents - frames[i - 1].cents)).toBeLessThan(50);
    }
  });

  it('repels a trajectory from an omitted degree and rests inside the grammar', () => {
    const strict = solveGamakaTrajectory(
      makeParams({ startCents: 200, targetCents: 200, durationSec: 1.0 }),
    );
    const strictDistance = Math.abs(strict[strict.length - 1].cents - 200);

    const bypass = solveGamakaTrajectory(
      makeParams({
        startCents: 200,
        targetCents: 200,
        durationSec: 1.0,
        constraints: { ...constraints, allowVakraBypass: true },
      }),
    );
    const bypassDistance = Math.abs(bypass[bypass.length - 1].cents - 200);

    expect(strictDistance).toBeGreaterThan(20);
    expect(bypassDistance).toBeLessThan(strictDistance);
  });

  it('escapes an exact omitted pitch deterministically', () => {
    const frames = solveGamakaTrajectory(
      makeParams({ startCents: 200, targetCents: 200, durationSec: 0.6 }),
    );
    const last = frames[frames.length - 1];
    expect(Math.abs(last.cents - 200)).toBeGreaterThan(10);
  });

  it('rates the drone rougher at a tritone than at Sa', () => {
    const partials = buildTanpuraSpectrum(130.81, 1.15);
    const atSa = computeTanpuraRoughness(130.81, partials);
    const atTritone = computeTanpuraRoughness(130.81 * Math.SQRT2, partials);
    expect(atSa).toBeLessThan(atTritone);
  });

  it('builds a tilted four-string drone spectrum', () => {
    const partials = buildTanpuraSpectrum(110, 1.15);
    expect(partials.length).toBe(10 + 12 + 12 + 14);
    for (const p of partials) {
      expect(p.freqHz).toBeGreaterThan(0);
      expect(p.amp).toBeGreaterThan(0);
      expect(p.amp).toBeLessThanOrEqual(1);
    }
  });

  it('peaks the body response at each mode and exports stable biquads', () => {
    const modes = ACOUSTIC_BODY_MODES.tanpura_gourd;
    const { magnitudesDb, phasesRad, biquads } = evaluateBodyFrequencyResponse(
      modes,
      48000,
      [86, 5000],
    );
    expect(biquads.length).toBe(modes.length);
    expect(magnitudesDb[0]).toBeGreaterThan(magnitudesDb[1]);
    expect(phasesRad[0]).toBeGreaterThanOrEqual(-Math.PI);
    expect(phasesRad[0]).toBeLessThanOrEqual(Math.PI);

    for (const c of biquads) {
      for (const value of [c.b0, c.b1, c.b2, c.a1, c.a2]) {
        expect(Number.isFinite(value)).toBe(true);
      }
      // Poles strictly inside the unit circle.
      expect(Math.abs(c.a2)).toBeLessThan(1);
      expect(Math.abs(c.a1)).toBeLessThan(1 + c.a2);
    }
  });
});
