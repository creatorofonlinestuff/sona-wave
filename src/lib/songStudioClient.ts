/**
 * Client glue for Song Studio.
 *
 * Generation always succeeds: the server cascade is tried first, and any
 * failure (no network, provider outage, malformed answer) falls back to the
 * same deterministic corpus-grounded composer the API uses. The result is
 * validated through the studio schema either way.
 */

import corpusRaw from '../../data/song-craft-profiles.json';
import {
  SongCraftCorpus,
  CraftFix,
  SongCraftProfile,
  analyzeArrangementCraft,
  matchCraftProfile,
} from './songCraft';
import {
  StudioContext,
  StudioLyric,
  StudioSong,
  applyStudioFix,
  clampStudioSong,
  deterministicSong,
} from './songStudio';
import { TALAS, getTala, scoreProsody } from './physics/prosodySync';
import { AudienceMode, adaptSongForAudience } from './studio/audienceProfiles';

export const SONG_CRAFT_CORPUS = corpusRaw as unknown as SongCraftCorpus;

export const QUICK_CHIPS: Array<{ id: string; label: string; prompt: string }> = [
  { id: 'monsoon', label: 'Monsoon Yaman Fusion', prompt: ' monsoon yaman sitar bansuri fusion' },
  { id: 'lofi', label: 'Late-Night Lo-Fi Pulse', prompt: 'late night lo-fi rain window warm pulse' },
  { id: 'anthem', label: 'Anthemic Lift', prompt: 'anthemic uplifting chorus neon drive hook' },
  { id: 'dawn', label: 'Dawn Raga', prompt: 'dawn devotional raga flute sitar tanpura' },
  { id: 'electric', label: 'Electric Monsoon', prompt: 'electric synthwave monsoon tabla bass night' },
];

const FALLBACK_WORDS = ['morning', 'river', 'light', 'open', 'sky', 'slow', 'gold'];

function promptWords(prompt: string): string[] {
  const words = String(prompt ?? '')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length >= 3 && !['the', 'and', 'with', 'into', 'from'].includes(word));
  return words.length > 0 ? words : FALLBACK_WORDS;
}

