import { describe, expect, it } from 'vitest';
import {
  averageSpectrum,
  circularMeanCents,
  detectBpm,
  detectKey,
  detectPitchHybrid,
  estimateTuningCents,
  harmonicProductSpectrum,
} from '../lib/analysis';

const SR = 44100;

function tones(freqs: number[], seconds = 2, amplitude = 0.2): Float32Array {
  const data = new Float32Array(Math.floor(SR * seconds));
  for (let i = 0; i < data.length; i++) {
    let value = 0;
    for (const frequency of freqs) value += Math.sin((2 * Math.PI * frequency * i) / SR);
    data[i] = (value / Math.max(1, freqs.length)) * amplitude;
  }
  return data;
}

function harmonicTone(fundamental: number, harmonics = 6, seconds = 1): Float32Array {
  const data = new Float32Array(Math.floor(SR * seconds));
  for (let i = 0; i < data.length; i++) {
    let value = 0;
    for (let harmonic = 1; harmonic <= harmonics; harmonic++) {
      value += Math.sin((2 * Math.PI * fundamental * harmonic * i) / SR) / harmonic;
    }
    data[i] = value * 0.3;
  }
  return data;
}

function clickTrack(bpm: number, seconds = 4): Float32Array {
  const data = new Float32Array(SR * seconds);
  const beat = 60 / bpm;
  for (let time = 0; time < seconds; time += beat) {
    const start = Math.floor(time * SR);
    for (let i = 0; i < SR * 0.03 && start + i < data.length; i++) {
      data[start + i] = Math.sin((2 * Math.PI * 1000 * i) / SR) * Math.exp(-i / (0.008 * SR));
    }
  }
  return data;
}

describe('audio file analysis', () => {
  it('detects a C-major-ish key from a C major scale figure', () => {
    const scale = [261.63, 293.66, 329.63, 349.23, 392, 440, 493.88, 523.25];
    const signal = new Float32Array(SR * 2);
    const segment = Math.floor(signal.length / scale.length);
    scale.forEach((frequency, index) => {
      for (let i = 0; i < segment; i++) {
        signal[index * segment + i] = Math.sin((2 * Math.PI * frequency * i) / SR) * 0.3;
      }
    });
    const key = detectKey([signal], SR);
    expect(key).not.toBeNull();
    expect(['C major', 'A minor']).toContain(`${key!.tonic} ${key!.mode}`);
    expect(key!.confidence).toBeGreaterThan(0);
  });

  it('returns no key for silence', () => {
    expect(detectKey([new Float32Array(SR)], SR)).toBeNull();
  });

  it('estimates a 120 BPM click track within an octave tolerance', () => {
    const bpm = detectBpm(clickTrack(120), SR);
    const error = Math.min(
      Math.abs(bpm - 120),
      Math.abs(bpm - 60),
      Math.abs(bpm - 240),
    );
    expect(bpm).toBeGreaterThan(0);
    expect(error).toBeLessThan(4);
  });

  it('averages cent deviations on a circle', () => {
    expect(circularMeanCents([10, -10])).toBeCloseTo(0, 6);
    expect(Math.abs(circularMeanCents([49, -49]))).toBeGreaterThan(45);
  });

  it('estimates near-zero tuning offset for a 12-TET chord', () => {
    const offset = estimateTuningCents(tones([261.63, 329.63, 392]), SR);
    expect(Math.abs(offset)).toBeLessThan(20);
  });

  it('refines pitch with a harmonic product spectrum', () => {
    const samples = harmonicTone(220);
    const hps = harmonicProductSpectrum(samples, SR);
    expect(hps).not.toBeNull();
    expect(Math.abs(hps! - 220)).toBeLessThan(6);
    const hybrid = detectPitchHybrid(samples, SR);
    expect(hybrid).not.toBeNull();
    expect(Math.abs(hybrid!.frequency - 220)).toBeLessThan(5);
    expect(['yin', 'hps', 'combined']).toContain(hybrid!.method);
  });

  it('falls back to YIN for a pure sine', () => {
    const hybrid = detectPitchHybrid(tones([440], 2), SR);
    expect(hybrid).not.toBeNull();
    expect(Math.abs(hybrid!.frequency - 440)).toBeLessThan(4);
    expect(['yin', 'combined']).toContain(hybrid!.method);
  });

  it('returns a normalized log spectrum', () => {
    const spectrum = averageSpectrum(tones([220, 440, 880]), SR, 32);
    expect(spectrum).toHaveLength(32);
    expect(Math.max(...spectrum)).toBeLessThanOrEqual(1);
    expect(Math.max(...spectrum)).toBeGreaterThan(0);
  });
});
