/**
 * Song Studio domain logic.
 *
 * A generated song is a small, strictly validated object: sections with
 * musical trajectories plus playable note patterns per voice. Everything is
 * clampable, serialisable into a bounded URL hash, and fixable with one-click
 * musical patches. Provider output is untrusted input here.
 */

import { getScale } from './harmony';
import { hashString, mulberry32 } from './random';
import {
  CraftAnalysis,
  CraftFix,
  CraftSectionProfile,
  SongCraftProfile,
  analyzeArrangementCraft,
} from './songCraft';
import {
  MaskingReport,
  harmonicPartials,
  maskingOverlap,
} from './physics/spectralAnalysis';

export type StudioVoice = 'bansuri' | 'sitar' | 'piano' | 'bass' | 'percussion' | 'tanpura';

export interface StudioNote {
  step: number;
  midi: number;
  length: number;
  velocity: number;
}

export interface StudioTrack {
  id: string;
  voice: StudioVoice;
  gainDb: number;
  notes: StudioNote[];
}

export interface StudioSection {
  name: string;
  bars: number;
  amplitude: number;
  tension: number;
  density: number;
  hook: number;
}

export interface StudioLyric {
  section: string;
  text: string;
}

export interface StudioSong {
  schema: 'sonawave.song.v1';
  title: string;
  prompt: string;
  bpm: number;
  scaleId: string;
  rootMidi: number;
  seed: number;
  sections: StudioSection[];
  tracks: StudioTrack[];
  lyrics: StudioLyric[];
}

export interface StudioContext {
  scaleId?: string;
  rootMidi?: number;
  bpm?: number;
  seed?: number;
  /** Active audience mode id, used to reshape the take. */
  audience?: string;
  /** Listener's local hour, 0-23, for time-of-day colour. */
  localHour?: number;
}

const VOICES: StudioVoice[] = ['bansuri', 'sitar', 'piano', 'bass', 'percussion', 'tanpura'];
const SECTION_ORDER = ['Intro', 'Verse', 'Pre-Chorus', 'Chorus', 'Bridge', 'Outro'];

/** Words that must never reach the musician-facing UI. */
export const STUDIO_JARGON = [
  'json',
  'dataset',
  'imdb',
  'api',
  'model',
  'weights',
  'corpus',
  'telemetry',
  'algorithm',
  'vector',
  'llm',
  'heuristic',
  'sentiment',
  'training',
  'scraping',
] as const;

