import { describe, expect, it } from 'vitest';
import { deviceChainPlan, saturationCurve } from '../lib/audio/deviceChain';
import { DEVICE_PROFILES } from '../lib/physics/devicePerception';

describe('device preview chain', () => {
  it('plans a mono saturated chain for the phone', () => {
    const plan = deviceChainPlan('phone');
    expect(plan.mono).toBe(true);
    expect(plan.saturation).toBeGreaterThan(0);
    expect(plan.stages).toHaveLength(DEVICE_PROFILES.phone.stages.length);
    expect(plan.stages.map((stage) => stage.type)).toContain('peaking');
    plan.stages[0].frequency = 1;
    expect(DEVICE_PROFILES.phone.stages[0].frequency).not.toBe(1);
  });

  it('keeps the studio reference clean', () => {
    const plan = deviceChainPlan('studio');
    expect(plan.stages).toEqual([]);
    expect(plan.mono).toBe(false);
    expect(plan.saturation).toBe(0);
  });

  it('builds a bounded odd soft-clip curve', () => {
    const curve = saturationCurve(0.35);
    expect(curve[0]).toBeCloseTo(-1, 5);
    expect(curve[curve.length - 1]).toBeCloseTo(1, 5);
    expect(Math.abs(curve[Math.floor(curve.length / 2)])).toBeLessThan(0.01);
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
    const harder = saturationCurve(0.8);
    expect(harder[Math.floor(harder.length * 0.75)]).toBeGreaterThan(
      curve[Math.floor(curve.length * 0.75)],
    );
  });
});
