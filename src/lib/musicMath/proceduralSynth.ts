/**
 * Procedural physical-modelling synthesis kernels.
 *
 * These are offline, deterministic DSP functions returning Float32Array buffers,
 * so they can be tested in jsdom and reused by the Web Audio engine:
 *  - Karplus-Strong waveguide with a first-order all-pass fractional delay,
 *  - additive/FM piano with velocity-mapped inharmonicity,
 *  - tanpura / shruti drone beds tuned to just ratios.
 */

import { mulberry32 } from '../random';
import { dcBlocker, fadeEdges, peakLimit } from '../dsp/voiceSafety';

export interface PluckOptions {
  frequency: number;
  sampleRate: number;
  duration?: number;
  damping?: number;
  brightness?: number;
  pickPosition?: number;
  seed?: number;
  amplitude?: number;
}

/**
 * First-order all-pass fractional delay H(z) = (eta + z^-1) / (1 + eta z^-1).
 * For a wanted fractional delay d in (0, 1), eta = (1 - d) / (1 + d).
 */
export function allpassFractionalDelay(input: Float32Array, delaySamples: number): Float32Array {
  const d = Math.max(0.001, Math.min(0.999, delaySamples));
  const eta = (1 - d) / (1 + d);
  const output = new Float32Array(input.length);
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < input.length; i++) {
    const x = input[i];
    const y = eta * x + x1 - eta * y1;
    x1 = x;
    y1 = y;
    output[i] = y;
  }
  return output;
}

/** All-pass coefficient for a target fractional delay. */
export function allpassCoefficient(fractionalDelay: number): number {
  const d = Math.max(0.001, Math.min(0.999, fractionalDelay));
  return (1 - d) / (1 + d);
}

/**
 * Karplus-Strong plucked-string waveguide.
 * Loop delay = integer delay line + all-pass fractional tuning filter, with a
 * one-pole loop damping filter g in (0, 1).
 */
export function karplusStrongWaveguide({
  frequency,
  sampleRate,
  duration = 2.2,
  damping = 0.998,
  brightness = 0.5,
  pickPosition = 0.16,
  seed = 1,
  amplitude = 0.8,
}: PluckOptions): Float32Array {
  const length = Math.max(1, Math.floor(duration * sampleRate));
  const output = new Float32Array(length);
  const f = Math.max(20, Math.min(frequency, sampleRate / 4));
  const totalDelay = sampleRate / f;
  const integerDelay = Math.max(2, Math.floor(totalDelay));
  const fraction = Math.max(0.001, Math.min(0.999, totalDelay - integerDelay));
  const eta = allpassCoefficient(fraction);
  const line = new Float32Array(integerDelay);
  const rng = mulberry32(seed);

  const pickDelay = Math.max(1, Math.round(integerDelay * Math.max(0.02, Math.min(0.5, pickPosition))));
  for (let i = 0; i < integerDelay; i++) {
    line[i] = rng() * 2 - 1 - (rng() * 2 - 1);
  }
  // Pick-position comb: y[n] = x[n] - x[n - pickDelay]
  const shaped = new Float32Array(integerDelay);
  for (let i = 0; i < integerDelay; i++) {
    shaped[i] = line[i] - line[(i + pickDelay) % integerDelay];
  }
  let mean = 0;
  for (let i = 0; i < integerDelay; i++) mean += shaped[i];
  mean /= integerDelay;
  for (let i = 0; i < integerDelay; i++) line[i] = shaped[i] - mean;

  const clampedDamping = Math.max(0.9, Math.min(0.99999, damping));
  const clampedBrightness = Math.max(0.02, Math.min(1, brightness));
  let index = 0;
  let lowpass = 0;
  let apX1 = 0;
  let apY1 = 0;
  let peak = 1e-9;

  for (let n = 0; n < length; n++) {
    const current = line[index];
    // All-pass fractional delay.
    const ap = eta * current + apX1 - eta * apY1;
    apX1 = current;
    apY1 = ap;
    // One-pole loop damping filter.
    lowpass += clampedBrightness * (ap - lowpass);
    line[index] = lowpass * clampedDamping;
    index = (index + 1) % integerDelay;
    output[n] = ap;
    peak = Math.max(peak, Math.abs(ap));
  }

  const scale = amplitude / peak;
  for (let n = 0; n < length; n++) output[n] *= scale;
  return output;
}

