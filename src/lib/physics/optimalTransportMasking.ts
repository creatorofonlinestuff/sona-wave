/**
 * ERB-scale auditory filtering and optimal-transport voice separation.
 *
 * The excitation pattern follows Glasberg & Moore: each partial spreads on
 * the ERB-rate scale with an asymmetric slope (masking spreads further
 * upward in frequency than downward). The distance between two voices is the
 * exact one-dimensional Wasserstein-1 distance between their normalised
 * excitation distributions, which for equal mass has the closed form
 * W1 = integral |CDF_a - CDF_b| dx.
 *
 * `optimizeVoicing` searches octave transpositions for the assignment that
 * maximises the smallest pairwise W1, i.e. the voicing where no two voices
 * share the same air. The anchor voice never moves, so harmonic identity is
 * preserved.
 */

import { criticalBandwidth } from './criticalBands';

export function erbBandwidth(hz: number): number {
  return criticalBandwidth(hz);
}

/** Glasberg-Moore ERB-rate: 21.4 log10(1 + 0.00437 f). */
export function erbRate(hz: number): number {
  return 21.4 * Math.log10(1 + 0.00437 * Math.max(0, hz));
}

export function erbInverse(rate: number): number {
  return (Math.pow(10, Math.max(0, rate) / 21.4) - 1) / 0.00437;
}

/** Equally spaced points on the ERB-rate scale between two frequencies. */
export function buildErbGrid(options: { lowHz?: number; highHz?: number; points?: number } = {}): Float64Array {
  const low = Math.max(20, options.lowHz ?? 40);
  const high = Math.max(low + 1, options.highHz ?? 16000);
  const points = Math.max(8, Math.min(256, Math.round(options.points ?? 72)));
  const lowRate = erbRate(low);
  const highRate = erbRate(high);
  const grid = new Float64Array(points);
  for (let i = 0; i < points; i++) {
    grid[i] = erbInverse(lowRate + ((highRate - lowRate) * i) / (points - 1));
  }
  return grid;
}

export interface SpectralPeak {
  frequency: number;
  levelDb: number;
}

/** Excitation spreads further upward than downward: shallower slope above. */
export const UPWARD_SPREAD_DB_PER_ERB = 15;
export const DOWNWARD_SPREAD_DB_PER_ERB = 27;

/**
 * Excitation pattern in dB for a set of partials: at each grid point the
 * loudest spread contribution wins (a max, as in Glasberg-Moore).
 */
export function excitationPattern(
  peaks: SpectralPeak[],
  grid: Float64Array = buildErbGrid(),
): Float64Array {
  const pattern = new Float64Array(grid.length).fill(Number.NEGATIVE_INFINITY);
  for (const peak of peaks) {
    if (!(peak.frequency > 0) || !Number.isFinite(peak.levelDb)) continue;
    const peakRate = erbRate(peak.frequency);
    for (let i = 0; i < grid.length; i++) {
      const distance = Math.abs(erbRate(grid[i]) - peakRate);
      const slope =
        grid[i] >= peak.frequency ? UPWARD_SPREAD_DB_PER_ERB : DOWNWARD_SPREAD_DB_PER_ERB;
      const level = peak.levelDb - slope * distance;
      if (level > pattern[i]) pattern[i] = level;
    }
  }
  return pattern;
}

/** Terhardt's absolute threshold of hearing in quiet, dB SPL. */
export function absoluteThresholdDb(hz: number): number {
  const khz = Math.max(0.02, hz) / 1000;
  return (
    3.64 * Math.pow(khz, -0.8) -
    6.5 * Math.exp(-0.6 * Math.pow(khz - 3.3, 2)) +
    1e-3 * Math.pow(khz, 4)
  );
}

/** Masked threshold: excitation minus the listener's just-noticeable margin. */
export function maskedThreshold(
  pattern: Float64Array,
  grid: Float64Array = buildErbGrid(),
  options: { thresholdOffsetDb?: number } = {},
): Float64Array {
  const offset = Math.max(0, options.thresholdOffsetDb ?? 8);
  const threshold = new Float64Array(pattern.length);
  for (let i = 0; i < pattern.length; i++) {
    const base = absoluteThresholdDb(grid[i]);
    threshold[i] = Math.max(base, (Number.isFinite(pattern[i]) ? pattern[i] : -Infinity) - offset);
  }
  return threshold;
}

