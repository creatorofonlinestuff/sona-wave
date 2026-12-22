import { describe, expect, it } from 'vitest';
import { CoPilotContext, parseCoPilotResponse } from '../lib/aiCoPilot';

const context: CoPilotContext = {
  scaleId: 'yaman',
  rootMidi: 60,
  chordPcs: [0, 4, 7],
  bpm: 96,
  seed: 1,
};

describe('co-pilot provider payload normalisation', () => {
  it('accepts a singular suggestion with an aliased kind and note fields', () => {
    const parsed = parseCoPilotResponse(
      {
        suggestion: {
          type: 'Graha Bhedam',
          title: 'Shift the tonic',
          melody: [{ pitch: 62, start: 0, duration: 2, vel: 90 }],
        },
      },
      context,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].kind).toBe('graha-bhedam');
    expect(parsed[0].title).toBe('Shift the tonic');
    expect(parsed[0].notes[0]).toMatchObject({ midi: 62, length: 2, velocity: 90 });
  });

  it('accepts a suggestion map and bare MIDI note arrays', () => {
    const parsed = parseCoPilotResponse(
      {
        suggestions: {
          first: { kind: 'tala_variation', notes: [64, 67, 71], title: 'Roll the tala' },
        },
      },
      context,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].kind).toBe('tala-variation');
    expect(parsed[0].notes.map((note) => note.midi)).toEqual([64, 67, 71]);
    expect(parsed[0].tala).toBeUndefined();
  });

  it('turns a chord-only answer into playable notes and infers reharmonize', () => {
    const parsed = parseCoPilotResponse({ suggestions: [{ chordPcs: [0, 4, 7] }] }, context);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].kind).toBe('reharmonize');
    expect(parsed[0].notes.map((note) => note.midi)).toEqual([60, 64, 67]);
  });

  it('keeps step-keyed note maps playable', () => {
    const parsed = parseCoPilotResponse(
      { kind: 'drone', notes: { '0': 48, '8': 55 }, drone: { mode: 'sa-pa', levelDb: -30 } },
      context,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].kind).toBe('drone');
    expect(parsed[0].notes.map((note) => note.midi)).toEqual([48, 55]);
    expect(parsed[0].drone?.mode).toBe('sa-pa');
  });

  it('still rejects payloads with nothing playable', () => {
    expect(parseCoPilotResponse({ foo: 1 }, context)).toEqual([]);
    expect(parseCoPilotResponse({ kind: 'patch', patch: { cutoff: 900 } }, context)).toEqual([]);
    expect(parseCoPilotResponse(null, context)).toEqual([]);
  });
});
