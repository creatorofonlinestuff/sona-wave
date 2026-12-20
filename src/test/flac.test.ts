import { describe, expect, it } from 'vitest';
import { encodeFlac } from '../lib/flac';

class BitReader {
  private pos: number;

  constructor(
    private data: Uint8Array,
    startByte = 0,
    private endByte = data.length,
  ) {
    this.pos = startByte * 8;
  }

  get remaining(): number {
    return this.endByte * 8 - this.pos;
  }

  read(count: number): number {
    let value = 0;
    for (let index = 0; index < count; index++) {
      const byte = this.data[this.pos >> 3];
      value = (value << 1) | ((byte >> (7 - (this.pos & 7))) & 1);
      this.pos += 1;
    }
    return value;
  }

  readSigned(count: number): number {
    const value = this.read(count);
    const sign = 1 << (count - 1);
    return value & sign ? value - (1 << count) : value;
  }

  skip(count: number): void {
    this.pos += count;
  }

  unary(): number {
    let quotient = 0;
    while (this.read(1) === 0) quotient += 1;
    return quotient;
  }

  align(): void {
    this.pos = (this.pos + 7) & ~7;
  }

  bytePos(): number {
    return this.pos >> 3;
  }
}

function decodeFlac(bytes: Uint8Array): {
  sampleRate: number;
  channels: Int32Array[];
  totalSamples: number;
  bps: number;
} {
  expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('fLaC');
  expect(bytes[4] & 0x7f).toBe(0);
  const length = (bytes[5] << 16) | (bytes[6] << 8) | bytes[7];
  const info = new BitReader(bytes, 8, 8 + length);
  info.read(16);
  info.read(16);
  info.read(24);
  info.read(24);
  const sampleRate = info.read(20);
  const channels = info.read(3) + 1;
  const bps = info.read(5) + 1;
  const totalHi = info.read(4);
  const totalSamples = totalHi * 0x100000000 + info.read(32);

  const decoded = Array.from({ length: channels }, () => new Int32Array(totalSamples));
  let offset = 8 + length;
  let written = 0;
  while (written < totalSamples) {
    const reader = new BitReader(bytes, offset);
    expect(reader.read(14)).toBe(0x3ffe);
    reader.read(1);
    reader.read(1);
    expect(reader.read(4)).toBe(7);
    expect(reader.read(4)).toBe(0);
    const channelCode = reader.read(4);
    expect(reader.read(3)).toBe(0);
    reader.read(1);
    const first = reader.read(8);
    const extra = first & 0x80 ? ((first & 0xe0) === 0xc0 ? 1 : (first & 0xf0) === 0xe0 ? 2 : 3) : 0;
    for (let index = 0; index < extra; index++) reader.read(8);
    const blockLength = reader.read(16) + 1;
    reader.read(8);

    for (let channel = 0; channel < (channelCode & 7) + 1; channel++) {
      expect(reader.read(1)).toBe(0);
      const type = reader.read(6);
      expect(reader.read(1)).toBe(0);
      const order = type - 8;
      expect(order).toBeGreaterThanOrEqual(0);
      expect(order).toBeLessThanOrEqual(4);
      const samples = new Int32Array(blockLength);
      for (let index = 0; index < order; index++) samples[index] = reader.readSigned(bps);
      expect(reader.read(2)).toBe(0);
      expect(reader.read(4)).toBe(0);
      const k = reader.read(4);
      for (let index = order; index < blockLength; index++) {
        const quotient = reader.unary();
        const remainder = k > 0 ? reader.read(k) : 0;
        const mapped = quotient * 2 ** k + remainder;
        const residual = mapped & 1 ? -((mapped + 1) / 2) : mapped / 2;
        let predicted = 0;
        if (order === 1) predicted = samples[index - 1];
        else if (order === 2) predicted = 2 * samples[index - 1] - samples[index - 2];
        else if (order === 3) predicted = 3 * samples[index - 1] - 3 * samples[index - 2] + samples[index - 3];
        else if (order === 4)
          predicted =
            4 * samples[index - 1] -
            6 * samples[index - 2] +
            4 * samples[index - 3] -
            samples[index - 4];
        samples[index] = residual + predicted;
      }
      decoded[channel].set(samples, written);
    }
    reader.align();
    reader.read(16);
    offset = reader.bytePos();
    written += blockLength;
  }

  return { sampleRate, channels: decoded, totalSamples, bps };
}

function quantize(value: number): number {
  const clamped = Math.max(-1, Math.min(1, value));
  return Math.max(-32768, Math.min(32767, Math.round(clamped * 32767)));
}

describe('FLAC encoder', () => {
  it('writes a valid stream and round-trips stereo audio', () => {
    const length = 1500;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let index = 0; index < length; index++) {
      left[index] = Math.sin((index / 44100) * 2 * Math.PI * 440) * 0.6;
      right[index] = (Math.sin((index / 44100) * 2 * Math.PI * 220) + Math.cos(index / 37) * 0.1) * 0.4;
    }
    const bytes = encodeFlac([left, right], { sampleRate: 44100, blockSize: 512 });
    const decoded = decodeFlac(bytes);
    expect(decoded.sampleRate).toBe(44100);
    expect(decoded.bps).toBe(16);
    expect(decoded.totalSamples).toBe(length);
    expect(decoded.channels.length).toBe(2);
    for (let index = 0; index < length; index++) {
      expect(decoded.channels[0][index]).toBe(quantize(left[index]));
      expect(decoded.channels[1][index]).toBe(quantize(right[index]));
    }
  });

  it('encodes mono silence compactly', () => {
    const samples = new Float32Array(4096);
    const bytes = encodeFlac([samples], { sampleRate: 48000 });
    const decoded = decodeFlac(bytes);
    expect(decoded.channels.length).toBe(1);
    expect(decoded.channels[0].every((value) => value === 0)).toBe(true);
    expect(bytes.length).toBeLessThan(4096);
  });
});
