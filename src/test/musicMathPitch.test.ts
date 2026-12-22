import { describe, expect, it } from 'vitest';
import {
  JUST_12,
  SHRUTI_22_DEGREES,
  chordDissonance,
  criticalBandwidth,
  centsToRatio,
  harmonicDistanceOfRatio,
  intervalClass,
  invertPc,
  justFrequency,
  justToTetCents,
  mod,
  monzoToCents,
  monzoToRatio,
  nearestShrutiDegree,
  normalisedDissonance,
  pitchClass,
  plompLeveltDissonance,
  ratioToCents,
  ratioToMonzo,
  rationalApproximation,
  tenneyHarmonicDistance,
  tetFrequency,
  transposePc,
} from '../lib/musicMath/pitchAlgebra';

describe('pitch algebra over Z12', () => {
  it('wraps pitch classes with a positive modulo', () => {
    expect(mod(-1)).toBe(11);
    expect(mod(13)).toBe(1);
    expect(mod(-13)).toBe(11);
    expect(pitchClass(60)).toBe(0);
    expect(pitchClass(61.4)).toBe(1);
  });

  it('transposes and inverts as group actions', () => {
    for (let pc = 0; pc < 12; pc++) {
      expect(invertPc(invertPc(pc, 5), 5)).toBe(pc);
      expect(transposePc(transposePc(pc, 7), 5)).toBe(pc);
    }
  });

  it('measures interval classes on the pitch-class circle', () => {
    expect(intervalClass(0, 7)).toBe(5);
    expect(intervalClass(0, 5)).toBe(5);
    expect(intervalClass(0, 6)).toBe(6);
    expect(intervalClass(4, 4)).toBe(0);
    for (let a = 0; a < 12; a++) {
      for (let b = 0; b < 12; b++) {
        expect(intervalClass(a, b)).toBe(intervalClass(b, a));
        expect(intervalClass(a, b)).toBeLessThanOrEqual(6);
      }
    }
  });

  it('anchors 12-TET at A4 = 440 Hz', () => {
    expect(tetFrequency(9, 4)).toBeCloseTo(440, 6);
    expect(ratioToCents(2)).toBeCloseTo(1200, 9);
    expect(centsToRatio(1200)).toBeCloseTo(2, 9);
    expect(ratioToCents(3 / 2)).toBeCloseTo(701.955, 3);
  });
});

describe('5-limit just intonation lattice', () => {
  it('converts monzos to ratios and cents exactly', () => {
    expect(monzoToRatio([0, 0, 0])).toBe(1);
    expect(monzoToRatio([-1, 1, 0])).toBeCloseTo(1.5, 12);
    expect(monzoToRatio([-2, 0, 1])).toBeCloseTo(1.25, 12);
    expect(monzoToCents([-1, 1, 0])).toBeCloseTo(701.955, 3);
    expect(monzoToCents([0, 0, 0])).toBe(0);
  });

  it('factors 5-limit ratios and rejects higher primes', () => {
    expect(ratioToMonzo(3, 2)).toEqual([-1, 1, 0]);
    expect(ratioToMonzo(5, 4)).toEqual([-2, 0, 1]);
    expect(ratioToMonzo(45, 32)).toEqual([-5, 2, 1]);
    expect(ratioToMonzo(7, 4)).toBeNull();
    expect(ratioToMonzo(11, 8)).toBeNull();
  });

  it('computes Tenney harmonic distance HD(p/q) = log2(pq)', () => {
    expect(tenneyHarmonicDistance(1, 1)).toBe(0);
    expect(tenneyHarmonicDistance(2, 1)).toBe(1);
    expect(tenneyHarmonicDistance(3, 2)).toBeCloseTo(Math.log2(6), 12);
    const fifth = tenneyHarmonicDistance(3, 2);
    const majorThird = tenneyHarmonicDistance(5, 4);
    const tritone = tenneyHarmonicDistance(45, 32);
    expect(fifth).toBeLessThan(majorThird);
    expect(majorThird).toBeLessThan(tritone);
  });

  it('approximates measured ratios with continued fractions', () => {
    expect(rationalApproximation(1.5)).toEqual({ numerator: 3, denominator: 2 });
    expect(rationalApproximation(1.25)).toEqual({ numerator: 5, denominator: 4 });
    expect(harmonicDistanceOfRatio(1.5)).toBeCloseTo(Math.log2(6), 6);
  });

  it('exposes a monotone 12-note just table', () => {
    expect(JUST_12).toHaveLength(12);
    expect(JUST_12[0].label).toBe('1/1');
    expect(JUST_12[7].label).toBe('3/2');
    for (let i = 1; i < JUST_12.length; i++) {
      expect(JUST_12[i].cents).toBeGreaterThan(JUST_12[i - 1].cents);
      expect(JUST_12[i].monzo).not.toBeNull();
    }
    expect(justToTetCents(4)).toBeCloseTo(386.314 - 400, 3);
    expect(justFrequency(261.625565, 7)).toBeCloseTo(392.438, 2);
  });
});

