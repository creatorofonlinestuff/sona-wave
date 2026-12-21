import { describe, expect, it } from 'vitest';
import {
  ROOM_PRESETS,
  SchroederReverb,
  applyMidSideWidth,
  createSpatialStage,
  earDelays,
  fractionalDelay,
  ildDb,
  renderBinaural,
  renderReverbImpulse,
  reverbDecayDb,
  woodworthItd,
} from '../lib/dsp/spatialStage';

function sine(frequency: number, seconds: number, amplitude = 0.5, sampleRate = 22050): Float32Array {
  const length = Math.floor(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  return out;
}

function energy(samples: Float32Array): number {
  let sum = 0;
  for (const value of samples) sum += value * value;
  return sum;
}

describe('binaural ITD / ILD', () => {
  it('has zero ITD on the median plane', () => {
    expect(woodworthItd(0)).toBe(0);
  });

  it('is symmetric and peaks near 655 us at +/-90 degrees', () => {
    const right = woodworthItd(Math.PI / 2);
    const left = woodworthItd(-Math.PI / 2);
    expect(right).toBeGreaterThan(0.0006);
    expect(right).toBeLessThan(0.0007);
    expect(left).toBeCloseTo(-right, 9);
  });

  it('delays the far ear only', () => {
    const rightSource = earDelays(Math.PI / 4);
    expect(rightSource.left).toBeGreaterThan(0);
    expect(rightSource.right).toBe(0);
    const leftSource = earDelays(-Math.PI / 4);
    expect(leftSource.left).toBe(0);
    expect(leftSource.right).toBeGreaterThan(0);
  });

  it('increases ILD toward the source and with frequency', () => {
    expect(ildDb(0)).toBeCloseTo(0, 6);
    expect(ildDb(Math.PI / 3)).toBeGreaterThan(0);
    expect(ildDb(-Math.PI / 3)).toBeLessThan(0);
    expect(ildDb(Math.PI / 3, 4000)).toBeGreaterThan(ildDb(Math.PI / 3, 200));
  });

  it('puts more energy in the near ear', () => {
    const tone = sine(440, 0.1);
    const right = renderBinaural(tone, Math.PI / 3, 0, 22050);
    expect(right.left.length).toBe(tone.length);
    expect(energy(right.right)).toBeGreaterThan(energy(right.left));
    const left = renderBinaural(tone, -Math.PI / 3, 0, 22050);
    expect(energy(left.left)).toBeGreaterThan(energy(left.right));
  });

  it('handles empty input and preserves elevation deterministically', () => {
    const empty = renderBinaural(new Float32Array(0), 0, 0, 44100);
    expect(empty.left.length).toBe(0);
    const tone = sine(300, 0.05);
    const flat = renderBinaural(tone, 0, 0, 22050);
    const raised = renderBinaural(tone, 0, Math.PI / 3, 22050);
    expect(raised.left.length).toBe(tone.length);
    expect(raised.left[100]).not.toBe(flat.left[100]);
  });

  it('shifts an impulse by a fractional delay', () => {
    const impulse = new Float32Array(16);
    impulse[0] = 1;
    const delayed = fractionalDelay(impulse, 2.5);
    expect(delayed[2]).toBeCloseTo(0.5, 6);
    expect(delayed[3]).toBeCloseTo(0.5, 6);
  });
});

describe('mid/side width', () => {
  const left = Float32Array.from([0.4, -0.2, 0.1]);
  const right = Float32Array.from([0.2, 0.3, -0.1]);

  it('collapses to mono at width 0', () => {
    const mono = applyMidSideWidth(left, right, 0);
    expect(mono.left).toEqual(mono.right);
    expect(mono.left[0]).toBeCloseTo(0.3, 6);
  });

  it('is identity at width 1 and widens beyond it', () => {
    const same = applyMidSideWidth(left, right, 1);
    expect(same.left[0]).toBeCloseTo(left[0], 6);
    expect(same.right[1]).toBeCloseTo(right[1], 6);
    const wide = applyMidSideWidth(left, right, 2);
    expect(wide.left[0] - wide.right[0]).toBeGreaterThan(same.left[0] - same.right[0]);
  });
});

describe('Schroeder/Moorer reverb', () => {
  it('decays the impulse tail well below the head', () => {
    const impulse = renderReverbImpulse('concert-hall', 22050, 3);
    expect(reverbDecayDb(impulse)).toBeLessThan(-20);
  });

  it('renders a longer tail for a concert hall than an intimate studio', () => {
    const tailEnergy = (preset: 'concert-hall' | 'intimate-studio'): number => {
      const impulse = renderReverbImpulse(preset, 22050, 1.5);
      return energy(impulse.left.subarray(impulse.left.length / 2)) + energy(impulse.right.subarray(impulse.right.length / 2));
    };
    expect(tailEnergy('concert-hall')).toBeGreaterThan(tailEnergy('intimate-studio') * 4);
  });

  it('is nearly transparent in dry-headphones mode', () => {
    const impulse = new Float32Array(512);
    impulse[0] = 1;
    const reverb = new SchroederReverb('dry-headphones', 44100);
    const out = reverb.process(impulse, impulse);
    expect(out.left[0]).toBeGreaterThan(0.9);
    expect(out.left[0]).toBeLessThan(1.05);
  });

  it('keeps state across streaming blocks', () => {
    const source = sine(220, 0.2, 0.4, 22050);
    const whole = new SchroederReverb('late-night-club', 22050);
    const streamed = new SchroederReverb(ROOM_PRESETS['late-night-club'], 22050);
    const reference = whole.process(source, source);
    const split = Math.floor(source.length / 2);
    const first = streamed.process(source.subarray(0, split), source.subarray(0, split));
    const second = streamed.process(source.subarray(split), source.subarray(split));
    for (let i = 0; i < 64; i++) {
      expect(first.left[i]).toBeCloseTo(reference.left[i], 4);
      expect(second.left[i]).toBeCloseTo(reference.left[split + i], 4);
    }
  });

  it('rejects a non-positive sample rate', () => {
    expect(() => new SchroederReverb('concert-hall', 0)).toThrow(/positive sample rate/);
  });
});

describe('Web Audio spatial stage guard', () => {
  it('returns null without an AudioContext (jsdom)', () => {
    expect(createSpatialStage(null)).toBeNull();
  });
});
