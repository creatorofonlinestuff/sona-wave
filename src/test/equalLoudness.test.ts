import { describe, expect, it } from 'vitest';
import {
  ISO226_FREQUENCIES,
  LISTENING_SCENARIOS,
  compensationFor,
  createEqualLoudnessNode,
  equalLoudnessCompensationDb,
  iso226Contour,
  iso226Phon,
  iso226Spl,
} from '../lib/dsp/equalLoudness';

describe('ISO 226:2023 loudness contours', () => {
  it('defines the phon at 1 kHz', () => {
    for (const phon of [0, 20, 40, 60, 80, 90]) {
      expect(iso226Spl(phon, 1000)).toBeCloseTo(phon, 6);
    }
  });

  it('concentrates sensitivity at 1 kHz and rises steeply at the extremes', () => {
    // The standard notes the formula is only informative below 20 phon.
    expect(iso226Spl(20, 20)).toBeGreaterThan(iso226Spl(20, 1000) + 40);
    expect(iso226Spl(80, 20)).toBeGreaterThan(iso226Spl(80, 1000) + 10);
    expect(iso226Spl(20, 12500)).toBeGreaterThan(iso226Spl(20, 1000));
  });

  it('inverts SPL to phon and back at every tabulated frequency', () => {
    for (const frequency of ISO226_FREQUENCIES) {
      for (const phon of [20, 40, 60, 80]) {
        const spl = iso226Spl(phon, frequency);
        expect(iso226Phon(spl, frequency)).toBeCloseTo(phon, 4);
      }
    }
  });

  it('is monotonically increasing in phon and produces full contours', () => {
    for (const frequency of [20, 100, 1000, 3150, 10000]) {
      expect(iso226Spl(60, frequency)).toBeGreaterThan(iso226Spl(40, frequency));
    }
    const contour = iso226Contour(60, [20, 1000, 10000]);
    expect(contour).toHaveLength(3);
    expect(contour[1].spl).toBeCloseTo(60, 6);
  });
});

describe('equal-loudness compensation', () => {
  it('is exactly zero at the 1 kHz reference', () => {
    for (const [reference, playback] of [
      [80, 40],
      [80, 70],
      [60, 60],
    ]) {
      expect(equalLoudnessCompensationDb(1000, reference, playback)).toBeCloseTo(0, 8);
    }
  });

  it('boosts the bass more as playback gets quieter', () => {
    const loud = equalLoudnessCompensationDb(50, 80, 60);
    const quiet = equalLoudnessCompensationDb(50, 80, 40);
    expect(loud).toBeGreaterThan(0);
    expect(quiet).toBeGreaterThan(loud);
  });

  it('leaves presence close to neutral and rejects absurd inputs', () => {
    expect(Math.abs(equalLoudnessCompensationDb(3150, 80, 40))).toBeLessThan(3);
    expect(Number.isFinite(equalLoudnessCompensationDb(20, 1000, -500))).toBe(true);
    expect(Number.isFinite(equalLoudnessCompensationDb(20000, -20, 400))).toBe(true);
  });
});

describe('compensation shelves', () => {
  it('returns two bounded, finite bands and a response curve', () => {
    const result = compensationFor({ playbackGainDb: -24, scenario: 'late-night-headphones' });
    expect(result.bands).toHaveLength(2);
    expect(result.bands[0].type).toBe('lowshelf');
    expect(result.bands[1].type).toBe('peaking');
    expect(result.lowShelfDb).toBeGreaterThanOrEqual(-12);
    expect(result.lowShelfDb).toBeLessThanOrEqual(12);
    expect(result.presenceDb).toBeGreaterThanOrEqual(-9);
    expect(result.presenceDb).toBeLessThanOrEqual(9);
    expect(result.curve.length).toBeGreaterThan(10);
    for (const point of result.curve) expect(Number.isFinite(point.db)).toBe(true);
  });

  it('lifts the low end at low playback levels in every scenario', () => {
    for (const scenario of Object.keys(LISTENING_SCENARIOS) as Array<keyof typeof LISTENING_SCENARIOS>) {
      const quiet = compensationFor({ playbackGainDb: -30, scenario });
      expect(quiet.lowShelfDb).toBeGreaterThan(0);
      expect(quiet.playbackPhon).toBeLessThan(quiet.referencePhon);
    }
  });

  it('is near neutral at unity playback gain in the studio scenario', () => {
    const flat = compensationFor({ playbackGainDb: 0, scenario: 'studio' });
    expect(Math.abs(flat.lowShelfDb)).toBeLessThan(0.5);
    expect(Math.abs(flat.presenceDb)).toBeLessThan(0.5);
  });

  it('clamps extreme gain and reference values', () => {
    const low = compensationFor({ playbackGainDb: -200, referencePhon: 10 });
    const high = compensationFor({ playbackGainDb: 200, referencePhon: 200 });
    expect(low.playbackPhon).toBeGreaterThanOrEqual(0);
    expect(high.playbackPhon).toBeLessThanOrEqual(100);
    expect(Number.isFinite(low.lowShelfDb)).toBe(true);
    expect(Number.isFinite(high.presenceDb)).toBe(true);
  });

  it('degrades to null without Web Audio', () => {
    expect(createEqualLoudnessNode(null)).toBeNull();
  });
});
