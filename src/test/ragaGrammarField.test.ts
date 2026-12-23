import { describe, expect, it } from 'vitest';
import {
  RAGA_GRAMMAR,
  TALA_METRICS,
  buildMarkovField,
  fieldProbability,
  metricWeight,
  pakadCoverage,
  ragaGrammarFor,
  ragaPcs,
  ragaStationary,
  samplePhrase,
  syncopationPotential,
  talaMetric,
  tensionField,
  tonalAnchorDistance,
} from '../lib/physics/ragaGrammarField';

describe('raga grammar and metric tension', () => {
  it('normalises every Markov row and honours varjya notes', () => {
    const field = buildMarkovField(RAGA_GRAMMAR.darbari);
    for (const state of field.states) {
      for (const next of field.states) {
        const row = field.secondOrder.get(`${state}-${next}`);
        expect(row).toBeTruthy();
        const sum = [...row!.values()].reduce((total, value) => total + value, 0);
        expect(sum).toBeCloseTo(1, 9);
      }
    }
    for (const forbidden of RAGA_GRAMMAR.darbari.varjya) {
      expect(fieldProbability(field, [0, 7], forbidden)).toBe(0);
    }
    expect(ragaPcs(RAGA_GRAMMAR.darbari)).not.toContain(4);
  });

  it('prefers ascending motion in arohana and rewards pakad motion', () => {
    const field = buildMarkovField(RAGA_GRAMMAR.yaman);
    const ascending = fieldProbability(field, [0, 2], 4);
    const descendingWrong = fieldProbability(field, [2, 0], 4);
    expect(ascending).toBeGreaterThan(descendingWrong);
    const pakadStep = fieldProbability(field, [7, 6], 4);
    const nonPakadStep = fieldProbability(field, [7, 6], 9);
    expect(pakadStep).toBeGreaterThan(nonPakadStep);
    const stationary = ragaStationary(RAGA_GRAMMAR.yaman);
    expect(stationary.get(RAGA_GRAMMAR.yaman.vadi)).toBeGreaterThan(
      stationary.get(2) ?? 0,
    );
  });

  it('samples deterministically inside the raga', () => {
    const field = buildMarkovField(RAGA_GRAMMAR.kafi, { order: 1 });
    const a = samplePhrase(field, { length: 16, seed: 7 });
    const b = samplePhrase(field, { length: 16, seed: 7 });
    expect(a).toEqual(b);
    expect(a).toHaveLength(16);
    const allowed = ragaPcs(RAGA_GRAMMAR.kafi);
    for (const pc of a) expect(allowed).toContain(pc);
    expect(pakadCoverage([0, 2, 3, 2, 0], RAGA_GRAMMAR.kafi)).toBeGreaterThan(0);
    expect(pakadCoverage([], RAGA_GRAMMAR.kafi)).toBe(0);
    expect(ragaGrammarFor('unknown-scale').id).toBe('yaman');
    expect(ragaGrammarFor('bhairavi').id).toBe('bhairavi');
  });

  it('builds Lerdahl-Jackendoff weights for all five talas', () => {
    expect(Object.keys(TALA_METRICS).sort()).toEqual(
      ['dadra', 'jhaptal', 'keherwa', 'rupak', 'teentaal'].sort(),
    );
    for (const [id, expected] of Object.entries({
      teentaal: 16,
      jhaptal: 10,
      rupak: 7,
      dadra: 6,
      keherwa: 8,
    })) {
      const tala = talaMetric(id);
      expect(tala.matras).toBe(expected);
      expect(tala.weights).toHaveLength(expected);
      expect(tala.weights[0]).toBe(4);
      expect(Math.max(...tala.weights)).toBe(4);
    }
    expect(metricWeight(talaMetric('teentaal'), 4)).toBeGreaterThan(
      metricWeight(talaMetric('teentaal'), 1),
    );
    expect(talaMetric('rupak').khali).toContain(0);
    expect(talaMetric('missing').id).toBe('teentaal');
  });

  it('measures syncopation as stress displaced across a stronger beat', () => {
    const teentaal = talaMetric('teentaal');
    const offBeatHeld = syncopationPotential(1, 4, teentaal);
    const onSamShort = syncopationPotential(0, 1, teentaal);
    expect(offBeatHeld).toBeGreaterThan(onSamShort);
    expect(offBeatHeld).toBeLessThanOrEqual(1);
    expect(syncopationPotential(0, 4, teentaal)).toBe(0);
  });

  it('scores anchor distance and phrase tension musically', () => {
    const yaman = RAGA_GRAMMAR.yaman;
    expect(tonalAnchorDistance(yaman.vadi, yaman)).toBeLessThan(
      tonalAnchorDistance((yaman.vadi + 6) % 12, yaman),
    );

    const settled = tensionField(
      [
        { step: 0, midi: 60, length: 4, velocity: 0.8 },
        { step: 4, midi: 64, length: 4, velocity: 0.8 },
        { step: 8, midi: 67, length: 4, velocity: 0.8 },
        { step: 12, midi: 64, length: 4, velocity: 0.8 },
      ],
      { talaId: 'teentaal', ragaId: 'yaman', rootMidi: 60 },
    );
    const restless = tensionField(
      [
        { step: 1, midi: 60, length: 7, velocity: 1 },
        { step: 8, midi: 73, length: 7, velocity: 1 },
        { step: 9, midi: 61, length: 6, velocity: 1 },
      ],
      { talaId: 'teentaal', ragaId: 'yaman', rootMidi: 60 },
    );
    expect(settled.anchorCoverage).toBeGreaterThan(0.4);
    expect(restless.mean).toBeGreaterThan(settled.mean);
    expect(settled.perStep).toHaveLength(16);
    expect(restless.scaleCoverage).toBeLessThan(1);
    const ribbon = tensionField(
      [{ step: 0, midi: 60, length: 4 }],
      { energyRibbon: [0.2], ragaId: 'yaman' },
    );
    expect(ribbon.total).toBeLessThan(settled.total);
  });
});
