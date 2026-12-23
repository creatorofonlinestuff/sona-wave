/**
 * Raga grammar and metric tension fields.
 *
 * Melody is an order-2 Markov chain over pitch classes, smoothed with a
 * Dirichlet prior and constrained by a raga's arohana/avarohana direction,
 * pakad motifs, vadi/samvadi stationary targets and varjya (forbidden) notes.
 * Backing off to order 1 keeps unseen two-note contexts musical.
 *
 * Rhythm uses a Lerdahl-Jackendoff style hierarchy: sam is the strongest
 * position, tali and khali vibhag starts sit below it, and inner matras are
 * weakest. The tension potential of a phrase sums tonal distance from the
 * anchor notes, syncopation (stress displaced across a stronger beat) and
 * squared melodic leap size.
 */

import { mulberry32 } from '../random';

export interface RagaGrammarSpec {
  id: string;
  name: string;
  arohana: number[];
  avarohana: number[];
  pakad: number[][];
  vadi: number;
  samvadi: number;
  varjya: number[];
  timeOfDay: string;
}

export const RAGA_GRAMMAR: Record<string, RagaGrammarSpec> = {
  yaman: {
    id: 'yaman',
    name: 'Yaman',
    arohana: [0, 2, 4, 6, 7, 9, 11],
    avarohana: [11, 9, 7, 6, 4, 2, 0],
    pakad: [[7, 6, 4, 2], [2, 4, 6, 7], [9, 7, 6, 4, 2, 0]],
    vadi: 4,
    samvadi: 7,
    varjya: [],
    timeOfDay: 'evening',
  },
  bhairavi: {
    id: 'bhairavi',
    name: 'Bhairavi',
    arohana: [0, 1, 3, 5, 7, 8, 10],
    avarohana: [10, 8, 7, 5, 3, 1, 0],
    pakad: [[0, 1, 3, 5], [8, 10, 7, 5, 3, 1, 0]],
    vadi: 8,
    samvadi: 3,
    varjya: [],
    timeOfDay: 'morning',
  },
  darbari: {
    id: 'darbari',
    name: 'Darbari Kanada',
    arohana: [0, 2, 3, 5, 7, 8, 10],
    avarohana: [10, 8, 7, 5, 3, 2, 0],
    pakad: [[7, 8, 7, 5, 3], [10, 7, 5, 3, 2]],
    vadi: 3,
    samvadi: 7,
    varjya: [4, 11],
    timeOfDay: 'late night',
  },
  kafi: {
    id: 'kafi',
    name: 'Kafi',
    arohana: [0, 2, 3, 5, 7, 9, 10],
    avarohana: [10, 9, 7, 5, 3, 2, 0],
    pakad: [[0, 2, 3, 2, 0], [5, 3, 2, 0]],
    vadi: 5,
    samvadi: 2,
    varjya: [],
    timeOfDay: 'night',
  },
  bhairav: {
    id: 'bhairav',
    name: 'Bhairav',
    arohana: [0, 1, 4, 5, 7, 8, 11],
    avarohana: [11, 8, 7, 5, 4, 1, 0],
    pakad: [[8, 7, 5, 4, 1, 0], [0, 1, 4, 5]],
    vadi: 4,
    samvadi: 8,
    varjya: [2, 3, 6, 9, 10],
    timeOfDay: 'dawn',
  },
  kirwani: {
    id: 'kirwani',
    name: 'Kirwani',
    arohana: [0, 2, 3, 5, 7, 8, 10],
    avarohana: [10, 8, 7, 5, 3, 2, 0],
    pakad: [[0, 2, 3, 5, 7], [8, 7, 5, 3, 2, 0]],
    vadi: 5,
    samvadi: 0,
    varjya: [9],
    timeOfDay: 'night',
  },
};

const SCALE_TO_RAGA: Record<string, string> = {
  yaman: 'yaman',
  bhairavi: 'bhairavi',
  kafi: 'kafi',
  bhairav: 'bhairav',
  kirwani: 'kirwani',
};

export function ragaGrammarFor(id: string): RagaGrammarSpec {
  return RAGA_GRAMMAR[id] ?? RAGA_GRAMMAR[SCALE_TO_RAGA[id] ?? ''] ?? RAGA_GRAMMAR.yaman;
}

function mod(value: number, size = 12): number {
  return ((Math.round(value) % size) + size) % size;
}

