/**
 * Euclidean and polyrhythmic tala lattice.
 *
 * Bjorklund's recursive grouping algorithm generates maximally even rhythms;
 * Indian tala cycles add sam / tali / khali accent vectors on top.
 */

export interface Tala {
  id: string;
  name: string;
  tradition: 'hindustani' | 'carnatic';
  matras: number;
  vibhagas: number[];
  /** 0-based matras with a tali (clap). */
  tali: number[];
  /** 0-based matras with a khali (wave). */
  khali: number[];
  sam: number;
  bols: string[];
}

function tala(
  id: string,
  name: string,
  matras: number,
  vibhagas: number[],
  tali: number[],
  khali: number[],
  bols: string[],
): Tala {
  return { id, name, tradition: 'hindustani', matras, vibhagas, tali, khali, sam: 0, bols };
}

export const TALAS: Tala[] = [
  tala('teental', 'Teental', 16, [4, 4, 4, 4], [0, 4, 12], [8], [
    'dha', 'dhin', 'dhin', 'dha', 'dha', 'dhin', 'dhin', 'dha',
    'dha', 'tin', 'tin', 'ta', 'ta', 'dhin', 'dhin', 'dha',
  ]),
  tala('jhoomra', 'Jhoomra', 14, [3, 4, 3, 4], [0, 3, 10], [7], [
    'dha', 'dhi', 'na', 'dhi', 'na', 'ti', 'na', 'dhi', 'na', 'ti', 'na', 'dhi', 'na', 'ti',
  ]),
  tala('rupak', 'Rupak', 7, [3, 2, 2], [3, 5], [0], [
    'tin', 'tin', 'na', 'dhin', 'na', 'dhin', 'na',
  ]),
  tala('jhaptal', 'Jhaptal', 10, [2, 3, 2, 3], [0, 2, 7], [5], [
    'dhi', 'na', 'dhi', 'dhi', 'na', 'ti', 'na', 'dhi', 'dhi', 'na',
  ]),
  tala('dadra', 'Dadra', 6, [3, 3], [0], [3], [
    'dha', 'dhin', 'na', 'dha', 'tin', 'na',
  ]),
];

export function getTala(id: string): Tala {
  return TALAS.find((item) => item.id === id) ?? TALAS[0];
}

/**
 * Bjorklund's Euclidean rhythm E(k, n): distribute k onsets over n steps as
 * evenly as possible by repeatedly pairing groups. Returns 0/1 steps starting
 * on an onset, so E(3, 8) = [1,0,0,1,0,0,1,0].
 */
export function bjorklund(pulses: number, steps: number): number[] {
  const n = Math.max(0, Math.round(steps));
  if (n === 0) return [];
  const p = Math.max(0, Math.min(n, Math.round(pulses)));
  if (p === 0) return new Array<number>(n).fill(0);
  if (p === n) return new Array<number>(n).fill(1);

  let a = p;
  let b = n - p;
  let groups: number[][] = [];
  for (let i = 0; i < a; i++) groups.push([1]);
  for (let i = 0; i < b; i++) groups.push([0]);

  while (b > 1) {
    const pairs = Math.min(a, b);
    const merged: number[][] = [];
    for (let i = 0; i < pairs; i++) merged.push([...groups[i], ...groups[a + i]]);
    const longer = Math.max(a, b);
    const startIsLonger = a >= b;
    for (let i = pairs; i < longer; i++) {
      merged.push(startIsLonger ? groups[i] : groups[a + i]);
    }
    groups = merged;
    const nextA = pairs;
    const nextB = longer - pairs;
    a = nextA;
    b = nextB;
  }
  return groups.flat();
}

/** Euclidean rhythm with an explicit rotation, useful for tala offsets. */
export function rotatePattern(pattern: number[], rotation: number): number[] {
  if (pattern.length === 0) return [];
  const shift = ((Math.round(rotation) % pattern.length) + pattern.length) % pattern.length;
  return pattern.map((_, index) => pattern[(index + shift) % pattern.length]);
}

/** Accent vector for one tala cycle: sam > tali > khali > ordinary matra. */
export function talaAccents(tala: Tala): number[] {
  const accents = new Array<number>(tala.matras).fill(0.22);
  for (const matra of tala.khali) accents[matra % tala.matras] = 0.45;
  for (const matra of tala.tali) accents[matra % tala.matras] = 0.72;
  accents[tala.sam % tala.matras] = 1;
  return accents;
}

/** Cumulative starting matra of each vibhaga. */
export function vibhagaStarts(tala: Tala): number[] {
  const starts: number[] = [];
  let cursor = 0;
  for (const size of tala.vibhagas) {
    starts.push(cursor);
    cursor += size;
  }
  return starts;
}

export function talaPattern(tala: Tala, cycles = 1): number[] {
  const accents = talaAccents(tala);
  const result: number[] = [];
  for (let i = 0; i < Math.max(1, Math.round(cycles)); i++) result.push(...accents);
  return result;
}

/** Superimpose a Euclidean gate on tala accents. */
export function talaWithEuclidean(
  tala: Tala,
  pulses: number,
  rotation = 0,
): { steps: number; euclid: number[]; combined: number[]; accents: number[] } {
  const accents = talaAccents(tala);
  const euclid = rotatePattern(bjorklund(pulses, tala.matras), rotation);
  const combined = accents.map((accent, index) => (euclid[index] ? accent : 0));
  return { steps: tala.matras, euclid, combined, accents };
}

export interface Polyrhythm {
  grid: number;
  onsetsA: number[];
  onsetsB: number[];
  combined: number[];
}

function gcd(a: number, b: number): number {
  return b === 0 ? Math.abs(a) : gcd(b, a % b);
}

/** Least-common-multiple grid for two metres (e.g. 3:4 or 4:5). */
export function polyrhythm(a: number, b: number): Polyrhythm {
  const x = Math.max(1, Math.round(a));
  const y = Math.max(1, Math.round(b));
  const grid = (x * y) / gcd(x, y);
  const onsetsA: number[] = [];
  const onsetsB: number[] = [];
  for (let i = 0; i < x; i++) onsetsA.push(Math.round((i * grid) / x));
  for (let i = 0; i < y; i++) onsetsB.push(Math.round((i * grid) / y));
  const combined = new Array<number>(grid).fill(0);
  for (const onset of onsetsA) combined[onset] = 1;
  for (const onset of onsetsB) combined[onset] = combined[onset] === 1 ? 3 : 2;
  return { grid, onsetsA, onsetsB, combined };
}

/** Gaps between consecutive onsets (cyclic), used to prove evenness. */
export function onsetGaps(pattern: number[]): number[] {
  const onsets = pattern.flatMap((value, index) => (value ? [index] : []));
  if (onsets.length === 0) return [];
  return onsets.map((onset, index) => {
    const next = onsets[(index + 1) % onsets.length] + (index === onsets.length - 1 ? pattern.length : 0);
    return next - onset;
  });
}

/** A pattern is maximally even when cyclic gaps differ by at most one step. */
export function isMaximallyEven(pattern: number[]): boolean {
  const gaps = onsetGaps(pattern);
  if (gaps.length <= 1) return true;
  return Math.max(...gaps) - Math.min(...gaps) <= 1;
}
