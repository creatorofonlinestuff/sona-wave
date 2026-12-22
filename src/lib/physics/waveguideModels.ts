/**
 * Physical string and flute models.
 *
 * The string is a digital waveguide with fractional delay, a one-pole loop
 * filter for frequency-dependent damping and a cascade of first-order
 * allpass sections for stiffness dispersion (steel strings stretch their
 * upper partials sharp). The bansuri is a jet-drive bore: a non-linear tanh
 * jet saturates as breath pressure rises, and a second, half-length bore
 * resonates in parallel once the player overblows into the upper register.
 *
 * Both functions are pure, deterministic and bounded: same options in, same
 * Float32Array out, no Web Audio dependency.
 */

import { clamp, mulberry32 } from '../random';

export interface WaveguideStringOptions {
  frequency: number;
  sampleRate: number;
  duration?: number;
  /** Loop gain 0..1; closer to 1 sustains longer. */
  damping?: number;
  /** Loop low-pass coefficient 0..1; lower is darker. */
  brightness?: number;
  /** Allpass dispersion 0..1; higher is more inharmonic (steel). */
  stiffness?: number;
  pickPosition?: number;
  seed?: number;
  amplitude?: number;
}

function normalizeOutput(output: Float32Array, amplitude: number): Float32Array {
  let peak = 1e-9;
  for (let i = 0; i < output.length; i++) peak = Math.max(peak, Math.abs(output[i]));
  const scale = amplitude > 0 ? amplitude / peak : 1;
  for (let i = 0; i < output.length; i++) output[i] *= scale;
  return output;
}

function excitationBurst(size: number, pickDelay: number, rng: () => number): Float32Array {
  const burst = new Float32Array(size);
  const history = new Float32Array(Math.max(1, pickDelay));
  for (let i = 0; i < size; i++) {
    const noise = rng() * 2 - 1;
    const delayed = history[i % history.length];
    history[i % history.length] = noise;
    burst[i] = noise - delayed;
  }
  let mean = 0;
  for (let i = 0; i < size; i++) mean += burst[i];
  mean /= size || 1;
  for (let i = 0; i < size; i++) burst[i] -= mean;
  return burst;
}

/** Fractional-delay Karplus-Strong / digital waveguide string. */
export function waveguideString({
  frequency,
  sampleRate,
  duration = 2,
  damping = 0.996,
  brightness = 0.55,
  stiffness = 0.3,
  pickPosition = 0.2,
  seed = 1,
  amplitude = 0.8,
}: WaveguideStringOptions): Float32Array {
  const rate = Math.max(8000, Math.floor(sampleRate));
  const pitch = clamp(frequency, 20, rate / 4);
  const length = Math.max(1, Math.floor(Math.max(0.02, duration) * rate));
  const output = new Float32Array(length);

  const totalDelay = rate / pitch;
  const size = Math.max(2, Math.floor(totalDelay) - 1);
  const fractional = clamp(totalDelay - 1 - size, 0, 1);
  const line = excitationBurst(size + 2, Math.max(1, Math.round(totalDelay * clamp(pickPosition, 0.02, 0.5))), mulberry32(seed));

  const loopGain = clamp(damping, 0.9, 0.99999);
  const lowpass = clamp(brightness, 0, 1);
  const dispersion = clamp(stiffness, 0, 1) * 0.55;

  let index = 0;
  let previous = 0;
  let allpass1 = 0;
  let allpass1Input = 0;
  let allpass2 = 0;
  let allpass2Input = 0;

  for (let n = 0; n < length; n++) {
    const current = line[index];
    const next = line[(index + 1) % line.length];
    const read = current * (1 - fractional) + next * fractional;
    output[n] = read;

    // One-pole loop filter: high partials lose energy faster than the fundamental.
    const filtered = lowpass * read + (1 - lowpass) * previous;
    previous = filtered;

    // Two cascaded allpass sections: phase dispersion without magnitude loss.
    const ap1 = dispersion * filtered + allpass1Input - dispersion * allpass1;
    allpass1Input = filtered;
    allpass1 = ap1;
    const ap2 = dispersion * ap1 + allpass2Input - dispersion * allpass2;
    allpass2Input = ap1;
    allpass2 = ap2;

    line[index] = clamp(ap2 * loopGain, -4, 4);
    index = (index + 1) % line.length;
  }

  // Silence any numerical drift on pathological settings.
  for (let n = 0; n < length; n++) {
    if (!Number.isFinite(output[n])) output[n] = 0;
  }
  return normalizeOutput(output, clamp(amplitude, 0, 1));
}

