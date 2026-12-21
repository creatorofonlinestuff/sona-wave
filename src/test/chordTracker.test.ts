import { describe, expect, it } from 'vitest';
import {
  CHORD_TEMPLATES,
  ChordTracker,
  chordName,
  chordTonePcs,
  chromaFromSpectrum,
  detectChord,
  detectChordFromSpectrum,
  pitchClassName,
  tempoStability,
} from '../lib/dsp/chordTracker';

function chromaOf(pitchClasses: number[], weight = 1): Float32Array {
  const chroma = new Float32Array(12);
  for (const pc of pitchClasses) chroma[((pc % 12) + 12) % 12] += weight;
  return chroma;
}

function spectrumWithPeaks(frequencies: number[], sampleRate = 22050, fftSize = 1024): Float32Array {
  const bins = fftSize / 2;
  const spectrum = new Float32Array(bins).fill(-120);
  for (const frequency of frequencies) {
    const bin = Math.round((frequency * fftSize) / sampleRate);
    if (bin > 0 && bin < bins) spectrum[bin] = 0;
  }
  return spectrum;
}

describe('chord template matching', () => {
  it('detects a C major triad', () => {
    const chord = detectChord(chromaOf([0, 4, 7]));
    expect(chord.tonic).toBe(0);
    expect(chord.quality).toBe('major');
    expect(chord.name).toBe('C');
  });

  it('detects an A minor triad', () => {
    const chord = detectChord(chromaOf([9, 0, 4]));
    expect(chord.tonic).toBe(9);
    expect(chord.quality).toBe('minor');
    expect(chord.name).toBe('Am');
  });

  it('detects a dominant seventh', () => {
    const chord = detectChord(chromaOf([7, 11, 2, 5]));
    expect(chord.tonic).toBe(7);
    expect(chord.quality).toBe('dominant7');
    expect(chord.name).toBe('G7');
  });

  it('detects a sus4 chord', () => {
    const chord = detectChord(chromaOf([2, 7, 9]));
    expect(chord.tonic).toBe(2);
    expect(chord.quality).toBe('sus4');
    expect(chord.name).toBe('Dsus4');
  });

  it('detects major and minor sevenths', () => {
    expect(detectChord(chromaOf([0, 4, 7, 11])).name).toBe('Cmaj7');
    expect(detectChord(chromaOf([9, 0, 4, 7])).name).toBe('Am7');
  });

  it('detects diminished and augmented triads', () => {
    expect(detectChord(chromaOf([11, 2, 5])).name).toBe('Bdim');
    expect(detectChord(chromaOf([0, 4, 8])).name).toBe('Caug');
  });

  it('reports a confidence and sorted alternatives', () => {
    const chord = detectChord(chromaOf([0, 4, 7]));
    expect(chord.confidence).toBeGreaterThan(0.3);
    expect(chord.confidence).toBeLessThanOrEqual(1);
    for (let i = 1; i < chord.alternatives.length; i++) {
      expect(chord.alternatives[i - 1].score).toBeGreaterThanOrEqual(chord.alternatives[i].score);
    }
  });

  it('returns a stable fallback for flat chroma', () => {
    const chord = detectChord(new Float32Array(12));
    expect(chord.confidence).toBe(0);
    expect(chord.name).toMatch(/^[A-G]/);
  });

  it('names and spells chord tones', () => {
    expect(pitchClassName(0)).toBe('C');
    expect(pitchClassName(13)).toBe('C#');
    expect(chordName(9, 'minor7')).toBe('Am7');
    expect(chordTonePcs(0, 'major')).toEqual([0, 4, 7]);
    expect(chordTonePcs(7, 'dominant7')).toEqual([7, 11, 2, 5]);
    expect(CHORD_TEMPLATES.length).toBe(8);
  });
});

describe('spectrum to chroma', () => {
  it('folds C/E/G peaks into the C major triad', () => {
    const spectrum = spectrumWithPeaks([261.63, 329.63, 392]);
    const chroma = chromaFromSpectrum(spectrum, 22050, 1024);
    const ranked = [...chroma]
      .map((value, pc) => ({ value, pc }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 3)
      .map((entry) => entry.pc)
      .sort((a, b) => a - b);
    expect(ranked).toEqual([0, 4, 7]);
    expect(detectChordFromSpectrum(spectrum, 22050, 1024).quality).toBe('major');
  });

  it('returns zero chroma for a silent spectrum', () => {
    const chroma = chromaFromSpectrum(new Float32Array(512).fill(-Infinity), 22050, 1024);
    expect(chroma.every((value) => value === 0)).toBe(true);
  });

  it('handles malformed inputs', () => {
    expect(chromaFromSpectrum(new Float32Array(0), 22050, 1024).length).toBe(12);
    expect(chromaFromSpectrum(Float32Array.from([-10, -10]), 0, 0).every((value) => value === 0)).toBe(true);
  });
});

describe('tempo stability', () => {
  it('reports high stability for consistent BPM', () => {
    const result = tempoStability([120, 120, 121, 120, 119]);
    expect(result.bpm).toBe(120);
    expect(result.stability).toBeGreaterThan(0.9);
  });

  it('reports lower stability for scattered BPM', () => {
    const result = tempoStability([120, 90, 140, 100, 130]);
    expect(result.stability).toBeLessThan(0.7);
    expect(result.spread).toBeGreaterThan(5);
  });

  it('handles empty and invalid input', () => {
    expect(tempoStability([])).toEqual({ bpm: 0, stability: 0, spread: 0 });
    expect(tempoStability([0, -10, NaN])).toEqual({ bpm: 0, stability: 0, spread: 0 });
  });
});

describe('chord tracker hysteresis', () => {
  it('does not flicker on a single outlier frame', () => {
    const tracker = new ChordTracker({ switchVotes: 3 });
    tracker.push(chromaOf([0, 4, 7]), 0, 120);
    tracker.push(chromaOf([0, 4, 7]), 0.1, 120);
    const outlier = tracker.push(chromaOf([9, 0, 4]), 0.2, 120);
    expect(outlier.chord.tonic).toBe(0);
    expect(outlier.stable).toBe(false);
    expect(outlier.votes).toBe(1);
  });

  it('switches after the vote threshold and records a segment', () => {
    const tracker = new ChordTracker({ switchVotes: 3 });
    tracker.push(chromaOf([0, 4, 7]), 0, 120);
    tracker.push(chromaOf([9, 0, 4]), 0.1, 120);
    tracker.push(chromaOf([9, 0, 4]), 0.2, 120);
    const switched = tracker.push(chromaOf([9, 0, 4]), 0.3, 120);
    expect(switched.chord.tonic).toBe(9);
    expect(switched.stable).toBe(true);
    expect(switched.segments.length).toBe(2);
    expect(switched.segments[1].atSeconds).toBeCloseTo(0.3, 6);
  });

  it('tracks BPM stability over pushes', () => {
    const tracker = new ChordTracker();
    let last = tracker.push(chromaOf([0, 4, 7]), 0, 120);
    for (let i = 1; i < 6; i++) last = tracker.push(chromaOf([0, 4, 7]), i * 0.1, 120);
    expect(last.bpm).toBe(120);
    expect(last.bpmStability).toBeGreaterThan(0.95);
  });

  it('resets state', () => {
    const tracker = new ChordTracker();
    tracker.push(chromaOf([0, 4, 7]), 0, 120);
    tracker.reset();
    expect(tracker.chord).toBeNull();
    expect(tracker.timeline).toEqual([]);
  });
});
