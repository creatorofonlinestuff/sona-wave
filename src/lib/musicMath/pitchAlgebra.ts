/**
 * Microtonal pitch algebra.
 *
 * Three coordinate systems are kept side by side and converted exactly:
 *  - 12-TET pitch classes over the cyclic group Z12,
 *  - 5-limit just intonation as monzos r = 2^a 3^b 5^c,
 *  - the 22-shruti Indian division measured in cents.
 *
 * Everything here is pure and deterministic so it can run in tests, workers and
 * the browser without a Web Audio context.
 */

import { SHRUTI_22 } from '../tuning';

export const PITCH_CLASS_COUNT = 12;

export type PitchClass = number;
export type Monzo = readonly [number, number, number];

/** Positive modulo that also works for negative and fractional input. */
export function mod(value: number, modulus = PITCH_CLASS_COUNT): number {
  const m = Math.abs(modulus);
  if (m === 0) return 0;
  return ((value % m) + m) % m;
}

export function pitchClass(value: number): PitchClass {
  return mod(Math.round(value));
}

/** Transposition in Z12: pc -> pc + n. */
export function transposePc(pc: number, semitones: number): PitchClass {
  return mod(pc + semitones);
}

/** Inversion in Z12 around an axis: pc -> 2*axis - pc. */
export function invertPc(pc: number, axis = 0): PitchClass {
  return mod(2 * axis - pc);
}

/** Chromatic scale-degree labels relative to the tonic. */
export const CHROMATIC_DEGREE_LABELS = [
  '1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7',
] as const;

export function degreeLabelForPc(pc: number): string {
  return CHROMATIC_DEGREE_LABELS[mod(pc)];
}

/** Shortest distance on the pitch-class circle, 0..6. */
export function intervalClass(a: number, b: number): number {
  const distance = mod(a - b);
  return Math.min(distance, PITCH_CLASS_COUNT - distance);
}

export function midiToHz(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function hzToMidi(hz: number, a4 = 440): number {
  if (!Number.isFinite(hz) || hz <= 0) return Number.NaN;
  return 69 + 12 * Math.log2(hz / a4);
}

/** Cents of `value` relative to `reference`: 1200 log2(value / reference). */
export function centsBetween(reference: number, value: number): number {
  if (!(reference > 0) || !(value > 0)) return 0;
  return 1200 * Math.log2(value / reference);
}

export function ratioToCents(ratio: number): number {
  if (!(ratio > 0)) return 0;
  return 1200 * Math.log2(ratio);
}

export function centsToRatio(cents: number): number {
  return Math.pow(2, cents / 1200);
}

/** 12-TET frequency of a pitch class in a given octave, anchored at A4 = 440. */
export function tetFrequency(pc: number, octave = 4, a4 = 440): number {
  const midi = 12 * (octave + 1) + mod(pc);
  return midiToHz(midi, a4);
}

// ---------------------------------------------------------------------------
// 5-limit just intonation lattice
// ---------------------------------------------------------------------------

export function monzoToRatio([a, b, c]: Monzo): number {
  return Math.pow(2, a) * Math.pow(3, b) * Math.pow(5, c);
}

export function monzoToCents(monzo: Monzo): number {
  return 1200 * (monzo[0] + monzo[1] * Math.log2(3) + monzo[2] * Math.log2(5));
}

function factorOut(value: number, prime: number): [number, number] {
  let count = 0;
  let rest = value;
  while (rest !== 0 && rest % prime === 0) {
    rest /= prime;
    count += 1;
  }
  return [count, rest];
}

/**
 * Express a rational interval as a 5-limit monzo. Returns null when the ratio
 * contains a prime above 5 (e.g. 7/4) - those are outside this lattice.
 */
export function ratioToMonzo(numerator: number, denominator: number): Monzo | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
  if (numerator <= 0 || denominator <= 0) return null;
  let n = Math.round(numerator);
  let d = Math.round(denominator);
  if (n <= 0 || d <= 0) return null;

  const exponents: number[] = [];
  for (const prime of [2, 3, 5]) {
    const [nCount, nRest] = factorOut(n, prime);
    const [dCount, dRest] = factorOut(d, prime);
    exponents.push(nCount - dCount);
    n = nRest;
    d = dRest;
  }
  if (n !== 1 || d !== 1) return null;
  return [exponents[0], exponents[1], exponents[2]] as const;
}