/** Linear energy of a dB level, guarded for -Infinity. */
export function energyOf(levelDb: number): number {
  return Number.isFinite(levelDb) ? Math.pow(10, levelDb / 10) : 0;
}

/**
 * Fraction of a voice's energy that sits above the masked threshold, 0..1.
 * 0 means fully masked, 1 means fully audible.
 */
export function audibilityIndex(
  voicePattern: Float64Array,
  threshold: Float64Array,
): number {
  let audible = 0;
  let total = 0;
  const length = Math.min(voicePattern.length, threshold.length);
  for (let i = 0; i < length; i++) {
    const energy = energyOf(voicePattern[i]);
    total += energy;
    const thresholdEnergy = energyOf(threshold[i]);
    if (energy > thresholdEnergy) audible += energy - thresholdEnergy;
  }
  return total > 0 ? Math.max(0, Math.min(1, audible / total)) : 0;
}

export interface WeightedPoint {
  value: number;
  weight: number;
}

function normalisePoints(points: WeightedPoint[]): WeightedPoint[] {
  const cleaned = points.filter(
    (point) => Number.isFinite(point.value) && Number.isFinite(point.weight) && point.weight > 0,
  );
  const total = cleaned.reduce((sum, point) => sum + point.weight, 0);
  if (total <= 0) return [];
  return cleaned
    .map((point) => ({ value: point.value, weight: point.weight / total }))
    .sort((a, b) => a.value - b.value);
}

/**
 * Exact 1-D Wasserstein-1 distance between two empirical distributions:
 * integrate |CDF_a - CDF_b| over the merged support.
 */
export function wasserstein1(a: WeightedPoint[], b: WeightedPoint[]): number {
  const left = normalisePoints(a);
  const right = normalisePoints(b);
  if (left.length === 0 || right.length === 0) return 0;
  const support = [...new Set([...left.map((p) => p.value), ...right.map((p) => p.value)])].sort(
    (x, y) => x - y,
  );
  let indexA = 0;
  let indexB = 0;
  let cumulativeA = 0;
  let cumulativeB = 0;
  let total = 0;
  for (let k = 0; k < support.length; k++) {
    if (k > 0) total += Math.abs(cumulativeA - cumulativeB) * (support[k] - support[k - 1]);
    while (indexA < left.length && left[indexA].value === support[k]) {
      cumulativeA += left[indexA].weight;
      indexA++;
    }
    while (indexB < right.length && right[indexB].value === support[k]) {
      cumulativeB += right[indexB].weight;
      indexB++;
    }
  }
  return total;
}

/** W1 between two equally spaced grid distributions (trapezoidal CDF form). */
export function wasserstein1Grid(a: ArrayLike<number>, b: ArrayLike<number>, dx = 1): number {
  const length = Math.min(a.length, b.length);
  if (length === 0) return 0;
  let totalA = 0;
  let totalB = 0;
  for (let i = 0; i < length; i++) {
    totalA += Math.max(0, Number(a[i]) || 0);
    totalB += Math.max(0, Number(b[i]) || 0);
  }
  if (totalA <= 0 || totalB <= 0) return 0;
  let cumulativeA = 0;
  let cumulativeB = 0;
  let total = 0;
  for (let i = 0; i < length - 1; i++) {
    cumulativeA += Math.max(0, Number(a[i]) || 0) / totalA;
    cumulativeB += Math.max(0, Number(b[i]) || 0) / totalB;
    total += Math.abs(cumulativeA - cumulativeB) * Math.abs(dx);
  }
  return total;
}

/** Weighted points (ERB position, linear energy) from an excitation pattern. */
export function excitationDistribution(
  pattern: Float64Array,
  grid: Float64Array = buildErbGrid(),
): WeightedPoint[] {
  const points: WeightedPoint[] = [];
  let total = 0;
  for (let i = 0; i < pattern.length; i++) {
    const weight = energyOf(pattern[i]);
    if (weight > 0) {
      points.push({ value: erbRate(grid[i]), weight });
      total += weight;
    }
  }
  if (total <= 0) return [];
  return points.map((point) => ({ value: point.value, weight: point.weight / total }));
}

export interface VoiceSpectrum {
  id: string;
  fundamentalHz: number;
  /** Linear level, default 1. */
  level?: number;
  /** Fixed voices keep their octave. */
  anchor?: boolean;
  partials?: number;
}

