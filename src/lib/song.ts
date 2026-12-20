import { MidiTrack } from './midi';
import { Arrangement, arrangementToMidiTracks } from './producer';

export interface SongSection {
  id: string;
  name: string;
  arrangement: Arrangement;
  repeats: number;
}

export const SECTION_NAMES = ['Alap / Intro', 'Verse / Gat', 'Chorus / Jhala', 'Outro'];

export function sectionSeconds(section: SongSection): number {
  const repeats = Math.max(1, Math.round(section.repeats));
  return (60 / section.arrangement.bpm) * 4 * repeats;
}

export function songDurationSeconds(sections: SongSection[]): number {
  return sections.reduce((total, section) => total + sectionSeconds(section), 0);
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export interface SongMidi {
  tracks: MidiTrack[];
  tempoEvents: Array<{ tick: number; bpm: number }>;
  totalTicks: number;
}

export function songToMidiTracks(
  sections: SongSection[],
  ppq = 480,
  centsFor?: (midi: number) => number,
): SongMidi {
  const barTicks = ppq * 4;
  const merged = new Map<string, MidiTrack>();
  const tempoEvents: Array<{ tick: number; bpm: number }> = [];
  let cursor = 0;

  for (const section of sections) {
    const repeats = Math.max(1, Math.round(section.repeats));
    tempoEvents.push({ tick: cursor, bpm: section.arrangement.bpm });
    const tracks = arrangementToMidiTracks(section.arrangement, ppq, centsFor);
    for (let repeat = 0; repeat < repeats; repeat++) {
      for (const track of tracks) {
        const key = `${track.name}:${track.channel}`;
        if (!merged.has(key)) {
          merged.set(key, { name: track.name, channel: track.channel, notes: [] });
        }
        const target = merged.get(key)!;
        for (const note of track.notes) {
          target.notes.push({ ...note, startTick: note.startTick + cursor });
        }
      }
      cursor += barTicks;
    }
  }

  for (const track of merged.values()) {
    track.notes.sort((a, b) => a.startTick - b.startTick || a.midi - b.midi);
  }

  return { tracks: [...merged.values()], tempoEvents, totalTicks: cursor };
}
