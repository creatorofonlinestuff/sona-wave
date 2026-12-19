import { describe, expect, it } from 'vitest';
import { getScale } from '../lib/harmony';
import {
  arrangementToMidiTracks,
  critiqueArrangement,
  generateArrangement,
} from '../lib/producer';

describe('arrangement generator', () => {
  it('is deterministic for the same vibe and seed', () => {
    const a = generateArrangement('melancholic late-night Himalayan rain lo-fi', 4);
    const b = generateArrangement('melancholic late-night Himalayan rain lo-fi', 4);
    expect(a).toEqual(b);
  });

  it('changes when the seed changes', () => {
    const a = generateArrangement('analog synthwave neon drive', 1);
    const b = generateArrangement('analog synthwave neon drive', 2);
    expect(JSON.stringify(a.melody)).not.toEqual(JSON.stringify(b.melody));
  });

  it('builds a complete four-part sketch with musical ranges', () => {
    const arrangement = generateArrangement('Raag Yaman dawn ambient pad', 3);
    expect(arrangement.drums.kick).toHaveLength(16);
    expect(arrangement.drums.tabla).toHaveLength(16);
    expect(arrangement.chords.length).toBeGreaterThan(0);
    expect(arrangement.bass.length).toBeGreaterThan(0);
    expect(arrangement.melody.length).toBeGreaterThan(0);
    expect(arrangement.progression).toHaveLength(4);

    const scale = getScale(arrangement.scaleId);
    const allowed = new Set(scale.intervals);
    for (const note of [...arrangement.chords, ...arrangement.bass, ...arrangement.melody]) {
      expect(note.velocity).toBeGreaterThanOrEqual(1);
      expect(note.velocity).toBeLessThanOrEqual(127);
      expect(note.step).toBeGreaterThanOrEqual(0);
      expect(note.step).toBeLessThan(16);
      expect(allowed.has(((note.midi - arrangement.rootMidi) % 12 + 12) % 12)).toBe(true);
    }
  });

  it('converts the arrangement to four MIDI tracks with drums on channel 10', () => {
    const arrangement = generateArrangement('1995 Biddu synth-pop hook', 1);
    const tracks = arrangementToMidiTracks(arrangement);
    expect(tracks.map((track) => track.name)).toEqual(['Chords', 'Bass', 'Melody', 'Drums']);
    expect(tracks[3].channel).toBe(9);
    expect(tracks[3].notes.length).toBeGreaterThan(0);
    for (const track of tracks) {
      for (const note of track.notes) {
        expect(note.velocity).toBeGreaterThanOrEqual(1);
        expect(note.velocity).toBeLessThanOrEqual(127);
        expect(note.durationTicks).toBeGreaterThan(0);
      }
    }
  });

  it('offers harmonic critique suggestions', () => {
    const arrangement = generateArrangement('breezy synth-pop hook', 1);
    const suggestions = critiqueArrangement(arrangement);
    expect(suggestions.length).toBeGreaterThanOrEqual(3);
    expect(suggestions.every((suggestion) => suggestion.title.length > 0)).toBe(true);
  });
});
