/**
 * Hyper-adaptive OKLCH palette generation and persistence.
 *
 * Two deterministic drivers feed the existing OKLCH engine:
 *  - an AI vibe prompt ("Midnight Yaman Kalyan"),
 *  - live audio features: spectral centroid -> hue, RMS -> chroma,
 *    harmonic consonance -> lightness spread.
 *
 * Every generated palette is clamped to WCAG AA (>= 4.5:1) for text, accent
 * and on-accent pairs before it is returned or saved.
 */

import {
  StudioPalette,
  buildPalette,
  contrastRatio,
  hexToRgb,
  relativeLuminance,
  rgbToHex,
  synthesizePalette,
  type PaletteSeed,
} from '../palette';
import { hashString } from '../random';

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export interface AudioPaletteFeatures {
  /** Spectral centroid in Hz. */
  spectralCentroid: number;
  /** RMS energy, nominally 0..1. */
  rms: number;
  /** Harmonic consonance, 0 (rough) .. 1 (pure). */
  consonance: number;
  tempo?: number;
  keyPc?: number;
}

/** Map a spectral centroid (Hz) onto a hue circle. */
export function centroidToHue(centroidHz: number): number {
  const f = Math.max(0, centroidHz);
  const normalised = clamp01(Math.log2(1 + f / 40) / Math.log2(1 + 8000 / 40));
  return (normalised * 320 + 30) % 360;
}

/** Map audio features onto an OKLCH palette seed. */
export function audioFeaturesToSeed(
  features: AudioPaletteFeatures,
  mode?: 'light' | 'dark',
): PaletteSeed {
  const centroid = Math.max(0, features.spectralCentroid);
  const rms = clamp01(features.rms);
  const consonance = clamp01(features.consonance);
  const hue = centroidToHue(centroid);
  const resolvedMode =
    mode ?? (consonance > 0.55 && rms < 0.4 ? 'dark' : rms > 0.25 || centroid > 2400 ? 'dark' : 'light');
  const signature = hashString(
    `${Math.round(centroid)}:${rms.toFixed(3)}:${consonance.toFixed(3)}:${resolvedMode}`,
  );
  return {
    id: `audio-${signature.toString(16)}`,
    name: `Audio-adaptive · ${Math.round(centroid)} Hz`,
    description: `Centroid ${Math.round(centroid)} Hz → hue ${Math.round(hue)}°, RMS ${rms.toFixed(2)} → chroma, consonance ${consonance.toFixed(2)} → lightness spread.`,
    mode: resolvedMode,
    hue,
    accentHue: (hue + 145 + (features.keyPc ?? 0) * 7) % 360,
    energy: 0.25 + rms * 0.7,
    chroma: 0.035 + rms * 0.16,
    spread: 0.15 + consonance * 0.85,
  };
}

/** WCAG token pairs that must reach AA. Order matters: accent before on-accent. */
export const AA_TOKEN_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['--text-primary', '--bg-canvas'],
  ['--text-secondary', '--bg-canvas'],
  ['--text-tertiary', '--bg-canvas'],
  ['--text-primary', '--bg-surface'],
  ['--text-secondary', '--bg-surface'],
  ['--accent-primary', '--bg-canvas'],
  ['--on-accent', '--accent-primary'],
];

function mixHex(from: string, to: string, amount: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const t = clamp01(amount);
  return rgbToHex([
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ]);
}

/**
 * Nudge a foreground colour toward white or black until it clears `minimum`
 * against the background. Hue is preserved as far as sRGB allows.
 */
export function enforceContrastHex(foreground: string, background: string, minimum = 4.5): string {
  if (contrastRatio(foreground, background) >= minimum) return foreground;
  const toward = relativeLuminance(background) < 0.179 ? '#ffffff' : '#000000';
  let candidate = foreground;
  for (let step = 1; step <= 100; step++) {
    candidate = mixHex(foreground, toward, step / 100);
    if (contrastRatio(candidate, background) >= minimum) return candidate;
  }
  return candidate;
}

