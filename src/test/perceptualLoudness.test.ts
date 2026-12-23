import { describe, expect, it } from 'vitest';
import {
  applyCurveToChannels,
  gainForLoudnessMatch,
  kWeightingCoefficients,
  loudnessMatchGainForCurve,
  measureLoudness,
  peakingCoefficients,
  processBiquad,
  programLoudnessMatchGain,
  softKneeLimiterCurve,
} from '../lib/audio/perceptualLoudness';

function sine(frequency: number, amplitude: number, seconds: number, sampleRate = 48_000) {
  const length = Math.round(seconds * sampleRate);
  const buffer = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buffer[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return buffer;
}

function concat(...buffers: Float32Array[]): Float32Array {
  const total = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
  const output = new Float32Array(total);
  let offset = 0;
  for (const buffer of buffers) {
    output.set(buffer, offset);
    offset += buffer.length;
  }
  return output;
}

describe('perceptualLoudness (ITU-R BS.1770-4)', () => {
  it('matches the published 48 kHz K-weighting coefficients', () => {
    const { preFilter, rlbFilter } = kWeightingCoefficients(48_000);
    expect(preFilter.b0).toBeCloseTo(1.53512485958697, 6);
    expect(preFilter.b1).toBeCloseTo(-2.69169618940638, 6);
    expect(preFilter.b2).toBeCloseTo(1.19839281085285, 6);
    expect(preFilter.a1).toBeCloseTo(-1.69065929318241, 6);
    expect(preFilter.a2).toBeCloseTo(0.73248077421585, 6);

    expect(rlbFilter.b0).toBe(1);
    expect(rlbFilter.b1).toBe(-2);
    expect(rlbFilter.b2).toBe(1);
    expect(rlbFilter.a1).toBeCloseTo(-1.99004745483398, 6);
    expect(rlbFilter.a2).toBeCloseTo(0.99007225036621, 6);
  });

  it('stays stable at every supported sample rate', () => {
    for (const rate of [44_100, 48_000, 96_000]) {
      const { preFilter, rlbFilter } = kWeightingCoefficients(rate);
      for (const coefficient of [preFilter, rlbFilter]) {
        expect(Number.isFinite(coefficient.b0)).toBe(true);
        expect(Math.abs(coefficient.a2)).toBeLessThan(1);
      }
      const filtered = processBiquad(sine(1000, 0.5, 0.5, rate), preFilter);
      expect(filtered.every((value) => Number.isFinite(value))).toBe(true);
    }
  });

  it('measures a full-scale 1 kHz tone near the analytic loudness', () => {
    const measurement = measureLoudness([sine(1000, 1, 2)], 48_000);
    expect(measurement.integratedLufs).toBeGreaterThan(-4.5);
    expect(measurement.integratedLufs).toBeLessThan(-3.0);
    expect(measurement.gatedBlockCount).toBeGreaterThan(0);

    const doubled = measureLoudness([sine(1000, 2, 2)], 48_000);
    expect(doubled.integratedLufs - measurement.integratedLufs).toBeCloseTo(6.02, 1);
  });

  it('gates silence out of the integrated value', () => {
    const tone = sine(1000, 0.5, 2);
    const withSilence = concat(tone, new Float32Array(48_000 * 4));

    const toneOnly = measureLoudness([tone], 48_000).integratedLufs;
    const gated = measureLoudness([withSilence], 48_000).integratedLufs;
    expect(Math.abs(gated - toneOnly)).toBeLessThan(0.5);
    expect(measureLoudness([new Float32Array(48_000 * 2)], 48_000).integratedLufs).toBe(-Infinity);
  });

  it('drops a quiet tail through the relative gate', () => {
    const loud = sine(1000, 0.5, 1.5);
    const quiet = sine(1000, 0.005, 4);
    const mixed = concat(loud, quiet);

    const loudOnly = measureLoudness([loud], 48_000).integratedLufs;
    const gated = measureLoudness([mixed], 48_000).integratedLufs;
    expect(Math.abs(gated - loudOnly)).toBeLessThan(0.6);
  });

  it('converts a loudness difference into the matching linear gain', () => {
    expect(gainForLoudnessMatch(-20, -14)).toBeCloseTo(1.995, 3);
    expect(gainForLoudnessMatch(-14, -20)).toBeCloseTo(0.501, 3);
    expect(gainForLoudnessMatch(-Infinity, -14)).toBe(1);
  });

  it('matches before and after loudness for a shaping curve', () => {
    const flat = new Array<number>(24).fill(0);
    expect(loudnessMatchGainForCurve(flat)).toBeCloseTo(1, 1);

    const boost = new Array<number>(24).fill(6);
    const cut = new Array<number>(24).fill(-6);
    expect(loudnessMatchGainForCurve(boost)).toBeLessThan(0.62);
    expect(loudnessMatchGainForCurve(cut)).toBeGreaterThan(1.6);
  });

  it('keeps peaking filters transparent at zero gain', () => {
    const coefficients = peakingCoefficients(1000, 2, 0, 48_000);
    expect(coefficients.b0).toBeCloseTo(1, 9);
    expect(coefficients.b1).toBeCloseTo(coefficients.a1, 9);
    expect(coefficients.b2).toBeCloseTo(coefficients.a2, 9);
  });

  it('matches the actual program material within a quarter of a loudness unit', () => {
    const transient = new Float32Array(96_000);
    for (let burst = 0; burst < 8; burst++) {
      const start = burst * 12_000;
      for (let i = 0; i < 6_000; i++) {
        transient[start + i] =
          0.5 * Math.exp(-i / 1200) * Math.sin((2 * Math.PI * 180 * i) / 48_000);
      }
    }
    const programs = [
      [concat(sine(220, 0.35, 2), sine(330, 0.2, 2))],
      [transient],
    ];
    const curve = new Array<number>(24).fill(0).map((_, index) => (index < 8 ? 5 : index > 18 ? -4 : 1));

    for (const program of programs) {
      const gain = programLoudnessMatchGain(program, curve, 48_000);
      const dry = measureLoudness(program, 48_000).integratedLufs;
      const wet = measureLoudness(
        applyCurveToChannels(program, curve, 48_000).map((channel) =>
          channel.map((sample) => sample * gain),
        ),
        48_000,
      ).integratedLufs;

      expect(Math.abs(wet - dry)).toBeLessThanOrEqual(0.25);
    }
  });

  it('builds a monotonic soft-knee guard that never passes the ceiling', () => {
    const ceiling = Math.pow(10, -1 / 20);
    const curve = softKneeLimiterCurve(-1);
    let previous = -Infinity;
    for (const value of curve) {
      expect(Math.abs(value)).toBeLessThanOrEqual(ceiling + 1e-6);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    expect(Math.abs(curve[Math.floor(curve.length / 2)])).toBeLessThan(0.01);
    expect(curve[curve.length - 1]).toBeGreaterThan(0.85);
  });
});
