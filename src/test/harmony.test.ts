import { describe, expect, it } from 'vitest';
import {
  RAGAS,
  SCALES,
  WESTERN_MODES,
  buildChord,
  generateProgression,
  getScale,
  midiToFreq,
  movementCost,
  plompLeveltDissonance,
  voiceLead,
} from '../lib/harmony';

describe('scale library', () => {
  it('contains every requested Western mode and Indian raga', () => {
    expect(WESTERN_MODES.map((mode) => mode.id)).toEqual(
      expect.arrayContaining(['major', 'dorian', 'mixolydian', 'harmonic-minor', 'lydian']),
    );
    expect(RAGAS.map((raga) => raga.id)).toEqual(
      expect.arrayContaining(['yaman', 'bhairav', 'kafi', 'bhairavi', 'charukeshi']),
    );
  });

  it('has seven ascending degrees within an octave for every scale', () => {
    for (const scale of SCALES) {
      expect(scale.intervals).toHaveLength(7);
      expect(scale.intervals[0]).toBe(0);
      for (let i = 1; i < scale.intervals.length; i++) {
        expect(scale.intervals[i]).toBeGreaterThan(scale.intervals[i - 1]);
        expect(scale.intervals[i]).toBeLessThan(12);
      }
    }
  });
});

describe('tuning systems', () => {
  it('matches 12-TET A440 exactly', () => {
    expect(midiToFreq(69)).toBeCloseTo(440, 5);
    expect(midiToFreq(60)).toBeCloseTo(261.6256, 3);
  });

  it('produces a pure 3/2 fifth in just intonation', () => {
    const root = midiToFreq(60, 'just', 60);
    const fifth = midiToFreq(67, 'just', 60);
    expect(fifth / root).toBeCloseTo(1.5, 5);
    expect(fifth).not.toBeCloseTo(midiToFreq(67), 2);
  });
});

describe('psychoacoustic roughness', () => {
  it('is zero at unison and low for octaves', () => {
    expect(plompLeveltDissonance(440, 440)).toBe(0);
    expect(plompLeveltDissonance(440, 880)).toBeLessThan(0.01);
  });

  it('is higher for a semitone than a perfect fifth', () => {
    const semitone = plompLeveltDissonance(440, 466.16);
    const fifth = plompLeveltDissonance(440, 660);
    expect(semitone).toBeGreaterThan(fifth);
    expect(semitone).toBeGreaterThan(0.1);
  });
});

describe('voice leading', () => {
  it('never increases total movement compared with root-position chords', () => {
    const scale = getScale('major');
    const raw = [0, 3, 4, 5].map((degree) => buildChord(scale, degree, 60, 4));
    const led = voiceLead(raw);
    let rawCost = 0;
    let ledCost = 0;
    for (let i = 1; i < raw.length; i++) {
      rawCost += movementCost(raw[i - 1].notes, raw[i].notes);
      ledCost += movementCost(led[i - 1].notes, led[i].notes);
    }
    expect(ledCost).toBeLessThanOrEqual(rawCost);
  });
});

describe('roman numeral analysis', () => {
  const dorian = getScale('dorian');
  const root = 66;

  it('figures chord quality and sevenths in F# Dorian', () => {
    expect(buildChord(dorian, 0, root, 4).roman).toBe('i7');
    expect(buildChord(dorian, 4, root, 4).roman).toBe('v7');
    expect(buildChord(dorian, 3, root, 4).roman).toBe('IV7');
    expect(buildChord(dorian, 5, root, 4).roman).toMatch(/^vi[ø°]7$/);
  });

  it('keeps swara labels for raga chords', () => {
    const chord = buildChord(getScale('yaman'), 0, 62, 3);
    expect(chord.swara).toBe('Sa');
    expect(chord.roman).toBe('I');
    expect(buildChord(getScale('bhairav'), 1, 62, 3).swara).toBe('re');
  });
});

describe('progression generator', () => {
  it('is deterministic for a seed and returns voiced chords', () => {
    const a = generateProgression({ scale: getScale('dorian'), rootMidi: 62, seed: 7 });
    const b = generateProgression({ scale: getScale('dorian'), rootMidi: 62, seed: 7 });
    expect(a.map((chord) => chord.name)).toEqual(b.map((chord) => chord.name));
    expect(a).toHaveLength(4);
    for (const chord of a) {
      expect(chord.notes.length).toBeGreaterThanOrEqual(3);
      expect(chord.tension).toBeGreaterThanOrEqual(0);
      expect(chord.tension).toBeLessThanOrEqual(1);
    }
  });

  it('varies across seeds', () => {
    const variants = new Set(
      [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
        generateProgression({ scale: getScale('kafi'), rootMidi: 57, seed })
          .map((chord) => chord.name)
          .join('|'),
      ),
    );
    expect(variants.size).toBeGreaterThan(1);
  });
});