const COPY_REPLACEMENTS: Record<string, string> = {
  json: '',
  dataset: 'songbook',
  imdb: '',
  api: '',
  model: 'band',
  weights: 'feel',
  corpus: 'songbook',
  telemetry: '',
  algorithm: 'arrangement',
  vector: 'shape',
  llm: '',
  heuristic: 'rule of thumb',
  sentiment: 'mood',
  training: '',
  scraping: '',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function numeric(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Remove technical vocabulary from any user-visible string. */
export function sanitizeCopy(text: string): string {
  let output = String(text ?? '');
  for (const word of STUDIO_JARGON) {
    output = output.replace(
      new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'),
      COPY_REPLACEMENTS[word] ?? '',
    );
  }
  return output.replace(/\s{2,}/g, ' ').trim();
}

export function hasStudioJargon(text: string): boolean {
  const lower = text.toLowerCase();
  return STUDIO_JARGON.some((word) => new RegExp(`\\b${word}\\b`).test(lower));
}

function clampNote(raw: unknown): StudioNote | null {
  if (!isRecord(raw)) return null;
  const midi = numeric(raw.midi, Number.NaN);
  if (!Number.isFinite(midi)) return null;
  const rawVelocity = numeric(raw.velocity, 0.72);
  return {
    step: Math.round(clamp(numeric(raw.step, 0), 0, 255)),
    midi: Math.round(clamp(midi, 0, 127)),
    length: Math.round(clamp(numeric(raw.length, 1), 1, 64)),
    velocity: clamp(rawVelocity > 1 ? rawVelocity / 127 : rawVelocity, 0, 1),
  };
}

function clampSection(raw: unknown, index: number): StudioSection | null {
  if (!isRecord(raw)) return null;
  const name = sanitizeCopy(
    typeof raw.name === 'string' && raw.name.trim()
      ? raw.name
      : SECTION_ORDER[index % SECTION_ORDER.length],
  ).slice(0, 24);
  return {
    name: name || SECTION_ORDER[index % SECTION_ORDER.length],
    bars: Math.round(clamp(numeric(raw.bars, 4), 1, 32)),
    amplitude: clamp(numeric(raw.amplitude, 0.45), 0, 1),
    tension: clamp(numeric(raw.tension, 0.35), 0, 1),
    density: clamp(numeric(raw.density, 0.4), 0, 1),
    hook: clamp(numeric(raw.hook, 0.3), 0, 1),
  };
}

function clampTrack(raw: unknown, index: number): StudioTrack | null {
  if (!isRecord(raw)) return null;
  const voice =
    typeof raw.voice === 'string' && (VOICES as string[]).includes(raw.voice)
      ? (raw.voice as StudioVoice)
      : null;
  if (!voice) return null;
  const notes = Array.isArray(raw.notes)
    ? raw.notes.map(clampNote).filter((note): note is StudioNote => note !== null).slice(0, 128)
    : [];
  if (notes.length === 0) return null;
  return {
    id: sanitizeCopy(typeof raw.id === 'string' ? raw.id : `${voice}-${index}`).slice(0, 24) || `${voice}-${index}`,
    voice,
    gainDb: Math.round(clamp(numeric(raw.gainDb, 0), -24, 6)),
    notes: notes.sort((a, b) => a.step - b.step || a.midi - b.midi),
  };
}

/** Strictly validate untrusted provider output into the studio schema. */
export function clampStudioSong(raw: unknown, context: StudioContext = {}): StudioSong | null {
  if (!isRecord(raw)) return null;
  const candidate = isRecord(raw.song) ? raw.song : raw;
  const sections = Array.isArray(candidate.sections)
    ? candidate.sections.map(clampSection).filter((section): section is StudioSection => section !== null).slice(0, 12)
    : [];
  const tracks = Array.isArray(candidate.tracks)
    ? candidate.tracks.map(clampTrack).filter((track): track is StudioTrack => track !== null).slice(0, 8)
    : [];
  if (sections.length === 0 || tracks.length === 0) return null;
  const lyrics = Array.isArray(candidate.lyrics)
    ? candidate.lyrics
        .flatMap((entry) => {
          if (!isRecord(entry) || typeof entry.text !== 'string') return [];
          const text = sanitizeCopy(entry.text).slice(0, 140);
          return text ? [{ section: sanitizeCopy(String(entry.section ?? 'Verse')).slice(0, 24), text }] : [];
        })
        .slice(0, 12)
    : [];
  const scaleId =
    typeof candidate.scaleId === 'string' && candidate.scaleId.trim()
      ? candidate.scaleId.trim().slice(0, 48)
      : context.scaleId ?? 'yaman';
  return {
    schema: 'sonawave.song.v1',
    title: sanitizeCopy(typeof candidate.title === 'string' ? candidate.title : 'Untitled session').slice(0, 64) || 'Untitled session',
    prompt: sanitizeCopy(typeof candidate.prompt === 'string' ? candidate.prompt : '').slice(0, 240),
    bpm: Math.round(clamp(numeric(candidate.bpm, context.bpm ?? 96), 40, 220)),
    scaleId,
    rootMidi: Math.round(clamp(numeric(candidate.rootMidi, context.rootMidi ?? 60), 0, 127)),
    seed: Math.abs(Math.round(numeric(candidate.seed, context.seed ?? 1))) % 2_147_483_647,
    sections,
    tracks,
    lyrics,
  };
}

/** Deterministic playable song derived from a craft profile. */
export function deterministicSong({
  prompt,
  context = {},
  profile,
}: {
  prompt: string;
  context?: StudioContext;
  profile: SongCraftProfile;
}): StudioSong {
  const scaleId = context.scaleId ?? profile.scaleId;
  const scale = getScale(scaleId);
  const rootMidi = Math.round(clamp(context.rootMidi ?? 62, 0, 127));
  const bpm = Math.round(clamp(context.bpm ?? profile.bpm, 40, 220));
  const seed = Math.abs(Math.round(context.seed ?? hashString(prompt || profile.id))) % 2_147_483_647;
  const rng = mulberry32(seed);
  const sections: StudioSection[] = profile.sections.map((section: CraftSectionProfile) => ({
    name: section.name,
    bars: section.bars,
    amplitude: section.amplitude,
    tension: section.tension,
    density: section.density,
    hook: section.hook,
  }));
  const motif = profile.motif.length > 0 ? profile.motif : [0, 2, 4, 7];
  const melody: StudioNote[] = [];
  const sitar: StudioNote[] = [];
  const bass: StudioNote[] = [];
  const percussion: StudioNote[] = [];
  let bar = 0;
  sections.forEach((section, sectionIndex) => {
    const stepsPerBar = 4;
    for (let localBar = 0; localBar < section.bars; localBar++) {
      const baseStep = (bar + localBar) * stepsPerBar;
      const degree = motif[(bar + localBar) % motif.length] % Math.max(1, scale.intervals.length);
      const midi = rootMidi + 12 + (scale.intervals[degree] ?? 0);
      melody.push({
        step: baseStep,
        midi,
        length: Math.max(1, Math.round(2 + section.amplitude * 2)),
        velocity: clamp(0.45 + section.amplitude * 0.5, 0.05, 1),
      });
      if (section.density > 0.35) {
        sitar.push({
          step: baseStep + 1,
          midi: midi + 12,
          length: 1,
          velocity: clamp(0.3 + section.density * 0.5, 0.05, 1),
        });
      }
      if (section.density > 0.25) {
        bass.push({
          step: baseStep,
          midi: rootMidi - 12 + (scale.intervals[0] ?? 0),
          length: 2,
          velocity: clamp(0.4 + section.amplitude * 0.4, 0.05, 1),
        });
      }
      if (section.density > 0.5 && (localBar + sectionIndex) % 2 === 0) {
        percussion.push({ step: baseStep, midi: 36, length: 1, velocity: 0.8 });
        percussion.push({ step: baseStep + 2, midi: 38, length: 1, velocity: 0.55 });
      }
      if (rng() > 0.82) {
        sitar.push({ step: baseStep + 3, midi: midi + 7, length: 1, velocity: 0.4 });
      }
    }
    bar += section.bars;
  });
  const tracks = (
    [
      { id: 'lead', voice: 'bansuri', gainDb: 0, notes: melody },
      { id: 'strings', voice: 'sitar', gainDb: -4, notes: sitar },
      { id: 'bass', voice: 'bass', gainDb: -6, notes: bass },
      { id: 'percussion', voice: 'percussion', gainDb: -8, notes: percussion },
    ] satisfies StudioTrack[]
  ).filter((track) => track.notes.length > 0);
  return {
    schema: 'sonawave.song.v1',
    title: sanitizeCopy(prompt.trim().slice(0, 54) || profile.name).slice(0, 64) || profile.name,
    prompt: sanitizeCopy(prompt).slice(0, 240),
    bpm,
    scaleId,
    rootMidi,
    seed,
    sections,
    tracks,
    lyrics: [],
  };
}

/** MIDI note number to equal-tempered frequency in Hz. */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (Math.max(0, Math.min(127, midi)) - 69) / 12);
}

