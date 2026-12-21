import { describe, expect, it } from 'vitest';
import {
  KRUMHANSL_MAJOR,
  analyzePitchKey,
  chromaVector,
  cumulativeMeanNormalizedDifference,
  detectKey,
  differenceFunction,
  differenceFunctionDirect,
  estimateTempo,
  pYinTrack,
  yinPitch,
} from '../lib/dsp/pitchKeyDetector';

const RATE = 44100;

function sine(frequency: number, seconds: number, amplitude = 0.5, sampleRate = RATE): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sampleRate));
  for (let i = 0; i < out.length; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return out;
}

function harmonicTone(fundamental: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    out[i] =
      0.4 * Math.sin(2 * Math.PI * fundamental * t) +
      0.3 * Math.sin(2 * Math.PI * fundamental * 2 * t) +
      0.2 * Math.sin(2 * Math.PI * fundamental * 3 * t);
  }
  return out;
}

function chord(frequencies: number[], seconds: number): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    for (const frequency of frequencies) out[i] += (0.18 * Math.sin(2 * Math.PI * frequency * t)) / Math.sqrt(frequencies.length);
  }
  return out;
}

function concat(buffers: Float32Array[]): Float32Array {
  const out = new Float32Array(buffers.reduce((sum, buffer) => sum + buffer.length, 0));
  let at = 0;
  for (const buffer of buffers) {
    out.set(buffer, at);
    at += buffer.length;
  }
  return out;
}

function clickTrain(bpm: number, seconds: number, sampleRate = RATE): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sampleRate));
  const period = Math.floor((60 / bpm) * sampleRate);
  for (let beat = 0; beat * period < out.length; beat++) {
    const start = beat * period;
    for (let i = 0; i < 220 && start + i < out.length; i++) {
      out[start + i] += Math.exp(-i / 30) * Math.sin((i / 30) * 38) * 0.9;
    }
  }
  return out;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

describe('YIN / pYIN pitch detection', () => {
  it('builds a valid cumulative mean normalised difference function', () => {
    const difference = differenceFunction(sine(440, 0.2), 1024, 400);
    const normalized = cumulativeMeanNormalizedDifference(difference);
    expect(normalized[0]).toBe(1);
    for (const value of normalized) expect(Number.isFinite(value)).toBe(true);
    let minimum = Infinity;
    for (let tau = 10; tau < normalized.length; tau++) minimum = Math.min(minimum, normalized[tau]);
    expect(minimum).toBeLessThan(0.1);
  });

  it('FFT and direct difference functions agree', () => {
    const samples = harmonicTone(180, 0.3);
    const fast = differenceFunction(samples, 512, 200);
    const direct = differenceFunctionDirect(samples, 512, 200);
    for (let tau = 1; tau <= 200; tau++) {
      expect(Math.abs(fast[tau] - direct[tau])).toBeLessThan(1e-3 * (direct[tau] + 1));
    }
  });

  it('estimates f0 within 0.5 Hz for 220/440/880 Hz tones', () => {
    for (const frequency of [220, 440, 880]) {
      const estimate = yinPitch(sine(frequency, 0.3), RATE);
      expect(Math.abs(estimate.frequency - frequency)).toBeLessThan(0.5);
      expect(estimate.voiced).toBe(true);
    }
  });

  it('returns unvoiced for silence', () => {
    const estimate = yinPitch(new Float32Array(4096), RATE);
    expect(estimate.voiced).toBe(false);
    expect(estimate.frequency).toBe(0);
  });

  it('tracks a harmonic tone at the fundamental rather than the octave', () => {
    const track = pYinTrack(harmonicTone(220, 1), RATE, { windowSize: 2048 });
    const voiced = [...track.f0].filter((value, index) => track.voiced[index] === 1);
    expect(voiced.length).toBeGreaterThan(4);
    expect(Math.abs(median(voiced) - 220)).toBeLessThan(3);
  });

  it('smooths a pYIN track across a 440 Hz tone', () => {
    const track = pYinTrack(sine(440, 1), RATE, { windowSize: 2048 });
    const voiced = [...track.f0].filter((value, index) => track.voiced[index] === 1);
    expect(voiced.length).toBeGreaterThan(8);
    expect(Math.abs(median(voiced) - 440)).toBeLessThan(1);
    expect(track.times.length).toBe(track.f0.length);
    expect(track.hop).toBeGreaterThan(0);
  });

  it('marks silence as unvoiced across the whole track', () => {
    const track = pYinTrack(new Float32Array(RATE), RATE);
    expect(track.voiced.some((value) => value === 1)).toBe(false);
  });

  it('follows a rising glissando', () => {
    const samples = new Float32Array(RATE);
    let phase = 0;
    for (let i = 0; i < samples.length; i++) {
      const frequency = 220 + (440 * i) / samples.length;
      phase += (2 * Math.PI * frequency) / RATE;
      samples[i] = 0.4 * Math.sin(phase);
    }
    const track = pYinTrack(samples, RATE, { windowSize: 2048 });
    let first = 0;
    let last = 0;
    for (let i = 0; i < track.f0.length; i++) {
      if (track.voiced[i] !== 1 || track.f0[i] <= 0) continue;
      if (first === 0) first = track.f0[i];
      last = track.f0[i];
    }
    expect(first).toBeGreaterThan(180);
    expect(last).toBeGreaterThan(first + 80);
  });

  it('runs a YIN window in under 3 ms', () => {
    const samples = sine(330, 0.5);
    // Best-of-batches: wall-clock timing under a parallel test run is noisy,
    // so the minimum batch average measures the intrinsic hot-path cost.
    let best = Infinity;
    for (let batch = 0; batch < 7; batch++) {
      const started = performance.now();
      for (let i = 0; i < 10; i++) yinPitch(samples.subarray(i * 64), RATE);
      best = Math.min(best, (performance.now() - started) / 10);
    }
    expect(best).toBeLessThan(3);
  });
});