export interface PianoOptions {
  frequency: number;
  sampleRate: number;
  duration?: number;
  velocity?: number;
  inharmonicity?: number;
  partials?: number;
}

/** Inharmonic partial series f_n = n f0 sqrt(1 + B n^2). */
export function inharmonicFrequency(partial: number, f0: number, inharmonicity: number): number {
  return partial * f0 * Math.sqrt(1 + inharmonicity * partial * partial);
}

/** Additive piano / electric piano with an exponential ADSR and inharmonicity. */
export function additivePiano({
  frequency,
  sampleRate,
  duration = 2.4,
  velocity = 0.8,
  inharmonicity = 0.0004,
  partials = 14,
}: PianoOptions): Float32Array {
  const length = Math.max(1, Math.floor(duration * sampleRate));
  const output = new Float32Array(length);
  const f0 = Math.max(20, Math.min(frequency, sampleRate / 3));
  const v = Math.max(0, Math.min(1, velocity));
  const B = inharmonicity * (0.6 + v);
  const attack = Math.max(2, Math.round(0.004 * sampleRate));
  const release = Math.max(2, Math.round(0.18 * length));

  for (let partial = 1; partial <= partials; partial++) {
    const f = inharmonicFrequency(partial, f0, B);
    if (f >= sampleRate * 0.47) break;
    const amplitude = Math.pow(partial, -1.15) * (0.55 + 0.45 * v);
    const decayRate = 1.3 + partial * 0.85;
    const omega = (2 * Math.PI * f) / sampleRate;
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      const attackEnv = Math.min(1, i / attack);
      const releaseEnv = i > length - release ? (length - i) / release : 1;
      const envelope = attackEnv * releaseEnv * Math.exp(-t * decayRate);
      output[i] += amplitude * envelope * Math.sin(omega * i);
    }
  }

  let peak = 1e-9;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(output[i]));
  const scale = (0.2 + 0.6 * v) / peak;
  for (let i = 0; i < length; i++) output[i] *= scale;
  return output;
}

export interface FmVoiceOptions {
  carrierHz: number;
  sampleRate: number;
  duration?: number;
  ratio?: number;
  index?: number;
  decay?: number;
  amplitude?: number;
}

/** Two-operator FM voice with an exponentially decaying modulation index. */
export function fmVoice({
  carrierHz,
  sampleRate,
  duration = 1.6,
  ratio = 2,
  index = 2,
  decay = 4,
  amplitude = 0.6,
}: FmVoiceOptions): Float32Array {
  const length = Math.max(1, Math.floor(duration * sampleRate));
  const output = new Float32Array(length);
  const carrier = (2 * Math.PI * carrierHz) / sampleRate;
  const modulator = (2 * Math.PI * carrierHz * ratio) / sampleRate;
  let peak = 1e-9;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const envelope = Math.exp(-t * decay) * Math.min(1, i / 64);
    const value = Math.sin(carrier * i + index * envelope * Math.sin(modulator * i)) * envelope;
    output[i] = value;
    peak = Math.max(peak, Math.abs(value));
  }
  const scale = amplitude / peak;
  for (let i = 0; i < length; i++) output[i] *= scale;
  return output;
}

export type TanpuraMode = 'sa-pa' | 'sa-ma';

export interface TanpuraOptions {
  saHz: number;
  mode?: TanpuraMode;
  duration?: number;
  sampleRate?: number;
  stringCount?: number;
  harmonics?: number;
}

/**
 * Continuous tanpura bed. Each string is a harmonic series on a just ratio
 * (Sa 1/1, Pa 3/2 or Ma 4/3, octaves 2/1 and 4/1) with slow phase-offset swells
 * and a tiny chorus detune so the drone breathes instead of beating statically.
 */