export function ragaPcs(spec: RagaGrammarSpec): number[] {
  const pcs = new Set<number>();
  for (const pc of [...spec.arohana, ...spec.avarohana]) {
    if (!spec.varjya.includes(pc)) pcs.add(mod(pc));
  }
  return [...pcs].sort((a, b) => a - b);
}

/** Stationary preference: vadi > samvadi > other raga notes. */
export function ragaStationary(spec: RagaGrammarSpec): Map<number, number> {
  const pcs = ragaPcs(spec);
  const weights = new Map<number, number>();
  let total = 0;
  for (const pc of pcs) {
    const weight = pc === spec.vadi ? 3 : pc === spec.samvadi ? 2 : 0.5;
    weights.set(pc, weight);
    total += weight;
  }
  for (const [pc, weight] of weights) weights.set(pc, weight / (total || 1));
  return weights;
}

export interface MarkovOptions {
  order?: 1 | 2;
  /** Dirichlet pseudo-count added to every allowed transition. */
  alpha?: number;
  /** Weight of the order-2 table against the order-1 backoff. */
  lambda?: number;
}

export interface MarkovField {
  spec: RagaGrammarSpec;
  order: 1 | 2;
  states: number[];
  lambda: number;
  stationary: Map<number, number>;
  secondOrder: Map<string, Map<number, number>>;
  firstOrder: Map<string, Map<number, number>>;
}

function contextKey(history: number[]): string {
  return history.map((pc) => mod(pc)).join('-');
}

function normaliseRow(row: Map<number, number>, states: number[]): Map<number, number> {
  let total = 0;
  for (const state of states) total += row.get(state) ?? 0;
  const normalised = new Map<number, number>();
  for (const state of states) normalised.set(state, total > 0 ? (row.get(state) ?? 0) / total : 0);
  return normalised;
}

/**
 * Build the smoothed transition field. Counts come from directional raga
 * movement, pakad motifs and the stationary anchor distribution; alpha is the
 * Dirichlet prior mass spread over the same stationary distribution.
 */
export function buildMarkovField(
  spec: RagaGrammarSpec = RAGA_GRAMMAR.yaman,
  options: MarkovOptions = {},
): MarkovField {
  const order = options.order ?? 2;
  const alpha = Math.max(0.01, Math.min(4, options.alpha ?? 0.5));
  const lambda = Math.max(0, Math.min(1, options.lambda ?? 0.35));
  const states = ragaPcs(spec);
  const stationary = ragaStationary(spec);

  const countFor = (history: number[], next: number): number => {
    if (spec.varjya.includes(mod(next)) || !states.includes(mod(next))) return 0;
    let count = 0.4 * (stationary.get(next) ?? 0) * states.length;
    const current = history[history.length - 1];
    if (current !== undefined) {
      const ascending = next > current;
      const descending = next < current;
      if (ascending && spec.arohana.includes(next) && spec.arohana.includes(current)) count += 1.2;
      if (descending && spec.avarohana.includes(next) && spec.avarohana.includes(current)) count += 1.2;
      const arohanaIndex = spec.arohana.indexOf(current);
      if (arohanaIndex >= 0 && spec.arohana[arohanaIndex + 1] === next) count += 1;
      const avarohanaIndex = spec.avarohana.indexOf(current);
      if (avarohanaIndex >= 0 && spec.avarohana[avarohanaIndex + 1] === next) count += 1;
      for (const motif of spec.pakad) {
        for (let i = 0; i + 1 < motif.length; i++) {
          if (motif[i] === current && motif[i + 1] === next) count += 2.4;
        }
      }
    }
    if (history.length >= 2) {
      const before = history[history.length - 2];
      for (const motif of spec.pakad) {
        for (let i = 0; i + 2 < motif.length; i++) {
          if (motif[i] === before && motif[i + 1] === current && motif[i + 2] === next) count += 3.2;
        }
      }
    }
    return count;
  };

  const rowFor = (history: number[]): Map<number, number> => {
    const row = new Map<number, number>();
    for (const next of states) {
      const counts = countFor(history, next);
      const prior = (stationary.get(next) ?? 0) * alpha;
      row.set(next, counts + prior);
    }
    return normaliseRow(row, states);
  };

  const secondOrder = new Map<string, Map<number, number>>();
  const firstOrder = new Map<string, Map<number, number>>();
  for (const a of states) {
    firstOrder.set(contextKey([a]), rowFor([a]));
    for (const b of states) secondOrder.set(contextKey([a, b]), rowFor([a, b]));
  }

  return { spec, order, states, lambda, stationary, secondOrder, firstOrder };
}

