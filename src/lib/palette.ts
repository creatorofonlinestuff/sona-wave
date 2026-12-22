import { hashString } from './random';

export interface Oklch {
  l: number;
  c: number;
  h: number;
}

export type Rgb = [number, number, number];

export interface StudioPalette {
  id: string;
  name: string;
  description: string;
  mode: 'light' | 'dark';
  tokens: Record<string, string>;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function gamma(value: number): number {
  const clamped = clamp01(value);
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

export function oklchToRgb({ l, c, h }: Oklch): Rgb {
  const radians = (h * Math.PI) / 180;
  const a = c * Math.cos(radians);
  const b = c * Math.sin(radians);

  const lPrime = l + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = l - 0.1055613458 * a - 0.0638541728 * b;
  const sPrime = l - 0.0894841775 * a - 1.291485548 * b;

  const l3 = lPrime * lPrime * lPrime;
  const m3 = mPrime * mPrime * mPrime;
  const s3 = sPrime * sPrime * sPrime;

  const red = 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const green = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const blue = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;

  return [
    Math.round(gamma(red) * 255),
    Math.round(gamma(green) * 255),
    Math.round(gamma(blue) * 255),
  ];
}

export function rgbToHex([r, g, b]: Rgb): string {
  const hex = (value: number) => Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

export function oklchToHex(color: Oklch): string {
  return rgbToHex(oklchToRgb(color));
}

export function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  const value = clean.length === 3 ? clean.split('').map((char) => char + char).join('') : clean;
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
}

export function rgbaFromHex(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function ensureContrast(color: Oklch, background: string, minimum = 4.5): Oklch {
  const darkBackground = relativeLuminance(background) < 0.4;
  let candidate = { ...color };
  for (let i = 0; i < 60; i++) {
    if (contrastRatio(oklchToHex(candidate), background) >= minimum) return candidate;
    candidate = {
      ...candidate,
      l: clamp01(candidate.l + (darkBackground ? 0.02 : -0.02)),
      c: Math.max(0, candidate.c - 0.002),
    };
  }
  return candidate;
}

export interface PaletteSeed {
  id: string;
  name: string;
  description: string;
  mode: 'light' | 'dark';
  hue: number;
  accentHue: number;
  energy?: number;
  /** Optional absolute accent chroma, e.g. mapped from RMS energy. */
  chroma?: number;
  /** Optional 0..1 luminance spread, e.g. mapped from harmonic consonance. */
  spread?: number;
}

export const PALETTE_TOKEN_KEYS = [
  '--bg-canvas',
  '--bg-surface',
  '--bg-surface-raised',
  '--bg-inset',
  '--border-subtle',
  '--border-strong',
  '--text-primary',
  '--text-secondary',
  '--text-tertiary',
  '--accent-primary',
  '--accent-primary-hover',
  '--on-accent',
  '--accent-warm',
  '--accent-warm-soft',
  '--accent-cool',
  '--accent-cool-2',
  '--accent-tint',
  '--accent-tint-strong',
  '--meter-ok',
  '--meter-warn',
  '--meter-hot',
] as const;

export function buildPalette(seed: PaletteSeed): StudioPalette {
  const dark = seed.mode === 'dark';
  const energy = seed.energy ?? 0.5;
  // Neutral 0.5 keeps the curated palettes byte-identical; 0..1 widens or
  // narrows the lightness spread when mapped from harmonic consonance.
  const spread = (seed.spread ?? 0.5) - 0.5;
  const accentChroma = seed.chroma ?? 0.12 + energy * 0.05;

  const bg = oklchToHex({ l: dark ? 0.155 : 0.975, c: dark ? 0.014 : 0.008, h: seed.hue });
  const surface = oklchToHex({
    l: (dark ? 0.2 : 0.945) + (dark ? spread * 0.06 : -spread * 0.04),
    c: dark ? 0.016 : 0.011,
    h: seed.hue,
  });
  const raised = oklchToHex({
    l: (dark ? 0.245 : 0.985) + (dark ? spread * 0.07 : -spread * 0.02),
    c: dark ? 0.017 : 0.008,
    h: seed.hue,
  });
  const inset = oklchToHex({
    l: (dark ? 0.135 : 0.915) - spread * 0.03,
    c: dark ? 0.014 : 0.013,
    h: seed.hue,
  });

  const ink = oklchToHex(ensureContrast({ l: dark ? 0.95 : 0.2, c: 0.012, h: seed.hue }, bg, 7));
  const muted = oklchToHex(ensureContrast({ l: dark ? 0.68 : 0.42, c: 0.016, h: seed.hue }, bg, 4.5));
  const tertiary = oklchToHex(ensureContrast({ l: dark ? 0.55 : 0.54, c: 0.014, h: seed.hue }, bg, 3));

  const accentBase: Oklch = {
    l: (dark ? 0.66 : 0.37) + spread * 0.1,
    c: accentChroma,
    h: seed.accentHue,
  };
  const accent = oklchToHex(ensureContrast(accentBase, bg, dark ? 3 : 4.5));
  const accentHover = oklchToHex({
    ...accentBase,
    l: clamp01(accentBase.l + (dark ? 0.06 : -0.06)),
  });
  const onAccent = oklchToHex(
    ensureContrast({ l: dark ? 0.16 : 0.97, c: 0.012, h: seed.accentHue }, accent, 4.5),
  );
  const warm = oklchToHex(
    ensureContrast({ l: dark ? 0.74 : 0.47, c: 0.13, h: (seed.accentHue + 55) % 360 }, bg, 3),
  );
  const cool = oklchToHex(
    ensureContrast({ l: dark ? 0.73 : 0.45, c: 0.1, h: (seed.accentHue + 190) % 360 }, bg, 3),
  );
  const cool2 = oklchToHex({
    l: dark ? 0.8 : 0.52,
    c: 0.09,
    h: (seed.accentHue + 205) % 360,
  });

  const hairline = oklchToHex({ l: dark ? 0.3 : 0.875, c: dark ? 0.022 : 0.012, h: seed.hue });
  const hairlineStrong = oklchToHex({ l: dark ? 0.42 : 0.79, c: dark ? 0.026 : 0.016, h: seed.hue });

  const tokens: Record<string, string> = {
    '--bg-canvas': bg,
    '--bg-surface': surface,
    '--bg-surface-raised': raised,
    '--bg-inset': inset,
    '--border-subtle': hairline,
    '--border-strong': hairlineStrong,
    '--text-primary': ink,
    '--text-secondary': muted,
    '--text-tertiary': tertiary,
    '--accent-primary': accent,
    '--accent-primary-hover': accentHover,
    '--on-accent': onAccent,
    '--accent-warm': warm,
    '--accent-warm-soft': rgbaFromHex(warm, dark ? 0.14 : 0.12),
    '--accent-cool': cool,
    '--accent-cool-2': cool2,
    '--accent-tint': rgbaFromHex(accent, dark ? 0.16 : 0.1),
    '--accent-tint-strong': rgbaFromHex(accent, dark ? 0.26 : 0.18),
    '--meter-ok': cool,
    '--meter-warn': warm,
    '--meter-hot': oklchToHex({ l: dark ? 0.68 : 0.47, c: 0.16, h: 15 }),
  };

  return {
    id: seed.id,
    name: seed.name,
    description: seed.description,
    mode: seed.mode,
    tokens,
  };
}

const CURATED_SEEDS: PaletteSeed[] = [
  {
    id: 'parchment',
    name: 'Papertrail Archival Parchment',
    description: 'Warm parchment, burgundy ink and quiet amber telemetry.',
    mode: 'light',
    hue: 70,
    accentHue: 15,
    energy: 0.5,
  },
  {
    id: 'midnight',
    name: 'Midnight Studio Ink',
    description: 'Warm obsidian panels with glowing amber meters.',
    mode: 'dark',
    hue: 55,
    accentHue: 65,
    energy: 0.65,
  },
  {
    id: 'tape',
    name: 'Analog Tape Warmth',
    description: 'Oxide browns, rust accents and a vintage console glow.',
    mode: 'light',
    hue: 45,
    accentHue: 28,
    energy: 0.55,
  },
  {
    id: 'saffron',
    name: 'Carnatic Saffron & Sandalwood',
    description: 'Saffron, sandal paste and deep vermilion ink.',
    mode: 'light',
    hue: 75,
    accentHue: 52,
    energy: 0.7,
  },
  {
    id: 'obsidian',
    name: 'Sub-Bass Obsidian',
    description: 'Near-black stage with violet signal lights and warm peaks.',
    mode: 'dark',
    hue: 268,
    accentHue: 300,
    energy: 0.75,
  },
];

export const CURATED_PALETTES: StudioPalette[] = CURATED_SEEDS.map(buildPalette);

const MOOD_RULES: Array<{ test: RegExp; hue: number; accent: number; mode: 'light' | 'dark' }> = [
  { test: /rain|tokyo|jazz|club|night|noir/i, hue: 232, accent: 188, mode: 'dark' },
  { test: /bhairav|dawn|raga|rag|indian|carnatic|saffron|sandal/i, hue: 68, accent: 42, mode: 'light' },
  { test: /moog|analog|1970|tape|vintage|warm|woody/i, hue: 48, accent: 26, mode: 'light' },
  { test: /obsidian|bass|techno|warehouse|industrial|sub/i, hue: 268, accent: 292, mode: 'dark' },
  { test: /himalaya|forest|nature|earth|rainforest/i, hue: 140, accent: 95, mode: 'light' },
  { test: /cosmic|space|nebula|dream|celestial/i, hue: 286, accent: 205, mode: 'dark' },
];

function titleCase(input: string): string {
  return input
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function synthesizePalette(prompt: string, modeOverride?: 'light' | 'dark'): StudioPalette {
  const cleaned = prompt.trim() || 'Studio Neutral';
  const hash = hashString(cleaned.toLowerCase());
  const rule = MOOD_RULES.find((candidate) => candidate.test.test(cleaned));
  const hue = rule?.hue ?? hash % 360;
  const accent = rule?.accent ?? (hash * 7 + 40) % 360;
  const mode = modeOverride ?? rule?.mode ?? (hash % 2 === 0 ? 'light' : 'dark');
  return buildPalette({
    id: `ai-${hash.toString(16)}`,
    name: titleCase(cleaned),
    description: `Synthesized from “${cleaned}” in OKLCH with WCAG contrast clamping.`,
    mode,
    hue,
    accentHue: accent,
    energy: 0.4 + ((hash % 50) / 50) * 0.45,
  });
}

export function syncPaletteToMusic({
  tonicPc,
  scaleName,
  bpm,
  brightness = 0.5,
}: {
  tonicPc: number;
  scaleName: string;
  bpm: number;
  brightness?: number;
}): StudioPalette {
  const hue = (tonicPc * 30 + 35) % 360;
  const mode = bpm < 90 ? 'dark' : 'light';
  return buildPalette({
    id: `sync-${tonicPc}-${Math.round(bpm)}`,
    name: `Synced · ${scaleName}`,
    description: `Mapped from tonic, tempo (${Math.round(bpm)} BPM) and brightness in OKLCH.`,
    mode,
    hue,
    accentHue: (hue + 150) % 360,
    energy: Math.max(0.25, Math.min(1, brightness)),
  });
}