export function tanpuraDrone({
  saHz,
  mode = 'sa-pa',
  duration = 6,
  sampleRate = 48000,
  stringCount = 4,
  harmonics = 10,
}: TanpuraOptions): Float32Array {
  const length = Math.max(1, Math.floor(duration * sampleRate));
  const output = new Float32Array(length);
  const ratios = mode === 'sa-pa' ? [1, 3 / 2, 2, 3] : [1, 4 / 3, 2, 8 / 3];
  const base = Math.max(20, saHz);

  for (let stringIndex = 0; stringIndex < Math.min(stringCount, ratios.length); stringIndex++) {
    const ratio = ratios[stringIndex];
    const swell = 2.8 + stringIndex * 0.7;
    const phase = (stringIndex / ratios.length) * Math.PI * 2;
    for (let harmonic = 1; harmonic <= harmonics; harmonic++) {
      const frequency = base * ratio * harmonic * (1 + (harmonic % 2 === 0 ? 0.0009 : -0.0006));
      if (frequency >= sampleRate * 0.45) continue;
      const amplitude = Math.pow(harmonic, -1.35) * (0.5 + 0.5 / (stringIndex + 1));
      const omega = (2 * Math.PI * frequency) / sampleRate;
      const detuneOmega = (2 * Math.PI * (frequency + 0.35)) / sampleRate;
      for (let i = 0; i < length; i++) {
        const t = i / sampleRate;
        const envelope = 0.55 + 0.45 * Math.sin((2 * Math.PI * t) / swell + phase);
        output[i] +=
          amplitude *
          envelope *
          (0.7 * Math.sin(omega * i) + 0.3 * Math.sin(detuneOmega * i + phase));
      }
    }
  }

  let peak = 1e-9;
  for (let i = 0; i < length; i++) peak = Math.max(peak, Math.abs(output[i]));
  const scale = 0.28 / peak;
  for (let i = 0; i < length; i++) output[i] *= scale;
  return output;
}

export interface BansuriOptions {
  frequency: number;
  sampleRate: number;
  duration?: number;
  /** Breath turbulence 0..1. */
  breath?: number;
  vibratoCents?: number;
  vibratoHz?: number;
  /** Meend glide: starting offset in cents that settles to the target. */
  meendCents?: number;
  meendTime?: number;
  seed?: number;
  amplitude?: number;
}

/**
 * Bansuri bamboo flute: a jet-drive bore waveguide.
 *
 * A variable-length delay line (the bore) is excited by a nonlinear air-jet
 * term `tanh(k(delayed + breath noise))`, damped by a one-pole loop filter and
 * modulated by continuous meend and gamak (vibrato) in cents. The delay length
 * changes every sample, so glides are true portamento rather than a pitch
 * envelope on a fixed oscillator.
 */
