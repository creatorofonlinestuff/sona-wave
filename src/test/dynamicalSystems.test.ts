import { describe, expect, it } from 'vitest';
import {
  analyzeAndTightenPocket,
  analyzeMotifCraft,
  analyzeSpectralMasking,
  computeNormalizedLempelZiv,
  hzToBark,
} from '../lib/musicMath/dynamicalSystems';
import { STUDIO_JARGON } from '../lib/songStudio';

function assertNoJargon(text: string) {
  const lower = text.toLowerCase();
  for (const banned of STUDIO_JARGON) expect(lower).not.toContain(banned.toLowerCase());
  expect(lower).not.toMatch(/\b(hz|db|bark|fft|rms|kuramoto|entropy|lempel)\b/);
}

describe('dynamicalSystems', () => {
  describe('groove pocket', () => {
    it('reports a locked pocket when parts share the pulse', () => {
      const result = analyzeAndTightenPocket(
        [
          { id: 'tabla', label: 'Tabla', onsetsSec: [0, 0.5, 1, 1.5], anchorWeight: 1.5 },
          { id: 'bass', label: 'Bass', onsetsSec: [0, 0.5, 1, 1.5], anchorWeight: 1 },
        ],
        120,
        'straight',
      );
      expect(result.coherence).toBeGreaterThan(0.99);
      expect(Math.abs(result.tracks[1].driftMs)).toBeLessThan(1);
    });

    it('corrects a dragging part toward the pulse', () => {
      const result = analyzeAndTightenPocket(
        [
          { id: 'pulse', label: 'Percussion', onsetsSec: [0, 0.5, 1, 1.5], anchorWeight: 1.8 },
          {
            id: 'pluck',
            label: 'Plucked Lead',
            onsetsSec: [0.055, 0.555, 1.055, 1.555],
            anchorWeight: 0.7,
          },
        ],
        120,
        'straight',
      );

      expect(result.coherence).toBeLessThan(0.97);
      const pluck = result.tracks.find((track) => track.id === 'pluck')!;
      expect(pluck.driftMs).toBeGreaterThanOrEqual(39);
      expect(pluck.nudgeMs).toBeLessThan(-20);
      expect(pluck.tightenedOnsetsSec[0]).toBeLessThan(0.055);
    });

    it('degrades gracefully with no parts', () => {
      const result = analyzeAndTightenPocket([], 120);
      expect(result.coherence).toBe(1);
      expect(result.tracks).toEqual([]);
      assertNoJargon(result.summary);
    });
  });

  describe('motif craft', () => {
    it('flags a two-note loop as predictable', () => {
      const repetitive = Array.from({ length: 12 }, (_, index) => ({
        pitch: index % 2 === 0 ? 60 : 62,
        durationBeats: 0.5,
      }));
      const analysis = analyzeMotifCraft(repetitive);
      expect(analysis.zone).toBe('predictable');
      expect(analysis.hookScore).toBeLessThanOrEqual(100);
      assertNoJargon(analysis.nudge);
    });

    it('scores a shaped phrase above a flat loop', () => {
      const flat = Array.from({ length: 10 }, () => ({ pitch: 60, durationBeats: 0.5 }));
      const shaped = [
        { pitch: 60, durationBeats: 0.5 },
        { pitch: 62, durationBeats: 0.5 },
        { pitch: 64, durationBeats: 1 },
        { pitch: 67, durationBeats: 0.5 },
        { pitch: 64, durationBeats: 0.5 },
        { pitch: 62, durationBeats: 0.5 },
        { pitch: 60, durationBeats: 1 },
        { pitch: 65, durationBeats: 0.5 },
        { pitch: 64, durationBeats: 0.5 },
        { pitch: 62, durationBeats: 1 },
      ];
      expect(analyzeMotifCraft(shaped).hookScore).toBeGreaterThan(
        analyzeMotifCraft(flat).hookScore,
      );
      for (const note of shaped) {
        expect(note.durationBeats).toBeGreaterThan(0);
      }
    });

    it('handles short and degenerate motifs', () => {
      expect(analyzeMotifCraft([]).zone).toBe('predictable');
      expect(analyzeMotifCraft([{ pitch: 60, durationBeats: 1 }]).hookScore).toBe(40);
    });
  });

  describe('Lempel-Ziv complexity', () => {
    it('is zero for degenerate inputs and bounded for real sequences', () => {
      expect(computeNormalizedLempelZiv([])).toBe(0);
      expect(computeNormalizedLempelZiv(['0:M'])).toBe(0);

      const constant = Array.from({ length: 32 }, () => '0:M');
      const varied = Array.from(
        { length: 32 },
        (_, index) => `${(index * 7) % 5}:${index % 2 === 0 ? 'S' : 'L'}`,
      );
      const constantValue = computeNormalizedLempelZiv(constant);
      const variedValue = computeNormalizedLempelZiv(varied);

      expect(constantValue).toBeGreaterThanOrEqual(0);
      expect(variedValue).toBeGreaterThanOrEqual(0);
      expect(variedValue).toBeGreaterThanOrEqual(constantValue);
      expect(Number.isFinite(variedValue)).toBe(true);
    });
  });

  describe('critical-band masking', () => {
    it('maps frequencies monotonically onto the Bark scale', () => {
      expect(hzToBark(100)).toBeLessThan(hzToBark(1000));
      expect(hzToBark(1000)).toBeLessThan(hzToBark(8000));
      expect(hzToBark(-5)).toBe(hzToBark(20));
      expect(hzToBark(1_000_000)).toBeLessThan(24);
    });

    it('flags overlapping support energy and recommends carving', () => {
      const lead = [
        { freqHz: 260, amplitude: 0.6 },
        { freqHz: 520, amplitude: 0.5 },
      ];
      const heavyDrone = [
        { freqHz: 255, amplitude: 0.9 },
        { freqHz: 510, amplitude: 0.85 },
      ];
      const analysis = analyzeSpectralMasking(lead, heavyDrone);

      expect(analysis.clarityScore).toBeLessThan(70);
      expect(analysis.collisions.length).toBeGreaterThan(0);
      expect(analysis.suggestedSupportGainScale).toBeLessThan(0.95);
      assertNoJargon(analysis.nudge);
    });

    it('stays clear when support energy is far from the lead', () => {
      const analysis = analyzeSpectralMasking(
        [{ freqHz: 2000, amplitude: 0.7 }],
        [{ freqHz: 90, amplitude: 0.7 }],
      );
      expect(analysis.collisions).toEqual([]);
      expect(analysis.clarityScore).toBe(100);
      assertNoJargon(analysis.nudge);
    });
  });
});
