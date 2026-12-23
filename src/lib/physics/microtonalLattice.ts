/**
 * Continuous 22-Shruti intonation on a just-intonation lattice.
 *
 * Three independent quantities decide where a swara wants to sit:
 * - Plomp-Levelt/Sethares roughness between the harmonic series of the note
 *   and the tanpura drone (summed over H partials with an h^-alpha roll-off),
 * - Erlich-style harmonic entropy over a Farey rational lattice (how many
 *   simple ratios a cent value could plausibly mean),
 * - the raga's own komal/tivra inflection targets and vadi/samvadi weights.
 *
 * The coupled solve is a regularised least squares: raga targets pull each
 * swara, pure-ratio interval constraints pull neighbours together, and a
 * local roughness refinement against the drone decides the final cents.
 * complex.js evaluates the driven resonator response; ml-matrix solves the
 * normal equations.
 */

import Complex from 'complex.js';
import { Matrix, solve } from 'ml-matrix';
import { SHRUTI_22 } from '../tuning';
import { criticalBandwidth, roughnessCurve } from './criticalBands';

export interface PartialOptions {
  /** Number of harmonic partials per tone. */
  partials?: number;
  /** Spectral roll-off exponent alpha in a_h = h^-alpha. */
  rolloff?: number;
}

const MAX_PARTIAL_HZ = 16000;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function centsOfRatio(ratio: number): number {
  return ratio > 0 && Number.isFinite(ratio) ? 1200 * Math.log2(ratio) : Number.NEGATIVE_INFINITY;
}

export function ratioFromCents(cents: number): number {
  return Math.pow(2, cents / 1200);
}

/** Tenney height log2(pq): lower means a simpler, more likely ratio. */
export function tenneyHeight(numerator: number, denominator = 1): number {
  const n = Math.max(1, Math.abs(Math.round(numerator)));
  const d = Math.max(1, Math.abs(Math.round(denominator)));
  return Math.log2(n * d);
}

/**
 * Harmonic roughness of a set of fundamentals. Every pair of partials inside
 * a critical band contributes a Plomp-Levelt beat, weighted by both partial
 * amplitudes. Only cross-tone pairs beat, so a single tone is roughness-free.
 */
export function harmonicRoughness(frequencies: number[], options: PartialOptions = {}): number {
  const partials = Math.round(clamp(options.partials ?? 12, 1, 24));
  const rolloff = clamp(options.rolloff ?? 0.8, 0.2, 3);
  const tones = frequencies
    .filter((value) => Number.isFinite(value) && value > 0)
    .slice(0, 8);
  let total = 0;
  for (let i = 0; i < tones.length; i++) {
    for (let j = i + 1; j < tones.length; j++) {
      for (let a = 1; a <= partials; a++) {
        const fa = tones[i] * a;
        if (fa > MAX_PARTIAL_HZ) break;
        for (let b = 1; b <= partials; b++) {
          const fb = tones[j] * b;
          if (fb > MAX_PARTIAL_HZ) break;
          const bandwidth = criticalBandwidth((fa + fb) / 2);
          total +=
            roughnessCurve(Math.abs(fa - fb) / bandwidth) *
            Math.pow(a, -rolloff) *
            Math.pow(b, -rolloff);
        }
      }
    }
  }
  return total;
}

/** Pairwise roughness of two pure tones (convenience wrapper). */
export function dyadRoughness(f1: number, f2: number, options: PartialOptions = {}): number {
  if (!(f1 > 0) || !(f2 > 0)) return 0;
  return harmonicRoughness([f1, f2], options);
}

/**
 * Magnitude of a driven damped resonator at f0 excited by a set of partials.
 * H(f) = f0^2 / (f0^2 - f^2 + j f f0 / Q), evaluated with complex.js and
 * summed coherently so detuned partials can cancel as well as reinforce.
 */