export function bansuri({
  frequency,
  sampleRate,
  duration = 2.4,
  breath = 0.35,
  vibratoCents = 8,
  vibratoHz = 5.2,
  meendCents = 0,
  meendTime = 0.35,
  seed = 1,
  amplitude = 0.55,
}: BansuriOptions): Float32Array {
  const length = Math.max(1, Math.floor(duration * sampleRate));
  const output = new Float32Array(length);
  const base = Math.max(60, Math.min(frequency, sampleRate / 6));
  const maxDelay = Math.ceil(sampleRate / 55) + 4;
  const bore = new Float32Array(maxDelay);
  const rng = mulberry32(seed);
  const clampedBreath = Math.max(0, Math.min(1, breath));
  const attack = Math.max(2, Math.round(0.025 * sampleRate));
  const release = Math.max(2, Math.round(0.09 * sampleRate));
  let write = 0;
  let previous = 0;
  let noiseLowpass = 0;

  for (let n = 0; n < length; n++) {
    const t = n / sampleRate;
    const glide = meendCents * Math.max(0, 1 - t / Math.max(1e-3, meendTime));
    const vibrato =
      vibratoCents * Math.sin(2 * Math.PI * vibratoHz * t) * Math.min(1, t / 0.18);
    const instant = base * Math.pow(2, (glide + vibrato) / 1200);
    const delay = Math.max(2, Math.min(maxDelay - 3, sampleRate / instant));
    const readPosition = write - delay;
    const i0 = Math.floor(readPosition);
    const fraction = readPosition - i0;
    const a = bore[((i0 % maxDelay) + maxDelay) % maxDelay];
    const b = bore[(((i0 + 1) % maxDelay) + maxDelay) % maxDelay];
    const delayed = a + (b - a) * fraction;

    const noise = rng() * 2 - 1;
    noiseLowpass += 0.18 * (noise - noiseLowpass);
    const jet = Math.tanh(2.4 * (delayed * 0.9 + noiseLowpass * clampedBreath * 0.7));
    const loopFiltered = 0.55 * delayed + 0.45 * previous;
    previous = delayed;
    const loopValue = 0.32 * jet + 0.68 * loopFiltered * 0.995;
    bore[write] = loopValue;
    write = (write + 1) % maxDelay;

    const envelope =
      Math.min(1, n / attack) * (n > length - release ? (length - n) / release : 1);
    output[n] =
      (loopFiltered * 0.7 + jet * 0.2 + noiseLowpass * clampedBreath * 0.08) * envelope;
  }

  return peakLimit(dcBlocker(fadeEdges(output, sampleRate, 4, 14), sampleRate), amplitude)
    .samples;
}

export interface SitarOptions {
  frequency: number;
  sampleRate: number;
  duration?: number;
  /** Raga pitch classes for the 13 sympathetic tarab strings. */
  tarabPcs?: number[];
  /** Root used to tune the tarab bank (defaults to the played frequency). */
  tarabRootHz?: number;
  /** Jivari bridge curvature 0..1. */
  jivari?: number;
  tarabGain?: number;
  seed?: number;
  amplitude?: number;
}

/** Frequencies of the 13 sympathetic strings, ascending from the root. */
export function tarabStringFrequencies(
  rootHz: number,
  tarabPcs: number[],
  count = 13,
): number[] {
  const pcs = tarabPcs.length > 0 ? tarabPcs : [0, 4, 7, 11];
  const root = Math.max(30, rootHz);
  const frequencies: number[] = [];
  for (let string = 0; string < count; string++) {
    const pc = pcs[string % pcs.length];
    const octave = Math.floor(string / pcs.length);
    let frequency = root * Math.pow(2, pc / 12) * Math.pow(2, octave);
    while (frequency < 90) frequency *= 2;
    while (frequency > 7000) frequency /= 2;
    frequencies.push(frequency);
  }
  return frequencies.sort((a, b) => a - b);
}

/**
 * Sitar with a jivari bridge and sympathetic tarab bank.
 *
 * The baj string is a Karplus-Strong waveguide; the curved bridge adds a
 * tanh-style buzzing nonlinearity, and 13 tarab strings are tuned to the raga's
 * swaras. Each tarab string is excited by the Goertzel correlation of the pluck
 * at its own frequency, so strings that match harmonics of the played note ring
 * louder than unrelated ones.
 */
