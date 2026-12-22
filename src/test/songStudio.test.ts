import { describe, expect, it } from 'vitest';
import corpusRaw from '../../data/song-craft-profiles.json';
import {
  SongCraftCorpus,
  analyzeArrangementCraft,
  matchCraftProfile,
  validateSongCraftCorpus,
} from '../lib/songCraft';
import {
  MAX_STUDIO_TOKEN,
  STUDIO_JARGON,
  analyzeStudioSong,
  applyStudioFix,
  clampStudioSong,
  decodeStudioSong,
  deterministicSong,
  encodeStudioSong,
  hasStudioJargon,
  sanitizeCopy,
  studioHash,
  studioSongFromUrlHash,
} from '../lib/songStudio';

const corpus = corpusRaw as unknown as SongCraftCorpus;

describe('song-craft corpus', () => {
  it('is schema-valid and covers five genres plus four reception tiers', () => {
    const validation = validateSongCraftCorpus(corpus);
    expect(validation.issues).toEqual([]);
    expect(validation.valid).toBe(true);
    expect(validation.genres.length).toBeGreaterThanOrEqual(5);
    expect(validation.tiers).toHaveLength(4);
    expect(corpus.profiles.length).toBeGreaterThanOrEqual(5);
  });

  it('rejects broken profiles', () => {
    const broken = {
      ...corpus,
      profiles: [
        ...corpus.profiles,
        {
          ...corpus.profiles[0],
          id: corpus.profiles[0].id,
          reception: 'memorable_hook',
          sections: [
            { name: 'Intro', bars: 1, amplitude: 2, tension: 0, density: 0, hook: 0 },
            { name: 'Bridge', bars: 1, amplitude: 0.5, tension: 0.5, density: 0.5, hook: 0.5 },
            { name: 'Outro', bars: 1, amplitude: 0.2, tension: 0.2, density: 0.2, hook: 0.1 },
          ],
        },
      ],
    };
    const validation = validateSongCraftCorpus(broken);
    expect(validation.valid).toBe(false);
    expect(validation.issues.join(' ')).toMatch(/duplicate id/);
    expect(validation.issues.join(' ')).toMatch(/amplitude out of range/);
    expect(validation.issues.join(' ')).toMatch(/Verse and Chorus/);
  });

  it('retrieves a profile deterministically', () => {
    const a = matchCraftProfile('rain on a train window with sitar', corpus);
    const b = matchCraftProfile('rain on a train window with sitar', corpus);
    expect(a.id).toBe(b.id);
    expect(a.tags.length).toBeGreaterThan(0);
    expect(matchCraftProfile('', corpus).id).toBe(corpus.profiles[0].id);
  });
});

describe('arrangement craft analysis', () => {
  const memorable = corpus.profiles.find((profile) => profile.reception === 'memorable_hook')!;
  const flat = corpus.profiles.find((profile) => profile.reception === 'flat_forgettable')!;
  const crowded = corpus.profiles.find((profile) => profile.reception === 'overcrowded_fatiguing')!;

  it('scores a high-contrast hook above a flat loop and flags the plateau', () => {
    const good = analyzeArrangementCraft({ bpm: 96, scaleId: 'yaman', sections: memorable.sections });
    const dull = analyzeArrangementCraft({ bpm: 80, scaleId: 'minor', sections: flat.sections });
    expect(good.dynamicLift).toBeGreaterThan(0.15);
    expect(good.score).toBeGreaterThan(dull.score);
    expect(dull.issues.map((issue) => issue.id)).toContain('flat-plateau');
    const fix = dull.issues.find((issue) => issue.id === 'flat-plateau')!.fix;
    expect(fix.kind).toBe('lift-chorus');
    expect(fix.patch.sectionGain?.Chorus).toBeGreaterThan(0);
    expect(analyzeArrangementCraft({ bpm: 80, scaleId: 'minor', sections: flat.sections })).toEqual(dull);
  });

  it('detects crowding, a late hook and missing breathing room', () => {
    const crowdedAnalysis = analyzeArrangementCraft({
      bpm: 124,
      scaleId: 'phrygian',
      sections: crowded.sections,
      trackCount: 9,
    });
    expect(crowdedAnalysis.issues.map((issue) => issue.id)).toContain('midrange-crowding');
    const late = analyzeArrangementCraft({
      bpm: 100,
      scaleId: 'major',
      sections: [
        { name: 'Intro', bars: 16, amplitude: 0.3, tension: 0.2, density: 0.2 },
        { name: 'Verse', bars: 8, amplitude: 0.4, tension: 0.3, density: 0.3 },
        { name: 'Chorus', bars: 8, amplitude: 0.8, tension: 0.5, density: 0.7, hook: 0.9 },
      ],
    });
    expect(late.issues.map((issue) => issue.id)).toContain('late-chorus');
    expect(late.chorusStartBar).toBe(24);
    expect(late.arc).toHaveLength(32);
    expect(late.hookBar).toBeGreaterThan(late.chorusStartBar);
  });

  it('runs fast enough for live UI', () => {
    const start = performance.now();
    for (let i = 0; i < 200; i++) {
      analyzeArrangementCraft({ bpm: 96, scaleId: 'yaman', sections: memorable.sections });
    }
    expect(performance.now() - start).toBeLessThan(250);
  });
});

