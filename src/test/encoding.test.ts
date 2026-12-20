import { describe, expect, it } from 'vitest';
import { computeLoudness } from '../lib/lufs';
import { encodeMidi } from '../lib/midi';
import { encodeWav } from '../lib/wav';

function ascii(view: DataView, offset: number, length: number): string {
  let text = '';
  for (let i = 0; i < length; i++) text += String.fromCharCode(view.getUint8(offset + i));
  return text;
}

function sine(frequency: number, seconds: number, amplitude: number, sampleRate = 44100): Float32Array {
  const data = new Float32Array(Math.floor(seconds * sampleRate));
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.sin((2 * Math.PI * frequency * i) / sampleRate) * amplitude;
  }
  return data;
}

describe('WAV encoding', () => {
  it('writes a valid 16-bit PCM RIFF header', () => {
    const buffer = encodeWav([sine(440, 0.05, 0.5)], 44100);
    const view = new DataView(buffer);
    expect(ascii(view, 0, 4)).toBe('RIFF');
    expect(ascii(view, 8, 4)).toBe('WAVE');
    expect(ascii(view, 12, 4)).toBe('fmt ');
    expect(ascii(view, 36, 4)).toBe('data');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint16(34, true)).toBe(16);
    const frames = Math.floor(0.05 * 44100);
    expect(view.getUint32(40, true)).toBe(frames * 2);
    expect(buffer.byteLength).toBe(44 + frames * 2);
  });

  it('interleaves stereo samples and clamps out-of-range input', () => {
    const left = new Float32Array([1, -1, 2]);
    const right = new Float32Array([0.5, -0.5, -2]);
    const view = new DataView(encodeWav([left, right], 48000));
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(16383);
    expect(view.getInt16(48, true)).toBe(-32768);
    expect(view.getInt16(52, true)).toBe(32767);
  });
});

describe('MIDI encoding', () => {
  it('writes a type-1 multi-track standard MIDI file', () => {
    const bytes = encodeMidi(
      [
        {
          name: 'Piano',
          channel: 0,
          notes: [{ midi: 60, startTick: 0, durationTicks: 480, velocity: 100 }],
        },
      ],
      120,
    );
    const text = String.fromCharCode(...bytes.slice(0, 4));
    expect(text).toBe('MThd');
    const view = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(4)).toBe(6);
    expect(view.getUint16(8)).toBe(1);
    expect(view.getUint16(10)).toBe(2);
    expect(view.getUint16(12)).toBe(480);

    const array = Array.from(bytes);
    const count = (needle: number[]) =>
      array.reduce((total, value, index) => {
        if (value !== needle[0]) return total;
        return needle.every((part, offset) => array[index + offset] === part) ? total + 1 : total;
      }, 0);
    expect(count([0x4d, 0x54, 0x72, 0x6b])).toBe(2);
    expect(count([0x90, 60, 100])).toBe(1);
    expect(count([0x80, 60, 0])).toBe(1);
    expect(count([0xff, 0x51, 0x03, 0x07, 0xa1, 0x20])).toBe(1);
    expect(count([0xff, 0x2f, 0x00])).toBe(2);
  });

  it('writes a tempo map when tempo events are supplied', () => {
    const bytes = encodeMidi([], 120, 480, [
      { tick: 0, bpm: 120 },
      { tick: 1920, bpm: 90 },
    ]);
    const array = Array.from(bytes);
    const count = (needle: number[]) =>
      array.reduce((total, value, index) => {
        if (value !== needle[0]) return total;
        return needle.every((part, offset) => array[index + offset] === part) ? total + 1 : total;
      }, 0);
    expect(count([0xff, 0x51, 0x03, 0x07, 0xa1, 0x20])).toBe(1);
    expect(count([0xff, 0x51, 0x03, 0x0a, 0x2c, 0x2b])).toBe(1);
  });

  it('emits pitch-bend events for microtonal notes', () => {
    const bytes = encodeMidi(
      [
        {
          name: 'Micro',
          channel: 0,
          notes: [{ midi: 60, startTick: 0, durationTicks: 480, velocity: 90, cents: 50 }],
        },
      ],
      120,
    );
    const array = Array.from(bytes);
    const count = (needle: number[]) =>
      array.reduce((total, value, index) => {
        if (value !== needle[0]) return total;
        return needle.every((part, offset) => array[index + offset] === part) ? total + 1 : total;
      }, 0);
    expect(count([0xe0, 0x00, 0x50])).toBe(1);
    expect(count([0xe0, 0x00, 0x40])).toBe(1);
  });
});

describe('LUFS approximation', () => {
  it('reports silence as negative infinity', () => {
    const stats = computeLoudness([new Float32Array(44100)], 44100);
    expect(stats.integratedLufs).toBe(-Infinity);
    expect(stats.truePeakDbtp).toBe(-Infinity);
  });

  it('ranks a louder signal above a quiet one', () => {
    const quiet = computeLoudness([sine(440, 1, 0.1)], 44100);
    const loud = computeLoudness([sine(440, 1, 0.5)], 44100);
    expect(loud.integratedLufs).toBeGreaterThan(quiet.integratedLufs);
    expect(loud.truePeakDbtp).toBeCloseTo(-6.02, 1);
    expect(loud.rangeDb).toBeGreaterThanOrEqual(0);
  });
});