export function sitar({
  frequency,
  sampleRate,
  duration = 3.2,
  tarabPcs = [0, 4, 7, 11],
  tarabRootHz,
  jivari = 0.45,
  tarabGain = 0.35,
  seed = 1,
  amplitude = 0.6,
}: SitarOptions): Float32Array {
  const main = karplusStrongWaveguide({
    frequency,
    sampleRate,
    duration,
    damping: 0.9985,
    brightness: 0.68,
    pickPosition: 0.11,
    seed,
    amplitude: 0.75,
  });
  const length = main.length;
  const output = new Float32Array(length);

  // Jivari: asymmetric saturating bridge with a small high-pass buzz.
  let previousShape = 0;
  let highpass = 0;
  const drive = 1 + Math.max(0, Math.min(1, jivari)) * 9;
  for (let n = 0; n < length; n++) {
    const shaped = Math.tanh(main[n] * drive) - Math.tanh(main[n] * 0.55);
    highpass = 0.72 * highpass + 0.28 * (shaped - previousShape);
    previousShape = shaped;
    output[n] = shaped * 0.65 + highpass * 0.35;
  }

  // Tarab bank: 13 strings tuned to the raga.
  const root = tarabRootHz && tarabRootHz > 0 ? tarabRootHz : frequency;
  const strings = tarabStringFrequencies(root, tarabPcs, 13);
  const tarab = new Float32Array(length);
  const analysisWindow = Math.min(length, 8192);
  strings.forEach((stringHz, stringIndex) => {
    let real = 0;
    let imaginary = 0;
    for (let n = 0; n < analysisWindow; n++) {
      const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / Math.max(1, analysisWindow - 1));
      const angle = (2 * Math.PI * stringHz * n) / sampleRate;
      real += main[n] * window * Math.cos(angle);
      imaginary += main[n] * window * Math.sin(angle);
    }
    const excitation = Math.hypot(real, imaginary) / analysisWindow;
    if (excitation <= 1e-7) return;
    const decay = 2.4 + (stringIndex % 5) * 0.9;
    for (let n = 0; n < length; n++) {
      const t = n / sampleRate;
      const envelope = Math.exp(-t / decay) * Math.min(1, t * 60);
      tarab[n] +=
        excitation *
        envelope *
        (0.65 * Math.sin(2 * Math.PI * stringHz * t) +
          0.2 * Math.sin(2 * Math.PI * 2 * stringHz * t) * Math.exp(-t * 1.4));
    }
  });

  let tarabPeak = 0;
  for (let n = 0; n < length; n++) tarabPeak = Math.max(tarabPeak, Math.abs(tarab[n]));
  const tarabScale = tarabPeak > 1e-9 ? tarabGain / tarabPeak : 0;
  for (let n = 0; n < length; n++) {
    output[n] = Math.max(-1, Math.min(1, output[n] + tarab[n] * tarabScale));
  }
  return peakLimit(dcBlocker(fadeEdges(output, sampleRate, 3, 20), sampleRate), amplitude)
    .samples;
}

/**
 * Click-safe waveguide pluck: edge ramps, DC removal and a static peak limit.
 * This is what the live engine plays; the raw kernel stays available for tests.
 */
export function safePluck(options: PluckOptions): Float32Array {
  const raw = karplusStrongWaveguide(options);
  const faded = fadeEdges(raw, options.sampleRate, 2, 10);
  const dc = dcBlocker(faded, options.sampleRate);
  return peakLimit(dc, 0.95).samples;
}

/** Click-safe tanpura bed with DC removal and peak limiting. */
export function safeTanpura(options: TanpuraOptions): Float32Array {
  const sampleRate = options.sampleRate ?? 48000;
  const raw = tanpuraDrone(options);
  const faded = fadeEdges(raw, sampleRate, 8, 20);
  return peakLimit(dcBlocker(faded, sampleRate), 0.95).samples;
}

/** Sum several buffers with optional per-voice gains. */
export function mixVoices(voices: Float32Array[], gains?: number[]): Float32Array {  const length = voices.reduce((max, voice) => Math.max(max, voice.length), 0);
  const output = new Float32Array(length);
  voices.forEach((voice, index) => {
    const gain = gains?.[index] ?? 1;
    for (let i = 0; i < voice.length; i++) output[i] += voice[i] * gain;
  });
  return output;
}

/** Root-mean-square level of a buffer. */
export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let total = 0;
  for (let i = 0; i < samples.length; i++) total += samples[i] * samples[i];
  return Math.sqrt(total / samples.length);
}

/** Soft saturation that keeps the waveform inside [-1, 1]. */
export function softClip(value: number, drive = 1): number {
  return Math.tanh(value * drive);
}
