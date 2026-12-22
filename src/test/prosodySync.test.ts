import { describe, expect, it } from 'vitest';
import {
  TALAS,
  alignSyllables,
  getTala,
  scoreProsody,
  splitSyllables,
  talaStrength,
  vowelOpenness,
} from '../lib/physics/prosodySync';

describe('prosody sync', () => {
  it('splits words into syllables with onsets, vowels and codas', () => {
    const monsoon = splitSyllables('Monsoon');
    expect(monsoon).toHaveLength(2);
    expect(monsoon[0].onset).toBe('m');
    expect(monsoon[1].vowel).toBe('oo');
    const strength = splitSyllables('strength');
    expect(strength).toHaveLength(1);
    expect(strength[0].onset).toBe('str');
    expect(strength[0].coda).toBe('ngth');
    expect(splitSyllables('').length).toBe(0);
  });

  it('ranks vowels by openness', () => {
    expect(vowelOpenness('a')).toBeGreaterThan(vowelOpenness('i'));
    expect(vowelOpenness('o')).toBeGreaterThan(vowelOpenness('u'));
    expect(vowelOpenness('')).toBe(0.6);
  });

  it('knows the classical tala cycles', () => {
    const teentaal = getTala('teentaal');
    expect(teentaal.matras).toBe(16);
    expect(teentaal.vibhags).toEqual([4, 4, 4, 4]);
    expect(getTala('rupak').matras).toBe(7);
    expect(getTala('dadra').matras).toBe(6);
    expect(TALAS.map((tala) => tala.id)).toContain('jhaptal');
    expect(talaStrength(teentaal, 0)).toBe(2);
    expect(talaStrength(teentaal, 4)).toBe(1);
    expect(talaStrength(teentaal, 1)).toBe(0);
    expect(talaStrength(teentaal, 16)).toBe(2);
  });

  it('places every syllable on the grid in order', () => {
    const tala = getTala('teentaal');
    const syllables = splitSyllables('the monsoon rolls across the plain');
    const placements = alignSyllables(syllables, { tala, subdivision: 2 });
    expect(placements).toHaveLength(syllables.length);
    for (const placement of placements) {
      expect(placement.step).toBeGreaterThanOrEqual(0);
      expect(placement.step).toBeLessThan(tala.matras * 2);
      expect(placement.matra).toBe(Math.floor(placement.step / 2));
      expect([0, 1, 2]).toContain(placement.strength);
    }
    expect(placements.some((placement) => placement.strength > 0)).toBe(true);
  });

  it('scores a line deterministically within 0..1', () => {
    const report = scoreProsody('the river carries the morning song', { subdivision: 1 });
    expect(report.score).toBeGreaterThanOrEqual(0);
    expect(report.score).toBeLessThanOrEqual(1);
    expect(report.placements).toHaveLength(report.syllables.length);
    expect(report.issues.length).toBeGreaterThan(0);
    expect(scoreProsody('the river carries the morning song', { subdivision: 1 })).toEqual(report);
  });

  it('flags closed vowels on high, fast notes', () => {
    const report = scoreProsody('sit', { subdivision: 4, melodyMidi: [96] });
    expect(report.issues.some((issue) => issue.toLowerCase().includes('closed vowel'))).toBe(true);
    const comfortable = scoreProsody('aa', { subdivision: 1, melodyMidi: [60] });
    expect(comfortable.issues.some((issue) => issue.toLowerCase().includes('closed vowel'))).toBe(false);
  });
});
