import { describe, expect, it } from 'vitest';
import { peakLimit } from '../lib/dsp/voiceSafety';
import {
  additivePiano,
  mixVoices,
  safePluck,
  safeTanpura,
} from '../lib/musicMath/proceduralSynth';
import { stft } from '../lib/musicMath/spectralAnalyzer';

const SAMPLE_RATE = 24000;

function finite(samples: Float32Array): boolean {
  for (let i = 0; i < samples.length; i++) if (!Number.isFinite(samples[i])) return false;
  return true;
}

function sine(frequency: number, length: number, sampleRate = 48000): Float32Array {
  const output = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    output[i] = 0.8 * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return output;
}

describe('DSP polyphony stress', () => {
  it('renders 16 simultaneous safe plucks inside the time and peak budget', () => {
    const started = performance.now();
    const voices = Array.from({ length: 16 }, (_, index) =>
      safePluck({
        frequency: 110 * Math.pow(2, index / 12),
        sampleRate: SAMPLE_RATE,
        duration: 0.5,
        seed: index + 1,
        damping: 0.997,
        brightness: 0.5,
      }),
    );
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(4000);
    for (const voice of voices) {
      expect(voice).toHaveLength(SAMPLE_RATE / 2);
      expect(finite(voice)).toBe(true);
      let peak = 0;
      for (let i = 0; i < voice.length; i++) peak = Math.max(peak, Math.abs(voice[i]));
      expect(peak).toBeLessThanOrEqual(0.9501);
    }
    const mixed = mixVoices(voices, voices.map(() => 1 / 16));
    const limited = peakLimit(mixed, 0.95);
    expect(limited.peak).toBeLessThanOrEqual(0.95);
    expect(finite(limited.samples)).toBe(true);
  });

  it('renders 16 additive piano voices without NaN', () => {
    const started = performance.now();
    const voices = Array.from({ length: 16 }, (_, index) =>
      additivePiano({
        frequency: 130.81 * Math.pow(2, index / 24),
        sampleRate: SAMPLE_RATE,
        duration: 0.4,
        velocity: 0.7,
        inharmonicity: 0.0002,
      }),
    );
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(4000);
    for (const voice of voices) expect(finite(voice)).toBe(true);
    const limited = peakLimit(mixVoices(voices, voices.map(() => 1 / 16)), 0.95);
    expect(limited.peak).toBeLessThanOrEqual(0.95);
  });

  it('renders a fade-safe tanpura bed', () => {
    const bed = safeTanpura({ saHz: 130.81, duration: 0.5, sampleRate: SAMPLE_RATE });
    expect(bed).toHaveLength(SAMPLE_RATE / 2);
    expect(finite(bed)).toBe(true);
    expect(bed[0]).toBe(0);
    expect(Math.abs(bed[bed.length - 1])).toBeLessThan(0.01);
  });
});

describe('spectral pipeline performance', () => {
  it('keeps a 4096-bin Blackman-Harris STFT inside the 60 FPS per-frame budget', () => {
    const samples = sine(440, 48000);
    const started = performance.now();
    const result = stft(samples, 48000, {
      fftSize: 4096,
      hopSize: 1024,
      window: 'blackman-harris',
    });
    const elapsed = performance.now() - started;
    expect(result.frames.length).toBeGreaterThan(40);
    expect(result.chroma12).toHaveLength(12);
    expect(result.chroma22).toHaveLength(22);
    expect(elapsed).toBeLessThan(3000);
    // Average per-frame analysis must fit inside a 16.7 ms display frame.
    expect(elapsed / result.frames.length).toBeLessThan(16.7);
  });
});