describe('chroma and Krumhansl-Schmuckler key detection', () => {
  it('folds a C major triad into pitch classes 0, 4 and 7', () => {
    const chroma = chromaVector(chord([261.63, 329.63, 392], 1), RATE);
    const ranked = [...chroma]
      .map((value, pitchClass) => ({ pitchClass, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 3)
      .map((entry) => entry.pitchClass)
      .sort((a, b) => a - b);
    expect(ranked).toEqual([0, 4, 7]);
  });

  it('detects C major and tags Camelot 8B', () => {
    const progression = concat([
      chord([261.63, 329.63, 392], 0.7),
      chord([349.23, 440, 523.25], 0.7),
      chord([392, 493.88, 587.33], 0.7),
      chord([261.63, 329.63, 392], 0.9),
    ]);
    const key = detectKey(chromaVector(progression, RATE));
    expect(key.tonic).toBe(0);
    expect(key.mode).toBe('major');
    expect(key.camelot).toBe('8B');
    expect(key.correlation).toBeGreaterThan(0.5);
  });

  it('detects A minor and tags Camelot 8A', () => {
    const progression = concat([
      chord([220, 261.63, 329.63], 0.8),
      chord([293.66, 349.23, 440], 0.6),
      chord([329.63, 415.3, 493.88], 0.6),
      chord([220, 261.63, 329.63, 440], 0.9),
    ]);
    const key = detectKey(chromaVector(progression, RATE));
    expect(key.tonic).toBe(9);
    expect(key.mode).toBe('minor');
    expect(key.camelot).toBe('8A');
  });

  it('correlates a rotated chroma against the major profile', () => {
    const chroma = new Float32Array(12);
    for (let i = 0; i < 12; i++) chroma[i] = KRUMHANSL_MAJOR[i];
    const key = detectKey(chroma);
    expect(key.tonic).toBe(0);
    expect(key.mode).toBe('major');
    expect(key.correlation).toBeCloseTo(1, 4);
  });

  it('returns zero confidence for flat chroma', () => {
    const key = detectKey(new Float32Array(12));
    expect(key.confidence).toBe(0);
    expect(key.camelot).toMatch(/^\d{1,2}[AB]$/);
  });

  it('returns an all-zero chroma for empty audio', () => {
    const chroma = chromaVector(new Float32Array(0), RATE);
    expect(chroma.every((value) => value === 0)).toBe(true);
  });
});

describe('tempo and combined analysis', () => {
  it('detects 120 BPM from a click train', () => {
    const tempo = estimateTempo(clickTrain(120, 6), RATE);
    expect(Math.abs(tempo.bpm - 120)).toBeLessThan(2);
    expect(tempo.confidence).toBeGreaterThan(0);
  });

  it('detects 96 BPM from a slower click train', () => {
    const tempo = estimateTempo(clickTrain(96, 8), RATE);
    expect(Math.abs(tempo.bpm - 96)).toBeLessThan(2);
  });

  it('returns no tempo for very short input', () => {
    expect(estimateTempo(new Float32Array(256), RATE).bpm).toBe(0);
  });

  it('combines pitch, key and tempo into one analysis', () => {
    const analysis = analyzePitchKey(concat([chord([261.63, 329.63, 392], 1), chord([392, 493.88, 587.33], 1)]), RATE);
    expect(analysis.pitch.f0.length).toBeGreaterThan(0);
    expect(analysis.key.camelot).toMatch(/^\d{1,2}[AB]$/);
    expect(analysis.chroma.length).toBe(12);
    expect(analysis.tempo.bpm).toBeGreaterThanOrEqual(0);
  });
});
