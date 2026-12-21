import { describe, expect, it } from 'vitest';
import {
  StateVariableFilter,
  alignDownbeats,
  detectBeatGrid,
  equalPowerGains,
  planBeatCrossfade,
  renderBeatCrossfade,
  type BeatGrid,
} from '../lib/audio/beatCrossfader';

const RATE = 22050;

function clickTrain(bpm: number, seconds: number, offsetSeconds = 0): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  const period = (60 / bpm) * RATE;
  for (let beat = 0; ; beat++) {
    const start = Math.round(beat * period + offsetSeconds * RATE);
    if (start >= out.length) break;
    for (let i = 0; i < 200 && start + i < out.length; i++) {
      out[start + i] += Math.exp(-i / 26) * Math.sin((i / 26) * 42) * 0.9;
    }
  }
  return out;
}

function noise(seconds: number, seed = 5): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  let state = seed >>> 0;
  for (let i = 0; i < out.length; i++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out[i] = (state / 4294967296) * 1.2 - 0.6;
  }
  return out;
}

function mixed(seconds: number, bpm: number, seed: number): Float32Array {
  const bed = noise(seconds, seed);
  const clicks = clickTrain(bpm, seconds);
  const out = new Float32Array(bed.length);
  for (let i = 0; i < bed.length; i++) out[i] = bed[i] * 0.35 + clicks[i] * 0.6;
  return out;
}

function grid(overrides: Partial<BeatGrid>): BeatGrid {
  return {
    bpm: 120,
    confidence: 0.5,
    beatOffset: 0,
    downbeatOffset: 0,
    beatSeconds: 0.5,
    beats: [],
    downbeats: [],
    beatsPerBar: 4,
    durationSeconds: 4,
    ...overrides,
  };
}

