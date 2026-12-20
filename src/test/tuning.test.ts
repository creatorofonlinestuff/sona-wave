import { describe, expect, it } from 'vitest';
import {
  SHRUTI_22,
  buildTuningConfig,
  centsDeviation,
  frequencyForMidi,
  intervalVector,
  invertMask,
  maskToPcs,
  matchThaat,
  melakartaNumber,
  mod12,
  nearestShruti,
  pitchClassMask,
  popcount,
  scaleMatches,
  shrutiFrequency,
  swaraForPc,
  swaraReading,
  transposeMask,
} from '../lib/tuning';

describe('Z12 pitch-class algebra', () => {
  it('wraps negative and large values into 0..11', () => {
    expect(mod12(-1)).toBe(11);
    expect(mod12(13)).toBe(1);
    expect(mod12(60)).toBe(0);
  });

  it('encodes chords as 12-bit masks and round-trips them', () => {
    const mask = pitchClassMask([60, 64, 67]);
    expect(mask).toBe((1 << 0) | (1 << 4) | (1 << 7));
    expect(maskToPcs(mask)).toEqual([0, 4, 7]);
    expect(popcount(mask)).toBe(3);
  });

  it('transposes and inverts masks cyclically', () => {
    const major = pitchClassMask([0, 4, 7]);
    expect(transposeMask(major, 2)).toBe(pitchClassMask([2, 6, 9]));
    expect(transposeMask(major, 14)).toBe(transposeMask(major, 2));
    expect(maskToPcs(invertMask(major))).toEqual([0, 5, 8]);
  });

  it('computes interval-class vectors', () => {
    const majorTriad = intervalVector(pitchClassMask([0, 4, 7]));
    const minorTriad = intervalVector(pitchClassMask([0, 3, 7]));
    const diminished = intervalVector(pitchClassMask([0, 3, 6]));
    expect(majorTriad).toEqual([0, 0, 1, 1, 1, 0]);
    expect(majorTriad).toEqual(minorTriad);
    expect(diminished).toEqual([0, 0, 2, 0, 0, 1]);
  });
});

describe('22-Shruti just intonation', () => {
  it('contains the exact 22-ratio table', () => {
    expect(SHRUTI_22).toHaveLength(22);
    expect(SHRUTI_22[0].ratio).toBe(1);
    expect(SHRUTI_22[13].ratio).toBeCloseTo(3 / 2, 12);
    expect(SHRUTI_22[21].ratio).toBeCloseTo(243 / 128, 12);
    expect(SHRUTI_22[13].cents).toBeCloseTo(701.955, 2);
  });

  it('anchors frequencies to a configurable Sa', () => {
    expect(shrutiFrequency(13, 261.625565)).toBeCloseTo(392.4383479, 4);
    expect(shrutiFrequency(0, 261.625565, 1)).toBeCloseTo(523.25113, 3);
  });

  it('builds a microtonal tuning config with pure fifths and octaves', () => {
    const config = buildTuningConfig(60, 'just');
    expect(config.mode).toBe('shruti');
    expect(frequencyForMidi(67, config) / frequencyForMidi(60, config)).toBeCloseTo(1.5, 8);
    expect(frequencyForMidi(72, config) / frequencyForMidi(60, config)).toBeCloseTo(2, 8);
    expect(frequencyForMidi(60, config)).toBeCloseTo(261.625565, 4);
  });

  it('maps a frequency to its nearest Shruti and Swara degree', () => {
    const pa = swaraReading(392.4383479, 261.625565);
    expect(pa).not.toBeNull();
    expect(pa!.swara).toBe('Pa');
    expect(Math.abs(pa!.deviationCents)).toBeLessThan(2);
    const wrapped = nearestShruti(1195);
    expect(wrapped.shruti.index).toBe(0);
    expect(wrapped.deviation).toBeCloseTo(-5, 5);
  });

  it('reports cent deviation from equal temperament', () => {
    const config = buildTuningConfig(60, 'just');
    expect(centsDeviation(67, config)).toBeCloseTo(1.955, 2);
    const tet = buildTuningConfig(60, '12-TET');
    expect(centsDeviation(67, tet)).toBe(0);
  });
});

describe('Swara, Thaat and Melakarta mapping', () => {
  it('maps Z12 pitch classes onto the 12 Swaras', () => {
    expect(swaraForPc(0)).toBe('Sa');
    expect(swaraForPc(1)).toBe('komal Re');
    expect(swaraForPc(4)).toBe('Ga');
    expect(swaraForPc(6)).toBe('tivra Ma');
    expect(swaraForPc(11)).toBe('Ni');
    expect(swaraForPc(14)).toBe('Re');
  });

  it('matches Hindustani Thaats by bitmask', () => {
    const kafi = pitchClassMask([0, 2, 3, 5, 7, 9, 10]);
    expect(matchThaat(kafi)[0]).toMatchObject({ name: 'Kafi', exact: true });
    const yaman = pitchClassMask([0, 2, 4, 6, 7, 9, 11]);
    expect(matchThaat(yaman)[0]).toMatchObject({ name: 'Kalyan', exact: true });
  });

  it('identifies Melakarta parents by number', () => {
    expect(melakartaNumber(pitchClassMask([0, 2, 4, 5, 7, 9, 11]))?.number).toBe(29);
    expect(melakartaNumber(pitchClassMask([0, 2, 4, 6, 7, 9, 11]))?.number).toBe(65);
    expect(melakartaNumber(pitchClassMask([0, 1, 4, 5, 7, 8, 11]))?.number).toBe(15);
    expect(melakartaNumber(pitchClassMask([0, 4, 7]))).toBeNull();
  });

  it('finds parent scales containing a chord mask', () => {
    const matches = scaleMatches(pitchClassMask([0, 4, 7]));
    expect(matches.length).toBeGreaterThan(0);
    expect(matches.some((match) => match.scale.id === 'major' && match.tonicPc === 0)).toBe(true);
    const fullScale = scaleMatches(pitchClassMask([0, 2, 4, 5, 7, 9, 11]));
    expect(
      fullScale.some((match) => match.scale.id === 'major' && match.tonicPc === 0 && match.exact),
    ).toBe(true);
  });
});
