import { describe, expect, it } from 'vitest';
import {
  bansuri,
  sitar,
  tarabStringFrequencies,
} from '../lib/musicMath/proceduralSynth';

function dominantHz(samples: Float32Array, sampleRate: number, min = 150, max = 1000): number {
  const start = Math.min(4096, Math.floor(samples.length / 4));
  const window = Math.min(8192, samples.length - start);
  let bestLag = 0;
  let best = -Infinity;
  for (let lag = Math.floor(sampleRate / max); lag <= Math.floor(sampleRate / min); lag++) {
    let correlation = 0;
    let energyA = 0;
    let energyB = 0;
    for (let i = 0; i < window - lag; i += 2) {
      const a = samples[start + i];
      const b = samples[start + i + lag];
      correlation += a * b;
      energyA += a * a;
      energyB += b * b;
    }
    const normalized = correlation / Math.sqrt(energyA * energyB + 1e-18);
    if (normalized > best) {
      best = normalized;
      bestLag = lag;
    }
  }
  return bestLag > 0 ? sampleRate / bestLag : 0;
}

function goertzel(samples: Float32Array, sampleRate: number, frequency: number, offset: number): number {
  const length = Math.min(samples.length - offset, Math.floor(sampleRate * 0.5));
  let real = 0;
  let imaginary = 0;
  for (let n = 0; n < length; n++) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / Math.max(1, length - 1));
    const angle = (2 * Math.PI * frequency * n) / sampleRate;
    real += samples[offset + n] * window * Math.cos(angle);
    imaginary += samples[offset + n] * window * Math.sin(angle);
  }
  return Math.hypot(real, imaginary) / Math.max(1, length);
}

describe('Bansuri jet-drive waveguide', () => {
  it('renders a bounded, deterministic buffer at the requested pitch', () => {
    const a = bansuri({ frequency: 440, sampleRate: 44100, duration: 1.2 });
    const b = bansuri({ frequency: 440, sampleRate: 44100, duration: 1.2 });
    expect(a).toHaveLength(Math.floor(1.2 * 44100));
    expect(Array.from(a.slice(0, 256))).toEqual(Array.from(b.slice(0, 256)));
    let peak = 0;
    for (const value of a) {
      expect(Number.isFinite(value)).toBe(true);
      peak = Math.max(peak, Math.abs(value));
    }
    expect(peak).toBeLessThanOrEqual(0.5501);
    expect(peak).toBeGreaterThan(0.2);
    expect(dominantHz(a, 44100)).toBeCloseTo(440, -1);
  });

  it('glides down through meend and differs from a steady tone', () => {
    const steady = bansuri({ frequency: 440, sampleRate: 44100, duration: 1.0, meendCents: 0 });
    const glided = bansuri({
      frequency: 440,
      sampleRate: 44100,
      duration: 1.0,
      meendCents: 200,
      meendTime: 0.3,
    });
    expect(Array.from(steady.slice(0, 512))).not.toEqual(Array.from(glided.slice(0, 512)));
    const start = dominantHz(glided.subarray(0, 8192), 44100, 300, 900);
    const end = dominantHz(glided.subarray(22050), 44100, 300, 900);
    expect(start).toBeGreaterThan(end * 1.04);
  });

  it('applies gamak vibrato without leaving the buffer range', () => {
    const flat = bansuri({ frequency: 330, sampleRate: 48000, duration: 0.8, vibratoCents: 0 });
    const gamak = bansuri({ frequency: 330, sampleRate: 48000, duration: 0.8, vibratoCents: 30 });
    expect(Array.from(flat)).not.toEqual(Array.from(gamak));
    for (const value of gamak) expect(Math.abs(value)).toBeLessThanOrEqual(0.5501);
  });
});

describe('Sitar jivari and tarab bank', () => {
  it('tunes exactly 13 sympathetic strings across octaves', () => {
    const frequencies = tarabStringFrequencies(220, [0, 4, 7, 11]);
    expect(frequencies).toHaveLength(13);
    expect(frequencies[0]).toBeCloseTo(220, 6);
    expect(frequencies.every((value) => value >= 90 && value <= 7000)).toBe(true);
    for (let i = 1; i < frequencies.length; i++) {
      expect(frequencies[i]).toBeGreaterThanOrEqual(frequencies[i - 1]);
    }
    expect(Math.max(...frequencies)).toBeGreaterThan(4 * Math.min(...frequencies));
    // Empty raga still yields a usable pentatonic-ish default.
    expect(tarabStringFrequencies(220, [])).toHaveLength(13);
  });

  it('renders a deterministic, bounded sitar tone', () => {
    const a = sitar({ frequency: 220, sampleRate: 44100, duration: 1.5, tarabPcs: [0, 4, 7] });
    const b = sitar({ frequency: 220, sampleRate: 44100, duration: 1.5, tarabPcs: [0, 4, 7] });
    expect(Array.from(a.slice(0, 512))).toEqual(Array.from(b.slice(0, 512)));
    for (const value of a) {
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value)).toBeLessThanOrEqual(0.6001);
    }
  });

  it('rings louder when a tarab string matches the played pitch class', () => {
    const matching = sitar({
      frequency: 220,
      sampleRate: 44100,
      duration: 2.4,
      tarabPcs: [0],
      tarabGain: 0.6,
    });
    const detuned = sitar({
      frequency: 220,
      sampleRate: 44100,
      duration: 2.4,
      tarabPcs: [1],
      tarabGain: 0.6,
    });
    const offset = Math.floor(44100 * 1.2);
    const matchEnergy = goertzel(matching, 44100, 220, offset);
    const detunedEnergy = goertzel(detuned, 44100, 220, offset);
    expect(matchEnergy).toBeGreaterThan(detunedEnergy * 1.15);
  });

  it('changes timbre with jivari curvature', () => {
    const flat = sitar({ frequency: 330, sampleRate: 44100, duration: 0.8, jivari: 0 });
    const buzz = sitar({ frequency: 330, sampleRate: 44100, duration: 0.8, jivari: 0.9 });
    expect(Array.from(flat)).not.toEqual(Array.from(buzz));
  });
});
