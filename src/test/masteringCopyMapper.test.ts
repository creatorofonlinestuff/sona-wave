import { describe, expect, it } from 'vitest';
import {
  formatCollisionCallout,
  formatDeviceConsistencySummary,
} from '../lib/studio/masteringCopyMapper';
import type {
  FrequencyCollision,
  MinimaxMasteringResult,
  PlaybackDeviceId,
} from '../lib/physics/psychoacousticMastering';
import { STUDIO_JARGON } from '../lib/songStudio';

const EXTRA_FORBIDDEN = [
  'fft', 'plomp', 'waveguide', 'matrix', 'minimax', 'wasserstein', 'iso',
  'erb', 'lufs', 'phon', 'spl', 'dbfs', 'biquad', 'duffing', 'rk4',
];

const FORBIDDEN = [...new Set([...STUDIO_JARGON, ...EXTRA_FORBIDDEN])];

function jargonIn(text: string): string[] {
  return FORBIDDEN.filter((word) => new RegExp(`\\b${word}\\b`, 'i').test(text));
}

function makeResult(score: number): MinimaxMasteringResult {
  const drift: Record<PlaybackDeviceId, number> = {
    phone: 0.012,
    earbuds: 0.008,
    laptop: 0.005,
    car: 0.03,
    studio: 0.0,
  };
  return {
    stemEqAdjustmentsDb: {},
    initialDeviceDrift: drift,
    optimizedDeviceDrift: drift,
    consistencyScore: score,
    topCollisions: [],
    truePeakDbfs: -0.4,
  };
}

describe('mastering copy mapper', () => {
  it('describes a collision in plain English', () => {
    const collision: FrequencyCollision = {
      maskerStemId: 'keys',
      maskerRole: 'harmony',
      maskedStemId: 'lead',
      maskedRole: 'lead',
      bandIndex: 4,
      centerHz: 265,
      maskingMarginDb: 6.2,
      suggestedBar: 8,
    };
    const callout = formatCollisionCallout(collision);
    expect(callout.title).toContain('Chords and keys');
    expect(callout.title).toContain('lead voice');
    expect(callout.title).toContain('bar 8');
    expect(jargonIn(callout.title)).toEqual([]);
    expect(jargonIn(callout.actionLabel)).toEqual([]);
  });

  it('uses musician-facing frequency zones', () => {
    const zones = [100, 300, 900, 2500, 6000].map((hz) => {
      const callout = formatCollisionCallout({
        maskerStemId: 'a',
        maskerRole: 'bass',
        maskedStemId: 'b',
        maskedRole: 'percussion',
        bandIndex: 0,
        centerHz: hz,
        maskingMarginDb: 2,
        suggestedBar: 1,
      });
      return callout.title;
    });
    expect(zones[0]).toContain('deep low end');
    expect(zones[1]).toContain('warm low-mids');
    expect(zones[2]).toContain('center midrange');
    expect(zones[3]).toContain('upper presence');
    expect(zones[4]).toContain('top air and shimmer');
    for (const zone of zones) expect(jargonIn(zone)).toEqual([]);
  });

  it('adapts the summary to the balance score', () => {
    const strong = formatDeviceConsistencySummary(makeResult(90));
    const medium = formatDeviceConsistencySummary(makeResult(70));
    const weak = formatDeviceConsistencySummary(makeResult(40));

    expect(strong.badgeText).toContain('90/100');
    expect(medium.badgeText).toContain('70/100');
    expect(weak.badgeText).toContain('40/100');

    // The car is the weakest device in the fixture.
    expect(strong.weakestDeviceLabel).toContain('Car stereo');
    expect(weak.weakestDeviceLabel).toContain('Car stereo');

    for (const summary of [strong, medium, weak]) {
      for (const value of Object.values(summary)) {
        expect(jargonIn(value)).toEqual([]);
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });
});
