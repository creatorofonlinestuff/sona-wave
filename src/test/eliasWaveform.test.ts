import { describe, expect, it } from 'vitest';
import {
  compressionRatio,
  compressWaveform,
  decompressEnvelope,
  deltaZigZagDecode,
  deltaZigZagEncode,
  eliasFanoDecode,
  eliasFanoEncode,
  extractEnvelope,
  seekWaveform,
  zigZagDecode,
  zigZagEncode,
} from '../lib/dsp/eliasWaveform';

function musicalWaveform(samples: number): Float32Array {
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const t = i / samples;
    const envelope = Math.exp(-t * 1.4) * (0.55 + 0.4 * Math.sin(2 * Math.PI * 2.3 * t));
    const body =
      Math.sin(2 * Math.PI * 110 * t) * 0.6 +
      Math.sin(2 * Math.PI * 220 * t) * 0.25 +
      Math.sin(2 * Math.PI * 330 * t) * 0.15;
    out[i] = Math.max(-1, Math.min(1, body * envelope));
  }
  return out;
}

describe('Elias-Fano coding', () => {
  it('round-trips monotone sequences', () => {
    const cases = [
      new Uint32Array([]),
      Uint32Array.from([0]),
      Uint32Array.from([3, 3, 3, 7, 9, 20, 21, 500]),
      Uint32Array.from(Array.from({ length: 300 }, (_, i) => i * i)),
    ];
    for (const values of cases) {
      expect(Array.from(eliasFanoDecode(eliasFanoEncode(values)))).toEqual(Array.from(values));
    }
  });

  it('round-trips delta-zigzag and zigzag', () => {
    const values = Int32Array.from([0, 5, -4, 12, 12, -30, 7, 0]);
    expect(Array.from(deltaZigZagDecode(deltaZigZagEncode(values)))).toEqual(Array.from(values));
    for (const value of values) expect(zigZagDecode(zigZagEncode(value))).toBe(value);
  });

  it('extracts a bounded min/max envelope', () => {
    const envelope = extractEnvelope(musicalWaveform(4096), 64);
    expect(envelope.length).toBe(128);
    for (const value of envelope) {
      expect(value).toBeGreaterThanOrEqual(-1);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('compresses a track under 350 bytes with >95% reduction', () => {
    const samples = musicalWaveform(4096);
    const packed = compressWaveform(samples);
    expect(packed.buckets).toBe(192);
    expect(packed.bytes.length).toBeLessThan(350);
    expect(compressionRatio(packed)).toBeGreaterThan(0.95);
    expect(packed.bytes.length).toBeLessThan(samples.length * 4 * 0.05);
  });

  it('scales to a denser 256-bucket envelope within a relaxed budget', () => {
    const packed = compressWaveform(musicalWaveform(4096), { buckets: 256, quantBits: 4 });
    expect(packed.bytes.length).toBeLessThan(400);
    expect(compressionRatio(packed)).toBeGreaterThan(0.95);
  });

  it('reconstructs the envelope within quantisation error', () => {
    const samples = musicalWaveform(4096);
    const packed = compressWaveform(samples, { buckets: 256, quantBits: 6 });
    const original = extractEnvelope(samples, 256);
    const { envelope } = decompressEnvelope(packed);
    expect(envelope.length).toBe(original.length);
    for (let i = 0; i < envelope.length; i++) {
      expect(Math.abs(envelope[i] - original[i])).toBeLessThan(1 / 60);
    }
  });

  it('seeks in O(1) with exact block-local values', () => {
    const packed = compressWaveform(musicalWaveform(4096), { buckets: 256, blockSize: 32 });
    const { envelope } = decompressEnvelope(packed);
    for (const bucket of [0, 1, 31, 32, 127, 200, 255]) {
      const seek = seekWaveform(packed, bucket);
      expect(seek.min).toBeCloseTo(envelope[bucket * 2], 5);
      expect(seek.max).toBeCloseTo(envelope[bucket * 2 + 1], 5);
    }
    expect(seekWaveform(packed, -1)).toEqual({ min: 0, max: 0 });
    expect(seekWaveform(packed, 9999)).toEqual({ min: 0, max: 0 });
  });

  it('carries drop markers through the container', () => {
    const packed = compressWaveform(musicalWaveform(2048), {
      buckets: 128,
      markers: [
        { bucket: 12, kind: 1 },
        { bucket: 0, kind: 0 },
        { bucket: 90, kind: 2 },
      ],
    });
    const { markers } = decompressEnvelope(packed);
    expect(markers).toEqual([
      { bucket: 0, kind: 0 },
      { bucket: 12, kind: 1 },
      { bucket: 90, kind: 2 },
    ]);
  });

  it('handles empty and tiny inputs without throwing', () => {
    const empty = compressWaveform(new Float32Array(0));
    expect(empty.bytes.length).toBeGreaterThan(0);
    expect(decompressEnvelope(empty).envelope.length).toBe(0);
    const tiny = compressWaveform(Float32Array.from([0.5]), { buckets: 4 });
    expect(decompressEnvelope(tiny).envelope.length).toBe(8);
  });
});
