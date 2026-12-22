import { describe, expect, it } from 'vitest';
import {
  additivePiano,
  allpassCoefficient,
  allpassFractionalDelay,
  fmVoice,
  inharmonicFrequency,
  karplusStrongWaveguide,
  mixVoices,
  rms,
  softClip,
  tanpuraDrone,
} from '../lib/musicMath/proceduralSynth';

const SAMPLE_RATE = 48000;

function maxAbs(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  return peak;
}

function rmsRange(samples: Float32Array, from: number, to: number): number {
  const slice = samples.subarray(from, to);
  return rms(slice);
}

/** Autocorrelation pitch on a steady segment, to avoid transient octave errors. */
function autocorrelationPitch(samples: Float32Array, sampleRate: number): number {
  const offset = Math.min(2048, Math.max(0, samples.length - 8192));
  const segment = samples.subarray(offset, offset + 8192);
  const minLag = Math.floor(sampleRate / 1200);
  const maxLag = Math.ceil(sampleRate / 60);
  let bestLag = minLag;
  let best = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < segment.length; i++) sum += segment[i] * segment[i + lag];
    if (sum > best) {
      best = sum;
      bestLag = lag;
    }
  }
  return sampleRate / bestLag;
}

describe('all-pass fractional delay', () => {
  it('derives the coefficient from the wanted delay', () => {
    expect(allpassCoefficient(0.5)).toBeCloseTo(1 / 3, 12);
    expect(allpassCoefficient(0.25)).toBeCloseTo(0.6, 12);
    expect(allpassCoefficient(0.999)).toBeGreaterThan(0);
  });

  it('preserves energy of an impulse (lossless all-pass)', () => {
    const impulse = new Float32Array(4096);
    impulse[0] = 1;
    const delayed = allpassFractionalDelay(impulse, 0.35);
    let energy = 0;
    for (let i = 0; i < delayed.length; i++) energy += delayed[i] * delayed[i];
    expect(energy).toBeCloseTo(1, 5);
    expect(delayed[0]).toBeGreaterThan(0);
  });
});

describe('Karplus-Strong waveguide', () => {
  it('renders the requested duration and tunes near the target', () => {
    for (const frequency of [110, 220, 440]) {
      const pluck = karplusStrongWaveguide({
        frequency,
        sampleRate: SAMPLE_RATE,
        duration: 1.5,
        damping: 0.998,
        brightness: 0.5,
      });
      expect(pluck).toHaveLength(Math.floor(1.5 * SAMPLE_RATE));
      expect(maxAbs(pluck)).toBeCloseTo(0.8, 4);
      const estimated = autocorrelationPitch(pluck, SAMPLE_RATE);
      expect(Math.abs(estimated - frequency) / frequency).toBeLessThan(0.04);
    }
  });

  it('decays over time and is deterministic per seed', () => {
    const options = {
      frequency: 220,
      sampleRate: SAMPLE_RATE,
      duration: 2,
      damping: 0.995,
      brightness: 0.45,
      seed: 42,
    };
    const first = karplusStrongWaveguide(options);
    const second = karplusStrongWaveguide(options);
    expect(Array.from(first)).toEqual(Array.from(second));
    const head = rmsRange(first, 0, 4800);
    const tail = rmsRange(first, first.length - 4800, first.length);
    expect(head).toBeGreaterThan(tail * 2);

    const otherSeed = karplusStrongWaveguide({ ...options, seed: 43 });
    expect(Array.from(otherSeed)).not.toEqual(Array.from(first));
  });

  it('never emits NaN for extreme parameters', () => {
    const pluck = karplusStrongWaveguide({
      frequency: 20,
      sampleRate: 8000,
      duration: 0.2,
      damping: 0.9,
      brightness: 0.02,
    });
    for (let i = 0; i < pluck.length; i++) expect(Number.isFinite(pluck[i])).toBe(true);
  });
});

describe('additive and FM piano', () => {
  it('spreads partials with velocity-mapped inharmonicity', () => {
    expect(inharmonicFrequency(1, 440, 0.0004)).toBeCloseTo(440.088, 3);
    expect(inharmonicFrequency(1, 440, 0)).toBeCloseTo(440, 12);
    expect(inharmonicFrequency(8, 440, 0.0004)).toBeGreaterThan(8 * 440);
    expect(inharmonicFrequency(8, 440, 0.001)).toBeGreaterThan(inharmonicFrequency(8, 440, 0.0004));
  });

  it('renders a bounded, deterministic piano tone', () => {
    const options = {
      frequency: 261.63,
      sampleRate: SAMPLE_RATE,
      duration: 1.2,
      velocity: 0.8,
      inharmonicity: 0.0002,
    };
    const piano = additivePiano(options);
    expect(piano).toHaveLength(Math.floor(1.2 * SAMPLE_RATE));
    expect(maxAbs(piano)).toBeLessThanOrEqual(1);
    expect(maxAbs(piano)).toBeGreaterThan(0.1);
    for (let i = 0; i < piano.length; i += 97) expect(Number.isFinite(piano[i])).toBe(true);
    expect(Array.from(additivePiano(options))).toEqual(Array.from(piano));
  });

  it('renders a normalised FM electric piano', () => {
    const voice = fmVoice({ carrierHz: 330, sampleRate: SAMPLE_RATE, duration: 0.8 });
    expect(voice).toHaveLength(Math.floor(0.8 * SAMPLE_RATE));
    expect(maxAbs(voice)).toBeCloseTo(0.6, 6);
  });
});

describe('tanpura drone and mixing', () => {
  it('renders Sa-Pa and Sa-Ma beds with different spectra', () => {
    const saPa = tanpuraDrone({ saHz: 130.81, mode: 'sa-pa', duration: 2, sampleRate: SAMPLE_RATE });
    const saMa = tanpuraDrone({ saHz: 130.81, mode: 'sa-ma', duration: 2, sampleRate: SAMPLE_RATE });
    expect(saPa).toHaveLength(2 * SAMPLE_RATE);
    expect(rms(saPa)).toBeGreaterThan(0.01);
    expect(maxAbs(saPa)).toBeCloseTo(0.28, 3);
    let difference = 0;
    for (let i = 0; i < saPa.length; i++) difference += Math.abs(saPa[i] - saMa[i]);
    expect(difference / saPa.length).toBeGreaterThan(0.001);
    expect(Array.from(tanpuraDrone({ saHz: 130.81, mode: 'sa-pa', duration: 0.1, sampleRate: 8000 })))
      .toHaveLength(800);
  });

  it('mixes voices by length and gain', () => {
    const mixed = mixVoices([new Float32Array([1, 1]), new Float32Array([0.5, 0.5, 0.5])], [1, 2]);
    expect(Array.from(mixed)).toEqual([2, 2, 1]);
  });

  it('measures RMS and clamps with soft clipping', () => {
    expect(rms(new Float32Array([0.5, -0.5, 0.5, -0.5]))).toBeCloseTo(0.5, 12);
    expect(rms(new Float32Array(0))).toBe(0);
    expect(Math.abs(softClip(100, 2))).toBeLessThanOrEqual(1);
    expect(softClip(0)).toBe(0);
  });
});
