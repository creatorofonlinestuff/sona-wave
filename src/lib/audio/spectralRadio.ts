/**
 * Harmonic radio built on the Andersen-Chung-Lang local-push personalised
 * PageRank implementation in `src/lib/spectralRadio.ts` (alpha 0.15,
 * epsilon 1e-4). This module adds Camelot-wheel key compatibility and BPM
 * transition weighting, all over compressed sparse row typed arrays, and
 * exposes a Vibe Pivot that is fast enough for an interactive drawer.
 */

import {
  CsrMatrix,
  RadioNode,
  buildCsr,
  localPush,
  rowNeighbors,
  topNodes,
} from '../spectralRadio';

export * from '../spectralRadio';

export type MusicalMode = 'major' | 'minor';

const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

/** Camelot code (1A-12A minor, 1B-12B major) for a pitch class. */
export function camelotCode(pitchClass: number, mode: MusicalMode): string {
  const pc = ((Math.round(pitchClass) % 12) + 12) % 12;
  const wheel = mode === 'major' ? CAMELOT_MAJOR[pc] : CAMELOT_MINOR[pc];
  return `${wheel}${mode === 'major' ? 'B' : 'A'}`;
}

export function parseCamelot(code: string): { wheel: number; mode: MusicalMode } | null {
  const match = /^(\d{1,2})([AB])$/i.exec(code.trim());
  if (!match) return null;
  const wheel = ((Number(match[1]) - 1) % 12 + 12) % 12;
  return { wheel, mode: match[2].toUpperCase() === 'B' ? 'major' : 'minor' };
}

function wheelDistance(a: number, b: number): number {
  const delta = Math.abs(a - b) % 12;
  return Math.min(delta, 12 - delta);
}

/** Key-compatibility weight in [0, 1]. */
export function camelotWeight(from: string, to: string): number {
  const a = parseCamelot(from);
  const b = parseCamelot(to);
  if (!a || !b) return 0.1;
  if (a.wheel === b.wheel && a.mode === b.mode) return 1;
  const distance = wheelDistance(a.wheel, b.wheel);
  if (a.mode === b.mode) {
    if (distance === 1) return 0.82;
    if (distance === 2) return 0.42;
    return 0.12;
  }
  if (a.wheel === b.wheel) return 0.76; // relative major/minor
  if (distance === 1) return 0.5;
  return 0.1;
}

/** Tempo-compatibility weight: identical, double/half and near tempos win. */
export function bpmWeight(from: number, to: number): number {
  if (!(from > 0) || !(to > 0)) return 0.2;
  const ratio = Math.max(from, to) / Math.min(from, to);
  const octave = Math.abs(Math.log2(ratio));
  const folded = Math.min(octave, Math.abs(octave - 1));
  return Math.max(0.1, 1 / (1 + folded * 3));
}

export interface HarmonicTransition {
  camelot: number;
  bpm: number;
  combined: number;
}

/** Blend of key and tempo compatibility (key weighted slightly higher). */
export function transitionWeight(
  from: { camelot: string; bpm: number },
  to: { camelot: string; bpm: number },
): HarmonicTransition {
  const camelot = camelotWeight(from.camelot, to.camelot);
  const bpm = bpmWeight(from.bpm, to.bpm);
  return { camelot, bpm, combined: 0.65 * camelot + 0.35 * bpm };
}

export interface HarmonicNode extends RadioNode {
  camelot: string;
  bpm: number;
  energy?: number;
}

export interface HarmonicRadioGraph {
  nodes: HarmonicNode[];
  graph: CsrMatrix;
  index: Map<string, number>;
}

/**
 * Dense harmonic graph stored as CSR. Edge weight is the transition weight,
 * boosted by the target's energy so the queue does not collapse to ballads.
 */
export function buildHarmonicRadioGraph(
  entries: Array<{ id: string; label: string; camelot: string; bpm: number; energy?: number; meta?: string }>,
): HarmonicRadioGraph {
  const nodes: HarmonicNode[] = entries.map((entry) => ({
    id: entry.id,
    label: entry.label,
    scaleId: entry.id,
    kind: 'vibe',
    meta: entry.meta ?? `${entry.camelot} · ${Math.round(entry.bpm)} BPM`,
    camelot: entry.camelot,
    bpm: entry.bpm,
    energy: entry.energy ?? 0.6,
  }));
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const edges: Array<[number, number, number]> = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const transition = transitionWeight(nodes[i], nodes[j]);
      const weight = transition.combined * (0.5 + (nodes[j].energy ?? 0.6));
      if (weight > 0.12) edges.push([i, j, weight]);
    }
  }
  return { nodes, graph: buildCsr(nodes.length, edges), index };
}

export interface HarmonicQueueEntry {
  node: HarmonicNode;
  score: number;
  transition: HarmonicTransition;
}

export interface VibePivotResult {
  queue: HarmonicQueueEntry[];
  elapsedMs: number;
  iterations: number;
  residualMass: number;
}

/**
 * Personalised PageRank around an anchor, re-ranked by Camelot/BPM
 * compatibility. The PPR solve is the dominant cost and is O(iterations *
 * touched edges); a 24-node graph pivots in well under 2 ms.
 */
export function harmonicRadioQueue(
  radio: HarmonicRadioGraph,
  anchorId: string,
  count = 6,
  options: { alpha?: number; epsilon?: number; maxIterations?: number } = {},
): VibePivotResult {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const anchor = radio.index.get(anchorId);
  if (anchor === undefined) return { queue: [], elapsedMs: 0, iterations: 0, residualMass: 0 };
  const { p, r, iterations } = localPush(radio.graph, anchor, {
    alpha: options.alpha ?? 0.15,
    epsilon: options.epsilon ?? 1e-4,
    maxIterations: options.maxIterations ?? 400,
  });
  p[anchor] = 0;
  const anchorNode = radio.nodes[anchor];
  const ranked: HarmonicQueueEntry[] = [];
  for (const entry of topNodes(p, Math.min(radio.nodes.length - 1, count * 3))) {
    const node = radio.nodes[entry.node];
    const transition = transitionWeight(anchorNode, node);
    const score = entry.score * (0.35 + 0.65 * transition.combined);
    ranked.push({ node, score, transition });
  }
  ranked.sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
  let residualMass = 0;
  for (let i = 0; i < r.length; i++) residualMass += Math.abs(r[i]);
  const elapsedMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;
  return { queue: ranked.slice(0, count), elapsedMs, iterations, residualMass };
}

/** Outgoing harmonic neighbours of a node, strongest first. */
export function harmonicNeighbours(radio: HarmonicRadioGraph, id: string): Array<{ node: HarmonicNode; weight: number }> {
  const index = radio.index.get(id);
  if (index === undefined) return [];
  return rowNeighbors(radio.graph, index)
    .map((neighbour) => ({ node: radio.nodes[neighbour.node], weight: neighbour.weight }))
    .sort((a, b) => b.weight - a.weight);
}

/** Compact one-line description used by the radio drawer. */
export function describeTransition(entry: HarmonicQueueEntry): string {
  const { camelot, bpm } = entry.transition;
  return `key ${Math.round(camelot * 100)}% · tempo ${Math.round(bpm * 100)}%`;
}
