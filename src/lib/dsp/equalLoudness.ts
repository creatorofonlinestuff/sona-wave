/**
 * ISO 226:2023 equal-loudness compensation.
 *
 * The standard defines the sound pressure level of a pure tone at frequency f
 * that is perceived at loudness level L_N (phon):
 *
 *   L_f = (10 / a_f) lg{ (p0^2)^(a_r - a_f) [10^(a_r L_N / 10) - 10^(a_r T_r / 10)]
 *                       + 10^(a_f (T_f + L_U) / 10) } - L_U
 *
 * with a_r = 0.30, T_r = 2.4 dB at 1 kHz, p0^2 = 4e-10 Pa^2, and the tabulated
 * a_f, L_U and T_f values of Table 1. At 1 kHz the expression reduces to
 * L_f = L_N, as the phon is defined.
 *
 * The compensation asks a different question: when a mix mastered at
 * `referencePhon` is auditioned `gainDb` quieter, which shelf gains restore the
 * original perceived balance? Solving the contour equation at both loudness
 * levels gives
 *
 *   G(f) = [L_f(playback) - L_f(reference)] - (playback - reference)
 *
 * which is exactly zero at 1 kHz and grows as the ear loses low-frequency
 * sensitivity faster than midrange sensitivity. The result is collapsed onto
 * a <120 Hz low shelf and a 2-5 kHz presence bell.
 */

import type { EqBand } from './masteringChain';
import { frequencyResponseCurve } from './masteringChain';
import { clamp } from '../random';

/** One-third-octave centre frequencies of ISO 226 Table 1. */
export const ISO226_FREQUENCIES = [
  20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250,
  1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500,
] as const;

/** Exponent of the loudness function, a_f (1 kHz = 0.30 in the 2023 edition). */
export const ISO226_ALPHA_F = [
  0.635, 0.602, 0.569, 0.537, 0.509, 0.482, 0.456, 0.433, 0.412, 0.391, 0.373, 0.357, 0.343,
  0.33, 0.32, 0.311, 0.303, 0.3, 0.295, 0.292, 0.29, 0.29, 0.289, 0.289, 0.289, 0.293, 0.303,
  0.323, 0.354,
] as const;

/** Magnitude of the transfer function to the inner ear, L_U (dB, 1 kHz = 0). */
export const ISO226_L_U = [
  -31.5, -27.2, -23.1, -19.3, -16.1, -13.1, -10.4, -8.2, -6.3, -4.6, -3.2, -2.1, -1.2, -0.5,
  0.0, 0.4, 0.5, 0.0, -2.7, -4.2, -1.2, 1.4, 2.3, 1.0, -2.3, -7.2, -11.2, -10.9, -3.5,
] as const;

/** Threshold of hearing, T_f (dB), aligned with ISO 389-7:2019. */
export const ISO226_T_F = [
  78.1, 68.7, 59.5, 51.1, 44.0, 37.5, 31.5, 26.5, 22.1, 17.9, 14.4, 11.4, 8.6, 6.2, 4.4, 3.0,
  2.2, 2.4, 3.5, 1.7, -1.3, -4.2, -6.0, -5.4, -1.5, 6.0, 12.6, 13.9, 12.3,
] as const;

const ALPHA_R = 0.3;
const T_R = 2.4;
const P0_SQUARED = 4e-10;

interface IsoParameters {
  alpha: number;
  lu: number;
  threshold: number;
}

function parametersAt(frequency: number): IsoParameters {
  const f = clamp(frequency, ISO226_FREQUENCIES[0], ISO226_FREQUENCIES[ISO226_FREQUENCIES.length - 1]);
  const table = ISO226_FREQUENCIES;
  let upper = table.findIndex((value) => value >= f);
  if (upper <= 0) upper = 1;
  const lo = upper - 1;
  const f0 = table[lo];
  const f1 = table[upper];
  const t = f1 === f0 ? 0 : Math.log10(f / f0) / Math.log10(f1 / f0);
  const interpolate = (values: readonly number[]) => values[lo] + (values[upper] - values[lo]) * t;
  return {
    alpha: interpolate(ISO226_ALPHA_F),
    lu: interpolate(ISO226_L_U),
    threshold: interpolate(ISO226_T_F),
  };
}

