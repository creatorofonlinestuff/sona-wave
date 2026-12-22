import { describe, expect, it } from 'vitest';
import type { CoPilotContext } from '../lib/aiCoPilot';
import { verifyPaletteAA } from '../lib/theme/adaptivePalette';
import { detectScaleIdFromPrompt, vibeBundleFromPrompt } from '../lib/theme/vibeBundle';

const context: CoPilotContext = {
  scaleId: 'yaman',
  rootMidi: 62,
  chordPcs: [0, 4, 7],
  bpm: 96,
  seed: 2,
};

describe('vibe bundles', () => {
  it('detects scales from prompt words and keeps the fallback otherwise', () => {
    expect(detectScaleIdFromPrompt('Bhairav dawn', 'major')).toBe('bhairav');
    expect(detectScaleIdFromPrompt('Yaman evening', 'major')).toBe('yaman');
    expect(detectScaleIdFromPrompt('Carnatic Sunrise', 'dorian')).toBe('dorian');
    expect(detectScaleIdFromPrompt('Kafi folk', 'major')).toBe('kafi');
  });

  it('composes a deterministic, WCAG AA audio-visual bundle', () => {
    const first = vibeBundleFromPrompt('Midnight Yaman Kalyan', context);
    const second = vibeBundleFromPrompt('Midnight Yaman Kalyan', context);
    expect(first).toEqual(second);
    expect(first.scaleId).toBe('yaman');
    expect(verifyPaletteAA(first.palette).passes).toBe(true);
    expect(first.patch.cutoff).toBeGreaterThan(80);
    expect(first.patch.cutoff).toBeLessThanOrEqual(12000);
    expect(first.patch.attack).toBeGreaterThanOrEqual(0.001);
    expect(['sa-pa', 'sa-ma']).toContain(first.drone.mode);
    expect(first.drone.levelDb).toBeLessThanOrEqual(0);
    expect(first.tala?.pattern).toHaveLength(first.tala?.matras ?? 0);
    expect(first.notes.length).toBeGreaterThan(0);
  });

  it('drives rasa into the patch', () => {
    const veera = vibeBundleFromPrompt('Veera hero', context);
    const shanta = vibeBundleFromPrompt('Shanta peace', context);
    expect(veera.rasa).toBe('Veera');
    expect(shanta.rasa).toBe('Shanta');
    expect(veera.patch.waveA).toBe('square');
    expect(shanta.patch.waveA).toBe('sine');
    expect(veera.palette.id).not.toBe(shanta.palette.id);
  });
});