/** Soft saturation used by the jet drive; tanh is the physical limit. */
export function tanhSaturate(value: number, drive = 1): number {
  const d = Math.max(0, drive);
  return Math.tanh(value * d);
}

export interface JetDriveOptions {
  frequency: number;
  sampleRate: number;
  duration?: number;
  /** Breath pressure 0..2; above ~1.2 the second register takes over. */
  pressure?: number;
  /** How strongly the bore velocity deflects the jet. */
  jetRatio?: number;
  damping?: number;
  brightness?: number;
  seed?: number;
  amplitude?: number;
}

/** Non-linear jet-drive flute bore with overblown second register. */
export function jetDriveBore({
  frequency,
  sampleRate,
  duration = 1.6,
  pressure = 1,
  jetRatio = 0.9,
  damping = 0.995,
  brightness = 0.6,
  seed = 1,
  amplitude = 0.7,
}: JetDriveOptions): Float32Array {
  const rate = Math.max(8000, Math.floor(sampleRate));
  const pitch = clamp(frequency, 40, rate / 4);
  const length = Math.max(1, Math.floor(Math.max(0.02, duration) * rate));
  const output = new Float32Array(length);
  const rng = mulberry32(seed);
  const breath = clamp(pressure, 0, 2);
  const boreDelay = Math.max(2, rate / pitch);
  const size = Math.max(2, Math.floor(boreDelay));
  const fraction = clamp(boreDelay - size, 0, 1);
  const secondSize = Math.max(2, Math.round(size / 2));
  const bore = new Float32Array(size);
  const second = new Float32Array(secondSize);
  const registerGain = clamp((breath - 1.15) * 1.4, 0, 0.85);
  const gain = clamp(damping, 0.9, 0.99999);
  const tone = clamp(brightness, 0.02, 1);

  let boreIndex = 0;
  let secondIndex = 0;
  let previous = 0;
  let dcInput = 0;
  let dcOutput = 0;
  let secondPrevious = 0;

  for (let n = 0; n < length; n++) {
    const boreCurrent = bore[boreIndex];
    const boreNext = bore[(boreIndex + 1) % bore.length];
    const boreRead = boreCurrent * (1 - fraction) + boreNext * fraction;
    const secondRead = second[secondIndex];

    const noise = rng() * 2 - 1;
    // The jet is a saturating non-linearity driven by breath minus the
    // acoustic velocity returning from the bore.
    const jet = tanhSaturate(breath * (0.7 + 0.3 * noise) - jetRatio * boreRead, 2.4);
    const filtered = tone * jet + (1 - tone) * previous;
    previous = filtered;
    bore[boreIndex] = clamp(filtered * gain, -4, 4);

    if (registerGain > 0) {
      const secondDrive = tanhSaturate(jet * registerGain, 2);
      const secondFiltered = tone * secondDrive + (1 - tone) * secondPrevious;
      secondPrevious = secondFiltered;
      second[secondIndex] = clamp(secondFiltered * gain, -4, 4);
    }

    boreIndex = (boreIndex + 1) % bore.length;
    secondIndex = (secondIndex + 1) % second.length;

    // DC blocker keeps the breath offset out of the audible signal.
    dcOutput = boreRead - dcInput + 0.995 * dcOutput;
    dcInput = boreRead;
    output[n] = dcOutput + secondRead * registerGain;
  }

  for (let n = 0; n < length; n++) {
    if (!Number.isFinite(output[n])) output[n] = 0;
  }
  return normalizeOutput(output, clamp(amplitude, 0, 1));
}
