/**
 * Spectral de-masking and voice-leading optimisation.
 *
 * Both routines are pure and deterministic:
 * - register shifts minimise pairwise critical-band overlap across stems,
 * - neo-Riemannian distance scores how smoothly one chord moves to the next,
 *   preserving harmonic tension while minimising semitone motion.
 */

import type { StemBandProfile } from '../physics/psychoacousticMastering';
import type { VoicedChord } from '../studio/polyphonicArrangementEngine';

export interface SpaceCarvePlan {
  /** Per-stem linear gain trim in [0.55, 1]. */
  perStemGainScale: Record<string, number>;
  /** Per-stem register shift in semitones, bounded to [-3, 3]. */
  registerShifts: Record<string, number>;
  beforeOverlap: number;
  afterOverlap: number;
  summary: string;
}

export interface VoiceLeadingChoice {
  best: VoicedChord;
  distance: number;
  tensionRetained: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function shiftedBands(bands: readonly number[], shift: number): number[] {
  const output = new Array<number>(bands.length).fill(-80);
  for (let index = 0; index < bands.length; index++) {
    const target = index + shift;
    if (target >= 0 && target < bands.length) output[target] = bands[index];
  }
  return output;
}

function pairwiseOverlap(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index++) {
    const left = Math.max(0, a[index] + 60);
    const right = Math.max(0, b[index] + 60);
    sum += left * right;
  }
  return sum;
}

function totalOverlap(stems: readonly StemBandProfile[]): number {
  let sum = 0;
  for (let i = 0; i < stems.length; i++) {
    for (let j = i + 1; j < stems.length; j++) {
      sum += pairwiseOverlap(stems[i].bandDb, stems[j].bandDb);
    }
  }
  return sum;
}

/**
 * Greedy register placement: repeatedly shift the stem with the largest
 * share of overlap by the best of -3..3 semitones until no shift helps.
 */
export function solveSpectralRegisterShifts(
  stems: readonly StemBandProfile[],
  maxPasses = 4,
): { shifts: Record<string, number>; beforeOverlap: number; afterOverlap: number } {
  const shifts: Record<string, number> = {};
  for (const stem of stems) shifts[stem.stemId] = 0;
  if (stems.length < 2) {
    return { shifts, beforeOverlap: 0, afterOverlap: 0 };
  }

  let working = stems.map((stem) => ({ ...stem, bandDb: [...stem.bandDb] }));
  const beforeOverlap = totalOverlap(working);
  let current = beforeOverlap;

  for (let pass = 0; pass < maxPasses; pass++) {
    let bestGain = 0;
    let bestStem: number | null = null;
    let bestShift = 0;

    for (let index = 0; index < working.length; index++) {
      for (let shift = -3; shift <= 3; shift++) {
        if (shift === 0) continue;
        const candidate = working.map((stem, stemIndex) =>
          stemIndex === index
            ? { ...stem, bandDb: shiftedBands(stem.bandDb, shift) }
            : stem,
        );
        const gain = current - totalOverlap(candidate);
        if (gain > bestGain) {
          bestGain = gain;
          bestStem = index;
          bestShift = shift;
        }
      }
    }

    if (bestStem === null || bestGain <= 0) break;
    const stem = working[bestStem];
    working = working.map((entry, index) =>
      index === bestStem ? { ...entry, bandDb: shiftedBands(entry.bandDb, bestShift) } : entry,
    );
    shifts[stem.stemId] = clamp((shifts[stem.stemId] ?? 0) + bestShift, -3, 3);
    current -= bestGain;
  }

  return { shifts, beforeOverlap, afterOverlap: current };
}

/**
 * Minimum total semitone motion between two voiced chords. Sorted matching is
 * optimal for absolute distance on a line; a per-voice-mismatch penalty keeps
 * chords of different sizes comparable.
 */
export function neoRiemannianDistance(
  from: readonly number[],
  to: readonly number[],
): number {
  if (from.length === 0 || to.length === 0) return 0;
  const a = [...from].sort((x, y) => x - y);
  const b = [...to].sort((x, y) => x - y);
  const shared = Math.min(a.length, b.length);
  let distance = 0;
  for (let index = 0; index < shared; index++) distance += Math.abs(a[index] - b[index]);
  distance += Math.abs(a.length - b.length) * 3;
  return distance;
}

const INTERVAL_TENSION: Record<number, number> = {
  0: 0,
  1: 1,
  2: 0.85,
  3: 0.45,
  4: 0.35,
  5: 0.18,
  6: 0.95,
  7: 0.12,
  8: 0.4,
  9: 0.6,
  10: 0.9,
  11: 0.85,
};

/** Rough harmonic tension in [0, 1] from pairwise interval classes. */
export function harmonicTension(notes: readonly number[]): number {
  if (notes.length < 2) return 0;
  let sum = 0;
  let pairs = 0;
  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      const interval = Math.abs(notes[j] - notes[i]) % 12;
      sum += INTERVAL_TENSION[interval] ?? 0.5;
      pairs++;
    }
  }
  return pairs > 0 ? sum / pairs : 0;
}

/** Pick the candidate that moves least without throwing away harmonic tension. */
export function optimizeVoiceLeading(
  previous: VoicedChord,
  candidates: readonly VoicedChord[],
): VoiceLeadingChoice | null {
  if (candidates.length === 0) return null;
  const previousTension = harmonicTension(previous.midiNotes);
  let best: VoiceLeadingChoice | null = null;
  let bestScore = Infinity;

  for (const candidate of candidates) {
    const distance = neoRiemannianDistance(previous.midiNotes, candidate.midiNotes);
    const tension = harmonicTension(candidate.midiNotes);
    const score = distance + Math.abs(tension - previousTension) * 6;
    if (score < bestScore) {
      bestScore = score;
      best = { best: candidate, distance, tensionRetained: tension };
    }
  }
  return best;
}

/**
 * Combined de-masking plan: register shifts from the overlap solver plus a
 * gentle gain trim on the stems that still crowd their neighbours.
 */
export function planSpaceCarving(stems: readonly StemBandProfile[]): SpaceCarvePlan {
  const { shifts, beforeOverlap, afterOverlap } = solveSpectralRegisterShifts(stems);
  const perStemGainScale: Record<string, number> = {};

  const working = stems.map((stem) => ({
    ...stem,
    bandDb: shiftedBands(stem.bandDb, shifts[stem.stemId] ?? 0),
  }));

  stems.forEach((stem, index) => {
    let overlapShare = 0;
    working.forEach((other, otherIndex) => {
      if (index === otherIndex) return;
      overlapShare += pairwiseOverlap(working[index].bandDb, other.bandDb);
    });
    const scale = clamp(1 - Math.min(0.4, overlapShare * 0.00002), 0.55, 1);
    perStemGainScale[stem.stemId] = Number(scale.toFixed(3));
  });

  const freed = beforeOverlap > 0 ? 1 - afterOverlap / beforeOverlap : 0;
  const summary =
    stems.length < 2
      ? 'Add another part to check how much space each voice needs.'
      : freed > 0.15
        ? 'Parts moved into their own registers, opening room around the lead.'
        : 'Parts already sit in separate registers - only a gentle trim is needed.';

  return {
    perStemGainScale,
    registerShifts: shifts,
    beforeOverlap,
    afterOverlap,
    summary,
  };
}
