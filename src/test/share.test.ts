import { describe, expect, it } from 'vitest';
import { generateProgression, getScale } from '../lib/harmony';
import { CURATED_PALETTES } from '../lib/palette';
import {
  MAX_SESSION_TOKEN,
  SharedSession,
  decodeLoopPattern,
  decodeSession,
  encodeSession,
  sessionFromUrlHash,
} from '../lib/share';

const progression = generateProgression({ scale: getScale('yaman'), rootMidi: 62, seed: 4 });

const session: SharedSession = {
  v: 1,
  scaleId: 'yaman',
  rootMidi: 62,
  tuning: 'just',
  bpm: 66,
  swing: 0.04,
  seed: 4,
  vibe: 'Yaman dawn',
  progression,
  palette: CURATED_PALETTES[3],
};

describe('shareable session links', () => {
  it('round-trips a session through a URL-safe token', () => {
    const token = encodeSession(session);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    const decoded = decodeSession(token);
    expect(decoded).not.toBeNull();
    expect(decoded!.scaleId).toBe('yaman');
    expect(decoded!.rootMidi).toBe(62);
    expect(decoded!.tuning).toBe('just');
    expect(decoded!.bpm).toBe(66);
    expect(decoded!.progression.map((chord) => chord.name)).toEqual(
      progression.map((chord) => chord.name),
    );
    expect(decoded!.palette?.name).toBe(CURATED_PALETTES[3].name);
    expect(Object.keys(decoded!.palette?.tokens ?? {}).length).toBeGreaterThan(10);
  });

  it('parses the hash form and rejects garbage', () => {
    const token = encodeSession(session);
    expect(sessionFromUrlHash(`#s=${token}`)?.rootMidi).toBe(62);
    expect(sessionFromUrlHash('#s=not-a-real-token')).toBeNull();
    expect(sessionFromUrlHash('#other=1')).toBeNull();
    expect(decodeSession('%%%')).toBeNull();
  });
});

const loopEnvelope = Array.from({ length: 32 }, (_, index) => (index % 4 === 0 ? 15 : index % 3));
const loopSession: SharedSession = {
  ...session,
  loop: {
    bpm: 112,
    bars: 2,
    sampleRate: 44100,
    tracks: [
      { id: 'tanpura', muted: false, soloed: true, gainDb: -3, envelope: loopEnvelope },
      { id: 'tala', muted: true, soloed: false, gainDb: 2, envelope: null },
      { id: 'melody', muted: false, soloed: false, gainDb: 0, envelope: [15, 0, 7] },
      { id: 'overdub', muted: false, soloed: false, gainDb: -12, envelope: [1, 2, 3] },
    ],
  },
  patch: { instrument: 'loop-station', melodyVoice: 'sitar' },
};

describe('loop-aware session links', () => {
  it('round-trips the loop groove, mixer state and instrument patch', () => {
    const token = encodeSession(loopSession);
    const decoded = decodeSession(token);
    expect(decoded).not.toBeNull();
    expect(decoded!.loop).toMatchObject({ bpm: 112, bars: 2, sampleRate: 44100 });
    expect(decoded!.loop!.tracks).toHaveLength(4);
    expect(decoded!.loop!.tracks[0]).toMatchObject({
      id: 'tanpura',
      soloed: true,
      gainDb: -3,
      envelope: loopEnvelope,
    });
    expect(decoded!.loop!.tracks[1]).toMatchObject({ id: 'tala', muted: true, envelope: null });
    expect(decoded!.patch).toEqual({ instrument: 'loop-station', melodyVoice: 'sitar' });
    // The harmonic session still survives alongside the loop payload.
    expect(decoded!.scaleId).toBe('yaman');
    expect(decoded!.progression).toHaveLength(progression.length);
  });

  it('sanitises hostile loop entries instead of failing the session', () => {
    const clamped = decodeLoopPattern({
      b: 9999,
      r: -4,
      s: 1,
      t: [
        ['hacker', 1, 1, 0, 'ffff'],
        ['tanpura', 1, 0, 999, 'zz'],
        ['tanpura', 0, 0, 0, 'f'],
        ['melody', 0, 1, -99, '0f0f'],
      ],
    });
    expect(clamped).toBeDefined();
    expect(clamped!.bpm).toBe(320);
    expect(clamped!.bars).toBe(1);
    expect(clamped!.sampleRate).toBe(8000);
    expect(clamped!.tracks.map((track) => track.id)).toEqual(['tanpura', 'melody']);
    expect(clamped!.tracks[0]).toMatchObject({ muted: true, gainDb: 6, envelope: null });
    expect(clamped!.tracks[1]).toMatchObject({ soloed: true, gainDb: -24 });
    expect(clamped!.tracks[1].envelope).toEqual([0, 15, 0, 15]);
  });

  it('rejects oversized tokens and drops an invalid loop without breaking boot', () => {
    expect(decodeSession('A'.repeat(MAX_SESSION_TOKEN + 1))).toBeNull();
    const hostile = {
      ...session,
      loop: { bpm: Number.NaN, bars: 'x', sampleRate: -1, tracks: 'nope' },
    } as unknown as SharedSession;
    const decoded = decodeSession(encodeSession(hostile));
    expect(decoded).not.toBeNull();
    expect(decoded!.scaleId).toBe('yaman');
    expect(decoded!.loop).toBeUndefined();
  });

  it('restores loop data through the hash entry point', () => {
    const token = encodeSession(loopSession);
    const restored = sessionFromUrlHash(`#mode=studio&s=${token}`);
    expect(restored?.loop?.tracks[2].envelope).toEqual([15, 0, 7]);
    expect(restored?.patch?.melodyVoice).toBe('sitar');
  });
});
