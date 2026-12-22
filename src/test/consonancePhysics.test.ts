import { describe, expect, it } from 'vitest';
import {
  criticalBandwidth,
  hzForNote,
  intervalRoughness,
  plompLeveltRoughness,
  resonatorResponse,
  roughnessCurve,
  toneRoughness,
} from '../lib/physics/consonancePhysics';

describe('consonance physics', () => {
  it('resolves note names with tonal', () => {
    expect(hzForNote('A4')).toBeCloseTo(440, 6);
    expect(hzForNote('C4')).toBeCloseTo(261.63, 1);
    expect(hzForNote('not-a-note', 123)).toBe(123);
  });

  it('peaks the Plomp-Levelt curve near 0.22 critical bands and decays both ways', () => {
    expect(roughnessCurve(0)).toBeCloseTo(0, 12);
    expect(roughnessCurve(0.22)).toBeGreaterThan(roughnessCurve(0.05));
    expect(roughnessCurve(0.22)).toBeGreaterThan(roughnessCurve(2));
    expect(roughnessCurve(5)).toBeLessThan(0.001);
    expect(criticalBandwidth(1000)).toBeGreaterThan(criticalBandwidth(200));
  });

  it('makes octaves, fifths and major thirds rougher-free than near neighbours', () => {
    expect(intervalRoughness(2)).toBeLessThan(intervalRoughness(Math.sqrt(2)));
    expect(intervalRoughness(3 / 2)).toBeLessThan(intervalRoughness(Math.pow(2, 6 / 12)));
    expect(intervalRoughness(5 / 4)).toBeLessThan(intervalRoughness(Math.pow(2, 1 / 12)));
    expect(toneRoughness(440, 440)).toBeCloseTo(0, 12);
  });

  it('is deterministic and ignores unusable fundamentals', () => {
    const a = plompLeveltRoughness([261.63, 329.63, 392]);
    const b = plompLeveltRoughness([261.63, 329.63, 392]);
    expect(a).toBe(b);
    expect(a).toBeGreaterThan(0);
    expect(plompLeveltRoughness([0, -1, Number.NaN])).toBe(0);
  });

  it('evaluates an exact second-order resonator response', () => {
    const peak = resonatorResponse({ frequency: 1000, q: 8 }, 1000);
    const low = resonatorResponse({ frequency: 1000, q: 8 }, 100);
    const high = resonatorResponse({ frequency: 1000, q: 8 }, 8000);
    expect(peak).toBeCloseTo(8, 3);
    expect(peak).toBeGreaterThan(low * 6);
    expect(peak).toBeGreaterThan(high * 10);
    expect(resonatorResponse({ frequency: 1000, q: 8 }, 1000)).toBe(peak);
  });
});