describe('song studio schema and sharing', () => {
  const profile = corpus.profiles.find((item) => item.reception === 'memorable_hook')!;
  const song = deterministicSong({
    prompt: 'rain on a train window into a sitar chorus',
    context: { scaleId: 'yaman', rootMidi: 62, bpm: 92, seed: 7 },
    profile,
  });

  it('generates a deterministic, playable multi-track song', () => {
    const again = deterministicSong({
      prompt: 'rain on a train window into a sitar chorus',
      context: { scaleId: 'yaman', rootMidi: 62, bpm: 92, seed: 7 },
      profile,
    });
    expect(song).toEqual(again);
    expect(song.sections.length).toBe(profile.sections.length);
    expect(song.tracks.length).toBeGreaterThanOrEqual(3);
    expect(song.tracks.map((track) => track.voice)).toContain('bansuri');
    expect(song.tracks.map((track) => track.voice)).toContain('sitar');
    for (const track of song.tracks) {
      expect(track.notes.length).toBeGreaterThan(0);
      for (const note of track.notes) {
        expect(note.midi).toBeGreaterThanOrEqual(0);
        expect(note.midi).toBeLessThanOrEqual(127);
        expect(note.velocity).toBeGreaterThanOrEqual(0);
        expect(note.velocity).toBeLessThanOrEqual(1);
      }
    }
    expect(analyzeStudioSong(song).score).toBeGreaterThan(0);
  });

  it('clamps hostile provider output and drops unusable tracks', () => {
    const clamped = clampStudioSong({
      title: 'A JSON dataset hook',
      bpm: 9999,
      rootMidi: -20,
      sections: [{ name: 'Chorus', bars: -4, amplitude: 9, tension: -1, density: 2, hook: 4 }],
      tracks: [
        { voice: 'sitar', notes: [{ step: -10, midi: 999, length: 999, velocity: 999 }] },
        { voice: 'not-a-voice', notes: [{ midi: 60 }] },
        { voice: 'piano', notes: [] },
      ],
      lyrics: [{ section: 'Chorus', text: 'this API model has weights' }],
    });
    expect(clamped).not.toBeNull();
    expect(clamped!.bpm).toBe(220);
    expect(clamped!.rootMidi).toBe(0);
    expect(clamped!.title).toBe('A songbook hook');
    expect(clamped!.tracks).toHaveLength(1);
    expect(clamped!.tracks[0].notes[0]).toEqual({ step: 0, midi: 127, length: 64, velocity: 1 });
    expect(clamped!.lyrics[0].text).not.toMatch(/API|model|weights/i);
    expect(clampStudioSong({ sections: [], tracks: [] })).toBeNull();
    expect(clampStudioSong('nope')).toBeNull();
  });

  it('round-trips a song through a bounded URL hash', () => {
    const token = encodeStudioSong(song);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token.length).toBeLessThan(MAX_STUDIO_TOKEN);
    const decoded = decodeStudioSong(token);
    expect(decoded).not.toBeNull();
    expect(decoded!.title).toBe(song.title);
    expect(decoded!.bpm).toBe(song.bpm);
    expect(decoded!.tracks.map((track) => track.voice)).toEqual(song.tracks.map((track) => track.voice));
    expect(
      decoded!.tracks[0].notes.slice(0, 4).map((note) => [note.step, note.midi, note.length]),
    ).toEqual(song.tracks[0].notes.slice(0, 4).map((note) => [note.step, note.midi, note.length]));
    for (let i = 0; i < 4; i++) {
      expect(decoded!.tracks[0].notes[i].velocity).toBeCloseTo(song.tracks[0].notes[i].velocity, 2);
    }
    expect(decoded!.sections).toHaveLength(song.sections.length);
    const hash = studioHash('#s=existing-session', song);
    expect(hash.startsWith('s=existing-session&song=')).toBe(true);
    expect(studioSongFromUrlHash(`#${hash}`)?.bpm).toBe(song.bpm);
    expect(studioSongFromUrlHash('#s=only')).toBeNull();
    expect(decodeStudioSong('A'.repeat(MAX_STUDIO_TOKEN + 1))).toBeNull();
    expect(decodeStudioSong('not-a-token')).toBeNull();
  });

  it('applies audible fixes without mutating the input', () => {
    const analysis = analyzeStudioSong(song);
    const fix = analysis.issues.find((issue) => issue.fix.kind === 'lift-chorus')?.fix ?? {
      kind: 'lift-chorus' as const,
      label: 'Lift',
      detail: '',
      patch: { sectionGain: { Chorus: 0.2 }, octaveShift: 1, velocityScale: { bansuri: 1.1 } },
    };
    const snapshot = JSON.stringify(song);
    const fixed = applyStudioFix(song, fix);
    expect(JSON.stringify(song)).toBe(snapshot);
    expect(fixed.sections).not.toEqual(song.sections);
    expect(fixed.tracks).not.toEqual(song.tracks);
  });

  it('keeps musician-facing copy free of technical vocabulary', () => {
    expect(sanitizeCopy('A JSON dataset from the API model with weights and telemetry')).toBe(
      'A songbook from the band with feel and',
    );
    expect(hasStudioJargon('The training corpus vector')).toBe(true);
    expect(hasStudioJargon('Warm sitar chorus with a lifted hook')).toBe(false);
    for (const word of STUDIO_JARGON) expect(hasStudioJargon(word)).toBe(true);
  });
});
