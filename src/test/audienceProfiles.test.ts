import { describe, expect, it } from 'vitest';
import {
  AUDIENCE_MODES,
  AUDIENCE_PROFILES,
  adaptSongForAudience,
  audienceFeedback,
  audienceHighlights,
  audienceProfile,
  audiencePromptContext,
  praharForHour,
  ragaAnchorPcs,
  ragaNameForScale,
} from '../lib/studio/audienceProfiles';
import { clampStudioSong, type StudioSong } from '../lib/songStudio';

const BANNED = [
  'Wasserstein',
  'Kantorovich',
  'Sinkhorn',
  'Dirichlet',
  'Eigenvalue',
  'Bark critical band',
  'ERB',
  'cents deviation',
  'Markov transition',
  'L2 norm',
  'cosine similarity',
  'FFT bin',
  'convolver impulse',
  'biquad transfer function',
  'harmonic phantom fundamental',
  'JSON schema',
  'power iteration',
  'tanh jet',
  'dispersion',
  'Parseval',
  'centroid',
  'circuit breaker',
  'schema clamping',
];

function strings(value: unknown, output: string[] = []): string[] {
  if (typeof value === 'string') output.push(value);
  else if (Array.isArray(value)) value.forEach((entry) => strings(entry, output));
  else if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) strings(entry, output);
  }
  return output;
}

const SONG: StudioSong = {
  schema: 'sonawave.song.v1',
  title: 'Audience probe',
  prompt: '',
  bpm: 96,
  scaleId: 'yaman',
  rootMidi: 60,
  seed: 5,
  sections: [
    { name: 'Verse', bars: 2, amplitude: 0.4, tension: 0.35, density: 0.35, hook: 0.3 },
    { name: 'Chorus', bars: 2, amplitude: 0.62, tension: 0.55, density: 0.55, hook: 0.6 },
  ],
  tracks: [
    {
      id: 'lead',
      voice: 'bansuri',
      gainDb: 0,
      notes: [
        { step: 0, midi: 72, length: 2, velocity: 0.8 },
        { step: 2, midi: 74, length: 1, velocity: 0.7 },
        { step: 4, midi: 76, length: 1, velocity: 0.7 },
        { step: 6, midi: 79, length: 2, velocity: 0.8 },
      ],
    },
    {
      id: 'low',
      voice: 'bass',
      gainDb: -6,
      notes: [{ step: 0, midi: 36, length: 4, velocity: 0.7 }],
    },
  ],
  lyrics: [],
};