/** Reduce a fraction with the Euclidean gcd. */
export function reduceFraction(numerator: number, denominator: number): [number, number] {
  const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
  const divisor = gcd(numerator, denominator) || 1;
  return [numerator / divisor, denominator / divisor];
}

/**
 * Tenney harmonic distance HD(p/q) = log2(p·q).
 * It is 0 for unison, 1 for the octave and grows with odd-prime complexity.
 */
export function tenneyHarmonicDistance(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return Number.POSITIVE_INFINITY;
  if (numerator === 0 || denominator === 0) return Number.POSITIVE_INFINITY;
  const [p, q] = reduceFraction(Math.abs(numerator), Math.abs(denominator));
  return Math.log2(p * q);
}

/** Continued-fraction rational approximation, used for measured frequencies. */
export function rationalApproximation(
  value: number,
  maxDenominator = 4096,
): { numerator: number; denominator: number } {
  if (!Number.isFinite(value)) return { numerator: 1, denominator: 1 };
  const sign = value < 0 ? -1 : 1;
  let x = Math.abs(value);
  let previousNumerator = 0;
  let numerator = 1;
  let previousDenominator = 1;
  let denominator = 0;
  for (let i = 0; i < 64; i++) {
    const integer = Math.floor(x);
    const nextNumerator = integer * numerator + previousNumerator;
    const nextDenominator = integer * denominator + previousDenominator;
    if (nextDenominator > maxDenominator) break;
    previousNumerator = numerator;
    numerator = nextNumerator;
    previousDenominator = denominator;
    denominator = nextDenominator;
    const fraction = x - integer;
    if (fraction < 1e-12) break;
    x = 1 / fraction;
  }
  if (denominator === 0) return { numerator: sign, denominator: 1 };
  return { numerator: sign * numerator, denominator };
}

/** Tenney distance of an arbitrary measured ratio, via rational approximation. */
export function harmonicDistanceOfRatio(ratio: number, maxDenominator = 4096): number {
  if (!(ratio > 0)) return Number.POSITIVE_INFINITY;
  const { numerator, denominator } = rationalApproximation(ratio, maxDenominator);
  return tenneyHarmonicDistance(numerator, denominator);
}

// ---------------------------------------------------------------------------
// 12-note just intonation and the 22-shruti division
// ---------------------------------------------------------------------------

export interface JustRatio {
  pc: number;
  numerator: number;
  denominator: number;
  ratio: number;
  monzo: Monzo;
  cents: number;
  label: string;
}

const JUST_12_FRACTIONS: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [16, 15],
  [9, 8],
  [6, 5],
  [5, 4],
  [4, 3],
  [45, 32],
  [3, 2],
  [8, 5],
  [5, 3],
  [9, 5],
  [15, 8],
];

export const JUST_12: readonly JustRatio[] = JUST_12_FRACTIONS.map(
  ([numerator, denominator], pc) => {
    const ratio = numerator / denominator;
    const monzo = ratioToMonzo(numerator, denominator) ?? ([0, 0, 0] as const);
    return {
      pc,
      numerator,
      denominator,
      ratio,
      monzo,
      cents: ratioToCents(ratio),
      label: `${numerator}/${denominator}`,
    };
  },
);

/** 5-limit frequency for a pitch class above a tonic. */
export function justFrequency(tonicHz: number, pc: number, octave = 0): number {
  const entry = JUST_12[mod(pc)];
  return tonicHz * entry.ratio * Math.pow(2, octave);
}

/** Deviation of a 5-limit ratio from 12-TET, in cents (positive = sharper). */
export function justToTetCents(pc: number): number {
  return JUST_12[mod(pc)].cents - mod(pc) * 100;
}

export interface ShrutiDegree {
  index: number;
  numerator: number;
  denominator: number;
  ratio: number;
  cents: number;
  label: string;
  swara: string;
  variant: string;
}

