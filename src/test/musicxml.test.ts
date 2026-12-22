import { describe, expect, it } from 'vitest';
import { buildChord, getScale } from '../lib/harmony';
import type { Arrangement } from '../lib/producer';
import {
  arrangementToMusicXml,
  decomposeDuration,
  pitchFromMidi,
  songToMusicXml,
  trackToEvents,
} from '../lib/musicxml';

const scale = getScale('yaman');

const arrangement: Arrangement = {
  title: 'Evening & Yaman',
  vibe: 'test',
  bpm: 96,
  swing: 0,
  scaleId: 'yaman',
  rootMidi: 62,
  steps: 16,
  progression: [buildChord(scale, 0, 62, 4), buildChord(scale, 3, 62, 4)],
  drums: {
    kick: new Array(16).fill(0),
    snare: new Array(16).fill(0),
    hat: new Array(16).fill(0),
    tabla: new Array(16).fill(0),
  },
  bass: [{ step: 0, midi: 38, length: 4, velocity: 90, offset: 0 }],
  chords: [
    { step: 0, midi: 62, length: 4, velocity: 80, offset: 0 },
    { step: 0, midi: 66, length: 4, velocity: 80, offset: 0 },
    { step: 0, midi: 69, length: 4, velocity: 80, offset: 0 },
    { step: 8, midi: 64, length: 4, velocity: 80, offset: 0 },
  ],
  melody: [
    { step: 2, midi: 64, length: 2, velocity: 70, offset: 0 },
    { step: 8, midi: 61, length: 1, velocity: 70, offset: 0 },
    { step: 12, midi: 71, length: 3, velocity: 70, offset: 0 },
  ],
  tags: [],
};

function parse(xml: string): Document {
  return new DOMParser().parseFromString(xml, 'application/xml');
}

function measureDurations(part: Element): number[] {
  return Array.from(part.getElementsByTagName('measure')).map((measure) => {
    let total = 0;
    for (const note of Array.from(measure.getElementsByTagName('note'))) {
      if (note.getElementsByTagName('chord').length > 0) continue;
      total += Number(note.getElementsByTagName('duration')[0]?.textContent ?? 0);
    }
    return total;
  });
}

describe('MusicXML primitives', () => {
  it('spells MIDI notes diatonically with microtonal alters', () => {
    expect(pitchFromMidi(60)).toEqual({ step: 'C', alter: 0, octave: 4 });
    expect(pitchFromMidi(61)).toEqual({ step: 'C', alter: 1, octave: 4 });
    expect(pitchFromMidi(61, 24)).toMatchObject({ step: 'C', octave: 4 });
    expect(pitchFromMidi(61, 24).alter).toBeCloseTo(1.24, 9);
    expect(pitchFromMidi(69)).toEqual({ step: 'A', alter: 0, octave: 4 });
    expect(pitchFromMidi(38).octave).toBe(2);
  });

  it('decomposes durations into notatable values', () => {
    expect(decomposeDuration(16)).toEqual([16]);
    expect(decomposeDuration(5)).toEqual([4, 1]);
    expect(decomposeDuration(7)).toEqual([6, 1]);
    expect(decomposeDuration(0)).toEqual([]);
  });

  it('reduces a track to ordered single-voice events', () => {
    const events = trackToEvents(arrangement.chords);
    expect(events[0]).toMatchObject({ kind: 'notes', duration: 4 });
    if (events[0].kind === 'notes') {
      expect(events[0].notes.map((note) => note.midi)).toEqual([62, 66, 69]);
    }
    const total = events.reduce((sum, event) => sum + event.duration, 0);
    expect(total).toBe(16);
  });
});

describe('MusicXML score export', () => {
  it('emits a well-formed score-partwise document', () => {
    const xml = arrangementToMusicXml(arrangement);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<score-partwise version="4.0">');
    expect(xml.trimEnd().endsWith('</score-partwise>')).toBe(true);
    const document = parse(xml);
    expect(document.querySelector('parsererror')).toBeNull();
    expect(document.getElementsByTagName('score-part')).toHaveLength(3);
    expect(document.getElementsByTagName('part')).toHaveLength(3);
    expect(document.querySelector('work-title')?.textContent).toBe('Evening & Yaman');
  });

  it('fills every measure to a full 4/4 bar', () => {
    const document = parse(arrangementToMusicXml(arrangement));
    for (const part of Array.from(document.getElementsByTagName('part'))) {
      for (const total of measureDurations(part)) expect(total).toBe(1920);
    }
  });

  it('writes chord symbols and microtonal alter values', () => {
    const xml = arrangementToMusicXml(arrangement, {
      centsFor: (midi) => (midi === 61 ? 24 : 0),
    });
    const document = parse(xml);
    expect(document.getElementsByTagName('harmony').length).toBeGreaterThan(0);
    const alters = Array.from(document.getElementsByTagName('alter')).map((node) =>
      Number(node.textContent),
    );
    expect(alters.some((value) => Math.abs(value - 1.24) < 1e-9)).toBe(true);
    expect(xml).not.toMatch(/NaN|undefined/);
  });

  it('escapes titles and honours the composer option', () => {
    const xml = arrangementToMusicXml(
      { ...arrangement, title: 'Raga <Yaman> & "Friends"' },
      { composer: 'A. Musician & Co' },
    );
    const document = parse(xml);
    expect(document.querySelector('work-title')?.textContent).toBe('Raga <Yaman> & "Friends"');
    expect(document.querySelector('creator')?.textContent).toBe('A. Musician & Co');
  });

  it('exports a song timeline with repeated measures and tempo changes', () => {
    const xml = songToMusicXml([
      { id: 'a', name: 'Verse', arrangement, repeats: 1 },
      { id: 'b', name: 'Chorus', arrangement: { ...arrangement, bpm: 120 }, repeats: 2 },
    ]);
    const document = parse(xml);
    expect(document.querySelector('parsererror')).toBeNull();
    const firstPart = document.getElementsByTagName('part')[0];
    expect(firstPart.getElementsByTagName('measure')).toHaveLength(3);
    for (const total of measureDurations(firstPart)) expect(total).toBe(1920);
    const tempos = Array.from(document.getElementsByTagName('sound')).map((node) =>
      node.getAttribute('tempo'),
    );
    expect(tempos).toContain('96');
    expect(tempos).toContain('120');
  });
});
