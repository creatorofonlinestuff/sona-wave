import { describe, expect, it } from 'vitest';
import { detectPitch, freqToNote } from '../lib/pitch';

function sine(frequency: number, length: number, sampleRate = 44100): Float32Array {
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) data[i] = Math.sin((2 * Math.PI * frequency * i) / sampleRate) * 0.6;
  return data;
}

describe('pitch detection', () => {
  it('detects a 440 Hz sine within a few Hz', () => {
    const frequency = detectPitch(sine(440, 4096), 44100);
    expect(frequency).not.toBeNull();
    expect(frequency!).toBeGreaterThan(432);
    expect(frequency!).toBeLessThan(448);
  });

  it('returns null for silence', () => {
    expect(detectPitch(new Float32Array(4096), 44100)).toBeNull();
  });

  it('converts frequency to note name, octave and cents', () => {
    const reading = freqToNote(440);
    expect(reading).not.toBeNull();
    expect(reading!.name).toBe('A');
    expect(reading!.octave).toBe(4);
    expect(Math.abs(reading!.cents)).toBeLessThan(1);
    expect(freqToNote(null)).toBeNull();
  });

  it('flags a sharp A4 in cents', () => {
    const reading = freqToNote(445);
    expect(reading!.name).toBe('A');
    expect(reading!.cents).toBeGreaterThan(0);
  });
});
