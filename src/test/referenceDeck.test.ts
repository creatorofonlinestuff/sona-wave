import { describe, expect, it, vi } from 'vitest';
import {
  balanceArc,
  bandEnergies,
  decodeReferenceFile,
  validateReferenceFile,
} from '../lib/audio/referenceDeck';

function sine(frequency: number, amplitude: number, seconds: number, sampleRate = 48_000) {
  const length = Math.round(seconds * sampleRate);
  const buffer = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buffer[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return buffer;
}

function fileLike(name: string, size: number, data = new ArrayBuffer(size)) {
  return { name, size, arrayBuffer: async () => data };
}

describe('referenceDeck', () => {
  it('accepts supported song files and rejects the rest in plain words', () => {
    expect(validateReferenceFile({ name: 'mix.wav', size: 1024 }).ok).toBe(true);
    expect(validateReferenceFile({ name: 'mix.flac', size: 1024 }).ok).toBe(true);

    const wrongType = validateReferenceFile({ name: 'notes.txt', size: 10 });
    expect(wrongType.ok).toBe(false);
    expect(wrongType.reason).toMatch(/WAV/);

    expect(validateReferenceFile({ name: 'mix.wav', size: 0 }).ok).toBe(false);
    expect(validateReferenceFile({ name: 'mix.wav', size: 51 * 1024 * 1024 }).ok).toBe(false);
    for (const reason of [
      wrongType.reason,
      validateReferenceFile({ name: 'mix.wav', size: 0 }).reason,
    ]) {
      expect(reason).not.toMatch(/\b(Hz|dB|LUFS|RMS|ms|FFT)\b/i);
    }
  });

  it('measures the loudest band around a 1 kHz tone', () => {
    const bands = bandEnergies([sine(1000, 0.5, 1)], 48_000);
    expect(bands).toHaveLength(24);
    const loudest = bands.indexOf(Math.max(...bands));
    expect(loudest).toBeGreaterThanOrEqual(9);
    expect(loudest).toBeLessThanOrEqual(12);
    for (const value of bands) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    expect(bandEnergies([], 48_000).every((value) => value === 0)).toBe(true);
  });

  it('summarizes how a reference will translate', () => {
    const warm = balanceArc(
      [1, 1, 1, 0.8, 0.6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.6],
    );
    expect(warm.overlap).toHaveLength(24);
    expect(warm.summary).toMatch(/warm/i);

    const bright = balanceArc(
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1],
      new Array(24).fill(0.6),
    );
    expect(bright.summary).toMatch(/bright/i);
    expect(balanceArc(new Array(24).fill(0.5), new Array(24).fill(0.5)).summary).toMatch(
      /translate well/i,
    );
    for (const arc of [warm, bright]) {
      expect(arc.summary).not.toMatch(/\b(Hz|dB|LUFS|RMS|ms|FFT)\b/i);
    }
  });

  it('decodes a valid file through the audio context', async () => {
    const channel = sine(440, 0.4, 0.5);
    const buffer = {
      numberOfChannels: 1,
      sampleRate: 48_000,
      duration: 0.5,
      getChannelData: () => channel,
    } as unknown as AudioBuffer;
    const context = {
      decodeAudioData: vi.fn((_data: ArrayBuffer, ok: (b: AudioBuffer) => void) => ok(buffer)),
    } as unknown as BaseAudioContext;

    const decoded = await decodeReferenceFile(context, fileLike('take.wav', 2048));
    expect(decoded.name).toBe('take.wav');
    expect(decoded.durationSec).toBe(0.5);
    expect(decoded.bands).toHaveLength(24);
  });

  it('rejects invalid and undecodable files without leaking internals', async () => {
    const context = {
      decodeAudioData: vi.fn((_data: ArrayBuffer, _ok: unknown, fail: (e: unknown) => void) =>
        fail(new Error('EncodingError: internal decoder stack')),
      ),
    } as unknown as BaseAudioContext;

    await expect(decodeReferenceFile(context, fileLike('notes.txt', 20))).rejects.toThrow(
      /WAV/,
    );
    await expect(decodeReferenceFile(context, fileLike('broken.wav', 20))).rejects.toThrow(
      /could not be read/i,
    );
    await expect(decodeReferenceFile(context, fileLike('broken.wav', 20))).rejects.not.toThrow(
      /EncodingError/,
    );
  });
});
