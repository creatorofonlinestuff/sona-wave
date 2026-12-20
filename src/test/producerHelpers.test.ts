import { describe, expect, it } from 'vitest';
import {
  addCounterMelody,
  generateArrangement,
  humanizeArrangement,
  reharmonizeArrangement,
} from '../lib/producer';

const base = generateArrangement('1995 Biddu synth-pop hook in F# Dorian', 5);

describe('producer helper transformations', () => {
  it('reharmonizes deterministically and rebuilds the chord track', () => {
    const a = reharmonizeArrangement(base, 9);
    const b = reharmonizeArrangement(base, 9);
    expect(a.progression).toEqual(b.progression);
    expect(a.progression).toHaveLength(4);
    expect(a.chords.length).toBeGreaterThan(0);
    expect(a.title).toContain('Reharm');
  });

  it('adds a contrary counter-melody without leaving the grid', () => {
    const result = addCounterMelody(base, 3);
    expect(result.melody.length).toBeGreaterThan(base.melody.length);
    for (const note of result.melody) {
      expect(note.step).toBeGreaterThanOrEqual(0);
      expect(note.step).toBeLessThan(16);
      expect(note.velocity).toBeGreaterThanOrEqual(1);
      expect(note.velocity).toBeLessThanOrEqual(127);
    }
  });

  it('humanizes timing and velocity with bounded drift', () => {
    const result = humanizeArrangement(base, 1, 2);
    const changed =
      result.melody.some((note, index) => note.offset !== base.melody[index]?.offset) ||
      result.bass.some((note, index) => note.velocity !== base.bass[index]?.velocity);
    expect(changed).toBe(true);
    for (const note of [...result.melody, ...result.bass, ...result.chords]) {
      expect(Math.abs(note.offset)).toBeLessThanOrEqual(0.14);
      expect(note.velocity).toBeGreaterThanOrEqual(1);
      expect(note.velocity).toBeLessThanOrEqual(127);
    }
    expect(humanizeArrangement(base, 1, 2)).toEqual(result);
  });
});