function rms(samples: Float32Array, start = 0, length = samples.length): number {
  let sum = 0;
  const end = Math.min(samples.length, start + length);
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

function sine(frequency: number, seconds: number): Float32Array {
  const out = new Float32Array(Math.floor(seconds * RATE));
  for (let i = 0; i < out.length; i++) out[i] = 0.6 * Math.sin((2 * Math.PI * frequency * i) / RATE);
  return out;
}

describe('beat grid detection', () => {
  it('detects 120 BPM and a beat grid', () => {
    const result = detectBeatGrid(clickTrain(120, 6), RATE);
    expect(Math.abs(result.bpm - 120)).toBeLessThan(2);
    expect(result.beatSeconds).toBeGreaterThan(0.45);
    expect(result.beatSeconds).toBeLessThan(0.55);
    expect(result.beats.length).toBeGreaterThan(8);
    expect(result.downbeats.length).toBeGreaterThan(1);
    expect(result.beatOffset).toBeGreaterThanOrEqual(0);
    expect(result.beatOffset).toBeLessThan(result.beatSeconds);
  });

  it('detects 96 BPM', () => {
    const result = detectBeatGrid(clickTrain(96, 8), RATE);
    expect(Math.abs(result.bpm - 96)).toBeLessThan(2);
  });

  it('falls back gracefully for empty input', () => {
    const result = detectBeatGrid(new Float32Array(0), RATE);
    expect(result.bpm).toBe(120);
    expect(result.beats).toEqual([]);
    expect(result.confidence).toBe(0);
  });
});

describe('downbeat alignment', () => {
  it('computes the signed phase correction', () => {
    const alignment = alignDownbeats(grid({ downbeatOffset: 0 }), grid({ downbeatOffset: 0.25 }));
    expect(alignment.barSeconds).toBeCloseTo(2, 6);
    expect(alignment.delaySeconds).toBeCloseTo(1.75, 6);
    expect(alignment.signedDelaySeconds).toBeCloseTo(-0.25, 6);
    expect(alignment.phaseErrorBeats).toBeCloseTo(-0.5, 6);
  });

  it('derives the tempo-matching stretch factor', () => {
    const alignment = alignDownbeats(grid({ bpm: 120 }), grid({ bpm: 90 }));
    expect(alignment.stretchFactor).toBeCloseTo(0.75, 6);
    expect(alignment.alignedBpm).toBe(120);
  });

  it('wraps a one-bar delay for an incoming track just behind', () => {
    const alignment = alignDownbeats(grid({ downbeatOffset: 0.1 }), grid({ downbeatOffset: 0.2 }));
    expect(alignment.delaySeconds).toBeCloseTo(1.9, 6);
    expect(alignment.signedDelaySeconds).toBeCloseTo(-0.1, 6);
  });
});

describe('equal-power crossfade', () => {
  it('keeps constant power and hits the endpoints', () => {
    expect(equalPowerGains(0)).toEqual({ outgoing: 1, incoming: 0 });
    const middle = equalPowerGains(0.5);
    expect(middle.outgoing).toBeCloseTo(Math.SQRT1_2, 6);
    expect(middle.incoming).toBeCloseTo(Math.SQRT1_2, 6);
    expect(equalPowerGains(1).outgoing).toBeCloseTo(0, 6);
    for (let progress = 0; progress <= 1; progress += 0.05) {
      const gains = equalPowerGains(progress);
      expect(gains.outgoing ** 2 + gains.incoming ** 2).toBeCloseTo(1, 6);
    }
  });
});

describe('resonant filter sweep', () => {
  it('attenuates above the low-pass cutoff', () => {
    const input = sine(5000, 0.5);
    const filter = new StateVariableFilter(RATE);
    const output = Float32Array.from(input, (value) => filter.process(value, 400, 1.2, 'lowpass'));
    expect(rms(output, 2000)).toBeLessThan(rms(input, 2000) * 0.25);
  });

  it('attenuates below the high-pass cutoff', () => {
    const input = sine(100, 0.5);
    const filter = new StateVariableFilter(RATE);
    const output = Float32Array.from(input, (value) => filter.process(value, 4000, 1.2, 'highpass'));
    expect(rms(output, 2000)).toBeLessThan(rms(input, 2000) * 0.25);
  });

  it('resonance emphasises the cutoff region', () => {
    const input = sine(1000, 0.5);
    const flat = new StateVariableFilter(RATE);
    const resonant = new StateVariableFilter(RATE);
    const flatOut = Float32Array.from(input, (value) => flat.process(value, 1000, 0.707, 'lowpass'));
    const resonantOut = Float32Array.from(input, (value) => resonant.process(value, 1000, 5, 'lowpass'));
    expect(rms(resonantOut, 2000)).toBeGreaterThan(rms(flatOut, 2000) * 1.5);
  });
});

describe('beat crossfader', () => {
  const outgoing = mixed(6, 120, 3);
  const incoming = mixed(3, 120, 9);

  it('plans an 8-beat transition starting on a downbeat', () => {
    const plan = planBeatCrossfade(outgoing, incoming, RATE, { beats: 8 });
    expect(plan.beats).toBe(8);
    expect(Math.abs(plan.bpm - 120)).toBeLessThan(2);
    expect(plan.durationSeconds).toBeCloseTo((8 * 60) / plan.bpm, 4);
    const bar = plan.alignment.barSeconds;
    const phase = (plan.startSeconds - plan.outgoing.downbeatOffset) / bar;
    expect(Math.abs(phase - Math.round(phase))).toBeLessThan(0.02);
    expect(plan.stretchFactor).toBeGreaterThan(0.9);
    expect(plan.stretchFactor).toBeLessThan(1.1);
  });

  it('renders a finite transition that starts with outgoing and ends with incoming', () => {
    const { output, plan } = renderBeatCrossfade(outgoing, incoming, RATE, {
      beats: 4,
      alignTempo: false,
    });
    expect(output.length).toBeGreaterThanOrEqual(outgoing.length);
    expect(output[0]).toBeCloseTo(outgoing[0], 6);
    expect(output[output.length - 1]).toBeCloseTo(incoming[incoming.length - 1], 4);
    for (const value of output) expect(Number.isFinite(value)).toBe(true);
    const fadeStart = Math.round(plan.startSeconds * RATE);
    expect(rms(output, fadeStart, Math.round(plan.durationSeconds * RATE))).toBeGreaterThan(0.05);
  }, 30000);

  it('keeps the transition region within a sane level band', () => {
    const { output, plan } = renderBeatCrossfade(outgoing, incoming, RATE, { beats: 4 });
    const fadeStart = Math.round(plan.startSeconds * RATE);
    const fade = Math.round(plan.durationSeconds * RATE);
    const quarter = Math.max(1, Math.round(fade / 8));
    const levels = [0.2, 0.4, 0.6, 0.8].map((progress) =>
      rms(output, fadeStart + Math.round(fade * progress) - quarter, quarter * 2),
    );
    const max = Math.max(...levels);
    const min = Math.min(...levels);
    expect(min).toBeGreaterThan(0.01);
    expect(max / min).toBeLessThan(3);
  }, 30000);

  it('tempo-aligns a slower incoming track', () => {
    const slow = mixed(2, 90, 13);
    const plan = planBeatCrossfade(outgoing, slow, RATE, { beats: 4 });
    expect(plan.stretchFactor).toBeLessThan(0.85);
    const { output } = renderBeatCrossfade(outgoing, slow, RATE, { beats: 4 });
    expect(output.length).toBeGreaterThan(0);
    for (const value of output) expect(Number.isFinite(value)).toBe(true);
  }, 30000);

  it('scores key-compatible transitions higher', () => {
    const near = planBeatCrossfade(outgoing, incoming, RATE, {
      beats: 4,
      outgoingCamelot: '8A',
      incomingCamelot: '9A',
    });
    const far = planBeatCrossfade(outgoing, incoming, RATE, {
      beats: 4,
      outgoingCamelot: '8A',
      incomingCamelot: '2B',
    });
    expect(near.harmonicScore).toBeGreaterThan(far.harmonicScore);
    expect(near.harmonicScore).toBeGreaterThan(0.5);
    expect(far.harmonicScore).toBeGreaterThan(0);
  });

  it('leaves the harmonic score at zero without keys', () => {
    expect(planBeatCrossfade(outgoing, incoming, RATE, { beats: 4 }).harmonicScore).toBe(0);
  });

  it('survives empty and tiny inputs', () => {
    expect(() => renderBeatCrossfade(new Float32Array(0), new Float32Array(0), RATE)).not.toThrow();
    const { output } = renderBeatCrossfade(outgoing, new Float32Array(0), RATE, { beats: 4 });
    expect(output.length).toBeGreaterThanOrEqual(outgoing.length);
    for (const value of output) expect(Number.isFinite(value)).toBe(true);
  }, 30000);
});
