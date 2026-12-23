import { describe, expect, it } from 'vitest';
import {
  applyFadesAndCeiling,
  exportArrangementMidi,
  pcmToWavBlob,
  polishChannels,
  stageCoefficients,
} from '../lib/audio/offlineExporter';
import { generateArrangement } from '../lib/producer';

function tone(length = 4096, amplitude = 0.5) {
  const buffer = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buffer[i] = amplitude * Math.sin((2 * Math.PI * 440 * i) / 48_000);
  }
  return buffer;
}

describe('offlineExporter', () => {
  it('builds stable biquad coefficients for every device stage type', () => {
    for (const type of ['peaking', 'lowshelf', 'highshelf', 'highpass', 'lowpass'] as const) {
      const coefficients = stageCoefficients(type, 1000, 0.9, 3, 48_000);
      for (const value of Object.values(coefficients)) expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(coefficients.a2)).toBeLessThan(1);
    }
    const transparent = stageCoefficients('peaking', 1000, 1, 0, 48_000);
    expect(transparent.b0).toBeCloseTo(1, 9);
  });

  it('polishes without changing length and responds to the curve', () => {
    const left = tone();
    const right = tone();
    const [flatL] = polishChannels(left, right, 48_000, {});
    expect(flatL).toHaveLength(left.length);

    const boost = new Array<number>(24).fill(0);
    boost[2] = 8;
    const [shapedL] = polishChannels(left, right, 48_000, { eqCurveDb: boost });
    expect(shapedL).toHaveLength(left.length);
    expect(shapedL.every((value) => Number.isFinite(value))).toBe(true);
    expect(Array.from(shapedL)).not.toEqual(Array.from(flatL));
  });

  it('fades the edges and respects the ceiling', () => {
    const left = new Float32Array(4800).fill(1);
    const right = new Float32Array(4800).fill(-1);
    applyFadesAndCeiling([left, right], 48_000, 0.02, -1);

    const ceiling = Math.pow(10, -1 / 20);
    expect(Math.max(...left.map(Math.abs))).toBeLessThanOrEqual(ceiling + 1e-6);
    expect(Math.abs(left[0])).toBeLessThan(1e-6);
    expect(Math.abs(left[left.length - 1])).toBeLessThan(1e-6);
    expect(Math.abs(left[2400])).toBeGreaterThan(0.8);
  });

  it('encodes a valid 16-bit stereo WAV blob', async () => {
    const pcm = { left: tone(), right: tone(4096, 0.25), sampleRate: 44_100 };
    const blob = pcmToWavBlob(pcm, { fadeSeconds: 0.005 });
    expect(blob.type).toBe('audio/wav');

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const text = (offset: number, length: number) =>
      String.fromCharCode(...bytes.slice(offset, offset + length));
    expect(text(0, 4)).toBe('RIFF');
    expect(text(8, 4)).toBe('WAVE');
    expect(text(12, 4)).toBe('fmt ');
    expect(text(36, 4)).toBe('data');

    const view = new DataView(bytes.buffer);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(2); // stereo
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    expect(view.getUint32(24, true)).toBe(44_100);
    expect(view.getUint32(40, true)).toBe(pcm.left.length * 2 * 2);
  });

  it('encodes a valid Format-1 MIDI draft', () => {
    const arrangement = generateArrangement('Raag Yaman dawn ambient pad', 3);
    const bytes = exportArrangementMidi(arrangement);
    expect(bytes.length).toBeGreaterThan(14);
    const header = String.fromCharCode(...bytes.slice(0, 4));
    expect(header).toBe('MThd');
    const format = (bytes[8] << 8) | bytes[9];
    expect(format).toBe(1);
    const trackCount = (bytes[10] << 8) | bytes[11];
    expect(trackCount).toBeGreaterThan(0);
    const body = String.fromCharCode(...bytes);
    expect(body).toContain('MTrk');
  });
});
