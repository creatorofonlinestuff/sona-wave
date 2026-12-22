/**
 * Song-craft profiles and arrangement analysis.
 *
 * A profile is a short, human-readable trajectory (amplitude, tension, density,
 * hook strength per section) rather than a model. The analyzer compares an
 * arrangement against those shapes and returns audible, one-click fixes. All
 * language here is musician-facing: no corpus or scoring jargon reaches the UI.
 */

export type ReceptionTier =
  | 'memorable_hook'
  | 'slow_burn_classic'
  | 'flat_forgettable'
  | 'overcrowded_fatiguing';

export interface CraftSectionProfile {
  name: string;
  bars: number;
  amplitude: number;
  tension: number;
  density: number;
  hook: number;
}

export interface SongCraftProfile {
  id: string;
  name: string;
  genre: string;
  reception: ReceptionTier;
  bpm: number;
  scaleId: string;
  tags: string[];
  motif: number[];
  voices: string[];
  sections: CraftSectionProfile[];
}

export interface SongCraftCorpus {
  schema: string;
  profiles: SongCraftProfile[];
}

export interface CorpusValidation {
  valid: boolean;
  issues: string[];
  genres: string[];
  tiers: ReceptionTier[];
}

const TIERS: ReceptionTier[] = [
  'memorable_hook',
  'slow_burn_classic',
  'flat_forgettable',
  'overcrowded_fatiguing',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function sectionNamed(sections: CraftSectionProfile[], name: string): CraftSectionProfile | undefined {
  return sections.find((section) => section.name.toLowerCase() === name.toLowerCase());
}

export function chorusLift(profile: { sections: CraftSectionProfile[] }): number {
  const chorus = sectionNamed(profile.sections, 'Chorus');
  const verse = sectionNamed(profile.sections, 'Verse');
  return chorus && verse ? chorus.amplitude - verse.amplitude : 0;
}

/** Structural and musical validation of the bundled profile set. */
export function validateSongCraftCorpus(raw: unknown): CorpusValidation {
  const issues: string[] = [];
  const genres = new Set<string>();
  const tiers = new Set<ReceptionTier>();
  if (!isRecord(raw) || raw.schema !== 'sonawave.songcraft.v1') {
    return { valid: false, issues: ['schema must be sonawave.songcraft.v1'], genres: [], tiers: [] };
  }
  if (!Array.isArray(raw.profiles) || raw.profiles.length < 5) {
    return { valid: false, issues: ['at least five profiles are required'], genres: [], tiers: [] };
  }
  const ids = new Set<string>();
  for (const entry of raw.profiles) {
    if (!isRecord(entry)) {
      issues.push('profile is not an object');
      continue;
    }
    const id = typeof entry.id === 'string' ? entry.id : '(missing id)';
    if (ids.has(id)) issues.push(`${id}: duplicate id`);
    ids.add(id);
    if (typeof entry.genre === 'string') genres.add(entry.genre);
    else issues.push(`${id}: genre missing`);
    if (typeof entry.reception === 'string' && (TIERS as string[]).includes(entry.reception)) {
      tiers.add(entry.reception as ReceptionTier);
    } else {
      issues.push(`${id}: unknown reception tier`);
    }
    if (!inRange(entry.bpm, 30, 260)) issues.push(`${id}: bpm out of range`);
    if (typeof entry.scaleId !== 'string' || !entry.scaleId) issues.push(`${id}: scaleId missing`);
    if (!Array.isArray(entry.tags) || entry.tags.length === 0) issues.push(`${id}: tags missing`);
    if (
      !Array.isArray(entry.motif) ||
      entry.motif.length < 2 ||
      entry.motif.length > 16 ||
      !entry.motif.every((value) => Number.isInteger(value))
    ) {
      issues.push(`${id}: motif must be 2-16 integer degrees`);
    }
    if (!Array.isArray(entry.voices) || entry.voices.length === 0) issues.push(`${id}: voices missing`);
    if (!Array.isArray(entry.sections) || entry.sections.length < 3) {
      issues.push(`${id}: at least three sections required`);
      continue;
    }
    const sections: CraftSectionProfile[] = [];
    for (const section of entry.sections) {
      if (!isRecord(section) || typeof section.name !== 'string') {
        issues.push(`${id}: malformed section`);
        continue;
      }
      if (!inRange(section.bars, 1, 32)) issues.push(`${id}/${section.name}: bars out of range`);
      for (const field of ['amplitude', 'tension', 'density', 'hook'] as const) {
        if (!inRange(section[field], 0, 1)) issues.push(`${id}/${section.name}: ${field} out of range`);
      }
      sections.push({
        name: section.name,
        bars: Number(section.bars) || 1,
        amplitude: Number(section.amplitude) || 0,
        tension: Number(section.tension) || 0,
        density: Number(section.density) || 0,
        hook: Number(section.hook) || 0,
      });
    }
    if (!sectionNamed(sections, 'Verse') || !sectionNamed(sections, 'Chorus')) {
      issues.push(`${id}: Verse and Chorus are required`);
      continue;
    }
    const lift = chorusLift({ sections });
    if (entry.reception === 'memorable_hook' && lift < 0.15) {
      issues.push(`${id}: memorable profiles need a chorus lift of at least 0.15`);
    }
    if (entry.reception === 'flat_forgettable' && lift >= 0.15) {
      issues.push(`${id}: flat profiles must keep the chorus lift below 0.15`);
    }
    if (
      entry.reception === 'overcrowded_fatiguing' &&
      Math.max(...sections.map((section) => section.density)) < 0.85
    ) {
      issues.push(`${id}: overcrowded profiles need a dense section`);
    }
  }
  for (const tier of TIERS) {
    if (!tiers.has(tier)) issues.push(`missing reception tier ${tier}`);
  }
  if (genres.size < 5) issues.push('at least five genres are required');
  return { valid: issues.length === 0, issues, genres: [...genres], tiers: [...tiers] };
}

/** Deterministic nearest-profile retrieval for a free-text prompt. */
export function matchCraftProfile(prompt: string, corpus: SongCraftCorpus): SongCraftProfile {
  const words = new Set(
    prompt
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 2),
  );
  if (words.size === 0) return corpus.profiles[0];
  let best = corpus.profiles[0];
  let bestScore = -Infinity;
  for (const profile of corpus.profiles) {
    let score = 0;
    for (const tag of profile.tags) if (words.has(tag.toLowerCase())) score += 3;
    for (const word of profile.genre.toLowerCase().split(/[^a-z0-9]+/)) {
      if (words.has(word)) score += 2;
    }
    if (words.has(profile.scaleId.toLowerCase())) score += 2;
    if (profile.reception === 'memorable_hook') score += 2;
    else if (profile.reception === 'slow_burn_classic') score += 1;
    else if (profile.reception === 'overcrowded_fatiguing') score -= 1;
    if (score > bestScore || (score === bestScore && profile.id < best.id)) {
      best = profile;
      bestScore = score;
    }
  }
  return best;
}

