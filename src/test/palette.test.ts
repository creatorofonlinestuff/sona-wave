import { describe, expect, it } from 'vitest';
import {
  CURATED_PALETTES,
  PALETTE_TOKEN_KEYS,
  contrastRatio,
  oklchToHex,
  syncPaletteToMusic,
  synthesizePalette,
} from '../lib/palette';

describe('OKLCH palette engine', () => {
  it('converts OKLCH endpoints to sRGB', () => {
    expect(oklchToHex({ l: 1, c: 0, h: 0 })).toBe('#ffffff');
    expect(oklchToHex({ l: 0, c: 0, h: 0 })).toBe('#000000');
  });

  it('ships five curated palettes with the full semantic token set', () => {
    expect(CURATED_PALETTES).toHaveLength(5);
    for (const palette of CURATED_PALETTES) {
      for (const key of PALETTE_TOKEN_KEYS) expect(palette.tokens[key]).toBeTruthy();
      expect(palette.name.length).toBeGreaterThan(3);
    }
  });

  it('clamps every palette to readable WCAG contrast', () => {
    const palettes = [...CURATED_PALETTES, synthesizePalette('Bhairav Dawn Raga')];
    for (const palette of palettes) {
      const tokens = palette.tokens;
      expect(contrastRatio(tokens['--text-primary'], tokens['--bg-canvas'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens['--text-secondary'], tokens['--bg-canvas'])).toBeGreaterThanOrEqual(4.4);
      expect(contrastRatio(tokens['--on-accent'], tokens['--accent-primary'])).toBeGreaterThanOrEqual(4.4);
      expect(contrastRatio(tokens['--accent-primary'], tokens['--bg-canvas'])).toBeGreaterThanOrEqual(3);
    }
  });

  it('synthesizes deterministic palettes from a mood prompt', () => {
    const a = synthesizePalette('Rainy Tokyo Jazz Club');
    const b = synthesizePalette('Rainy Tokyo Jazz Club');
    expect(a).toEqual(b);
    expect(a.mode).toBe('dark');
    const c = synthesizePalette('1970s Moog Laboratory');
    expect(c.tokens['--accent-primary']).not.toBe(a.tokens['--accent-primary']);
    expect(c.mode).toBe('light');
  });

  it('syncs a palette to tonic, tempo and brightness', () => {
    const dark = syncPaletteToMusic({ tonicPc: 2, scaleName: 'Raag Yaman', bpm: 66, brightness: 0.4 });
    const bright = syncPaletteToMusic({ tonicPc: 2, scaleName: 'Raag Yaman', bpm: 120, brightness: 0.9 });
    expect(dark.mode).toBe('dark');
    expect(bright.mode).toBe('light');
    expect(dark.name).toContain('Raag Yaman');
    expect(dark.tokens['--bg-canvas']).not.toBe(bright.tokens['--bg-canvas']);
  });
});
