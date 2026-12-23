/**
 * Audience and focus modes.
 *
 * One profile reshapes generation, the piano/guitar overlays and the depth of
 * feedback. The copy here is deliberately musician-facing: no math or backend
 * vocabulary ever reaches the interface. Prahar (time-of-day) windows follow
 * the eight three-hour periods of the Indian classical day, used to colour
 * raga suggestions when the Indian Classical mode is active.
 */

import { getScale } from '../harmony';
import { RAGA_GRAMMAR, ragaGrammarFor, talaMetric } from '../physics/ragaGrammarField';
import type { CraftAnalysis } from '../songCraft';
import type { StudioNote, StudioSong, StudioTrack, StudioVoice } from '../songStudio';
import { swaraForPc } from '../tuning';

export type AudienceMode = 'songwriter' | 'indian_classical' | 'producer' | 'student';

export const AUDIENCE_MODES: AudienceMode[] = [
  'songwriter',
  'indian_classical',
  'producer',
  'student',
];

export interface AudienceProfile {
  id: AudienceMode;
  label: string;
  shortLabel: string;
  blurb: string;
  focus: string[];
  feedbackHint: string;
  generation: {
    densityBias: number;
    registerBias: number;
    preferTala?: string;
    simplify: boolean;
    ensureTracks: StudioVoice[];
  };
  overlays: {
    showDegrees: boolean;
    showSwara: boolean;
    showChordShapes: boolean;
    showFingerings: boolean;
    showAnchors: boolean;
  };
}

export const AUDIENCE_PROFILES: Record<AudienceMode, AudienceProfile> = {
  songwriter: {
    id: 'songwriter',
    label: 'Songwriter / Creator',
    shortLabel: 'Songwriter',
    blurb: 'Singable melody first: hooks, natural words and easy chord shapes.',
    focus: ['Memorable hook', 'Natural lyric phrasing', 'Simple chord shapes'],
    feedbackHint: 'Where the hook lands and how to make it stick.',
    generation: { densityBias: -0.05, registerBias: 2, simplify: false, ensureTracks: ['piano'] },
    overlays: {
      showDegrees: false,
      showSwara: false,
      showChordShapes: true,
      showFingerings: false,
      showAnchors: false,
    },
  },
  indian_classical: {
    id: 'indian_classical',
    label: 'Indian Classical / Fusion',
    shortLabel: 'Classical',
    blurb: 'Raga grammar, tala accents and a tanpura that never leaves.',
    focus: ['Arohana and pakad', 'Tala accent lock', 'Evening prahar colour'],
    feedbackHint: 'Which swara carries the raga and where the tala breathes.',
    generation: { densityBias: 0.05, registerBias: 0, preferTala: 'teentaal', simplify: false, ensureTracks: ['tanpura', 'percussion'] },
    overlays: {
      showDegrees: true,
      showSwara: true,
      showChordShapes: false,
      showFingerings: false,
      showAnchors: true,
    },
  },
  producer: {
    id: 'producer',
    label: 'Producer / Mix-Ready',
    shortLabel: 'Producer',
    blurb: 'Clear space between parts, a real energy arc and stem-ready takes.',
    focus: ['Frequency separation', 'Energy arc', 'Tight rhythmic pocket'],
    feedbackHint: 'What is crowding what, and which part to lift or soften.',
    generation: { densityBias: 0.12, registerBias: -2, simplify: false, ensureTracks: ['bass', 'percussion'] },
    overlays: {
      showDegrees: false,
      showSwara: false,
      showChordShapes: true,
      showFingerings: false,
      showAnchors: false,
    },
  },
  student: {
    id: 'student',
    label: 'Student / Practice',
    shortLabel: 'Student',
    blurb: 'Slow it down, name every degree and practise call and response.',
    focus: ['Scale degrees', 'Call and response', 'Step-by-step fingering'],
    feedbackHint: 'One small thing to practise next, explained gently.',
    generation: { densityBias: -0.18, registerBias: 0, simplify: true, ensureTracks: ['piano'] },
    overlays: {
      showDegrees: true,
      showSwara: true,
      showChordShapes: true,
      showFingerings: true,
      showAnchors: false,
    },
  },
};