/**
 * Critical-band collisions between the song's voices, derived from each
 * track's first playable note and its harmonic series.
 */
export function studioMasking(song: StudioSong): MaskingReport {
  const tracks = song.tracks
    .map((track) => {
      const note = track.notes[0];
      return {
        id: track.id,
        level: note ? Math.max(0.05, note.velocity) : 0,
        frequencies: note ? harmonicPartials(midiToHz(note.midi), 6) : [],
      };
    })
    .filter((track) => track.frequencies.length > 0);
  return maskingOverlap(tracks);
}

export function analyzeStudioSong(song: StudioSong): CraftAnalysis {
  const masking = studioMasking(song);
  return analyzeArrangementCraft({
    bpm: song.bpm,
    scaleId: song.scaleId,
    sections: song.sections,
    trackCount: song.tracks.length,
    physics: { mudMasking: masking.mudZone, overlap: masking.overlap },
  });
}

/** Apply an audible craft fix to a song without mutating the original. */
export function applyStudioFix(song: StudioSong, fix: CraftFix): StudioSong {
  let sections = song.sections.map((section) => ({ ...section }));
  let tracks = song.tracks.map((track) => ({ ...track, notes: track.notes.map((note) => ({ ...note })) }));
  const patch = fix.patch;
  if (patch.sectionGain) {
    sections = sections.map((section) => {
      const gain = Object.entries(patch.sectionGain ?? {}).find(([name]) =>
        section.name.toLowerCase().includes(name.toLowerCase()),
      )?.[1];
      return gain ? { ...section, amplitude: clamp(section.amplitude + gain, 0, 1) } : section;
    });
  }
  if (patch.cutBars) {
    const target = patch.cutBars;
    sections = sections.map((section) =>
      section.name.toLowerCase().includes(target.section.toLowerCase())
        ? { ...section, bars: Math.max(1, section.bars - target.bars) }
        : section,
    );
  }
  if (patch.muteDrumsBars) {
    const [startBar, count] = patch.muteDrumsBars;
    const stepsPerBar = 4;
    tracks = tracks.map((track) =>
      track.voice === 'percussion'
        ? {
            ...track,
            notes: track.notes.filter(
              (note) =>
                note.step < startBar * stepsPerBar ||
                note.step >= (startBar + count) * stepsPerBar,
            ),
          }
        : track,
    );
  }
  if (patch.velocityScale) {
    tracks = tracks.map((track) => {
      const scale = patch.velocityScale?.[track.voice] ?? patch.velocityScale?.melody;
      return scale
        ? { ...track, notes: track.notes.map((note) => ({ ...note, velocity: clamp(note.velocity * scale, 0, 1) })) }
        : track;
    });
  }
  if (patch.octaveShift) {
    tracks = tracks.map((track) =>
      track.voice === 'bansuri' || track.voice === 'sitar'
        ? { ...track, notes: track.notes.map((note) => ({ ...note, midi: Math.round(clamp(note.midi + 12 * patch.octaveShift!, 0, 127)) })) }
        : track,
    );
  }
  return { ...song, sections, tracks };
}