/** Sound pressure level (dB SPL) of a pure tone at `frequency` heard at `phon`. */
export function iso226Spl(phon: number, frequency: number): number {
  const { alpha, lu, threshold } = parametersAt(frequency);
  const loudness = Math.pow(10, (ALPHA_R * phon) / 10) - Math.pow(10, (ALPHA_R * T_R) / 10);
  const base = Math.pow(P0_SQUARED, ALPHA_R - alpha);
  const thresholdTerm = Math.pow(10, (alpha * (threshold + lu)) / 10);
  const argument = Math.max(1e-20, base * loudness + thresholdTerm);
  return (10 / alpha) * Math.log10(argument) - lu;
}

/** Loudness level (phon) of a pure tone at `frequency` with sound pressure `spl`. */
export function iso226Phon(spl: number, frequency: number): number {
  const { alpha, lu, threshold } = parametersAt(frequency);
  const numerator =
    Math.pow(10, (alpha * (spl + lu)) / 10) -
    Math.pow(10, (alpha * (threshold + lu)) / 10);
  const denominator = Math.pow(P0_SQUARED, ALPHA_R - alpha);
  const argument = Math.max(1e-20, numerator / denominator + Math.pow(10, (ALPHA_R * T_R) / 10));
  return (10 / ALPHA_R) * Math.log10(argument);
}

export interface Iso226Point {
  frequency: number;
  spl: number;
}

export function iso226Contour(
  phon: number,
  frequencies: readonly number[] = ISO226_FREQUENCIES,
): Iso226Point[] {
  return frequencies.map((frequency) => ({ frequency, spl: iso226Spl(phon, frequency) }));
}

/**
 * Shelf correction in dB that keeps the perceived spectral balance of a
 * `referencePhon` presentation when auditioning at `playbackPhon`.
 */
export function equalLoudnessCompensationDb(
  frequency: number,
  referencePhon: number,
  playbackPhon: number,
): number {
  const reference = clamp(referencePhon, 0, 100);
  const playback = clamp(playbackPhon, 0, 100);
  return iso226Spl(playback, frequency) - iso226Spl(reference, frequency) - (playback - reference);
}

export type ListeningScenario =
  | 'late-night-headphones'
  | 'living-room-speakers'
  | 'car'
  | 'studio';

export interface ListeningScenarioPreset {
  id: ListeningScenario;
  label: string;
  referencePhon: number;
  bassTrimDb: number;
  presenceTrimDb: number;
  description: string;
}

/**
 * Scenario calibration. The trims are engineering offsets around the ISO
 * free-field frontal contours: sealed headphones deliver more low-frequency
 * pressure, a living room adds modal bass and air, a car masks the bottom end.
 */
export const LISTENING_SCENARIOS: Record<ListeningScenario, ListeningScenarioPreset> = {
  'late-night-headphones': {
    id: 'late-night-headphones',
    label: 'Late-night headphones',
    referencePhon: 80,
    bassTrimDb: -2.5,
    presenceTrimDb: -1,
    description: 'Sealed coupling lifts the bass; the upper presence sits close to the ear.',
  },
  'living-room-speakers': {
    id: 'living-room-speakers',
    label: 'Living-room speakers',
    referencePhon: 80,
    bassTrimDb: -1,
    presenceTrimDb: 1,
    description: 'Room gain reinforces low modes while distance softens presence.',
  },
  car: {
    id: 'car',
    label: 'Car cabin',
    referencePhon: 84,
    bassTrimDb: 3,
    presenceTrimDb: 1.5,
    description: 'Road noise masks the low end, so the bass shelf works harder.',
  },
  studio: {
    id: 'studio',
    label: 'Studio reference',
    referencePhon: 80,
    bassTrimDb: 0,
    presenceTrimDb: 0,
    description: 'Neutral free-field reference; no calibration trim.',
  },
};

export interface CompensationOptions {
  referencePhon?: number;
  playbackGainDb?: number;
  scenario?: ListeningScenario;
}

export interface CompensationResult {
  playbackPhon: number;
  referencePhon: number;
  lowShelfDb: number;
  presenceDb: number;
  bands: EqBand[];
  curve: Array<{ frequency: number; db: number }>;
}