export function audienceProfile(id: string | undefined): AudienceProfile {
  return AUDIENCE_PROFILES[id as AudienceMode] ?? AUDIENCE_PROFILES.songwriter;
}

// --- Prahar (time of day) -------------------------------------------------

export interface PraharWindow {
  index: number;
  name: string;
  hint: string;
  ragaHint: string;
  scaleHint: string;
}

const PRAHARS: PraharWindow[] = [
  { index: 1, name: 'First light', hint: 'A quiet, devotional start to the day.', ragaHint: 'Bhairav', scaleHint: 'bhairav' },
  { index: 2, name: 'Morning', hint: 'Warm and open, good for long phrases.', ragaHint: 'Todi', scaleHint: 'charukeshi' },
  { index: 3, name: 'Midday', hint: 'Bright and steady, full of forward motion.', ragaHint: 'Multani', scaleHint: 'charukeshi' },
  { index: 4, name: 'Afternoon', hint: 'The light starts to soften and lean inward.', ragaHint: 'Puriya', scaleHint: 'yaman' },
  { index: 5, name: 'Evening', hint: 'Golden hour: the classic time for Yaman.', ragaHint: 'Yaman', scaleHint: 'yaman' },
  { index: 6, name: 'Night', hint: 'Deep, reflective and slow to unfold.', ragaHint: 'Darbari Kanada', scaleHint: 'bhairavi' },
  { index: 7, name: 'Midnight', hint: 'Meditative and spacious, with long silences.', ragaHint: 'Malkauns', scaleHint: 'bhairavi' },
  { index: 8, name: 'Before dawn', hint: 'A liminal hour, both dark and hopeful.', ragaHint: 'Lalit', scaleHint: 'bhairav' },
];

/** Eight three-hour prahars starting at 06:00. */
export function praharForHour(hour: number): PraharWindow {
  const normalized = ((Math.round(hour) % 24) + 24) % 24;
  const shifted = (normalized - 6 + 24) % 24;
  return PRAHARS[Math.floor(shifted / 3) % 8];
}

// --- Overlays -------------------------------------------------------------

export interface AudienceHighlights {
  mode: AudienceMode;
  scalePcs: number[];
  vadiPc?: number;
  samvadiPc?: number;
  degreeLabels: Map<number, string>;
  chordHint: string;
  talaHint: string;
  fingerHint: string;
}

/** Scale degrees, vadi/samvadi and coaching hints for the piano and guitar. */
export function audienceHighlights(
  mode: AudienceMode,
  options: { scaleId?: string; talaId?: string } = {},
): AudienceHighlights {
  const scaleId = options.scaleId ?? 'yaman';
  const scale = getScale(scaleId);
  const tala = talaMetric(options.talaId ?? 'teentaal');
  const profile = audienceProfile(mode);
  const raga = ragaGrammarFor(scaleId);
  const degreeLabels = new Map<number, string>();
  scale.intervals.forEach((interval, index) => {
    degreeLabels.set(
      interval,
      mode === 'student'
        ? String(index + 1)
        : profile.overlays.showSwara
          ? swaraForPc(interval)
          : String(index + 1),
    );
  });
  return {
    mode,
    scalePcs: scale.intervals,
    vadiPc: profile.overlays.showAnchors ? raga.vadi : undefined,
    samvadiPc: profile.overlays.showAnchors ? raga.samvadi : undefined,
    degreeLabels,
    chordHint: profile.overlays.showChordShapes
      ? 'Chord tones light up on the piano and the guitar neck as the take plays.'
      : 'The raga notes light up on the piano and the guitar neck as the take plays.',
    talaHint: `${tala.name} · ${tala.matras} beats`,
    fingerHint: profile.overlays.showFingerings
      ? 'Fret numbers show where each finger sits; start with one string at a time.'
      : 'Strike lower on a key for a stronger attack.',
  };
}

// --- Generation context ---------------------------------------------------

export interface AudienceContextInput {
  localHour?: number;
  talaId?: string;
  scaleId?: string;
}

