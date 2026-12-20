import { describe, expect, it } from 'vitest';
import { analyzeCall, generateJugalbandiAnswer } from '../lib/jugalbandi';
import { getScale } from '../lib/harmony';
import { TrackNote } from '../lib/producer';

const note = (step: number, midi: number, length = 1): TrackNote => ({
  step,
  midi,
  length,
  velocity: 84,
  offset: 0,
});

const call = [note(0, 60), note(4, 62), note(8, 64), note(12, 67), note(20, 69)];

function scalePcs(scaleId: string): number[] {
  return getScale(scaleId).intervals.map((interval) => interval % 12);
}

describe('jugalbandi call-and-response', () => {
  it('analyses direction, span and resting note of a call', () => {
    const analysis = analyzeCall(call, 60);
    expect(analysis.noteCount).toBe(5);
    expect(analysis.ascending).toBe(true);
    expect(analysis.restingMidi).toBe(69);
    expect(analysis.pitchClasses).toContain(0);
  });

  it('answers inside the raga and resolves to Sa', () => {
    const answer = generateJugalbandiAnswer({ call, scaleId: 'yaman', rootMidi: 60, seed: 5 });
    expect(answer.phrase.length).toBeGreaterThan(3);
    const allowed = scalePcs('yaman');
    for (const event of answer.phrase) {
      expect(allowed).toContain(((event.midi - 60) % 12 + 12) % 12);
    }
    expect(((answer.phrase[answer.phrase.length - 1].midi - 60) % 12 + 12) % 12).toBe(0);
    expect(answer.mode).toBe('answer');
  });

  it('is deterministic for a given seed', () => {
    const a = generateJugalbandiAnswer({ call, scaleId: 'bhairav', rootMidi: 60, seed: 9 });
    const b = generateJugalbandiAnswer({ call, scaleId: 'bhairav', rootMidi: 60, seed: 9 });
    expect(a).toEqual(b);
  });

  it('builds a tihai as three identical cells landing on sam', () => {
    const answer = generateJugalbandiAnswer({
      call,
      scaleId: 'yaman',
      rootMidi: 60,
      seed: 2,
      mode: 'tihai',
      grid: 64,
    });
    expect(answer.mode).toBe('tihai');
    expect(answer.phrase.length).toBe(12);
    const cells = [0, 1, 2].map((index) => answer.phrase.slice(index * 4, index * 4 + 4));
    const midiOf = (cell: TrackNote[]) => cell.map((entry) => entry.midi);
    expect(midiOf(cells[1])).toEqual(midiOf(cells[0]));
    expect(midiOf(cells[2])).toEqual(midiOf(cells[0]));
    const rhythmOf = (cell: TrackNote[]) => cell.map((entry) => entry.length);
    expect(rhythmOf(cells[1])).toEqual(rhythmOf(cells[0]));
    const last = answer.phrase[answer.phrase.length - 1];
    expect(last.step + last.length).toBe(64);
    expect(answer.samStep).toBe(64);
  });

  it('improvises from an empty call', () => {
    const answer = generateJugalbandiAnswer({ call: [], scaleId: 'kafi', rootMidi: 57, seed: 1 });
    expect(answer.phrase.length).toBeGreaterThan(0);
    expect(answer.callSpan).toBe(0);
  });
});
