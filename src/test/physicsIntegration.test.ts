import { describe, expect, it } from 'vitest';
import { analyzeArrangementCraft } from '../lib/songCraft';
import {
  analyzeStudioSong,
  clampStudioSong,
  midiToHz,
  studioMasking,
} from '../lib/songStudio';

const sections = [
  { name: 'Verse', bars: 4, amplitude: 0.5, tension: 0.4, density: 0.6, hook: 0.5 },
  { name: 'Chorus', bars: 4, amplitude: 0.8, tension: 0.6, density: 0.7, hook: 0.9 },
];

describe('physics and craft integration', () => {
  it('turns measured mud into an audible one-click fix', () => {
    const muddy = analyzeArrangementCraft({
      bpm: 96,
      scaleId: 'yaman',
      sections,
      physics: { mudMasking: 0.42 },
    });
    expect(muddy.mudMasking).toBeCloseTo(0.42, 6);
    const issue = muddy.issues.find((entry) => entry.id === 'mud-masking');
    expect(issue).toBeDefined();
    expect(issue!.fix.kind).toBe('thin-midrange');
    expect(Object.keys(issue!.fix.patch).length).toBeGreaterThan(0);

    const clear = analyzeArrangementCraft({ bpm: 96, scaleId: 'yaman', sections });
    expect(clear.mudMasking).toBe(0);
    expect(clear.issues.map((entry) => entry.id)).not.toContain('mud-masking');
  });

  it('converts MIDI to equal-tempered frequencies', () => {
    expect(midiToHz(69)).toBeCloseTo(440, 6);
    expect(midiToHz(57)).toBeCloseTo(220, 6);
    expect(midiToHz(60)).toBeCloseTo(261.63, 1);
  });

  it('measures critical-band collisions between studio voices', () => {
    const song = clampStudioSong({
      title: 'Mud check',
      bpm: 96,
      scaleId: 'yaman',
      sections,
      tracks: [
        { id: 'bass', voice: 'bass', gainDb: 0, notes: [{ step: 0, midi: 40, length: 2, velocity: 1 }] },
        { id: 'sitar', voice: 'sitar', gainDb: 0, notes: [{ step: 0, midi: 45, length: 2, velocity: 1 }] },
        { id: 'keys', voice: 'piano', gainDb: 0, notes: [{ step: 0, midi: 52, length: 2, velocity: 1 }] },
      ],
    })!;
    const masking = studioMasking(song);
    expect(masking.pairs.length).toBeGreaterThan(0);
    expect(masking.overlap).toBeGreaterThan(0);
    expect(masking.mudZone).toBeGreaterThan(0.05);
    expect(masking.overlap).toBeGreaterThanOrEqual(masking.mudZone);
    expect(analyzeStudioSong(song).mudMasking).toBeCloseTo(masking.mudZone, 8);
  });
});