// --- Compact URL encoding -------------------------------------------------

export const MAX_STUDIO_TOKEN = 6000;

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Pack a song into a bounded, URL-safe token (sections + tracks + lyrics). */
export function encodeStudioSong(song: StudioSong): string {
  const payload = {
    v: 1,
    t: song.title,
    p: song.prompt,
    b: song.bpm,
    s: song.scaleId,
    r: song.rootMidi,
    d: song.seed,
    g: song.sections.map((section) => [
      section.name,
      section.bars,
      Math.round(section.amplitude * 100),
      Math.round(section.tension * 100),
      Math.round(section.density * 100),
      Math.round(section.hook * 100),
    ]),
    k: song.tracks.map((track) => [
      track.voice,
      track.gainDb,
      track.notes.flatMap((note) => [
        note.step,
        note.midi,
        note.length,
        Math.round(note.velocity * 127),
      ]),
    ]),
    y: song.lyrics.map((line) => [line.section, line.text]),
  };
  return base64UrlEncode(JSON.stringify(payload));
}

export function decodeStudioSong(token: string): StudioSong | null {
  if (typeof token !== 'string' || token.length === 0 || token.length > MAX_STUDIO_TOKEN) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(token)) as Record<string, unknown>;
    if (parsed.v !== 1) return null;
    const sections = Array.isArray(parsed.g)
      ? parsed.g.map((entry, index) =>
          Array.isArray(entry)
            ? clampSection(
                {
                  name: entry[0],
                  bars: entry[1],
                  amplitude: Number(entry[2]) / 100,
                  tension: Number(entry[3]) / 100,
                  density: Number(entry[4]) / 100,
                  hook: Number(entry[5]) / 100,
                },
                index,
              )
            : null,
        )
      : [];
    const tracks = Array.isArray(parsed.k)
      ? parsed.k.map((entry, index) => {
          if (!Array.isArray(entry)) return null;
          const flat = Array.isArray(entry[2]) ? entry[2] : [];
          const notes: unknown[] = [];
          for (let i = 0; i + 3 < flat.length; i += 4) {
            notes.push({
              step: flat[i],
              midi: flat[i + 1],
              length: flat[i + 2],
              velocity: Number(flat[i + 3]) / 127,
            });
          }
          return clampTrack({ id: `${entry[0]}-${index}`, voice: entry[0], gainDb: entry[1], notes }, index);
        })
      : [];
    return clampStudioSong({
      title: parsed.t,
      prompt: parsed.p,
      bpm: parsed.b,
      scaleId: parsed.s,
      rootMidi: parsed.r,
      seed: parsed.d,
      sections: sections.filter((section): section is StudioSection => section !== null),
      tracks: tracks.filter((track): track is StudioTrack => track !== null),
      lyrics: Array.isArray(parsed.y)
        ? parsed.y.flatMap((line) =>
            Array.isArray(line) && typeof line[1] === 'string'
              ? [{ section: String(line[0] ?? 'Verse'), text: line[1] }]
              : [],
          )
        : [],
    });
  } catch {
    return null;
  }
}

/** Merge a song token into an existing `#s=...` session hash. */
export function studioHash(existingHash: string, song: StudioSong): string {
  const base = (existingHash || '').replace(/^#/, '');
  const params = base
    .split('&')
    .filter((part) => part && !part.startsWith('song='))
    .join('&');
  const token = encodeStudioSong(song);
  return params ? `${params}&song=${token}` : `song=${token}`;
}

export function studioSongFromUrlHash(hash: string): StudioSong | null {
  const match = String(hash ?? '').match(/[#&]song=([^&]+)/);
  return match ? decodeStudioSong(match[1]) : null;
}
