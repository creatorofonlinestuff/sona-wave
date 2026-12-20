import { describe, expect, it } from 'vitest';
import { generateProgression, getScale } from '../lib/harmony';
import { CURATED_PALETTES } from '../lib/palette';
import { SharedSession, decodeSession, encodeSession, sessionFromUrlHash } from '../lib/share';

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