function fractionFromLabel(label: string): [number, number] {
  const [numerator, denominator] = label.split('/').map((part) => Number(part));
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return [1, 1];
  }
  return [numerator, denominator];
}

export const SHRUTI_22_DEGREES: readonly ShrutiDegree[] = SHRUTI_22.map((shruti) => {
  const [numerator, denominator] = fractionFromLabel(shruti.ratioLabel);
  return {
    index: shruti.index,
    numerator,
    denominator,
    ratio: shruti.ratio,
    cents: shruti.cents,
    label: shruti.ratioLabel,
    swara: shruti.swara,
    variant: shruti.variant,
  };
});

export function nearestShrutiDegree(cents: number): { degree: ShrutiDegree; deviationCents: number } {
  const wrapped = mod(cents, 1200);
  let best = SHRUTI_22_DEGREES[0];
  let bestDeviation = Number.POSITIVE_INFINITY;
  for (const degree of SHRUTI_22_DEGREES) {
    let deviation = wrapped - degree.cents;
    if (deviation > 600) deviation -= 1200;
    if (deviation < -600) deviation += 1200;
    if (Math.abs(deviation) < Math.abs(bestDeviation)) {
      best = degree;
      bestDeviation = deviation;
    }
  }
  return { degree: best, deviationCents: bestDeviation };
}

// ---------------------------------------------------------------------------
// Plomp-Levelt sensory dissonance
// ---------------------------------------------------------------------------

export interface DissonanceOptions {
  /** Number of partials per tone. */
  partials?: number;
  /** First decay constant of the roughness curve. */
  b1?: number;
  /** Second decay constant of the roughness curve. */
  b2?: number;
  /** Overtone amplitude exponent: a_m = 1 / m^exponent. */
  amplitudeExponent?: number;
  /** Optional explicit frequency scaling; defaults to the Sethares estimate. */
  s?: number;
}

/** Moore-Glasberg critical bandwidth in Hz (used for display and scaling). */
export function criticalBandwidth(frequency: number): number {
  const f = Math.max(frequency, 20) / 1000;
  return 25 + 75 * Math.pow(1 + 1.4 * f * f, 0.69);
}

/**
 * Plomp-Levelt roughness between two complex tones:
 *   D = sum_{m,n} a_m a_n (e^{-b1 s |f_m - f_n|} - e^{-b2 s |f_m - f_n|}).
 * s follows Sethares' fit s = 0.24 / (0.0207 f_min + 18.96).
 */
export function plompLeveltDissonance(
  f1: number,
  f2: number,
  options: DissonanceOptions = {},
): number {
  if (!Number.isFinite(f1) || !Number.isFinite(f2) || f1 <= 0 || f2 <= 0) return 0;
  const { partials = 6, b1 = 3.5, b2 = 5.75, amplitudeExponent = 1.2 } = options;
  const low = Math.min(f1, f2);
  const high = Math.max(f1, f2);
  const s = options.s ?? 0.24 / (0.0207 * low + 18.96);
  let total = 0;
  for (let m = 1; m <= partials; m++) {
    const fm = m * low;
    const am = 1 / Math.pow(m, amplitudeExponent);
    for (let n = 1; n <= partials; n++) {
      const fn = n * high;
      const an = 1 / Math.pow(n, amplitudeExponent);
      const x = s * Math.abs(fm - fn);
      total += am * an * (Math.exp(-b1 * x) - Math.exp(-b2 * x));
    }
  }
  return total;
}

/** Sum of pairwise roughness over a chord or swara cluster. */
export function chordDissonance(frequencies: number[], options: DissonanceOptions = {}): number {
  let total = 0;
  for (let i = 0; i < frequencies.length; i++) {
    for (let j = i + 1; j < frequencies.length; j++) {
      total += plompLeveltDissonance(frequencies[i], frequencies[j], options);
    }
  }
  return total;
}

/** Roughness normalised by the number of pairs, handy for UI meters. */
export function normalisedDissonance(frequencies: number[], options: DissonanceOptions = {}): number {
  const pairs = (frequencies.length * (frequencies.length - 1)) / 2;
  if (pairs <= 0) return 0;
  return chordDissonance(frequencies, options) / pairs;
}
