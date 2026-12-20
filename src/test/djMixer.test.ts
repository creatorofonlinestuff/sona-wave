import { describe, expect, it } from 'vitest';
import {
  DECK_PRESETS,
  DEFAULT_DECK_PARAMS,
  crossfadeGains,
  dbToGain,
  deckFaderGains,
  deckSendLevels,
  describeDeck,
  equalPowerGains,
  limiterGainForPeak,
  peakDb,
  pingPongDelaySeconds,
  tapeCurve,
} from '../lib/djMixer';

describe('DJ mixer models', () => {
  it('keeps equal-power crossfades constant-energy', () => {
    const middle = equalPowerGains(0.5);
    expect(middle.a).toBeCloseTo(Math.SQRT1_2, 5);
    expect(middle.b).toBeCloseTo(Math.SQRT1_2, 5);
    expect(middle.a ** 2 + middle.b ** 2).toBeCloseTo(1, 5);
    expect(equalPowerGains(0)).toEqual({ a: 1, b: 0 });
    expect(equalPowerGains(1).b).toBeCloseTo(1, 5);
  });

  it('supports a linear crossfade curve', () => {
    expect(crossfadeGains(0.25, 'linear')).toEqual({ a: 0.75, b: 0.25 });
    expect(crossfadeGains(2, 'linear')).toEqual({ a: 0, b: 1 });
  });

  it('keeps the third stem channel open while A/B crossfade', () => {
    expect(deckFaderGains(0)).toEqual({ A: 1, B: 0, C: 1 });
    const middle = deckFaderGains(0.5);
    expect(middle.A).toBeCloseTo(Math.SQRT1_2, 5);
    expect(middle.B).toBeCloseTo(Math.SQRT1_2, 5);
    expect(middle.C).toBe(1);
  });

  it('converts decibels and peaks', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.5012, 3);
    expect(peakDb(new Float32Array([0.5, -0.25, 0]))).toBeCloseTo(-6.0206, 3);
    expect(peakDb(new Float32Array([0, 0]))).toBe(Number.NEGATIVE_INFINITY);
  });

  it('generates a bounded, monotonic tape saturation curve', () => {
    const curve = tapeCurve(0.4);
    expect(curve.length).toBe(1024);
    expect(curve[0]).toBeCloseTo(-1, 5);
    expect(curve[curve.length - 1]).toBeCloseTo(1, 5);
    for (let index = 1; index < curve.length; index++) {
      expect(curve[index]).toBeGreaterThanOrEqual(curve[index - 1]);
      expect(Math.abs(curve[index])).toBeLessThanOrEqual(1.0001);
    }
  });

  it('derives ping-pong delay times from tempo', () => {
    expect(pingPongDelaySeconds(120, '1/8d')).toBeCloseTo(0.375, 6);
    expect(pingPongDelaySeconds(120, '1/4')).toBeCloseTo(0.5, 6);
    expect(pingPongDelaySeconds(90, '1/16')).toBeCloseTo(60 / 90 / 4, 6);
  });

  it('limits peaks above the ceiling and leaves quieter material alone', () => {
    expect(limiterGainForPeak(0.5, -1)).toBe(1);
    expect(limiterGainForPeak(1, -1)).toBeCloseTo(dbToGain(-1), 5);
    expect(limiterGainForPeak(0, -1)).toBe(1);
  });

  it('derives sends and labels from deck parameters', () => {
    const sends = deckSendLevels(DEFAULT_DECK_PARAMS);
    expect(sends.dry).toBe(DEFAULT_DECK_PARAMS.level);
    expect(sends.delay).toBeCloseTo(DEFAULT_DECK_PARAMS.delay * 0.7, 6);
    expect(describeDeck(DECK_PRESETS.B)).toContain('bright');
  });
});