export function resonatorDrive(f0: number, driveFrequencies: number[], q = 28): number {
  if (!(f0 > 0)) return 0;
  const quality = Math.max(1, q);
  let sum = new Complex(0, 0);
  for (const frequency of driveFrequencies) {
    if (!(frequency > 0) || !Number.isFinite(frequency)) continue;
    const denominator = new Complex(f0 * f0 - frequency * frequency, (frequency * f0) / quality);
    if (denominator.abs() < 1e-12) continue;
    sum = sum.add(new Complex(f0 * f0, 0).div(denominator));
  }
  return sum.abs();
}

/** Farey fractions of the given order in [0, 1], simplest first. */
export function fareySequence(order: number): Array<[number, number]> {
  const n = Math.round(clamp(order, 1, 64));
  const fractions: Array<[number, number]> = [];
  for (let q = 1; q <= n; q++) {
    for (let p = 0; p <= q; p++) {
      if (p === 0 && q !== 1) continue;
      if (gcd(p, q) !== 1) continue;
      fractions.push([p, q]);
    }
  }
  return fractions.sort((a, b) => a[0] / a[1] - b[0] / b[1]);
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

/**
 * Erlich harmonic entropy: a Gaussian mixture over Farey ratios (mapped to
 * octave fractions) with a 1/q simplicity prior. Returns normalised Shannon
 * entropy in [0, 1]: low at an exact simple ratio, high between ratios.
 */
export function harmonicEntropy(
  cents: number,
  options: { order?: number; sigmaCents?: number } = {},
): number {
  const order = Math.round(clamp(options.order ?? 12, 2, 32));
  const sigma = clamp(options.sigmaCents ?? 12, 2, 40);
  const fractions = fareySequence(order);
  if (fractions.length === 0) return 0;
  const x = ((cents % 1200) + 1200) % 1200;
  const weights: number[] = [];
  let total = 0;
  for (const [p, q] of fractions) {
    const target = 1200 * Math.log2(1 + p / q);
    let distance = Math.abs(x - target);
    distance = Math.min(distance, 1200 - distance);
    const weight = Math.exp(-(distance * distance) / (2 * sigma * sigma)) / Math.max(1, q);
    weights.push(weight);
    total += weight;
  }
  if (total <= 0) return 0;
  let entropy = 0;
  for (const weight of weights) {
    const probability = weight / total;
    if (probability > 0) entropy -= probability * Math.log(probability);
  }
  return clamp(entropy / Math.log(fractions.length), 0, 1);
}

// --- Raga intonation targets ----------------------------------------------

export interface RagaIntonationTarget {
  /** Index into the 22-Shruti table. */
  shrutiIndex: number;
  /** Expressive offset from the just ratio, in cents. */
  offsetCents: number;
  /** How strongly this swara wants its target (vadi > samvadi > rest). */
  weight: number;
}

export interface RagaIntonationSpec {
  id: string;
  name: string;
  targets: RagaIntonationTarget[];
  vadiShruti: number;
  samvadiShruti: number;
}

export const RAGA_INTONATION: Record<string, RagaIntonationSpec> = {
  yaman: {
    id: 'yaman',
    name: 'Yaman',
    vadiShruti: 4,
    samvadiShruti: 7,
    targets: [
      { shrutiIndex: 0, offsetCents: 0, weight: 1.4 },
      { shrutiIndex: 4, offsetCents: -4, weight: 1 },
      { shrutiIndex: 7, offsetCents: 2, weight: 1.1 },
      { shrutiIndex: 11, offsetCents: 4, weight: 1.2 },
      { shrutiIndex: 13, offsetCents: 0, weight: 1.2 },
      { shrutiIndex: 16, offsetCents: -6, weight: 1 },
      { shrutiIndex: 20, offsetCents: 2, weight: 1 },
    ],
  },
  darbari: {
    id: 'darbari',
    name: 'Darbari Kanada',
    vadiShruti: 6,
    samvadiShruti: 13,
    targets: [
      { shrutiIndex: 0, offsetCents: 0, weight: 1.4 },
      { shrutiIndex: 2, offsetCents: -6, weight: 0.9 },
      { shrutiIndex: 6, offsetCents: -12, weight: 1.3 },
      { shrutiIndex: 9, offsetCents: 2, weight: 1 },
      { shrutiIndex: 13, offsetCents: 0, weight: 1.2 },
      { shrutiIndex: 15, offsetCents: -10, weight: 1.1 },
      { shrutiIndex: 19, offsetCents: -6, weight: 1 },
    ],
  },
  bhairavi: {
    id: 'bhairavi',
    name: 'Bhairavi',
    vadiShruti: 9,
    samvadiShruti: 13,
    targets: [
      { shrutiIndex: 0, offsetCents: 0, weight: 1.4 },
      { shrutiIndex: 2, offsetCents: 4, weight: 1 },
      { shrutiIndex: 6, offsetCents: -2, weight: 1.1 },
      { shrutiIndex: 9, offsetCents: 2, weight: 1.3 },
      { shrutiIndex: 13, offsetCents: 0, weight: 1.1 },
      { shrutiIndex: 15, offsetCents: 2, weight: 1 },
      { shrutiIndex: 19, offsetCents: -4, weight: 1 },
    ],
  },
};

export type DroneMode = 'sa-pa' | 'sa-ma' | 'none';

export const DEFAULT_SA_HZ = 261.625565;

/** Tanpura string ratios for the two classic drones. */
export function droneRatios(mode: DroneMode): number[] {
  if (mode === 'sa-pa') return [1, 3 / 2, 2];
  if (mode === 'sa-ma') return [1, 4 / 3, 2];
  return [];
}

export function ragaIntonation(id: string): RagaIntonationSpec {
  return RAGA_INTONATION[id] ?? RAGA_INTONATION.yaman;
}

export interface IntonationOptions {
  saHz?: number;
  droneMode?: DroneMode;
  ragaId?: string;
  /** Restrict the solve to these 22-Shruti indices (defaults to the raga's). */
  shrutiIndices?: number[];
  /** Symmetric search window around each just ratio. */
  boundsCents?: number;
  /** Regularisation pulling coupled swaras toward pure intervals. */
  intervalCoupling?: number;
  /** Weight of the raga target term. */
  targetWeight?: number;
  /** Resonator quality factor for the drone drive term. */
  resonatorQ?: number;
}

export interface IntonedSwara {
  shrutiIndex: number;
  ratioLabel: string;
  baseCents: number;
  targetCents: number;
  solvedCents: number;
  offsetCents: number;
  roughness: number;
  entropy: number;
  drive: number;
}

export interface IntonationResult {
  raga: RagaIntonationSpec;
  droneMode: DroneMode;
  saHz: number;
  swaras: IntonedSwara[];
  meanAbsOffset: number;
  objective: number;
}

function droneFrequencies(saHz: number, mode: DroneMode): number[] {
  const frequencies: number[] = [];
  for (const ratio of droneRatios(mode)) {
    for (let partial = 1; partial <= 6; partial++) {
      frequencies.push(saHz * ratio * partial);
    }
  }
  return frequencies;
}

/**
 * Solve the coupled intonation system. The closed-form stage is a weighted
 * least squares over raga targets and pure-interval constraints; the local
 * stage refines each swara against the drone's roughness landscape.
 */
export function solveShrutiIntonation(options: IntonationOptions = {}): IntonationResult {
  const raga = ragaIntonation(options.ragaId ?? 'yaman');
  const saHz = Number.isFinite(options.saHz) && (options.saHz ?? 0) > 0 ? options.saHz! : DEFAULT_SA_HZ;
  const droneMode = options.droneMode ?? 'sa-pa';
  const bounds = clamp(options.boundsCents ?? 50, 1, 50);
  const coupling = clamp(options.intervalCoupling ?? 0.6, 0, 20);
  const targetWeight = clamp(options.targetWeight ?? 1, 0, 20);
  const q = clamp(options.resonatorQ ?? 28, 1, 200);
  const allowed = options.shrutiIndices ? new Set(options.shrutiIndices) : null;
  const targets = raga.targets
    .filter((target) => !allowed || allowed.has(target.shrutiIndex))
    .filter((target) => target.shrutiIndex >= 0 && target.shrutiIndex < SHRUTI_22.length);

  const n = Math.max(1, targets.length);
  const base = targets.map((target) => SHRUTI_22[target.shrutiIndex].cents);
  const desired = targets.map((target, index) => base[index] + target.offsetCents);

  const A = Matrix.zeros(n, n);
  const b = Matrix.zeros(n, 1);
  for (let i = 0; i < n; i++) {
    A.set(i, i, A.get(i, i) + targetWeight * targets[i].weight + 1e-6);
    b.set(i, 0, b.get(i, 0) + targetWeight * targets[i].weight * desired[i]);
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const interval = base[j] - base[i];
      const pairWeight = coupling / (1 + Math.abs(interval) / 1200);
      A.set(i, i, A.get(i, i) + pairWeight);
      A.set(j, j, A.get(j, j) + pairWeight);
      A.set(i, j, A.get(i, j) - pairWeight);
      A.set(j, i, A.get(j, i) - pairWeight);
      b.set(i, 0, b.get(i, 0) - pairWeight * interval);
      b.set(j, 0, b.get(j, 0) + pairWeight * interval);
    }
  }

  let solved: number[];
  try {
    const solution = solve(A, b);
    solved = targets.map((_, index) => solution.get(index, 0));
  } catch {
    solved = [...desired];
  }
  solved = solved.map((value, index) =>
    clamp(Number.isFinite(value) ? value : desired[index], base[index] - bounds, base[index] + bounds),
  );

  const drone = droneFrequencies(saHz, droneMode);
  const localCost = (index: number, cents: number): number => {
    const frequency = saHz * ratioFromCents(cents);
    const target = desired[index];
    let cost = targetWeight * targets[index].weight * Math.pow(cents - target, 2);
    for (let j = 0; j < n; j++) {
      if (j === index) continue;
      const interval = base[j] - base[index];
      const pairWeight = coupling / (1 + Math.abs(interval) / 1200);
      cost += pairWeight * Math.pow(cents - solved[j] - interval, 2);
    }
    if (drone.length > 0) {
      cost += 0.02 * harmonicRoughness([frequency, ...drone], { partials: 8 });
      cost += 0.4 * (1 - clamp(resonatorDrive(frequency, drone, q), 0, 1));
    }
    return cost;
  };

  const swaras: IntonedSwara[] = targets.map((target, index) => {
    let bestCents = solved[index];
    let bestCost = localCost(index, bestCents);
    for (let delta = -3; delta <= 3; delta += 0.25) {
      const candidate = clamp(solved[index] + delta, base[index] - bounds, base[index] + bounds);
      const cost = localCost(index, candidate);
      if (cost < bestCost - 1e-12) {
        bestCost = cost;
        bestCents = candidate;
      }
    }
    const frequency = saHz * ratioFromCents(bestCents);
    return {
      shrutiIndex: target.shrutiIndex,
      ratioLabel: SHRUTI_22[target.shrutiIndex].ratioLabel,
      baseCents: base[index],
      targetCents: desired[index],
      solvedCents: bestCents,
      offsetCents: bestCents - base[index],
      roughness: harmonicRoughness([frequency, ...drone], { partials: 8 }),
      entropy: harmonicEntropy(bestCents),
      drive: resonatorDrive(frequency, drone, q),
    };
  });

  const meanAbsOffset =
    swaras.reduce((sum, swara) => sum + Math.abs(swara.offsetCents), 0) / Math.max(1, swaras.length);
  const objective = swaras.reduce(
    (sum, swara, index) => sum + localCost(index, swara.solvedCents),
    0,
  );
  return { raga, droneMode, saHz, swaras, meanAbsOffset, objective };
}

/** Human swara label for a Shruti index ("Pa · 3/2"). */
export function shrutiLabel(index: number): string {
  const shruti = SHRUTI_22[((index % 22) + 22) % 22];
  return `${shruti.swara} (${shruti.variant}) · ${shruti.ratioLabel}`;
}
