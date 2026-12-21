import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MASTERING_BANDS,
  createMasteringChainNode,
  designBiquad,
  downsample4x,
  frequencyResponseCurve,
  limitTruePeak4x,
  magnitudeResponse,
  magnitudeResponseDb,
  masterChannels,
  oversample4x,
  processBiquad,
  processMasteringEq,
  softClip,
} from '../lib/dsp/masteringChain';
import { truePeakDbTP } from '../lib/lufs';

function sine(frequency: number, seconds: number, amplitude = 0.5, sampleRate = 48000, phase = 0): Float32Array {
  const length = Math.floor(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate + phase);
  return out;
}

function rms(samples: Float32Array, from = 0): number {
  let sum = 0;
  for (let i = from; i < samples.length; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, samples.length - from));
}

describe('RBJ biquad design', () => {
  it('places a peaking band exactly on its centre gain', () => {
    const band = { type: 'peaking' as const, frequency: 1000, gainDb: 6, q: 1.2 };
    expect(20 * Math.log10(magnitudeResponse(band, 1000, 48000))).toBeCloseTo(6, 1);
    expect(magnitudeResponse(band, 30, 48000)).toBeCloseTo(1, 2);
  });

  it('boosts lows with a low shelf and highs with a high shelf', () => {
    const low = { type: 'lowshelf' as const, frequency: 120, gainDb: 6, q: 0.707 };
    expect(magnitudeResponse(low, 20, 48000)).toBeGreaterThan(1.7);
    expect(magnitudeResponse(low, 10000, 48000)).toBeCloseTo(1, 1);
    const high = { type: 'highshelf' as const, frequency: 8000, gainDb: -6, q: 0.707 };
    expect(magnitudeResponse(high, 18000, 48000)).toBeLessThan(0.6);
    expect(magnitudeResponse(high, 100, 48000)).toBeCloseTo(1, 1);
  });

  it('returns a flat response for a zero-gain band', () => {
    const flat = { type: 'peaking' as const, frequency: 500, gainDb: 0, q: 1 };
    expect(magnitudeResponseDb([flat], 500, 44100)).toBeCloseTo(0, 6);
    expect(magnitudeResponseDb([flat], 5000, 44100)).toBeCloseTo(0, 6);
  });

  it('keeps the biquad stable and finite', () => {
    const coefficients = designBiquad({ type: 'highpass', frequency: 30, gainDb: 0, q: 0.7 }, 44100);
    for (const value of Object.values(coefficients)) expect(Number.isFinite(value)).toBe(true);
  });
});

describe('biquad processing and response', () => {
  it('applies the analytic magnitude to a steady-state tone', () => {
    const band = { type: 'peaking' as const, frequency: 1000, gainDb: 6, q: 1.2 };
    const tone = sine(1000, 0.5, 0.25, 48000);
    const filtered = processBiquad(tone, designBiquad(band, 48000));
    const gain = rms(filtered, 12000) / rms(tone, 12000);
    expect(gain).toBeGreaterThan(1.8);
    expect(gain).toBeLessThan(2.1);
  });

  it('returns the input untouched when no bands are active', () => {
    const input = sine(440, 0.05);
    const output = processMasteringEq(input, [], 48000);
    expect(output).toBe(input);
  });

  it('evaluates a log-spaced curve for the UI', () => {
    const curve = frequencyResponseCurve(DEFAULT_MASTERING_BANDS, 48000, 64);
    expect(curve.length).toBe(64);
    expect(curve[0].frequency).toBeCloseTo(20, 6);
    expect(curve[curve.length - 1].frequency).toBeCloseTo(20000, 0);
    expect(curve.every((point) => Number.isFinite(point.db))).toBe(true);
    expect(Math.max(...curve.map((point) => point.db))).toBeGreaterThan(0);
  });
});

describe('4x oversampling', () => {
  it('expands by four and preserves a band-limited tone', () => {
    const tone = sine(220, 0.1, 0.5, 22050);
    const up = oversample4x(tone);
    expect(up.length).toBe(tone.length * 4);
    const steady = rms(up.subarray(400, up.length - 400));
    expect(steady).toBeGreaterThan(0.3);
    expect(steady).toBeLessThan(0.42);
  });

  it('round-trips through the anti-alias decimator', () => {
    const tone = sine(220, 0.1, 0.5, 22050);
    const roundTrip = downsample4x(oversample4x(tone));
    expect(roundTrip.length).toBe(tone.length);
    let worst = 0;
    for (let i = 200; i < tone.length - 200; i++) worst = Math.max(worst, Math.abs(roundTrip[i] - tone[i]));
    expect(worst).toBeLessThan(0.03);
  });
});

describe('true-peak limiter', () => {
  it('keeps inter-sample peaks under the ceiling', () => {
    const hot = sine(997, 0.25, 1.4, 48000);
    const result = limitTruePeak4x([hot], -1, 48000);
    expect(result.channels[0].length).toBe(hot.length);
    expect(result.truePeakDbtp).toBeLessThanOrEqual(-0.9);
    expect(result.maxReductionDb).toBeGreaterThan(0);
  });

  it('leaves a quiet signal essentially untouched', () => {
    const quiet = sine(440, 0.1, 0.1, 48000);
    const result = limitTruePeak4x([quiet], -1, 48000);
    expect(result.truePeakDbtp).toBeLessThan(-15);
    expect(result.maxReductionDb).toBeLessThan(0.2);
  });

  it('handles empty input', () => {
    const result = limitTruePeak4x([], -1, 48000);
    expect(result.channels).toEqual([]);
    expect(result.truePeakDbtp).toBe(-Infinity);
  });
});

describe('mastering chain', () => {
  it('masters, limits and meters a short programme', () => {
    const source = sine(110, 0.2, 1.2, 22050);
    const result = masterChannels([source, source.map((value) => value * 0.8)], {
      sampleRate: 22050,
      ceilingDb: -1,
    });
    expect(result.bandCount).toBe(6);
    expect(result.channels.length).toBe(2);
    expect(result.truePeakDbtp).toBeLessThanOrEqual(-0.9);
    expect(result.maxReductionDb).toBeGreaterThan(0);
    expect(Number.isFinite(result.integratedLufs)).toBe(true);
  });

  it('measures the output true peak with the shared BS.1770 meter', () => {
    const source = sine(330, 0.1, 0.8, 22050);
    const result = masterChannels([source], { sampleRate: 22050 });
    expect(truePeakDbTP(result.channels, 22050)).toBeLessThanOrEqual(-0.85);
  });

  it('soft clips within the ceiling', () => {
    const hot = Float32Array.from([-4, -2, -0.5, 0, 0.5, 2, 4]);
    const clipped = softClip(hot, 0.9);
    for (const value of clipped) expect(Math.abs(value)).toBeLessThan(0.9);
    expect(clipped[0]).toBeLessThan(clipped[3]);
  });

  it('returns null without Web Audio (jsdom)', () => {
    expect(createMasteringChainNode(null)).toBeNull();
  });
});