describe('audience and focus modes', () => {
  it('defines four distinct musician-facing profiles', () => {
    expect(AUDIENCE_MODES).toEqual(['songwriter', 'indian_classical', 'producer', 'student']);
    const labels = new Set(AUDIENCE_MODES.map((mode) => AUDIENCE_PROFILES[mode].label));
    expect(labels.size).toBe(4);
    for (const mode of AUDIENCE_MODES) {
      const profile = AUDIENCE_PROFILES[mode];
      expect(profile.id).toBe(mode);
      expect(profile.focus.length).toBeGreaterThanOrEqual(3);
      expect(profile.blurb.length).toBeGreaterThan(10);
    }
    expect(audienceProfile('unknown').id).toBe('songwriter');
    expect(audienceProfile('producer').id).toBe('producer');
  });

  it('keeps every profile string free of technical vocabulary', () => {
    for (const mode of AUDIENCE_MODES) {
      const copy = strings(AUDIENCE_PROFILES[mode]).join(' \n ');
      for (const term of BANNED) {
        expect(new RegExp(`\\b${term}\\b`, 'i').test(copy), `${mode}: ${term}`).toBe(false);
      }
    }
  });

  it('maps the eight prahars from the local hour', () => {
    expect(praharForHour(6).index).toBe(1);
    expect(praharForHour(9).index).toBe(2);
    expect(praharForHour(12).index).toBe(3);
    expect(praharForHour(15).index).toBe(4);
    expect(praharForHour(18).index).toBe(5);
    expect(praharForHour(21).index).toBe(6);
    expect(praharForHour(0).index).toBe(7);
    expect(praharForHour(3).index).toBe(8);
    expect(praharForHour(24).index).toBe(7);
    expect(praharForHour(-1).index).toBe(6);
    expect(praharForHour(20.4).name).toBe('Evening');
    expect(praharForHour(21).ragaHint).toMatch(/Darbari/);
  });

  it('lights up scale degrees, vadi and samvadi per mode', () => {
    const classical = audienceHighlights('indian_classical', { scaleId: 'yaman', talaId: 'jhaptal' });
    expect(classical.vadiPc).toBe(4);
    expect(classical.samvadiPc).toBe(7);
    expect([...classical.degreeLabels.values()]).toContain('Ga');
    expect(classical.talaHint).toContain('Jhaptal');
    expect(classical.talaHint).toContain('10');

    const student = audienceHighlights('student', { scaleId: 'yaman' });
    expect(student.vadiPc).toBeUndefined();
    expect([...student.degreeLabels.values()]).toContain('1');
    expect(student.fingerHint).toMatch(/finger|fret/i);

    const songwriter = audienceHighlights('songwriter', { scaleId: 'yaman' });
    expect(songwriter.vadiPc).toBeUndefined();
    expect(songwriter.chordHint).toMatch(/chord/i);
    expect(songwriter.scalePcs.length).toBeGreaterThan(3);
  });

  it('writes a compact direction block for generation', () => {
    const classical = audiencePromptContext('indian_classical', {
      localHour: 19,
      talaId: 'rupak',
      scaleId: 'yaman',
    });
    expect(classical).toContain('Indian Classical');
    expect(classical).toContain('Rupak');
    expect(classical).toContain('Yaman');
    expect(classical).toMatch(/Evening/i);
    const producer = audiencePromptContext('producer', { localHour: 23 });
    expect(producer).toContain('Producer');
    expect(producer).not.toContain('suggests Yaman');
    expect(audiencePromptContext('student', {})).toMatch(/practice/i);
    expect(audiencePromptContext('songwriter', {})).toMatch(/hook/i);
  });

  it('reshapes a take for each audience while staying valid', () => {
    const classical = adaptSongForAudience(SONG, 'indian_classical', 'teentaal');
    expect(classical.tracks.some((track) => track.voice === 'tanpura')).toBe(true);
    expect(classical.tracks.some((track) => track.voice === 'percussion')).toBe(true);

    const producer = adaptSongForAudience(
      { ...SONG, tracks: SONG.tracks.filter((track) => track.voice !== 'bass') },
      'producer',
    );
    expect(producer.tracks.some((track) => track.voice === 'bass')).toBe(true);
    expect(producer.tracks.some((track) => track.voice === 'percussion')).toBe(true);

    const student = adaptSongForAudience(SONG, 'student');
    expect(student.bpm).toBeLessThan(SONG.bpm);
    const studentLead = student.tracks.find((track) => track.voice === 'bansuri')!;
    expect(studentLead.notes.length).toBeLessThanOrEqual(4);
    expect(student.tracks.some((track) => track.voice === 'piano')).toBe(true);

    const writer = adaptSongForAudience(SONG, 'songwriter');
    expect(writer.tracks.some((track) => track.voice === 'piano')).toBe(true);
    const chorus = writer.sections.find((section) => section.name === 'Chorus')!;
    expect(chorus.amplitude).toBeGreaterThan(0.62);

    for (const mode of AUDIENCE_MODES) {
      const adapted = adaptSongForAudience(SONG, mode);
      expect(clampStudioSong(adapted)).not.toBeNull();
      expect(adapted.tracks.length).toBeLessThanOrEqual(8);
      for (const track of adapted.tracks) {
        expect(track.notes.length).toBeGreaterThan(0);
        expect(track.notes.length).toBeLessThanOrEqual(128);
        for (const note of track.notes) {
          expect(note.midi).toBeGreaterThanOrEqual(0);
          expect(note.midi).toBeLessThanOrEqual(127);
        }
      }
    }
  });

  it('gives short mode-specific coaching', () => {
    const analysis = {
      dynamicLift: 0.2,
      hookBar: 6,
      mudMasking: 0.4,
      issues: [
        {
          id: 'mud-masking',
          severity: 'warn' as const,
          title: 'The middle turns to mud',
          detail: 'Bass and strings share the same air.',
          fix: { kind: 'thin-midrange' as const, label: 'Clear', detail: '', patch: {} },
        },
      ],
    };
    const classical = audienceFeedback('indian_classical', analysis);
    expect(classical.length).toBeGreaterThan(0);
    expect(classical.length).toBeLessThanOrEqual(3);
    expect(classical.join(' ')).toMatch(/vadi|samvadi|tala/i);
    expect(audienceFeedback('producer', analysis).join(' ')).toMatch(/crowded|pocket|room/i);
    expect(audienceFeedback('student', analysis).join(' ')).toMatch(/practise|degree/i);
    expect(audienceFeedback('songwriter', analysis).join(' ')).toMatch(/chorus|hook/i);
  });

  it('exposes raga anchors for the overlays', () => {
    expect(ragaAnchorPcs('yaman')).toMatchObject({ vadi: 4, samvadi: 7, name: 'Yaman' });
    expect(ragaAnchorPcs('bhairavi').name).toBe('Bhairavi');
    expect(ragaNameForScale('yaman')).toBe('Yaman');
    expect(ragaNameForScale('unknown')).toBe('Yaman');
  });
});