/** Return a copy of the palette whose AA pairs all clear 4.5:1. */
export function enforcePaletteAA(palette: StudioPalette, minimum = 4.5): StudioPalette {
  const tokens = { ...palette.tokens };
  for (const [foreground, background] of AA_TOKEN_PAIRS) {
    if (!tokens[foreground] || !tokens[background]) continue;
    tokens[foreground] = enforceContrastHex(tokens[foreground], tokens[background], minimum);
  }
  return { ...palette, tokens };
}

export interface ContrastCheck {
  foreground: string;
  background: string;
  ratio: number;
  passes: boolean;
}

export function verifyPaletteAA(
  palette: StudioPalette,
  minimum = 4.5,
): { passes: boolean; checks: ContrastCheck[] } {
  const checks = AA_TOKEN_PAIRS.map(([foreground, background]) => {
    const ratio = contrastRatio(palette.tokens[foreground], palette.tokens[background]);
    return { foreground, background, ratio, passes: ratio >= minimum };
  });
  return { passes: checks.every((check) => check.passes), checks };
}

export function adaptivePaletteFromAudio(
  features: AudioPaletteFeatures,
  mode?: 'light' | 'dark',
): StudioPalette {
  return enforcePaletteAA(buildPalette(audioFeaturesToSeed(features, mode)));
}

export function adaptivePaletteFromPrompt(
  prompt: string,
  mode?: 'light' | 'dark',
): StudioPalette {
  return enforcePaletteAA(synthesizePalette(prompt, mode));
}

export interface AdaptivePaletteInput {
  prompt?: string;
  features?: AudioPaletteFeatures;
  mode?: 'light' | 'dark';
}

/** Prompt wins when both drivers are supplied; audio is the fallback. */
export function adaptivePaletteFrom({ prompt, features, mode }: AdaptivePaletteInput): StudioPalette {
  if (prompt && prompt.trim()) return adaptivePaletteFromPrompt(prompt, mode);
  if (features) return adaptivePaletteFromAudio(features, mode);
  return enforcePaletteAA(
    buildPalette({
      id: 'adaptive-neutral',
      name: 'Adaptive Neutral',
      description: 'No prompt or audio features supplied - neutral OKLCH studio surface.',
      mode: mode ?? 'light',
      hue: 60,
      accentHue: 25,
    }),
  );
}

/** Serialise a palette as a CSS custom-property block. */
export function paletteCssText(palette: StudioPalette): string {
  return Object.entries(palette.tokens)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

export type SavedPaletteSource = 'prompt' | 'audio' | 'curated' | 'imported';

export interface SavedPalette extends StudioPalette {
  savedAt: number;
  source: SavedPaletteSource;
}

export const SAVED_PALETTES_KEY = 'sonawave.palettes.saved.v1';
const MAX_SAVED_PALETTES = 24;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSavedPalettes(): SavedPalette[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(SAVED_PALETTES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedPalette =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as SavedPalette).id === 'string' &&
        typeof (item as SavedPalette).tokens === 'object',
    );
  } catch {
    return [];
  }
}

function writeSaved(palettes: SavedPalette[]): SavedPalette[] {
  const store = storage();
  const trimmed = palettes.slice(0, MAX_SAVED_PALETTES);
  if (store) {
    try {
      store.setItem(SAVED_PALETTES_KEY, JSON.stringify(trimmed));
    } catch {
      /* quota or private mode: keep the in-memory result */
    }
  }
  return trimmed;
}

/** Save (or replace by id) and return the persisted list, newest first. */
export function savePalette(
  palette: StudioPalette,
  source: SavedPaletteSource = 'prompt',
  savedAt = Date.now(),
): SavedPalette[] {
  const entry: SavedPalette = { ...palette, source, savedAt };
  return writeSaved([entry, ...loadSavedPalettes().filter((item) => item.id !== palette.id)]);
}

export function deleteSavedPalette(id: string): SavedPalette[] {
  return writeSaved(loadSavedPalettes().filter((item) => item.id !== id));
}

export function clearSavedPalettes(): void {
  const store = storage();
  try {
    store?.removeItem(SAVED_PALETTES_KEY);
  } catch {
    /* ignore */
  }
}

export function findSavedPalette(id: string): SavedPalette | null {
  return loadSavedPalettes().find((item) => item.id === id) ?? null;
}
