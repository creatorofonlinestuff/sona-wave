import { describe, expect, it } from 'vitest';
import {
  buildLocalCopilotPatch,
  generateEuclideanPattern,
  optimizeNextVoicing,
  solveTihaiCadence,
  type AudienceMode,
  type TalaName,
} from '../lib/studio/polyphonicArrangementEngine';

const TALAS: TalaName[] = ['teentaal', 'jhaptal', 'rupak', 'dadra', 'keherwa'];
const MODES: AudienceMode[] = ['songwriter', 'classical', 'producer', 'student'];

describe('polyphonic arrangement engine', () => {
  it('respects target pitch classes and prefers the nearest voicing', () => {
    const target = [0, 4, 7];
    const near = optimizeNextVoicing([48, 52, 55], target, 'student', 0);
    const far = optimizeNextVoicing([72, 79, 84], target, 'student', 0);

    for (const note of near.midiNotes) {
      expect(target).toContain(((note % 12) + 12) % 12);
    }
    expect([...near.midiNotes].sort((a, b) => a - b)).toEqual(near.midiNotes);
    expect(near.midiNotes[near.midiNotes.length - 1]).toBeLessThanOrEqual(84);
    expect(near.totalCost).toBeLessThan(far.totalCost);
    expect(near.l1MotionSemitones).toBeLessThan(far.l1MotionSemitones);
    expect(near.parallelPenalty).toBeGreaterThanOrEqual(0);
  });

  it('rewards drone alignment in classical mode', () => {
    const classical = optimizeNextVoicing([48, 55, 60], [0, 7, 0, 4], 'classical', 0);
    expect(classical.droneConsonanceBonus).toBeGreaterThan(0);
    expect(Number.isFinite(classical.totalCost)).toBe(true);
  });

  it('distributes Euclidean pulses exactly', () => {
    for (const [k, n] of [
      [3, 8],
      [5, 13],
      [2, 5],
      [7, 16],
    ] as const) {
      const pattern = generateEuclideanPattern(k, n);
      expect(pattern.length).toBe(n);
      expect(pattern.reduce((a, b) => a + b, 0)).toBe(k);
      expect(pattern.every((v) => v === 0 || v === 1)).toBe(true);
      expect(generateEuclideanPattern(k, n)).toEqual(pattern);
    }

    expect(generateEuclideanPattern(0, 8)).toEqual(new Array(8).fill(0));
    expect(generateEuclideanPattern(8, 8)).toEqual(new Array(8).fill(1));
  });

  it('solves cadence arithmetic on Sam for every tala and layakari', () => {
    for (const tala of TALAS) {
      for (const layakari of [1, 2, 3, 4] as const) {
        const solution = solveTihaiCadence(tala, layakari, 1);
        const tail = 3 * solution.pallaSubdivisions + 2 * solution.gapSubdivisions;

        expect(solution.onsetGrid.length).toBe(solution.totalSubdivisions);
        expect(solution.avartanBeats).toBeGreaterThan(0);
        expect(solution.pallaSubdivisions).toBeGreaterThanOrEqual(1);
        expect(solution.gapSubdivisions).toBeGreaterThanOrEqual(0);
        expect(tail).toBeLessThanOrEqual(solution.totalSubdivisions);
        expect(solution.onsetGrid.every((v) => v === 0 || v === 1)).toBe(true);
        expect(solution.onsetGrid.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
        // The third phrase occupies the end of the cycle and carries onsets.
        const finalPhrase = solution.onsetGrid.slice(-solution.pallaSubdivisions);
        expect(finalPhrase.reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
        expect(solveTihaiCadence(tala, layakari, 1)).toEqual(solution);
      }
    }

    // Two cycles double the grid.
    expect(solveTihaiCadence('teentaal', 1, 2).onsetGrid.length).toBe(32);
  });

  it('builds a complete, jargon-free local patch for every audience mode', () => {
    const forbidden = [
      'json', 'dataset', 'imdb', 'api', 'model', 'weights', 'corpus',
      'telemetry', 'algorithm', 'vector', 'llm', 'heuristic', 'sentiment',
      'training', 'scraping', 'fft', 'waveguide', 'matrix', 'minimax',
      'wasserstein', 'iso', 'erb', 'lufs', 'phon', 'spl', 'dbfs', 'biquad',
      'duffing', 'rk4', 'gamaka', 'shruti', 'tihai', 'layakari', 'tanpura',
      'jivari', 'helmholtz', 'mahalanobis', 'tymoszko', 'orbifold',
    ];
    const jargonIn = (text: string) =>
      forbidden.filter((word) => new RegExp(`\\b${word}\\b`, 'i').test(text));

    for (const mode of MODES) {
      const patch = buildLocalCopilotPatch({
        mode,
        tonicPitchClass: 2,
        currentProgression: [{ symbol: 'Start', midiNotes: [50, 57, 62] }],
        nearestCorpus: {
          title: 'Monsoon Yaman',
          tradition: 'Hindustani',
          keyOrRaga: 'Yaman',
          tempoBpm: 96,
          featureDistance: 0.42,
        },
      });

      expect(patch.suggestedVoicings.length).toBe(3);
      for (const voicing of patch.suggestedVoicings) {
        expect(voicing.symbol.length).toBeGreaterThan(0);
        expect(voicing.midiNotes.length).toBeGreaterThanOrEqual(3);
      }
      expect(patch.rhythmPattern.onsetGrid.length).toBe(
        patch.rhythmPattern.totalSubdivisions,
      );
      expect(patch.corpusInspirationNote).toContain('Monsoon Yaman');
      expect(jargonIn(patch.headline)).toEqual([]);
      expect(jargonIn(patch.actionSummary)).toEqual([]);
      expect(jargonIn(patch.corpusInspirationNote)).toEqual([]);
    }

    const offline = buildLocalCopilotPatch({
      mode: 'songwriter',
      tonicPitchClass: 0,
      currentProgression: [],
    });
    expect(offline.suggestedVoicings.length).toBe(3);
    expect(offline.corpusInspirationNote.length).toBeGreaterThan(0);
  });
});