describe('22-shruti division', () => {
  it('has 22 ascending ratios inside the octave', () => {
    expect(SHRUTI_22_DEGREES).toHaveLength(22);
    expect(SHRUTI_22_DEGREES[0].ratio).toBe(1);
    for (let i = 1; i < SHRUTI_22_DEGREES.length; i++) {
      expect(SHRUTI_22_DEGREES[i].cents).toBeGreaterThan(SHRUTI_22_DEGREES[i - 1].cents);
      expect(SHRUTI_22_DEGREES[i].ratio).toBeGreaterThan(SHRUTI_22_DEGREES[i - 1].ratio);
    }
    expect(SHRUTI_22_DEGREES[SHRUTI_22_DEGREES.length - 1].cents).toBeLessThan(1200);
  });

  it('snaps a pure fifth to shruti 13 with almost no deviation', () => {
    const { degree, deviationCents } = nearestShrutiDegree(1200 * Math.log2(3 / 2));
    expect(degree.label).toBe('3/2');
    expect(Math.abs(deviationCents)).toBeLessThan(1e-6);
  });

  it('wraps cents from any octave', () => {
    const first = nearestShrutiDegree(700);
    const second = nearestShrutiDegree(700 + 2400);
    expect(first.degree.index).toBe(second.degree.index);
  });
});

describe('Plomp-Levelt sensory dissonance', () => {
  it('is symmetric and smoother at unison than a semitone', () => {
    const unison = plompLeveltDissonance(440, 440);
    const semitone = plompLeveltDissonance(440, 466.16);
    expect(unison).toBeGreaterThanOrEqual(0);
    expect(unison).toBeLessThan(semitone);
    expect(semitone).toBeCloseTo(plompLeveltDissonance(466.16, 440), 12);
  });

  it('ranks an octave and fifth as smoother than a semitone', () => {
    const semitone = plompLeveltDissonance(440, 466.16);
    const fifth = plompLeveltDissonance(440, 660);
    const octave = plompLeveltDissonance(440, 880);
    expect(fifth).toBeLessThan(semitone);
    expect(octave).toBeLessThan(fifth);
  });

  it('aggregates chord roughness and normalises by pair count', () => {
    const major = chordDissonance([261.63, 329.63, 392]);
    const cluster = chordDissonance([261.63, 277.18, 293.66]);
    expect(major).toBeLessThan(cluster);
    expect(normalisedDissonance([261.63, 329.63, 392])).toBeCloseTo(major / 3, 12);
    expect(normalisedDissonance([440])).toBe(0);
  });

  it('has a monotonically growing critical bandwidth', () => {
    expect(criticalBandwidth(100)).toBeLessThan(criticalBandwidth(1000));
    expect(criticalBandwidth(1000)).toBeLessThan(criticalBandwidth(5000));
  });
});
