import { describe, expect, it } from 'vitest';
import {
  TARAB_STRING_COUNT,
  bodyModes,
  couplingStrength,
  dominantTarabMode,
  exciteTarab,
  frequencyForMidi,
  modalImpulseResponse,
  modalResponse,
  tarabCouplingMatrix,
  tarabTuning,
} from '../lib/physics/modalBody';

function rms(values: Float32Array, start: number, end: number): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += values[i] * values[i];
  return Math.sqrt(sum / Math.max(1, end - start));
}

describe('modal body acoustics', () => {
  it('resolves MIDI through tonal and tunes 13 ascending tarab strings', () => {
    expect(frequencyForMidi(69)).toBeCloseTo(440, 1);
    expect(frequencyForMidi(60)).toBeCloseTo(261.63, 1);
    const tuning = tarabTuning('yaman', 48);
    expect(tuning).toHaveLength(TARAB_STRING_COUNT);
    for (let i = 1; i < tuning.length; i++) expect(tuning[i]).toBeGreaterThan(tuning[i - 1]);
    expect(tarabTuning('unknown-scale', 48)).toHaveLength(TARAB_STRING_COUNT);
  });

  it('peaks the modal response at each body mode', () => {
    const modes = bodyModes('sitar-gourd');
    expect(modes.length).toBeGreaterThan(3);
    const atMode = modalResponse(modes, modes[1].frequency);
    expect(atMode).toBeGreaterThan(modalResponse(modes, 60));
    expect(atMode).toBeGreaterThan(modalResponse(modes, 6000));
    expect(modalResponse([], 440)).toBe(0);
  });

  it('renders a deterministic, decaying modal impulse response', () => {
    const modes = bodyModes('bansuri-bamboo');
    const a = modalImpulseResponse(modes, { sampleRate: 22050, duration: 0.8, seed: 3 });
    const b = modalImpulseResponse(modes, { sampleRate: 22050, duration: 0.8, seed: 3 });
    expect(a.length).toBe(Math.floor(0.8 * 22050));
    expect(Array.from(a.subarray(0, 512))).toEqual(Array.from(b.subarray(0, 512)));
    let peak = 0;
    for (const value of a) {
      expect(Number.isFinite(value)).toBe(true);
      peak = Math.max(peak, Math.abs(value));
    }
    expect(peak).toBeLessThanOrEqual(0.81);
    const head = rms(a, 0, Math.floor(a.length * 0.1));
    const tail = rms(a, Math.floor(a.length * 0.9), a.length);
    expect(head).toBeGreaterThan(tail);
  });

  it('couples strings strongly at unison, octaves and just ratios', () => {
    expect(couplingStrength(220, 220)).toBeCloseTo(1, 6);
    expect(couplingStrength(220, 440)).toBeGreaterThan(0.9);
    expect(couplingStrength(220, 330)).toBeGreaterThan(0.9);
    expect(couplingStrength(220, 220 * Math.pow(2, 1 / 12))).toBeLessThan(couplingStrength(220, 330));
    expect(couplingStrength(0, 220)).toBe(0);
  });

  it('builds a symmetric 13x13 tarab matrix with unit diagonal', () => {
    const tuning = tarabTuning('yaman', 48);
    const matrix = tarabCouplingMatrix(tuning);
    expect(matrix.rows).toBe(13);
    expect(matrix.columns).toBe(13);
    for (let i = 0; i < 13; i++) {
      expect(matrix.get(i, i)).toBe(1);
      for (let j = 0; j < 13; j++) {
        expect(matrix.get(i, j)).toBe(matrix.get(j, i));
        expect(matrix.get(i, j)).toBeGreaterThanOrEqual(0);
        expect(matrix.get(i, j)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('excites the sympathetic strings and finds the dominant ringing mode', () => {
    const tuning = tarabTuning('yaman', 48);
    const matrix = tarabCouplingMatrix(tuning);
    const response = exciteTarab(matrix, tuning, tuning[2]);
    expect(response).toHaveLength(13);
    expect(Math.max(...response)).toBeCloseTo(1, 6);
    for (const value of response) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
    const mode = dominantTarabMode(matrix);
    expect(mode.energy).toBeGreaterThan(0);
    expect(mode.distribution).toHaveLength(13);
    const norm = Math.sqrt(mode.distribution.reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 6);
    expect(dominantTarabMode(matrix).distribution).toEqual(mode.distribution);
  });
});
