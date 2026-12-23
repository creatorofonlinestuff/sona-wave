import { describe, expect, it } from 'vitest';
import {
  applyArrangementPatchToSong,
  buildSongPatchMorphism,
  parseCopilotResponse,
  sanitizeMusicalCopy,
} from '../lib/copilot/arrangementPatchParser';
import {
  InvertibleCommandRingBuffer,
} from '../lib/studio/commandRingBuffer';
import {
  STUDIO_JARGON,
  decodeStudioSong,
  encodeStudioSong,
  type StudioSong,
} from '../lib/songStudio';

const song: StudioSong = {
  schema: 'sonawave.song.v1',
  title: 'Monsoon Sketch',
  prompt: 'monsoon',
  bpm: 96,
  scaleId: 'yaman',
  rootMidi: 60,
  seed: 7,
  sections: [{ name: 'Intro', bars: 4, amplitude: 0.5, tension: 0.4, density: 0.4, hook: 0.5 }],
  tracks: [
    {
      id: 'lead',
      voice: 'bansuri',
      gainDb: -3,
      notes: [{ step: 0, midi: 67, length: 2, velocity: 0.7 }],
    },
  ],
  lyrics: [],
};

const serverEnvelope = {
  schema: 'sonawave.copilot.v1',
  provider: 'local',
  error: 'All providers failed',
  arrangementPatch: {
    headline: 'Jhaptal Dusk Lift (Deterministic Heuristic)',
    actionSummary: 'Shifts the chord array by +3 dB and updates the step grid.',
    suggestedVoicings: [
      { symbol: 'Warm Keys', midiNotes: [10, 60, 64, 67, 127] },
      { symbol: 'Open Cadence', midiNotes: [55, 59, 62] },
    ],
    rhythmPattern: {
      tala: 'jhaptal',
      avartanBeats: 10,
      layakariMultiplier: 2,
      pallaSubdivisions: 6,
      gapSubdivisions: 1,
      totalSubdivisions: 20,
      onsetGrid: [1, 0, 0.8, 0, 0, 0.9, 0, 0.75, 0, 0],
    },
    corpusInspirationNote: 'Inspired by an evening raga phrase in the open songbook.',
  },
};

describe('arrangementPatchParser', () => {
  it('preserves and clamps the arrangement patch from the API envelope', () => {
    const parsed = parseCopilotResponse(serverEnvelope);

    expect(parsed.isFallback).toBe(true);
    expect(parsed.arrangementPatch).not.toBeNull();
    const patch = parsed.arrangementPatch!;

    expect(patch.suggestedVoicings[0].pitches).toEqual([24, 60, 64, 67, 96]);
    expect(patch.suggestedVoicings[0].velocity).toBe(0.72);
    expect(patch.rhythmPattern?.cycleLength).toBe(10);
    expect(patch.rhythmPattern?.activeSteps).toEqual([0, 2, 5, 7]);
    expect(patch.rhythmPattern?.tala).toBe('jhaptal');
  });

  it('scrubs jargon from every user-facing string', () => {
    const parsed = parseCopilotResponse({
      reply: 'Switched to a warm MIDI pulse at 440 Hz with a deterministic array.',
      arrangementPatch: serverEnvelope.arrangementPatch,
    });

    const combined = [
      parsed.replyText,
      parsed.arrangementPatch?.headline ?? '',
      parsed.arrangementPatch?.actionSummary ?? '',
      parsed.arrangementPatch?.libraryNote ?? '',
    ]
      .join(' ')
      .toLowerCase();

    for (const banned of STUDIO_JARGON) {
      expect(combined).not.toContain(banned.toLowerCase());
    }
    expect(combined).not.toMatch(/\b(hz|db|midi|array|heuristic|deterministic)\b/);
  });

  it('never returns empty or unbounded copy', () => {
    expect(sanitizeMusicalCopy('   ', 'Warm default')).toBe('Warm default');
    expect(sanitizeMusicalCopy(42, 'Warm default')).toBe('Warm default');
    expect(sanitizeMusicalCopy('A   wide    voicing', 'Warm default')).toBe('A wide voicing');
  });

  it('folds the patch into the song as voice and pulse tracks', () => {
    const parsed = parseCopilotResponse(serverEnvelope);
    const patched = applyArrangementPatchToSong(song, parsed.arrangementPatch!);

    expect(patched.tracks.some((track) => track.id === 'copilot-voices')).toBe(true);
    expect(patched.tracks.some((track) => track.id === 'copilot-pulse')).toBe(true);
    expect(patched.tracks[0].id).toBe('lead');

    const roundTripped = decodeStudioSong(encodeStudioSong(patched));
    expect(roundTripped?.tracks.length).toBe(patched.tracks.length);
    expect(roundTripped?.bpm).toBe(96);
  });

  it('applies and undoes through the command ring buffer', () => {
    const parsed = parseCopilotResponse(serverEnvelope);
    const history = new InvertibleCommandRingBuffer<StudioSong>(song, 32);
    history.execute(buildSongPatchMorphism({ song, patch: parsed.arrangementPatch! }));

    expect(history.state.tracks.some((track) => track.id === 'copilot-voices')).toBe(true);
    expect(history.undoLabel).toContain('Jhaptal Dusk Lift');

    const undone = history.undo();
    expect(undone.current).toEqual(song);
    expect(undone.canRedo).toBe(true);
    expect(history.redo().current.tracks.some((track) => track.id === 'copilot-voices')).toBe(true);
  });

  it('rejects patches with no playable notes or pulse', () => {
    const parsed = parseCopilotResponse({
      arrangementPatch: { suggestedVoicings: [], rhythmPattern: { onsetGrid: [0, 0, 0] } },
    });
    expect(parsed.arrangementPatch).toBeNull();
  });
});
