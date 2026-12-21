import { describe, expect, it } from 'vitest';
import {
  bpmWeight,
  buildHarmonicRadioGraph,
  camelotCode,
  camelotWeight,
  harmonicNeighbours,
  harmonicRadioQueue,
  parseCamelot,
  transitionWeight,
} from '../lib/audio/spectralRadio';
import { buildCsr, localPush, rowSum } from '../lib/spectralRadio';

const ENTRIES = [
  { id: 'a', label: 'Yaman Dawn', camelot: '8B', bpm: 66, energy: 0.5 },
  { id: 'b', label: 'Bhairav Lantern', camelot: '8A', bpm: 72, energy: 0.5 },
  { id: 'c', label: 'Malkauns Tunnel', camelot: '7A', bpm: 84, energy: 0.7 },
  { id: 'd', label: 'Dorian Drift', camelot: '9A', bpm: 96, energy: 0.6 },
  { id: 'e', label: 'Mixolydian Wire', camelot: '9B', bpm: 108, energy: 0.8 },
  { id: 'f', label: 'Lydian Glass', camelot: '10B', bpm: 112, energy: 0.6 },
  { id: 'g', label: 'Phrygian Kiln', camelot: '6A', bpm: 120, energy: 0.9 },
  { id: 'h', label: 'Hirajoshi Bloom', camelot: '5A', bpm: 88, energy: 0.6 },
];

describe('Camelot wheel', () => {
  it('maps pitch classes to the standard wheel', () => {
    expect(camelotCode(0, 'major')).toBe('8B');
    expect(camelotCode(9, 'minor')).toBe('8A');
    expect(camelotCode(2, 'major')).toBe('10B');
    expect(camelotCode(11, 'major')).toBe('1B');
    expect(parseCamelot('12A')).toEqual({ wheel: 11, mode: 'minor' });
    expect(parseCamelot('nope')).toBeNull();
  });

  it('scores harmonic and tempo compatibility', () => {
    expect(camelotWeight('8A', '8A')).toBe(1);
    expect(camelotWeight('8A', '8B')).toBeGreaterThan(0.7);
    expect(camelotWeight('8A', '9A')).toBeGreaterThan(camelotWeight('8A', '2A'));
    expect(bpmWeight(120, 120)).toBe(1);
    expect(bpmWeight(120, 60)).toBeGreaterThan(0.8);
    expect(bpmWeight(120, 97)).toBeLessThan(bpmWeight(120, 118));
    const transition = transitionWeight({ camelot: '8A', bpm: 120 }, { camelot: '9A', bpm: 122 });
    expect(transition.combined).toBeGreaterThan(0.6);
  });
});

describe('harmonic radio over CSR local push', () => {
  const radio = buildHarmonicRadioGraph(ENTRIES);

  it('stores the graph in CSR typed arrays', () => {
    expect(radio.graph.values).toBeInstanceOf(Float32Array);
    expect(radio.graph.colIndices).toBeInstanceOf(Int32Array);
    expect(radio.graph.rowPtr).toBeInstanceOf(Int32Array);
    for (let row = 0; row < radio.graph.rows; row++) expect(rowSum(radio.graph, row)).toBeGreaterThan(0);
  });

  it('returns a personalised queue excluding the anchor', () => {
    const pivot = harmonicRadioQueue(radio, 'a', 5);
    expect(pivot.queue.length).toBe(5);
    expect(pivot.queue.some((entry) => entry.node.id === 'a')).toBe(false);
    for (let i = 1; i < pivot.queue.length; i++) {
      expect(pivot.queue[i - 1].score).toBeGreaterThanOrEqual(pivot.queue[i].score);
    }
    expect(pivot.iterations).toBeGreaterThan(0);
    expect(pivot.residualMass).toBeGreaterThanOrEqual(0);
  });

  it('pivots in under 2 ms', () => {
    const started = performance.now();
    for (let i = 0; i < 20; i++) harmonicRadioQueue(radio, ENTRIES[i % ENTRIES.length].id, 6);
    const perPivot = (performance.now() - started) / 20;
    expect(perPivot).toBeLessThan(2);
  });

  it('lists harmonic neighbours strongest first', () => {
    const neighbours = harmonicNeighbours(radio, 'a');
    expect(neighbours.length).toBeGreaterThan(0);
    for (let i = 1; i < neighbours.length; i++) {
      expect(neighbours[i - 1].weight).toBeGreaterThanOrEqual(neighbours[i].weight);
    }
  });

  it('returns empty for an unknown anchor', () => {
    expect(harmonicRadioQueue(radio, 'missing').queue).toEqual([]);
  });
});

describe('local push PPR core', () => {
  it('keeps personalised mass bounded and residual below epsilon', () => {
    const graph = buildCsr(3, [
      [0, 1, 1],
      [1, 2, 1],
      [2, 0, 1],
    ]);
    const { p, r } = localPush(graph, 0, { alpha: 0.15, epsilon: 1e-5 });
    const mass = p.reduce((sum, value) => sum + value, 0);
    expect(mass).toBeGreaterThan(0);
    expect(mass).toBeLessThanOrEqual(1.0001);
    for (const residual of r) expect(Math.abs(residual)).toBeLessThan(1e-4);
    expect(p[0]).toBeGreaterThan(0);
  });
});