export interface ArrangementSection {
  name: string;
  bars: number;
  amplitude: number;
  tension: number;
  density: number;
  hook?: number;
  voices?: number;
}

export interface CraftArrangement {
  bpm: number;
  scaleId: string;
  sections: ArrangementSection[];
  trackCount?: number;
  /** Optional acoustic measurements from the physics suite. */
  physics?: {
    mudMasking?: number;
    overlap?: number;
    brightness?: number;
  };
}

export type CraftFixKind =
  | 'lift-chorus'
  | 'tighten-intro'
  | 'thin-midrange'
  | 'add-breath'
  | 'build-drop';

export interface CraftFixPatch {
  sectionGain?: Record<string, number>;
  velocityScale?: Record<string, number>;
  muteDrumsBars?: [number, number];
  octaveShift?: number;
  cutBars?: { section: string; bars: number };
}

export interface CraftFix {
  kind: CraftFixKind;
  label: string;
  detail: string;
  patch: CraftFixPatch;
}

export interface CraftIssue {
  id: string;
  severity: 'info' | 'warn' | 'fix';
  title: string;
  detail: string;
  fix: CraftFix;
}

export interface CraftAnalysis {
  score: number;
  dynamicLift: number;
  densityRange: number;
  totalBars: number;
  chorusStartBar: number;
  hookBar: number;
  arc: number[];
  issues: CraftIssue[];
  /** 250-800 Hz collision between voices, 0..1. */
  mudMasking: number;
  /** Perceived brightness, 0..1. */
  brightness: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function normaliseSections(sections: ArrangementSection[]): ArrangementSection[] {
  return sections.map((section) => ({
    name: section.name || 'Section',
    bars: Math.max(1, Math.min(32, Math.round(section.bars) || 1)),
    amplitude: clamp01(section.amplitude),
    tension: clamp01(section.tension),
    density: clamp01(section.density),
    hook: clamp01(section.hook ?? section.amplitude * 0.6),
    voices: Math.max(0, Math.round(section.voices ?? section.density * 8)),
  }));
}

/**
 * Compare an arrangement to the song-craft invariants. Every issue carries a
 * concrete, audible patch, so the UI can offer "Lift the chorus" instead of a
 * paragraph of diagnosis.
 */
export function analyzeArrangementCraft(arrangement: CraftArrangement): CraftAnalysis {
  const sections = normaliseSections(
    Array.isArray(arrangement.sections) && arrangement.sections.length > 0
      ? arrangement.sections
      : [{ name: 'Verse', bars: 8, amplitude: 0.4, tension: 0.3, density: 0.4 }],
  );
  const totalBars = sections.reduce((sum, section) => sum + section.bars, 0);
  const amplitudes = sections.map((section) => section.amplitude);
  const densities = sections.map((section) => section.density);
  const maxAmplitude = Math.max(...amplitudes);
  const minAmplitude = Math.min(...amplitudes);
  const densityRange = Math.max(...densities) - Math.min(...densities);
  // "Pre-Chorus" also matches /chorus/, so prefer the exact name first.
  const chorusIndex = (() => {
    const exact = sections.findIndex((section) => section.name.toLowerCase() === 'chorus');
    if (exact >= 0) return exact;
    return sections.findIndex(
      (section) => /chorus/i.test(section.name) && !/pre/i.test(section.name),
    );
  })();
  const verseIndex = sections.findIndex((section) => /verse/i.test(section.name));
  const chorus = sections[chorusIndex >= 0 ? chorusIndex : sections.length - 1];
  const verse = sections[verseIndex >= 0 ? verseIndex : 0];
  const dynamicLift = chorus.amplitude - verse.amplitude;
  const chorusStartBar = sections
    .slice(0, chorusIndex >= 0 ? chorusIndex : 0)
    .reduce((sum, section) => sum + section.bars, 0);
  const hookBar = sections.reduce(
    (best, section, index) => {
      const start = sections.slice(0, index).reduce((sum, item) => sum + item.bars, 0);
      const peak = start + Math.round(section.bars / 2);
      return (section.hook ?? 0) > best.hook ? { hook: section.hook ?? 0, bar: peak } : best;
    },
    { hook: -1, bar: 0 },
  );
  const arc: number[] = [];
  for (const section of sections) {
    for (let bar = 0; bar < section.bars && arc.length < 64; bar++) arc.push(section.amplitude);
  }
  const maxHook = Math.max(...sections.map((section) => section.hook ?? 0));
  const maxDensity = Math.max(...densities);
  const mudMasking = clamp01(arrangement.physics?.mudMasking ?? 0);
  const brightness = clamp01(arrangement.physics?.brightness ?? 0);
  const issues: CraftIssue[] = [];

  if (dynamicLift < 0.12 || maxAmplitude - minAmplitude < 0.15) {
    issues.push({
      id: 'flat-plateau',
      severity: 'warn',
      title: 'The energy stays level',
      detail: 'The chorus does not feel like a release yet.',
      fix: {
        kind: 'lift-chorus',
        label: 'Lift the chorus',
        detail: 'Raise the chorus and pull the verse back so the hook lands.',
        patch: {
          sectionGain: { Chorus: 0.18, Verse: -0.05 },
          velocityScale: { melody: 1.16, sitar: 1.12, bansuri: 1.1 },
          octaveShift: 1,
        },
      },
    });
  }

  if (chorusStartBar > totalBars * 0.38) {
    issues.push({
      id: 'late-chorus',
      severity: 'info',
      title: 'The hook arrives late',
      detail: 'Trim the opening so the first chorus arrives sooner.',
      fix: {
        kind: 'tighten-intro',
        label: 'Get to the hook sooner',
        detail: 'Cut two bars from the intro and repeat the last pre-chorus bar.',
        patch: { cutBars: { section: 'Intro', bars: 2 } },
      },
    });
  }

  if (maxDensity > 0.82 || (arrangement.trackCount ?? 0) > 6) {
    issues.push({
      id: 'midrange-crowding',
      severity: 'warn',
      title: 'The middle is crowded',
      detail: 'Too many voices share the same space in the verse.',
      fix: {
        kind: 'thin-midrange',
        label: 'Let the verse breathe',
        detail: 'Mute the percussion for two bars and soften the melody.',
        patch: {
          muteDrumsBars: [verseIndex >= 0 ? sections.slice(0, verseIndex).reduce((sum, item) => sum + item.bars, 0) : 0, 2],
          velocityScale: { percussion: 0.78, melody: 0.92 },
        },
      },
    });
  }

  if (densityRange < 0.08) {
    issues.push({
      id: 'no-breathing-room',
      severity: 'info',
      title: 'Nothing drops out',
      detail: 'Two bars of space before the chorus would make it hit harder.',
      fix: {
        kind: 'add-breath',
        label: 'Add a breath before the chorus',
        detail: 'Drop the drums for the two bars leading into the hook.',
        patch: { muteDrumsBars: [Math.max(0, chorusStartBar - 2), 2] },
      },
    });
  }

  if (maxHook < 0.5) {
    issues.push({
      id: 'weak-hook',
      severity: 'fix',
      title: 'The hook is not sticky yet',
      detail: 'The chorus melody needs a stronger, higher signature.',
      fix: {
        kind: 'build-drop',
        label: 'Build the drop',
        detail: 'Lift the chorus an octave and push its melody forward.',
        patch: { sectionGain: { Chorus: 0.26 }, octaveShift: 1, velocityScale: { melody: 1.2 } },
      },
    });
  }

  if (mudMasking > 0.3) {
    issues.push({
      id: 'mud-masking',
      severity: 'warn',
      title: 'The middle turns to mud',
      detail: 'Bass, strings and pad all fight for the same air around the verse.',
      fix: {
        kind: 'thin-midrange',
        label: 'Clear the middle',
        detail: 'Lift the lead an octave, soften the strings and ease the bass.',
        patch: { octaveShift: 1, velocityScale: { sitar: 0.82, bass: 0.88 } },
      },
    });
  }

  const penalty = issues.reduce(
    (sum, issue) => sum + (issue.severity === 'fix' ? 0.1 : issue.severity === 'warn' ? 0.06 : 0.03),
    0,
  );
  const score = clamp01(
    0.32 + Math.max(0, dynamicLift) * 0.9 + maxHook * 0.3 + densityRange * 0.25 - penalty,
  );

  return {
    score,
    dynamicLift,
    densityRange,
    totalBars,
    chorusStartBar,
    hookBar: hookBar.bar,
    arc,
    issues,
    mudMasking,
    brightness,
  };
}
