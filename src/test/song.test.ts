import { describe, expect, it } from 'vitest';
import { generateArrangement } from '../lib/producer';
import {
  SECTION_NAMES,
  SongSection,
  formatDuration,
  songDurationSeconds,
  songToMidiTracks,
} from '../lib/song';

const lofi = generateArrangement('melancholic late-night Himalayan rain lo-fi', 1);
const synthwave = generateArrangement('analog synthwave neon drive', 1);

const sections: SongSection[] = [
  { id: '1', name: 'Intro', arrangement: lofi, repeats: 2 },
  { id: '2', name: 'Outro', arrangement: synthwave, repeats: 1 },
];

describe('song arrangement timeline', () => {
  it('sums section durations and formats them', () => {
    const expected = (60 / lofi.bpm) * 4 * 2 + (60 / synthwave.bpm) * 4;
    expect(songDurationSeconds(sections)).toBeCloseTo(expected, 6);
    expect(formatDuration(65)).toBe('1:05');
    expect(SECTION_NAMES).toHaveLength(4);
  });

  it('offsets merged MIDI tracks and emits a tempo map', () => {
    const { tracks, tempoEvents, totalTicks } = songToMidiTracks(sections);
    expect(totalTicks).toBe(3 * 480 * 4);
    expect(tempoEvents).toEqual([
      { tick: 0, bpm: lofi.bpm },
      { tick: 2 * 480 * 4, bpm: synthwave.bpm },
    ]);
    expect(tracks.length).toBeGreaterThan(0);
    const drums = tracks.find((track) => track.channel === 9);
    expect(drums).toBeTruthy();
    expect(drums!.notes.every((note) => note.startTick < totalTicks)).toBe(true);
    expect(Math.max(...drums!.notes.map((note) => note.startTick))).toBeGreaterThan(480 * 4);
  });
});
