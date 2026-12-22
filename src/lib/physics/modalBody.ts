/**
 * Coupled modal acoustics for instrument bodies, rooms and the sitar's
 * sympathetic (tarab) strings.
 *
 * Each body is a small set of damped second-order modes. complex.js evaluates
 * the exact complex response at a probe frequency, and ml-matrix carries the
 * 13x13 symmetric tarab coupling matrix: plucking one string injects energy
 * into every string it is coupled to, and the matrix's dominant eigenvector
 * describes which strings ring together.
 */

import Complex from 'complex.js';
import { Matrix } from 'ml-matrix';
import { Note } from 'tonal';
import { getScale } from '../harmony';
import { mulberry32 } from '../random';

export interface AcousticMode {
  frequency: number;
  q: number;
  gain: number;
}

export type BodyId =
  | 'sitar-gourd'
  | 'sitar-tumba'
  | 'bansuri-bamboo'
  | 'room-concert'
  | 'room-intimate';

const BODY_MODES: Record<BodyId, AcousticMode[]> = {
  'sitar-gourd': [
    { frequency: 92, q: 4.5, gain: 1.1 },
    { frequency: 214, q: 7, gain: 0.9 },
    { frequency: 431, q: 9, gain: 0.7 },
    { frequency: 782, q: 11, gain: 0.55 },
    { frequency: 1410, q: 8, gain: 0.32 },
    { frequency: 2360, q: 6, gain: 0.18 },
  ],
  'sitar-tumba': [
    { frequency: 118, q: 5, gain: 1 },
    { frequency: 262, q: 8, gain: 0.8 },
    { frequency: 523, q: 10, gain: 0.6 },
    { frequency: 986, q: 9, gain: 0.35 },
  ],
  'bansuri-bamboo': [
    { frequency: 261.6, q: 14, gain: 1 },
    { frequency: 784.9, q: 18, gain: 0.6 },
    { frequency: 1308, q: 16, gain: 0.35 },
    { frequency: 1180, q: 5, gain: 0.3 },
    { frequency: 2450, q: 7, gain: 0.16 },
  ],
  'room-concert': [
    { frequency: 78, q: 3, gain: 1 },
    { frequency: 156, q: 4, gain: 0.7 },
    { frequency: 312, q: 5, gain: 0.45 },
    { frequency: 624, q: 6, gain: 0.28 },
    { frequency: 1248, q: 5, gain: 0.14 },
  ],
  'room-intimate': [
    { frequency: 112, q: 4, gain: 1 },
    { frequency: 224, q: 5, gain: 0.6 },
    { frequency: 448, q: 6, gain: 0.35 },
    { frequency: 896, q: 5, gain: 0.18 },
  ],
};

export function bodyModes(id: BodyId): AcousticMode[] {
  return BODY_MODES[id] ?? BODY_MODES['room-intimate'];
}

/**
 * |H(jω)| summed over modes, with H = gain / (1 - r² + j·r/Q), r = f/f0.
 * Peaks at each mode frequency and decays away from it.
 */
export function modalResponse(modes: AcousticMode[], probeHz: number): number {
  const probe = Math.max(0, probeHz);
  let real = 0;
  let imaginary = 0;
  for (const mode of modes) {
    const f0 = Math.max(1e-6, mode.frequency);
    const q = Math.max(0.1, mode.q);
    const r = probe / f0;
    const denominator = new Complex(1 - r * r, r / q);
    if (denominator.abs() < 1e-18) continue;
    const response = new Complex(mode.gain, 0).div(denominator);
    real += response.re;
    imaginary += response.im;
  }
  return Math.hypot(real, imaginary);
}

export interface ImpulseOptions {
  sampleRate?: number;
  duration?: number;
  seed?: number;
  amplitude?: number;
}

/**
 * Deterministic modal impulse response: a sum of exponentially decaying
 * sinusoids, one per mode, with seeded phases. Peak-normalised.
 */
export function modalImpulseResponse(
  modes: AcousticMode[],
  options: ImpulseOptions = {},
): Float32Array {
  const sampleRate = Math.max(8000, options.sampleRate ?? 44100);
  const duration = Math.max(0.01, Math.min(8, options.duration ?? 1.2));
  const amplitude = Math.max(0, Math.min(1, options.amplitude ?? 0.8));
  const rng = mulberry32(Math.abs(Math.round(options.seed ?? 1)) + 1);
  const length = Math.floor(duration * sampleRate);
  const output = new Float32Array(length);
  const phases = modes.map(() => rng() * Math.PI * 2);
  const totalGain = modes.reduce((sum, mode) => sum + Math.abs(mode.gain), 0) || 1;
  modes.forEach((mode, index) => {
    const f0 = Math.max(1, mode.frequency);
    const q = Math.max(0.1, mode.q);
    const decay = Math.exp(-Math.PI * f0 / q / sampleRate);
    const phase = phases[index];
    const omega = (2 * Math.PI * f0) / sampleRate;
    let envelope = mode.gain / totalGain;
    for (let n = 0; n < length; n++) {
      output[n] += envelope * Math.sin(omega * n + phase);
      envelope *= decay;
    }
  });
  let peak = 1e-9;
  for (let n = 0; n < length; n++) peak = Math.max(peak, Math.abs(output[n]));
  const scale = amplitude / peak;
  for (let n = 0; n < length; n++) output[n] *= scale;
  return output;
}

