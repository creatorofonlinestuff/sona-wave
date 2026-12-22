import { describe, expect, it } from 'vitest';
import { PALETTE_TOKEN_KEYS, contrastRatio } from '../lib/palette';
import {
  AA_TOKEN_PAIRS,
  audioFeaturesToSeed,
  adaptivePaletteFrom,
  adaptivePaletteFromAudio,
  adaptivePaletteFromPrompt,
  centroidToHue,
  clearSavedPalettes,
  deleteSavedPalette,
  enforceContrastHex,
  findSavedPalette,
  loadSavedPalettes,
  paletteCssText,
  savePalette,
  verifyPaletteAA,
} from '../lib/theme/adaptivePalette';

const PROMPTS = [
  'Midnight Yaman Kalyan',
  'Analog Tape Lo-Fi',
  'Carnatic Sunrise',
  'Rainy Tokyo Jazz Club',
  'Sub-Bass Obsidian',
  'Papertrail Archival Parchment',
];

describe('audio-feature to OKLCH mapping', () => {
  it('maps spectral centroid onto a monotone hue circle', () => {
    const hues = [80, 440, 1200, 3000, 7000].map(centroidToHue);
    for (let i = 1; i < hues.length; i++) expect(hues[i]).toBeGreaterThan(hues[i - 1]);
    for (const hue of hues) {
      expect(hue).toBeGreaterThanOrEqual(30);
      expect(hue).toBeLessThan(350);
    }
  });

  it('maps RMS to chroma and consonance to lightness spread', () => {
    const quiet = audioFeaturesToSeed({ spectralCentroid: 500, rms: 0.05, consonance: 0.2 });
    const loud = audioFeaturesToSeed({ spectralCentroid: 500, rms: 0.6, consonance: 0.2 });
    const pure = audioFeaturesToSeed({ spectralCentroid: 500, rms: 0.05, consonance: 0.9 });
    expect(loud.chroma).toBeGreaterThan(quiet.chroma!);
    expect(pure.spread).toBeGreaterThan(quiet.spread!);
    expect(quiet.hue).toBe(centroidToHue(500));
  });

  it('is deterministic for the same features', () => {
    const features = { spectralCentroid: 880, rms: 0.22, consonance: 0.61 };
    expect(adaptivePaletteFromAudio(features)).toEqual(adaptivePaletteFromAudio(features));
  });
});

describe('WCAG AA palette verification', () => {
  it('clamps a deliberately unreadable pair', () => {
    const fixed = enforceContrastHex('#777777', '#888888', 4.5);
    expect(contrastRatio(fixed, '#888888')).toBeGreaterThanOrEqual(4.5);
  });

  it('passes every AA pair for prompt-driven palettes', () => {
    for (const prompt of PROMPTS) {
      const palette = adaptivePaletteFromPrompt(prompt);
      const verification = verifyPaletteAA(palette);
      expect(verification.passes, `${prompt}: ${JSON.stringify(verification.checks)}`).toBe(true);
      for (const check of verification.checks) expect(check.ratio).toBeGreaterThanOrEqual(4.5);
      for (const key of PALETTE_TOKEN_KEYS) expect(palette.tokens[key]).toBeTruthy();
    }
  });

  it('passes every AA pair across an audio-feature grid', () => {
    const centroids = [80, 440, 1200, 3000, 7000];
    const levels = [0.02, 0.15, 0.35, 0.7];
    const consonances = [0, 0.3, 0.6, 1];
    for (const spectralCentroid of centroids) {
      for (const rms of levels) {
        for (const consonance of consonances) {
          const palette = adaptivePaletteFromAudio({ spectralCentroid, rms, consonance });
          expect(
            verifyPaletteAA(palette).passes,
            `${spectralCentroid} Hz / ${rms} / ${consonance}`,
          ).toBe(true);
        }
      }
    }
  });

  it('falls back to a neutral palette with no input', () => {
    const palette = adaptivePaletteFrom({});
    expect(verifyPaletteAA(palette).passes).toBe(true);
    expect(palette.name).toBe('Adaptive Neutral');
    const audio = adaptivePaletteFrom({ features: { spectralCentroid: 900, rms: 0.2, consonance: 0.5 } });
    expect(audio.id.startsWith('audio-')).toBe(true);
  });

  it('serialises semantic tokens as CSS custom properties', () => {
    const css = paletteCssText(adaptivePaletteFromPrompt('Carnatic Sunrise'));
    expect(css).toContain('--bg-canvas:');
    expect(css).toContain('--accent-primary:');
    expect(AA_TOKEN_PAIRS.length).toBeGreaterThanOrEqual(6);
  });
});

describe('palette persistence', () => {
  it('saves, dedupes, reloads and deletes palettes', () => {
    clearSavedPalettes();
    const first = adaptivePaletteFromPrompt('Midnight Yaman Kalyan');
    const second = adaptivePaletteFromPrompt('Analog Tape Lo-Fi');
    savePalette(first, 'prompt', 1000);
    savePalette(second, 'audio', 2000);
    let saved = loadSavedPalettes();
    expect(saved).toHaveLength(2);
    expect(saved[0].id).toBe(second.id);
    expect(saved[0].source).toBe('audio');

    savePalette(first, 'curated', 3000);
    saved = loadSavedPalettes();
    expect(saved).toHaveLength(2);
    expect(saved[0].id).toBe(first.id);
    expect(saved[0].savedAt).toBe(3000);
    expect(findSavedPalette(first.id)?.source).toBe('curated');

    saved = deleteSavedPalette(first.id);
    expect(saved).toHaveLength(1);
    expect(loadSavedPalettes()[0].id).toBe(second.id);
    clearSavedPalettes();
    expect(loadSavedPalettes()).toEqual([]);
  });

  it('survives corrupted storage contents', () => {
    localStorage.setItem('sonawave.palettes.saved.v1', '{not json');
    expect(loadSavedPalettes()).toEqual([]);
    localStorage.setItem('sonawave.palettes.saved.v1', '[{"id":"x","tokens":{}}]');
    expect(loadSavedPalettes()).toHaveLength(1);
    clearSavedPalettes();
  });

  it('rehydrates a palette across a reload-shaped roundtrip', () => {
    const palette = adaptivePaletteFromAudio({ spectralCentroid: 2200, rms: 0.4, consonance: 0.8 });
    savePalette(palette, 'audio', 42);
    const restored = findSavedPalette(palette.id);
    expect(restored?.tokens).toEqual(palette.tokens);
    expect(restored?.mode).toBe(palette.mode);
    clearSavedPalettes();
  });
});