/** A compact direction block for the song and co-pilot prompts. */
export function audiencePromptContext(mode: AudienceMode, input: AudienceContextInput = {}): string {
  const profile = audienceProfile(mode);
  const prahar = praharForHour(input.localHour ?? 12);
  const tala = talaMetric(input.talaId ?? 'teentaal');
  const scaleName = getScale(input.scaleId ?? 'yaman').name;
  const lines = [
    `Audience: ${profile.label}. ${profile.blurb}`,
    `Focus: ${profile.focus.join(', ')}.`,
    `Tala: ${tala.name}, ${tala.matras} beats.`,
    `Raga colour: ${scaleName}.`,
  ];
  if (mode === 'indian_classical') {
    lines.push(`Time of day: ${prahar.name} (${prahar.hint}) suggests ${prahar.ragaHint}.`);
  } else {
    lines.push(`Time of day: ${prahar.name}. ${prahar.hint}`);
  }
  if (mode === 'student') lines.push('Keep phrases short and repeatable for practice.');
  if (mode === 'producer') lines.push('Leave a clear pocket for every part and build a real energy arc.');
  if (mode === 'songwriter') lines.push('Make the hook easy to sing and the words easy to say.');
  return lines.join(' ');
}

// --- Song adaptation ------------------------------------------------------

function midi(value: number): number {
  return Math.max(0, Math.min(127, Math.round(value)));
}

function chordTones(song: StudioSong): StudioNote[] {
  const scale = getScale(song.scaleId);
  const notes: StudioNote[] = [];
  let bar = 0;
  for (const section of song.sections) {
    for (let local = 0; local < section.bars; local++) {
      for (const interval of [0, scale.intervals[2] ?? 4, scale.intervals[4] ?? 7]) {
        notes.push({ step: bar * 4, midi: midi(song.rootMidi + interval), length: 2, velocity: 0.38 });
      }
      bar++;
    }
  }
  return notes;
}

function droneNotes(song: StudioSong): StudioNote[] {
  const notes: StudioNote[] = [];
  let bar = 0;
  for (const section of song.sections) {
    for (let local = 0; local < section.bars; local++) {
      notes.push({ step: bar * 4, midi: midi(song.rootMidi - 12), length: 4, velocity: 0.32 });
      notes.push({ step: bar * 4 + 2, midi: midi(song.rootMidi - 5), length: 2, velocity: 0.24 });
      bar++;
    }
  }
  return notes;
}

function bassNotes(song: StudioSong): StudioNote[] {
  const notes: StudioNote[] = [];
  let bar = 0;
  for (const section of song.sections) {
    for (let local = 0; local < section.bars; local++) {
      notes.push({ step: bar * 4, midi: midi(song.rootMidi - 24), length: 3, velocity: 0.6 });
      bar++;
    }
  }
  return notes;
}

function tablaNotes(song: StudioSong, talaId: string): StudioNote[] {
  const tala = talaMetric(talaId);
  const notes: StudioNote[] = [];
  const totalBars = song.sections.reduce((sum, section) => sum + section.bars, 0);
  for (let bar = 0; bar < totalBars; bar++) {
    for (let matra = 0; matra < Math.min(tala.matras, 16); matra++) {
      const weight = tala.weights[matra] ?? 0.5;
      notes.push({
        step: bar * 4 + matra,
        midi: weight >= 2 ? 36 : 38,
        length: 1,
        velocity: Math.min(0.9, 0.3 + weight / 6),
      });
    }
  }
  return notes;
}

function ensureTrack(
  tracks: StudioTrack[],
  voice: StudioVoice,
  id: string,
  gainDb: number,
  notes: StudioNote[],
): StudioTrack[] {
  if (tracks.some((track) => track.voice === voice) || notes.length === 0) return tracks;
  const bounded = notes
    .slice(0, 128)
    .sort((a, b) => a.step - b.step || a.midi - b.midi);
  return [...tracks, { id, voice, gainDb, notes: bounded }];
}

/**
 * Reshape a take for the active audience without ever leaving the studio
 * schema: bounds are clamped, note lists stay sorted and no track is empty.
 */