// --- Tarab sympathetic strings -------------------------------------------

export const TARAB_STRING_COUNT = 13;

const JUST_RATIOS = [
  1, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8, 2,
];

/** Frequency of a MIDI note through tonal's note table. */
export function frequencyForMidi(midi: number): number {
  const name = Note.fromMidi(Math.max(0, Math.min(127, Math.round(midi))));
  const freq = Note.get(name).freq;
  return typeof freq === 'number' && Number.isFinite(freq) ? freq : 440;
}

/**
 * Tune 13 sympathetic strings to the raga's scale degrees across octaves,
 * starting an octave below the root so they sit above the main strings.
 */
export function tarabTuning(scaleId: string, rootMidi = 48): number[] {
  const intervals = getScale(scaleId).intervals;
  const degrees = intervals.length > 0 ? intervals : [0, 2, 4, 5, 7, 9, 11];
  const tuning: number[] = [];
  for (let i = 0; i < TARAB_STRING_COUNT; i++) {
    const degree = degrees[i % degrees.length];
    const octave = Math.floor(i / degrees.length);
    tuning.push(frequencyForMidi(rootMidi + degree + 12 * octave));
  }
  return tuning;
}

/**
 * Coupling between two strings: strong at unison/octaves and simple just
 * ratios, decaying with the log-distance from the nearest one.
 */
export function couplingStrength(aHz: number, bHz: number): number {
  if (!(aHz > 0) || !(bHz > 0)) return 0;
  const ratio = Math.max(aHz, bHz) / Math.min(aHz, bHz);
  let best = Infinity;
  for (let octave = 1; octave <= 8; octave *= 2) {
    for (const just of JUST_RATIOS) {
      best = Math.min(best, Math.abs(Math.log(ratio / (just * octave))));
    }
  }
  return Math.exp(-Math.pow(best / 0.02, 2));
}

/** Symmetric 13x13 coupling matrix with unit diagonal. */
export function tarabCouplingMatrix(frequencies: number[]): Matrix {
  const size = Math.max(1, Math.min(TARAB_STRING_COUNT, frequencies.length));
  const matrix = Matrix.zeros(size, size);
  for (let i = 0; i < size; i++) {
    matrix.set(i, i, 1);
    for (let j = i + 1; j < size; j++) {
      const coupling = couplingStrength(frequencies[i], frequencies[j]);
      matrix.set(i, j, coupling);
      matrix.set(j, i, coupling);
    }
  }
  return matrix;
}

/**
 * Sympathetic response to a plucked frequency: each string is excited by its
 * coupling to the driver, then the matrix redistributes that energy among
 * the strings. Normalised so the strongest ringing string is 1.
 */
export function exciteTarab(coupling: Matrix, tuning: number[], drivingHz: number): number[] {
  const size = Math.min(tuning.length, coupling.rows);
  const drive = Matrix.zeros(size, 1);
  for (let i = 0; i < size; i++) {
    // Sympathetic strings mainly ring when they sit above the driver.
    const register = tuning[i] >= drivingHz * 0.99 ? 1 : 0.35;
    drive.set(i, 0, couplingStrength(drivingHz, tuning[i]) * register);
  }
  const response = coupling.mmul(drive);
  let peak = 1e-9;
  for (let i = 0; i < size; i++) peak = Math.max(peak, response.get(i, 0));
  const result: number[] = [];
  for (let i = 0; i < size; i++) result.push(response.get(i, 0) / peak);
  return result;
}

/**
 * Dominant ringing mode of the coupling matrix by power iteration: the
 * eigenvector tells which strings sustain together, the Rayleigh quotient is
 * its coupled energy.
 */
export function dominantTarabMode(coupling: Matrix): { energy: number; distribution: number[] } {
  const size = coupling.rows;
  let vector = Matrix.ones(size, 1);
  let energy = 1;
  for (let iteration = 0; iteration < 16; iteration++) {
    const next = coupling.mmul(vector);
    let norm = 0;
    for (let i = 0; i < size; i++) norm += next.get(i, 0) * next.get(i, 0);
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < size; i++) next.set(i, 0, next.get(i, 0) / norm);
    energy = norm;
    vector = next;
  }
  const distribution: number[] = [];
  for (let i = 0; i < size; i++) distribution.push(vector.get(i, 0));
  return { energy, distribution };
}