/** Backed-off transition probability P(next | history). */
export function fieldProbability(field: MarkovField, history: number[], next: number): number {
  const state = mod(next);
  const p1 = field.firstOrder.get(contextKey(history.slice(-1)))?.get(state) ?? 0;
  if (history.length < 2 || field.order === 1) return p1;
  const p2 = field.secondOrder.get(contextKey(history.slice(-2)))?.get(state);
  return p2 === undefined ? p1 : field.lambda * p2 + (1 - field.lambda) * p1;
}

/** Deterministic seeded sampling from the field. */
export function samplePhrase(
  field: MarkovField,
  options: { start?: number; length?: number; seed?: number } = {},
): number[] {
  const length = Math.max(1, Math.min(64, Math.round(options.length ?? 8)));
  const rng = mulberry32(Math.abs(Math.round(options.seed ?? 1)) + 1);
  const start = field.states.includes(mod(options.start ?? field.spec.vadi))
    ? mod(options.start ?? field.spec.vadi)
    : field.states[0];
  const phrase = [start];
  while (phrase.length < length) {
    const history = phrase.slice(-2);
    const weights = field.states.map((state) => Math.max(0, fieldProbability(field, history, state)));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (total <= 0) {
      phrase.push(phrase[0]);
      continue;
    }
    let ticket = rng() * total;
    let chosen = field.states[0];
    for (let i = 0; i < field.states.length; i++) {
      ticket -= weights[i];
      if (ticket <= 0) {
        chosen = field.states[i];
        break;
      }
    }
    phrase.push(chosen);
  }
  return phrase;
}

/** Fraction of a raga's pakad motifs that appear in the phrase, 0..1. */
export function pakadCoverage(phrase: number[], spec: RagaGrammarSpec): number {
  if (spec.pakad.length === 0) return 0;
  const normalized = phrase.map((pc) => mod(pc));
  let found = 0;
  for (const motif of spec.pakad) {
    outer: for (let i = 0; i + motif.length <= normalized.length; i++) {
      for (let j = 0; j < motif.length; j++) {
        if (normalized[i + j] !== motif[j]) continue outer;
      }
      found++;
      break;
    }
  }
  return found / spec.pakad.length;
}

// --- Metric hierarchy -----------------------------------------------------

export interface TalaMetric {
  id: string;
  name: string;
  matras: number;
  vibhags: number[];
  tali: number[];
  khali: number[];
  weights: number[];
}

interface TalaDefinition {
  id: string;
  name: string;
  vibhags: number[];
  tali: number[];
  khali: number[];
}

const TALA_DEFINITIONS: TalaDefinition[] = [
  { id: 'teentaal', name: 'Teentaal', vibhags: [4, 4, 4, 4], tali: [0, 4, 8], khali: [12] },
  { id: 'jhaptal', name: 'Jhaptal', vibhags: [2, 3, 2, 3], tali: [0, 2, 7], khali: [5] },
  { id: 'rupak', name: 'Rupak', vibhags: [3, 2, 2], tali: [3, 5], khali: [0] },
  { id: 'dadra', name: 'Dadra', vibhags: [3, 3], tali: [0], khali: [3] },
  { id: 'keherwa', name: 'Keherwa', vibhags: [4, 4], tali: [0], khali: [4] },
];

/**
 * Hierarchical weights: sam 4, tali 3, khali 2, other vibhag starts 1,
 * half-vibhag positions 0.9 and every remaining matra 0.5.
 */
function metricWeightsFor(definition: TalaDefinition): number[] {
  const matras = definition.vibhags.reduce((sum, size) => sum + size, 0);
  const weights = new Array<number>(matras).fill(0.5);
  weights[0] = 4;
  let boundary = 0;
  for (const size of definition.vibhags) {
    boundary += size;
    if (boundary < matras) weights[boundary] = Math.max(weights[boundary], 1);
  }
  for (const tali of definition.tali) if (tali < matras) weights[tali] = Math.max(weights[tali], 3);
  for (const khali of definition.khali) if (khali < matras) weights[khali] = Math.max(weights[khali], 2);
  boundary = 0;
  for (const size of definition.vibhags) {
    if (size >= 4) {
      const middle = boundary + Math.floor(size / 2);
      if (middle < matras && weights[middle] < 1) weights[middle] = 0.9;
    }
    boundary += size;
  }
  return weights;
}

