import { describe, expect, it } from 'vitest';
import { encodeWav, encodeWavPcm, mergeToStereo } from '../lib/wav';

function header(buffer: ArrayBuffer) {
  const view = new DataView(buffer);
  const text = (offset: number, length: number) =>
    Array.from({ length }, (_, i) => String.fromCharCode(view.getUint8(offset + i))).join('');
  return {
    view,
    riff: text(0, 4),
    wave: text(8, 4),
    fmt: text(12, 4),
    data: text(36, 4),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    blockAlign: view.getUint16(32, true),
    bitDepth: view.getUint16(34, true),
    dataSize: view.getUint32(40, true),
    riffSize: view.getUint32(4, true),
  };
}

function decode16(view: DataView, frame: number, channel = 0, channels = 1): number {
  return view.getInt16(44 + (frame * channels + channel) * 2, true) / 0x8000;
}

function decode24(view: DataView, frame: number, channel = 0, channels = 1): number {
  const offset = 44 + (frame * channels + channel) * 3;
  let value = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
  if (value & 0x800000) value -= 0x1000000;
  return value / 0x800000;
}

describe('16/24-bit PCM WAV encoder', () => {
  it('writes a valid 16-bit RIFF header and round-trips samples', () => {
    const samples = new Float32Array([0, 0.25, -0.5, 0.999, -1]);
    const buffer = encodeWavPcm([samples], 48000, 16);
    const info = header(buffer);
    expect(info).toMatchObject({
      riff: 'RIFF',
      wave: 'WAVE',
      fmt: 'fmt ',
      data: 'data',
      channels: 1,
      sampleRate: 48000,
      blockAlign: 2,
      bitDepth: 16,
      dataSize: samples.length * 2,
    });
    expect(info.riffSize).toBe(36 + info.dataSize);
    expect(buffer.byteLength).toBe(44 + samples.length * 2);
    for (let i = 0; i < samples.length; i++) {
      expect(decode16(info.view, i)).toBeCloseTo(samples[i], 3);
    }
  });

  it('writes 24-bit little-endian frames with the right header fields', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 0.9999, -1]);
    const buffer = encodeWavPcm([samples], 44100, 24);
    const info = header(buffer);
    expect(info.bitDepth).toBe(24);
    expect(info.blockAlign).toBe(3);
    expect(info.dataSize).toBe(samples.length * 3);
    expect(buffer.byteLength).toBe(44 + samples.length * 3);
    for (let i = 0; i < samples.length; i++) {
      expect(decode24(info.view, i)).toBeCloseTo(samples[i], 5);
    }
    // Exactly -1.0 maps to the negative rail, not -1 + 1 LSB.
    expect(decode24(info.view, 4)).toBe(-1);
  });

  it('interleaves stereo frames and clamps out-of-range input', () => {
    const left = new Float32Array([0.5, -0.5, 2]);
    const right = new Float32Array([-0.5, 0.5, -2]);
    const buffer = encodeWavPcm([left, right], 44100, 24);
    const info = header(buffer);
    expect(info.channels).toBe(2);
    expect(info.blockAlign).toBe(6);
    expect(info.dataSize).toBe(3 * 2 * 3);
    expect(decode24(info.view, 0, 0, 2)).toBeCloseTo(0.5, 5);
    expect(decode24(info.view, 0, 1, 2)).toBeCloseTo(-0.5, 5);
    expect(decode24(info.view, 2, 0, 2)).toBeCloseTo(1, 6);
    expect(decode24(info.view, 2, 1, 2)).toBe(-1);
  });

  it('keeps the legacy 16-bit entry point and stereo merger working', () => {
    const left = new Float32Array([0.1, 0.2]);
    const right = new Float32Array([-0.1, -0.2]);
    const merged = mergeToStereo([left, right]);
    expect(merged[0]).toBe(left);
    expect(merged[1]).toBe(right);
    const mono = mergeToStereo([left]);
    expect(mono[1]).toBe(left);
    const buffer = encodeWav([left, right], 44100);
    const info = header(buffer);
    expect(info.bitDepth).toBe(16);
    expect(info.channels).toBe(2);
  });

  it('handles empty and ragged channel arrays', () => {
    const empty = encodeWavPcm([], 44100, 16);
    expect(empty.byteLength).toBe(44);
    expect(header(empty).dataSize).toBe(0);
    const ragged = encodeWavPcm([new Float32Array([0.5]), new Float32Array([0.25, -0.25])], 44100, 16);
    const info = header(ragged);
    expect(info.dataSize).toBe(2 * 2 * 2);
    expect(decode16(info.view, 1, 0, 2)).toBe(0);
    expect(decode16(info.view, 1, 1, 2)).toBeCloseTo(-0.25, 3);
  });
});