export interface VoicingOptions {
  /** Octave shifts searched in each direction, default 2. */
  octaveRange?: number;
  /** Weight of the second-smallest pair in the score, default 0.35. */
  secondPairWeight?: number;
  grid?: Float64Array;
}

export interface VoicingResult {
  /** Octave shift (in octaves) chosen for each movable voice. */
  shifts: Record<string, number>;
  before: number;
  after: number;
  /** Best shift per voice, for the plain-English summary. */
  improvedVoices: string[];
}

function voiceDistribution(
  voice: VoiceSpectrum,
  octaveShift: number,
  grid: Float64Array,
): WeightedPoint[] {
  const fundamental = voice.fundamentalHz * Math.pow(2, octaveShift);
  if (!(fundamental > 0)) return [];
  const partialCount = Math.max(1, Math.min(16, voice.partials ?? 8));
  const level = Math.max(0, voice.level ?? 1);
  const peaks: SpectralPeak[] = [];
  for (let h = 1; h <= partialCount; h++) {
    const frequency = fundamental * h;
    if (frequency > 20000) break;
    peaks.push({ frequency, levelDb: 20 * Math.log10((level / h) + 1e-12) });
  }
  return excitationDistribution(excitationPattern(peaks, grid), grid);
}

function pairScore(distributions: WeightedPoint[][], secondWeight: number): number {
  const distances: number[] = [];
  for (let i = 0; i < distributions.length; i++) {
    for (let j = i + 1; j < distributions.length; j++) {
      distances.push(wasserstein1(distributions[i], distributions[j]));
    }
  }
  if (distances.length === 0) return 0;
  distances.sort((x, y) => x - y);
  return distances[0] + secondWeight * (distances[1] ?? 0);
}

/**
 * Search octave transpositions that maximise the smallest pairwise
 * Wasserstein distance between voices. Exhaustive over (2r+1)^voices with
 * memoised distributions; anchors never move.
 */
export function optimizeVoicing(
  voices: VoiceSpectrum[],
  options: VoicingOptions = {},
): VoicingResult {
  const grid = options.grid ?? buildErbGrid();
  const range = Math.max(0, Math.min(3, Math.round(options.octaveRange ?? 2)));
  const secondWeight = Math.max(0, Math.min(1, options.secondPairWeight ?? 0.35));
  const movable = voices.filter((voice) => !voice.anchor);
  const shifts = Array.from({ length: 2 * range + 1 }, (_, index) => index - range);
  const cache = new Map<string, WeightedPoint[]>();
  const distributionFor = (voice: VoiceSpectrum, shift: number): WeightedPoint[] => {
    const key = `${voice.id}|${shift}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const next = voiceDistribution(voice, shift, grid);
    cache.set(key, next);
    return next;
  };

  const zero: Record<string, number> = {};
  for (const voice of voices) zero[voice.id] = 0;
  const before = pairScore(
    voices.map((voice) => distributionFor(voice, 0)),
    secondWeight,
  );

  let best = { score: before, shifts: zero };
  const assignment: Record<string, number> = {};
  const search = (index: number): void => {
    if (index >= movable.length) {
      const distributions = voices.map((voice) => distributionFor(voice, assignment[voice.id] ?? 0));
      const score = pairScore(distributions, secondWeight);
      if (score > best.score + 1e-12) {
        best = { score, shifts: { ...zero, ...assignment } };
      }
      return;
    }
    const voice = movable[index];
    for (const shift of shifts) {
      assignment[voice.id] = shift;
      search(index + 1);
    }
  };
  search(0);

  const improvedVoices = Object.entries(best.shifts)
    .filter(([, shift]) => shift !== 0)
    .map(([id]) => id);
  return { shifts: best.shifts, before, after: best.score, improvedVoices };
}

/** Pairwise W1 matrix between voices at their current octaves. */
export function pairwiseTransport(voices: VoiceSpectrum[]): Array<{ a: string; b: string; distance: number }> {
  const grid = buildErbGrid();
  const distributions = voices.map((voice) => ({
    id: voice.id,
    points: voiceDistribution(voice, 0, grid),
  }));
  const pairs: Array<{ a: string; b: string; distance: number }> = [];
  for (let i = 0; i < distributions.length; i++) {
    for (let j = i + 1; j < distributions.length; j++) {
      pairs.push({
        a: distributions[i].id,
        b: distributions[j].id,
        distance: wasserstein1(distributions[i].points, distributions[j].points),
      });
    }
  }
  return pairs.sort((x, y) => x.distance - y.distance);
}