export function adaptSongForAudience(
  song: StudioSong,
  mode: AudienceMode,
  talaId = 'teentaal',
): StudioSong {
  const profile = audienceProfile(mode);
  let tracks = song.tracks.map((track) => ({
    ...track,
    notes: [...track.notes].sort((a, b) => a.step - b.step || a.midi - b.midi),
  }));
  let bpm = song.bpm;
  let sections = song.sections.map((section) => ({ ...section }));

  if (mode === 'student') {
    bpm = Math.max(50, Math.round(song.bpm * 0.88));
    tracks = tracks.map((track) =>
      track.voice === 'bansuri' || track.voice === 'sitar'
        ? { ...track, notes: track.notes.filter((_, index) => index % 2 === 0 || track.notes.length <= 2) }
        : track,
    );
  }
  if (mode === 'producer') {
    tracks = tracks.map((track) =>
      track.voice === 'sitar' || track.voice === 'piano'
        ? { ...track, gainDb: Math.max(-24, track.gainDb - 1) }
        : track.voice === 'bass'
          ? { ...track, gainDb: Math.min(6, track.gainDb + 1) }
          : track,
    );
  }
  if (mode === 'songwriter') {
    sections = sections.map((section) =>
      /chorus/i.test(section.name)
        ? { ...section, amplitude: Math.min(1, section.amplitude + 0.05), hook: Math.min(1, section.hook + 0.06) }
        : section,
    );
  }
  if (profile.generation.ensureTracks.includes('piano')) {
    tracks = ensureTrack(tracks, 'piano', 'keys', -5, chordTones(song));
  }
  if (profile.generation.ensureTracks.includes('tanpura')) {
    tracks = ensureTrack(tracks, 'tanpura', 'drone', -14, droneNotes(song));
  }
  if (profile.generation.ensureTracks.includes('bass')) {
    tracks = ensureTrack(tracks, 'bass', 'bass', -7, bassNotes(song));
  }
  if (profile.generation.ensureTracks.includes('percussion')) {
    tracks = ensureTrack(tracks, 'percussion', 'tabla', -10, tablaNotes(song, talaId));
  }
  tracks = tracks
    .map((track) => ({ ...track, notes: track.notes.slice(0, 128) }))
    .filter((track) => track.notes.length > 0)
    .slice(0, 8);
  return { ...song, bpm, sections, tracks };
}

// --- Feedback -------------------------------------------------------------

/** Mode-specific coaching from the shared craft analysis. */
export function audienceFeedback(
  mode: AudienceMode,
  analysis: Pick<CraftAnalysis, 'dynamicLift' | 'hookBar' | 'mudMasking' | 'issues'>,
): string[] {
  const lines: string[] = [];
  if (mode === 'songwriter') {
    lines.push(
      analysis.dynamicLift > 0.15
        ? 'The chorus already lifts; repeat the hook once more at the end to make it stick.'
        : 'Pull the verse back a little so the chorus feels like a release.',
    );
  } else if (mode === 'indian_classical') {
    lines.push('Stay on the vadi and samvadi at the turning points; the raga will hold its shape.');
    lines.push('Let the tala breathe: land the phrase on sam, then leave one matra open.');
  } else if (mode === 'producer') {
    lines.push(
      analysis.mudMasking > 0.3
        ? 'The low middle is crowded: lift the lead or soften the strings.'
        : 'The parts have room; keep the bass and kick in their own pocket.',
    );
  } else {
    lines.push('Practise one phrase at a time, slowly, then answer it by ear.');
    lines.push('Watch the degree labels on the piano; they name each step as you play.');
  }
  if (analysis.issues[0]) lines.push(analysis.issues[0].title);
  return lines.slice(0, 3);
}

/** Raga notes used by the overlay for the active scale. */
export function ragaAnchorPcs(scaleId: string): { vadi: number; samvadi: number; name: string } {
  const raga = ragaGrammarFor(scaleId);
  return { vadi: raga.vadi, samvadi: raga.samvadi, name: raga.name };
}

export function ragaNameForScale(scaleId: string): string {
  return RAGA_GRAMMAR[scaleId]?.name ?? ragaGrammarFor(scaleId).name;
}