export const TALA_METRICS: Record<string, TalaMetric> = Object.fromEntries(
  TALA_DEFINITIONS.map((definition) => [
    definition.id,
    {
      ...definition,
      matras: definition.vibhags.reduce((sum, size) => sum + size, 0),
      weights: metricWeightsFor(definition),
    },
  ]),
);

export function talaMetric(id: string): TalaMetric {
  return TALA_METRICS[id] ?? TALA_METRICS.teentaal;
}

export function metricWeight(tala: TalaMetric, matra: number): number {
  return tala.weights[mod(matra, tala.matras)] ?? 0.5;
}

/** Stress displaced across a stronger beat, scaled by how long it is held. */
export function syncopationPotential(
  step: number,
  length: number,
  tala: TalaMetric,
): number {
  const onset = metricWeight(tala, step);
  let strongestCrossed = onset;
  const span = Math.max(1, Math.round(length));
  for (let offset = 1; offset < span; offset++) {
    strongestCrossed = Math.max(strongestCrossed, metricWeight(tala, step + offset));
  }
  const displacement = Math.max(0, strongestCrossed - onset) / 4;
  const hold = Math.min(1, span / Math.max(1, tala.matras / 2));
  return Math.max(0, Math.min(1, displacement * hold));
}

/** Distance from the nearest anchor note (vadi/samvadi), 0..1.5. */
export function tonalAnchorDistance(pc: number, spec: RagaGrammarSpec): number {
  const note = mod(pc);
  const inScale = spec.arohana.includes(note) || spec.avarohana.includes(note);
  let best = 6;
  for (const anchor of [spec.vadi, spec.samvadi]) {
    const raw = Math.abs(note - anchor);
    best = Math.min(best, Math.min(raw, 12 - raw));
  }
  return Math.min(1.5, best / 6 + (inScale ? 0 : 0.5));
}

export interface GrammarNote {
  step: number;
  midi: number;
  length?: number;
  velocity?: number;
}

export interface TensionOptions {
  talaId?: string;
  ragaId?: string;
  rootMidi?: number;
  /** Per-step energy envelope from the song's arc ribbon. */
  energyRibbon?: number[];
  alpha?: number;
  beta?: number;
  gamma?: number;
}

export interface TensionFieldResult {
  total: number;
  mean: number;
  perStep: number[];
  anchorCoverage: number;
  scaleCoverage: number;
  tala: TalaMetric;
  raga: RagaGrammarSpec;
}

export function tensionField(
  notes: GrammarNote[],
  options: TensionOptions = {},
): TensionFieldResult {
  const tala = talaMetric(options.talaId ?? 'teentaal');
  const raga = ragaGrammarFor(options.ragaId ?? 'yaman');
  const root = Math.round(options.rootMidi ?? 60);
  const alpha = Math.max(0, options.alpha ?? 1);
  const beta = Math.max(0, options.beta ?? 0.8);
  const gamma = Math.max(0, options.gamma ?? 0.6);
  const perStep = new Array<number>(tala.matras).fill(0);
  let total = 0;
  let anchors = 0;
  let inScale = 0;
  let previousMidi: number | null = null;
  notes.forEach((note, index) => {
    const pc = mod(note.midi - root);
    const velocity = Math.max(0.05, Math.min(1, note.velocity ?? 0.8));
    const ribbon = options.energyRibbon?.[index] ?? 1;
    const tonal = tonalAnchorDistance(pc, raga);
    const sync = syncopationPotential(note.step, note.length ?? 1, tala);
    const leap = previousMidi === null ? 0 : Math.pow((note.midi - previousMidi) / 12, 2);
    const contribution = (alpha * tonal + beta * sync + gamma * leap) * velocity * ribbon;
    perStep[mod(note.step, tala.matras)] += contribution;
    total += contribution;
    if (pc === raga.vadi || pc === raga.samvadi) anchors++;
    if (ragaPcs(raga).includes(pc)) inScale++;
    previousMidi = note.midi;
  });
  const count = Math.max(1, notes.length);
  return {
    total,
    mean: total / count,
    perStep,
    anchorCoverage: anchors / count,
    scaleCoverage: inScale / count,
    tala,
    raga,
  };
}