const LOW_SHELF_FREQUENCY = 105;
const PRESENCE_FREQUENCY = 3200;
const LOW_BAND_FREQUENCIES = [25, 31.5, 40, 50, 63, 80, 100, 120];
const PRESENCE_BAND_FREQUENCIES = [2000, 2500, 3150, 4000, 5000];

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Collapse the continuous ISO correction onto two practical filters:
 * a 105 Hz low shelf and a 3.2 kHz presence bell.
 */
export function compensationFor(options: CompensationOptions = {}): CompensationResult {
  const scenario = options.scenario ?? 'late-night-headphones';
  const preset = LISTENING_SCENARIOS[scenario] ?? LISTENING_SCENARIOS['late-night-headphones'];
  const referencePhon = clamp(options.referencePhon ?? preset.referencePhon, 40, 90);
  const gainDb = clamp(options.playbackGainDb ?? -18, -48, 12);
  const playbackPhon = clamp(referencePhon + gainDb, 0, 100);

  const raw = (frequency: number) =>
    equalLoudnessCompensationDb(frequency, referencePhon, playbackPhon);

  const lowShelfDb = clamp(
    average(LOW_BAND_FREQUENCIES.map(raw)) * 0.62 + preset.bassTrimDb,
    -12,
    12,
  );
  const presenceDb = clamp(
    average(PRESENCE_BAND_FREQUENCIES.map(raw)) * 0.5 + preset.presenceTrimDb,
    -9,
    9,
  );

  const bands: EqBand[] = [
    { type: 'lowshelf', frequency: LOW_SHELF_FREQUENCY, gainDb: lowShelfDb, q: 0.707 },
    { type: 'peaking', frequency: PRESENCE_FREQUENCY, gainDb: presenceDb, q: 0.9 },
  ];

  return {
    playbackPhon,
    referencePhon,
    lowShelfDb,
    presenceDb,
    bands,
    curve: frequencyResponseCurve(bands, 48000, 96, 20, 20000),
  };
}

export interface EqualLoudnessHandle {
  readonly input: AudioNode;
  readonly output: AudioNode;
  readonly lowShelf: BiquadFilterNode;
  readonly presence: BiquadFilterNode;
  setPlaybackGainDb(gainDb: number): void;
  setScenario(scenario: ListeningScenario): void;
  getResult(): CompensationResult;
  dispose(): void;
}

/**
 * Live Web Audio variant: low shelf -> presence bell -> output gain. Gain and
 * scenario changes are applied with short setTargetAtTime ramps, so moving the
 * playback slider retunes the shelves without zipper noise. Returns null when
 * Web Audio is unavailable (jsdom), never throws.
 */
export function createEqualLoudnessNode(
  context: AudioContext | null,
  options: CompensationOptions = {},
): EqualLoudnessHandle | null {
  if (!context || typeof context.createBiquadFilter !== 'function') return null;
  try {
    const input = context.createGain();
    const lowShelf = context.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = LOW_SHELF_FREQUENCY;
    lowShelf.Q.value = 0.707;
    const presence = context.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = PRESENCE_FREQUENCY;
    presence.Q.value = 0.9;
    const outputGain = context.createGain();
    input.connect(lowShelf).connect(presence).connect(outputGain);

    let playbackGainDb = clamp(options.playbackGainDb ?? -18, -48, 12);
    let scenario: ListeningScenario = options.scenario ?? 'late-night-headphones';
    const referencePhon = options.referencePhon;

    const apply = (immediate = false): CompensationResult => {
      const result = compensationFor({ referencePhon, playbackGainDb, scenario });
      const now = context.currentTime;
      const ramp = immediate ? 0.001 : 0.05;
      lowShelf.gain.setTargetAtTime(result.lowShelfDb, now, ramp);
      presence.gain.setTargetAtTime(result.presenceDb, now, ramp);
      outputGain.gain.setTargetAtTime(Math.pow(10, playbackGainDb / 20), now, ramp);
      return result;
    };

    let current = apply(true);

    return {
      input,
      output: outputGain,
      lowShelf,
      presence,
      setPlaybackGainDb(gainDb: number) {
        playbackGainDb = clamp(gainDb, -48, 12);
        current = apply();
      },
      setScenario(next: ListeningScenario) {
        scenario = next;
        current = apply();
      },
      getResult() {
        return current;
      },
      dispose() {
        for (const node of [input, lowShelf, presence, outputGain]) {
          try {
            node.disconnect();
          } catch {
            /* already disconnected */
          }
        }
      },
    };
  } catch {
    return null;
  }
}