function titleCase(text: string): string {
  return text
    .split(' ')
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

/** Deterministic, tala-aware lyric line for every section. */
export function writeStudioLyrics(song: StudioSong, prompt: string, talaId = 'teentaal'): StudioLyric[] {
  const words = promptWords(prompt);
  const tala = getTala(talaId);
  return song.sections.map((section, index) => {
    const count = Math.max(3, Math.min(7, Math.round(3 + section.density * 4)));
    const line = Array.from({ length: count }, (_, offset) => words[(index * 2 + offset) % words.length]).join(' ');
    // The prosody report is what the rhythm engine uses; the text stays singable.
    const report = scoreProsody(line, { tala, subdivision: section.density > 0.6 ? 2 : 1 });
    const trimmed = report.placements
      .filter((placement) => placement.strength > 0 || placement.openness > 0.5)
      .map((placement) => placement.syllable)
      .join(' ');
    return { section: section.name, text: titleCase(trimmed || line) };
  });
}

/**
 * Deterministic composer shared by the client fallback and the API fallback.
 * It grounds the song in a corpus profile, adds lyrics, then applies the
 * audible fixes the craft analyzer recommends (mud, flat chorus, weak hook).
 */
export function craftStudioSong({
  prompt,
  context = {},
  profile,
  talaId = 'teentaal',
  audience,
}: {
  prompt: string;
  context?: StudioContext;
  profile?: SongCraftProfile;
  talaId?: string;
  audience?: AudienceMode;
}): StudioSong {
  const chosen = profile ?? matchCraftProfile(prompt, SONG_CRAFT_CORPUS);
  const base = deterministicSong({ prompt, context, profile: chosen });
  const shaped = audience ? adaptSongForAudience(base, audience, talaId) : base;
  return polishStudioSong(shaped, prompt || chosen.name, talaId);
}

/**
 * Validate and musically polish any song (local or provider):
 * fill missing lyrics, then apply audible fixes for mud, a flat chorus and a
 * weak hook. Every patch is bounded by the studio schema.
 */
export function polishStudioSong(song: StudioSong, prompt: string, talaId = 'teentaal'): StudioSong {
  let next = song.lyrics.length > 0 ? song : { ...song, lyrics: writeStudioLyrics(song, prompt, talaId) };

  const analysis = analyzeArrangementCraft({
    bpm: next.bpm,
    scaleId: next.scaleId,
    sections: next.sections,
    trackCount: next.tracks.length,
  });
  const priority = ['mud-masking', 'flat-plateau', 'weak-hook', 'midrange-crowding'];
  for (const id of priority) {
    const issue = analysis.issues.find((entry) => entry.id === id);
    if (issue) next = applyStudioFix(next, issue.fix);
  }
  return next;
}

/** The most useful one-click lift for the current song, if any. */
export function suggestedStudioFix(song: StudioSong): CraftFix | null {
  const analysis = analyzeArrangementCraft({
    bpm: song.bpm,
    scaleId: song.scaleId,
    sections: song.sections,
    trackCount: song.tracks.length,
  });
  const order = ['mud-masking', 'flat-plateau', 'weak-hook', 'midrange-crowding', 'no-breathing-room', 'late-chorus'];
  for (const id of order) {
    const issue = analysis.issues.find((entry) => entry.id === id);
    if (issue) return issue.fix;
  }
  return analysis.issues[0]?.fix ?? null;
}

export interface StudioGenerationInput {
  prompt: string;
  context?: StudioContext;
  talaId?: string;
  byok?: { provider: string; key: string } | null;
  endpoint?: string;
  audience?: AudienceMode;
  localHour?: number;
}

export interface StudioGenerationResult {
  song: StudioSong;
  source: 'server' | 'local';
  provider: string;
  latencyMs: number;
  error?: string;
}

/**
 * Ask the server cascade for a song, then always fall back to the local
 * composer. The studio never shows an empty state or a dead endpoint.
 */
export async function generateStudioSong(input: StudioGenerationInput): Promise<StudioGenerationResult> {
  const started = Date.now();
  const configuredEndpoint = (import.meta as unknown as { env?: Record<string, string | undefined> })
    .env?.VITE_SONG_STUDIO_ENDPOINT;
  const localRuntime =
    typeof window !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  const endpoint = input.endpoint ?? configuredEndpoint ?? (localRuntime ? null : '/api/song-studio');
  if (endpoint && typeof fetch === 'function') {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: input.prompt,
          context: {
            ...input.context,
            ...(input.audience ? { audience: input.audience } : {}),
            ...(input.localHour !== undefined ? { localHour: input.localHour } : {}),
          },
          talaId: input.talaId ?? 'teentaal',
          ...(input.byok ? { byok: input.byok } : {}),
        }),
      });
      if (response.ok) {
        const payload = (await response.json()) as { song?: unknown; provider?: unknown };
        const song = clampStudioSong(payload.song, input.context);
        if (song) {
          return {
            song,
            source: 'server',
            provider: typeof payload.provider === 'string' ? payload.provider : 'server',
            latencyMs: Date.now() - started,
          };
        }
      }
    } catch {
      // Network or provider failure: fall through to the local composer.
    }
  }
  const song = craftStudioSong({
    prompt: input.prompt,
    context: input.context,
    talaId: input.talaId,
    audience: input.audience,
  });
  return {
    song,
    source: 'local',
    provider: 'local',
    latencyMs: Date.now() - started,
    error: 'Using the built-in composer',
  };
}

export interface ArcBar {
  bar: number;
  energy: number;
  section: string;
  /** 250-800 Hz crowding estimate for this bar, 0..1. */
  crowding: number;
  isHook: boolean;
}

/** Bar-by-bar ribbon data: energy, section, crowding and hook arrival. */
export function studioArcBars(song: StudioSong, mudMasking = 0): ArcBar[] {
  const analysis = analyzeArrangementCraft({
    bpm: song.bpm,
    scaleId: song.scaleId,
    sections: song.sections,
    trackCount: song.tracks.length,
    physics: { mudMasking },
  });
  const bars: ArcBar[] = [];
  let cursor = 0;
  for (const section of song.sections) {
    for (let local = 0; local < section.bars; local++) {
      const energy = analysis.arc[cursor] ?? section.amplitude;
      bars.push({
        bar: cursor,
        energy,
        section: section.name,
        crowding: Math.max(0, Math.min(1, mudMasking * (0.6 + section.density * 0.6))),
        isHook: cursor === analysis.hookBar,
      });
      cursor++;
    }
  }
  return bars;
}

export const STUDIO_TALAS = TALAS;
