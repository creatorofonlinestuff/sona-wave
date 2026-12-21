import { describe, expect, it } from 'vitest';
import {
  AdaptiveAccompanist,
  VariableOrderMarkov,
  allTriads,
  applyNeoRiemannian,
  generateTonnetzProgression,
  identifyTriad,
  optimalVoiceLeading,
  operationBetween,
  pitchClassKey,
  samePitchClassSet,
  tonnetzPath,
  triadPcs,
  voiceLeadingDistance,
} from '../lib/accompaniment';

describe('pitch-class triads', () => {
  it('identifies major and minor triads', () => {
    expect(identifyTriad([0, 4, 7])).toMatchObject({ rootPc: 0, quality: 'major', name: 'C' });
    expect(identifyTriad([9, 0, 4])).toMatchObject({ rootPc: 9, quality: 'minor', name: 'Am' });
    expect(identifyTriad([0, 4, 8])).toBeNull();
    expect(identifyTriad([0, 4])).toBeNull();
  });

  it('finds all 24 major and minor triads exactly once', () => {
    const triads = allTriads();
    expect(triads).toHaveLength(24);
    expect(new Set(triads.map((triad) => pitchClassKey(triad.pcs))).size).toBe(24);
  });
});

describe('Neo-Riemannian Tonnetz', () => {
  const cMajor = triadPcs(0, 'major');

  it('maps C major through P, L and R', () => {
    expect(applyNeoRiemannian(cMajor, 'P')).toEqual(triadPcs(0, 'minor'));
    expect(applyNeoRiemannian(cMajor, 'L')).toEqual(triadPcs(4, 'minor'));
    expect(applyNeoRiemannian(cMajor, 'R')).toEqual(triadPcs(9, 'minor'));
  });

  it('is an involution on every triad', () => {
    for (const triad of allTriads()) {
      for (const operation of ['P', 'L', 'R'] as const) {
        const once = applyNeoRiemannian(triad.pcs, operation);
        expect(once).not.toBeNull();
        const twice = applyNeoRiemannian(once!, operation);
        expect(twice).not.toBeNull();
        expect(samePitchClassSet(twice!, triad.pcs)).toBe(true);
        expect(operationBetween(triad.pcs, once!)).toBe(operation);
      }
    }
  });

  it('finds shortest paths and the identity path', () => {
    expect(tonnetzPath(cMajor, cMajor)).toEqual([]);
    expect(tonnetzPath(cMajor, triadPcs(9, 'minor'))).toEqual(['R']);
    const path = tonnetzPath(cMajor, triadPcs(3, 'major'));
    expect(path).not.toBeNull();
    let current = cMajor;
    for (const operation of path!) current = applyNeoRiemannian(current, operation)!;
    expect(samePitchClassSet(current, triadPcs(3, 'major'))).toBe(true);
  });
});

describe('minimum voice-leading distance', () => {
  it('measures semitone motion between triads', () => {
    expect(voiceLeadingDistance([0, 4, 7], [0, 3, 7])).toBe(1);
    expect(voiceLeadingDistance([0, 4, 7], [4, 7, 11])).toBe(1);
    expect(voiceLeadingDistance([0, 4, 7], [0, 4, 7])).toBe(0);
  });

  it('solves the optimal assignment, not just sorted pairing, for unequal sets', () => {
    const result = optimalVoiceLeading([0, 5], [4, 6, 11]);
    expect(result.pairs).toHaveLength(2);
    expect(result.cost).toBe(2);
    const assigned = result.pairs.map((pair) => pair.to);
    expect(new Set(assigned).size).toBe(2);
    // Sorted pairing costs 5 here; the optimum is strictly better.
    expect(result.cost).toBeLessThan(5);
  });
});

describe('variable-order Markov model', () => {
  it('learns transitions and backs off on unseen context', () => {
    const model = new VariableOrderMarkov(2, 0.4);
    model.observe(['a', 'b', 'c', 'b', 'd']);
    expect(model.probability(['a'], 'b')).toBeGreaterThan(model.probability(['a'], 'd'));
    expect(model.probability(['never-seen'], 'b')).toBeGreaterThan(0);
    const distribution = model.distribution(['a'], ['b', 'c', 'd']);
    expect(distribution.reduce((sum, entry) => sum + entry.probability, 0)).toBeCloseTo(1, 6);
  });

  it('round-trips its snapshot', () => {
    const model = new VariableOrderMarkov(2, 0.5);
    model.observe(['x', 'y', 'x', 'z']);
    const restored = VariableOrderMarkov.fromJSON(model.toJSON());
    expect(restored.probability(['x'], 'y')).toBeCloseTo(model.probability(['x'], 'y'), 8);
    expect(VariableOrderMarkov.fromJSON('{broken').observations).toBe(0);
  });
});

describe('adaptive accompaniment', () => {
  it('suggests Tonnetz neighbours ranked by likelihood and voice leading', () => {
    const accompanist = new AdaptiveAccompanist({ maxOrder: 2 });
    accompanist.train([
      [
        [0, 4, 7],
        [9, 0, 4],
        [5, 9, 0],
      ],
    ]);
    accompanist.observe([0, 4, 7]);
    const suggestions = accompanist.suggest(3);
    expect(suggestions).toHaveLength(3);
    for (const suggestion of suggestions) {
      expect(operationBetween([0, 4, 7], suggestion.triad.pcs)).not.toBeNull();
      expect(suggestion.voiceLeading).toBeLessThanOrEqual(2);
      expect(Number.isFinite(suggestion.score)).toBe(true);
    }
    const again = accompanist.suggest(3);
    expect(again.map((entry) => entry.triad.name)).toEqual(
      suggestions.map((entry) => entry.triad.name),
    );
  });

  it('appends the chosen chord to its history', () => {
    const accompanist = new AdaptiveAccompanist();
    accompanist.observe([0, 4, 7]);
    const chosen = accompanist.next();
    expect(chosen).not.toBeNull();
    expect(accompanist.history).toHaveLength(2);
    expect(accompanist.history[1].name).toBe(chosen!.triad.name);
    accompanist.reset();
    expect(accompanist.history).toHaveLength(0);
  });
});

describe('Tonnetz progression planner', () => {
  it('walks from the surface triad to the subtext triad in fixed length', () => {
    const plan = generateTonnetzProgression({
      start: triadPcs(5, 'major'),
      target: triadPcs(9, 'minor'),
      length: 4,
      seed: 7,
    });
    expect(plan).toHaveLength(4);
    expect(plan[0].name).toBe('F');
    expect(plan[plan.length - 1].name).toBe('Am');
    expect(plan[0].operation).toBe('start');
    for (let index = 1; index < plan.length; index++) {
      expect(['P', 'L', 'R']).toContain(plan[index].operation);
      expect(plan[index].voiceLeading).toBeLessThanOrEqual(2);
    }
  });

  it('is deterministic for a seed and varies the path between seeds', () => {
    const options = { start: triadPcs(0, 'major'), target: triadPcs(0, 'minor'), length: 6 };
    const a = generateTonnetzProgression({ ...options, seed: 1 });
    const b = generateTonnetzProgression({ ...options, seed: 1 });
    expect(a.map((step) => step.name)).toEqual(b.map((step) => step.name));
    expect(a[a.length - 1].name).toBe('Cm');
    const variants = new Set(
      [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
        generateTonnetzProgression({ ...options, seed })
          .map((step) => step.name)
          .join('|'),
      ),
    );
    expect(variants.size).toBeGreaterThan(1);
  });
});
