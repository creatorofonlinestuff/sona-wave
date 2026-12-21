export interface CsrMatrix {
  rows: number;
  values: Float32Array;
  colIndices: Int32Array;
  rowPtr: Int32Array;
}

export function buildCsr(rows: number, edges: Array<[number, number, number]>): CsrMatrix {
  const rowPtr = new Int32Array(rows + 1);
  for (const [row] of edges) rowPtr[row + 1] += 1;
  for (let row = 1; row <= rows; row++) rowPtr[row] += rowPtr[row - 1];
  const cursor = rowPtr.slice(0, rows);
  const values = new Float32Array(edges.length);
  const colIndices = new Int32Array(edges.length);
  for (const [row, col, weight] of edges) {
    const at = cursor[row]++;
    colIndices[at] = col;
    values[at] = weight;
  }
  return { rows, values, colIndices, rowPtr };
}

export function rowSum(graph: CsrMatrix, row: number): number {
  let sum = 0;
  for (let at = graph.rowPtr[row]; at < graph.rowPtr[row + 1]; at++) sum += graph.values[at];
  return sum;
}

export function rowNeighbors(graph: CsrMatrix, row: number): Array<{ node: number; weight: number }> {
  const out: Array<{ node: number; weight: number }> = [];
  for (let at = graph.rowPtr[row]; at < graph.rowPtr[row + 1]; at++) {
    out.push({ node: graph.colIndices[at], weight: graph.values[at] });
  }
  return out;
}

export interface PushOptions {
  alpha?: number;
  epsilon?: number;
  maxIterations?: number;
}

export interface PushResult {
  p: Float32Array;
  r: Float32Array;
  iterations: number;
}

export function localPush(
  graph: CsrMatrix,
  seeds: number | Array<{ node: number; weight: number }>,
  options: PushOptions = {},
): PushResult {
  const alpha = options.alpha ?? 0.15;
  const epsilon = options.epsilon ?? 1e-4;
  const maxIterations = options.maxIterations ?? 2000;
  const p = new Float32Array(graph.rows);
  const r = new Float32Array(graph.rows);
  const seedList = typeof seeds === 'number' ? [{ node: seeds, weight: 1 }] : seeds;
  const mass = seedList.reduce((sum, seed) => sum + Math.abs(seed.weight), 0) || 1;
  for (const seed of seedList) r[seed.node] += seed.weight / mass;

  let iterations = 0;
  while (iterations < maxIterations) {
    let best = -1;
    let bestRatio = 0;
    for (let node = 0; node < graph.rows; node++) {
      const degree = rowSum(graph, node) || 1e-9;
      const ratio = Math.abs(r[node]) / degree;
      if (ratio > epsilon && ratio > bestRatio) {
        bestRatio = ratio;
        best = node;
      }
    }
    if (best < 0) break;
    const residual = r[best];
    p[best] += (1 - alpha) * residual;
    r[best] = 0;
    const degree = rowSum(graph, best) || 1;
    for (let at = graph.rowPtr[best]; at < graph.rowPtr[best + 1]; at++) {
      r[graph.colIndices[at]] += alpha * residual * (graph.values[at] / degree);
    }
    iterations += 1;
  }
  return { p, r, iterations };
}

export function topNodes(scores: Float32Array, count: number): Array<{ node: number; score: number }> {
  const entries: Array<{ node: number; score: number }> = [];
  for (let node = 0; node < scores.length; node++) {
    if (scores[node] > 0) entries.push({ node, score: scores[node] });
  }
  entries.sort((a, b) => b.score - a.score || a.node - b.node);
  return entries.slice(0, count);
}

export interface RadioNode {
  id: string;
  label: string;
  scaleId: string;
  kind: 'scale' | 'vibe';
  meta?: string;
}

export interface RadioGraph {
  nodes: RadioNode[];
  graph: CsrMatrix;
}

function pitchClassSet(intervals: number[]): Set<number> {
  return new Set(intervals.map((interval) => ((interval % 12) + 12) % 12));
}

function jaccard(a: Set<number>, b: Set<number>): number {
  let intersection = 0;
  for (const value of a) if (b.has(value)) intersection += 1;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function buildRadioGraph(
  scales: Array<{ id: string; name: string; intervals: number[]; tradition?: string }>,
  vibes: Array<{ id: string; label: string; vibe: string; scaleId: string; bpm: number }>,
): RadioGraph {
  const nodes: RadioNode[] = [
    ...scales.map((scale) => ({
      id: `scale:${scale.id}`,
      label: scale.name,
      scaleId: scale.id,
      kind: 'scale' as const,
      meta: `${scale.intervals.length}-tone · ${scale.tradition ?? 'world'}`,
    })),
    ...vibes.map((vibe) => ({
      id: `vibe:${vibe.id}`,
      label: vibe.label,
      scaleId: vibe.scaleId,
      kind: 'vibe' as const,
      meta: `${vibe.bpm} BPM`,
    })),
  ];
  const indexOf = new Map(nodes.map((node, index) => [node.id, index]));
  const edges: Array<[number, number, number]> = [];
  const scaleSets = new Map(scales.map((scale) => [scale.id, pitchClassSet(scale.intervals)]));

  const link = (a: number, b: number, weight: number) => {
    if (a === b || weight <= 0) return;
    edges.push([a, b, weight], [b, a, weight]);
  };

  for (let i = 0; i < scales.length; i++) {
    for (let j = i + 1; j < scales.length; j++) {
      const a = scales[i];
      const b = scales[j];
      const similarity = jaccard(scaleSets.get(a.id)!, scaleSets.get(b.id)!);
      if (similarity < 0.4) continue;
      const traditionBonus = a.tradition === b.tradition ? 0.8 : 0;
      link(indexOf.get(`scale:${a.id}`)!, indexOf.get(`scale:${b.id}`)!, similarity * 2 + traditionBonus);
    }
  }

  for (let i = 0; i < vibes.length; i++) {
    const scaleIndex = indexOf.get(`scale:${vibes[i].scaleId}`);
    if (scaleIndex !== undefined) link(indexOf.get(`vibe:${vibes[i].id}`)!, scaleIndex, 1.4);
    for (let j = i + 1; j < vibes.length; j++) {
      const sameScale = vibes[i].scaleId === vibes[j].scaleId;
      const bpmCloseness = 1 - Math.min(1, Math.abs(vibes[i].bpm - vibes[j].bpm) / 70);
      const weight = (sameScale ? 1.2 : 0.2) + bpmCloseness;
      if (weight > 0.5) link(indexOf.get(`vibe:${vibes[i].id}`)!, indexOf.get(`vibe:${vibes[j].id}`)!, weight);
    }
  }

  return { nodes, graph: buildCsr(nodes.length, edges) };
}

export function radioQueue(
  radio: RadioGraph,
  anchorId: string,
  count = 5,
): Array<{ node: RadioNode; score: number }> {
  const anchor = radio.nodes.findIndex((node) => node.id === anchorId);
  if (anchor < 0) return [];
  const { p } = localPush(radio.graph, anchor, { alpha: 0.15, epsilon: 1e-4 });
  p[anchor] = 0;
  return topNodes(p, count).map((entry) => ({ node: radio.nodes[entry.node], score: entry.score }));
}
