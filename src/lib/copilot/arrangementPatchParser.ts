/**
 * Deterministic client ingestion for `/api/copilot` arrangement patches.
 *
 * The server patch is untrusted: pitches, accents and strings are clamped
 * before use. Copy is sanitised so no engineering or DSP vocabulary reaches
 * the musician, and a validated patch can be applied to a Song Studio song as
 * an invertible command.
 */

import {
  createSliceMorphism,
  type StudioMorphism,
} from '../studio/commandRingBuffer';
import {
  STUDIO_JARGON,
  type StudioNote,
  type StudioSong,
  type StudioTrack,
} from '../songStudio';
import { optimizeVoiceLeading } from '../musicMath/spectralVoiceOptimizer';
import type { VoicedChord } from '../studio/polyphonicArrangementEngine';

export interface ValidatedVoicing {
  readonly stemId: string;
  readonly label: string;
  /** Clamped integer note numbers in [24, 96], ascending and unique. */
  readonly pitches: readonly number[];
  /** Clamped dynamic level in [0.05, 1.0]. */
  readonly velocity: number;
}

export interface ValidatedRhythmPattern {
  /** Cycle length in beats/steps, bounded to [1, 32]. */
  readonly cycleLength: number;
  readonly activeSteps: readonly number[];
  readonly stepAccents: readonly number[];
  readonly tala: string | null;
}

export interface ValidatedArrangementPatch {
  readonly headline: string;
  readonly actionSummary: string;
  readonly suggestedVoicings: readonly ValidatedVoicing[];
  readonly rhythmPattern: ValidatedRhythmPattern | null;
  readonly libraryNote: string | null;
}

export interface ParsedCopilotReply {
  readonly replyText: string;
  readonly arrangementPatch: ValidatedArrangementPatch | null;
  readonly isFallback: boolean;
}

export interface StudioArrangementSlice {
  readonly voicings: Record<string, { pitches: number[]; velocity: number }>;
  readonly rhythm: {
    cycleLength: number;
    activeSteps: number[];
    stepAccents: number[];
  } | null;
}

export const MIN_PATCH_PITCH = 24;
export const MAX_PATCH_PITCH = 96;
export const MIN_PATCH_VELOCITY = 0.05;
export const MAX_PATCH_VELOCITY = 1;
const MIN_CYCLE_STEPS = 1;
const MAX_CYCLE_STEPS = 32;

const JARGON_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bMIDI\b/gi, 'note'],
  [/\b(algorithm|heuristic)\b/gi, 'musical feel'],
  [/\b(parameter|vector|tensor|array|payload|schema|JSON|API)\b/gi, 'setting'],
  [/\b(deterministic|stochastic|entropy|Kuramoto|minimax|FFT|STFT|DSP|LUFS|RMS)\b/gi, 'balanced'],
  [/\b(Bark|ERB|Wasserstein|Kantorovich|Tenney|monzo)\b/gi, 'warmth'],
  [/\b(\d+(?:\.\d+)?)\s*(Hz|dB)\b/gi, 'subtle tone'],
  [/\b(corpus|dataset)\b/gi, 'songbook'],
  [/\b(model)\b/gi, 'band'],
  [/\b(weights?)\b/gi, 'feel'],
  [/\b(llm|imdb|telemetry|training|scraping|sentiment)\b/gi, ''],
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Warm, musical copy with every banned term replaced and whitespace collapsed. */
export function sanitizeMusicalCopy(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  let cleaned = raw.trim();
  if (!cleaned) return fallback;

  for (const [pattern, replacement] of JARGON_REPLACEMENTS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  for (const term of STUDIO_JARGON) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '');
  }
  cleaned = cleaned.replace(/\s{2,}/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
  return cleaned || fallback;
}

function parseVoicings(raw: unknown): ValidatedVoicing[] {
  if (!Array.isArray(raw)) return [];
  const result: ValidatedVoicing[] = [];

  raw.slice(0, 8).forEach((item, index) => {
    if (!isRecord(item)) return;
    const source = Array.isArray(item.midiNotes)
      ? item.midiNotes
      : Array.isArray(item.pitches)
        ? item.pitches
        : Array.isArray(item.notes)
          ? item.notes
          : [];

    const pitches = Array.from(
      new Set(
        source
          .filter((note): note is number => typeof note === 'number' && Number.isFinite(note))
          .map((note) => Math.round(clamp(note, MIN_PATCH_PITCH, MAX_PATCH_PITCH))),
      ),
    )
      .sort((a, b) => a - b)
      .slice(0, 8);
    if (pitches.length === 0) return;

    const rawVelocity = Number(item.velocity);
    const velocity = Number(
      clamp(
        Number.isFinite(rawVelocity)
          ? rawVelocity > 1
            ? rawVelocity / 127
            : rawVelocity
          : 0.72,
        MIN_PATCH_VELOCITY,
        MAX_PATCH_VELOCITY,
      ).toFixed(3),
    );

    result.push({
      stemId:
        typeof item.stemId === 'string' && item.stemId.trim()
          ? item.stemId.trim().slice(0, 32)
          : `voice_${index + 1}`,
      label: sanitizeMusicalCopy(item.symbol ?? item.label ?? item.name, `Part ${index + 1}`),
      pitches,
      velocity,
    });
  });

  return result;
}

function parseRhythmPattern(raw: unknown): ValidatedRhythmPattern | null {
  if (!isRecord(raw)) return null;

  const grid = Array.isArray(raw.onsetGrid)
    ? raw.onsetGrid
    : Array.isArray(raw.steps)
      ? raw.steps
      : Array.isArray(raw.activeSteps)
        ? raw.activeSteps
        : null;
  if (!grid) return null;

  const declared = Number(raw.avartanBeats ?? raw.cycleLength ?? raw.beats);
  const cycleLength = Math.round(
    clamp(
      Number.isFinite(declared) && declared > 0 ? declared : grid.length,
      MIN_CYCLE_STEPS,
      MAX_CYCLE_STEPS,
    ),
  );

  const numeric = grid
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    .slice(0, cycleLength);

  const activeSteps: number[] = [];
  const stepAccents: number[] = [];
  numeric.forEach((weight, step) => {
    const bounded = clamp(weight, 0, 1);
    if (bounded > 0.05) {
      activeSteps.push(step);
      stepAccents.push(Number(bounded.toFixed(2)));
    }
  });

  if (activeSteps.length === 0) return null;

  return {
    cycleLength,
    activeSteps,
    stepAccents,
    tala: typeof raw.tala === 'string' ? raw.tala.slice(0, 24) : null,
  };
}

/** Parse an API envelope without dropping `arrangementPatch`. */
export function parseCopilotResponse(payload: unknown): ParsedCopilotReply {
  if (!isRecord(payload)) {
    return {
      replyText: 'Here is a fresh musical idea you can try right in the studio.',
      arrangementPatch: null,
      isFallback: true,
    };
  }

  const rawPatch = payload.arrangementPatch;
  const patchRecord = isRecord(rawPatch) ? rawPatch : null;

  const replyText = sanitizeMusicalCopy(
    payload.reply ?? patchRecord?.headline ?? patchRecord?.actionSummary,
    'Try opening up the harmony and locking the pulse into a warmer pocket.',
  );

  const isFallback = Boolean(
    payload.provider === 'local' || payload.fallback === true || payload.isFallback === true,
  );

  if (!patchRecord) return { replyText, arrangementPatch: null, isFallback };

  const suggestedVoicings = parseVoicings(patchRecord.suggestedVoicings);
  const rhythmPattern = parseRhythmPattern(patchRecord.rhythmPattern);
  if (suggestedVoicings.length === 0 && rhythmPattern === null) {
    return { replyText, arrangementPatch: null, isFallback };
  }

  return {
    replyText,
    isFallback,
    arrangementPatch: {
      headline: sanitizeMusicalCopy(patchRecord.headline, 'Fresh harmony and rhythm groove'),
      actionSummary: sanitizeMusicalCopy(
        patchRecord.actionSummary,
        'Updates your chord voicings and rhythmic pulse in one tap.',
      ),
      suggestedVoicings,
      rhythmPattern,
      libraryNote: patchRecord.corpusInspirationNote
        ? sanitizeMusicalCopy(patchRecord.corpusInspirationNote, '')
        : null,
    },
  };
}

/** The mutable slice an arrangement patch touches. */
export function arrangementSliceFromPatch(patch: ValidatedArrangementPatch): StudioArrangementSlice {
  const voicings: StudioArrangementSlice['voicings'] = {};
  for (const voicing of patch.suggestedVoicings) {
    voicings[voicing.stemId] = { pitches: [...voicing.pitches], velocity: voicing.velocity };
  }
  return {
    voicings,
    rhythm: patch.rhythmPattern
      ? {
          cycleLength: patch.rhythmPattern.cycleLength,
          activeSteps: [...patch.rhythmPattern.activeSteps],
          stepAccents: [...patch.rhythmPattern.stepAccents],
        }
      : null,
  };
}

const COPILOT_VOICE_TRACK_ID = 'copilot-voices';
const COPILOT_PULSE_TRACK_ID = 'copilot-pulse';

/** Octave placements that keep the patch's pitch classes but move smoothly. */
function voicingCandidates(pitches: readonly number[]): VoicedChord[] {
  const candidates: VoicedChord[] = [];
  for (const shift of [-24, -12, 0, 12, 24]) {
    const shifted = Array.from(
      new Set(pitches.map((pitch) => Math.round(Math.min(96, Math.max(24, pitch + shift))))),
    ).sort((a, b) => a - b);
    if (shifted.length > 0) {
      candidates.push({ symbol: 'voice', midiNotes: shifted });
    }
  }
  return candidates;
}

/**
 * Fold a validated patch into a song: one piano-style voicing track and one
 * pulse track, replacing only previous co-pilot tracks. Voicings are smoothed
 * against the previous chord so the transition stays neo-Riemannian-smooth.
 */
export function applyArrangementPatchToSong(
  song: StudioSong,
  patch: ValidatedArrangementPatch,
): StudioSong {
  const keptTracks = song.tracks.filter(
    (track) => track.id !== COPILOT_VOICE_TRACK_ID && track.id !== COPILOT_PULSE_TRACK_ID,
  );

  const voiceNotes: StudioNote[] = [];
  let previous: VoicedChord = {
    symbol: 'anchor',
    midiNotes: song.tracks
      .flatMap((track) => track.notes.map((note) => note.midi))
      .slice(-4)
      .sort((a, b) => a - b),
  };
  if (previous.midiNotes.length === 0) previous = { symbol: 'anchor', midiNotes: [48, 55, 60, 64] };

  patch.suggestedVoicings.forEach((voicing, index) => {
    const choice = optimizeVoiceLeading(previous, voicingCandidates(voicing.pitches));
    const midiNotes = choice?.best.midiNotes ?? [...voicing.pitches];
    previous = { symbol: voicing.label, midiNotes };
    for (const pitch of midiNotes) {
      voiceNotes.push({
        step: index * 4,
        midi: pitch,
        length: 4,
        velocity: voicing.velocity,
      });
    }
  });
  if (voiceNotes.length > 0) {
    keptTracks.push({
      id: COPILOT_VOICE_TRACK_ID,
      voice: 'piano',
      gainDb: -3,
      notes: voiceNotes.slice(0, 48),
    });
  }

  if (patch.rhythmPattern) {
    const pulseNotes: StudioNote[] = patch.rhythmPattern.activeSteps
      .slice(0, 32)
      .map((step, index) => ({
        step,
        midi: step % patch.rhythmPattern!.cycleLength === 0 ? 36 : 42,
        length: 1,
        velocity: patch.rhythmPattern!.stepAccents[index],
      }));
    if (pulseNotes.length > 0) {
      keptTracks.push({
        id: COPILOT_PULSE_TRACK_ID,
        voice: 'percussion',
        gainDb: -6,
        notes: pulseNotes,
      });
    }
  }

  return {
    ...song,
    tracks: keptTracks.slice(0, 12) as StudioTrack[],
    sections: song.sections.map((section) => ({
      ...section,
      hook: Math.min(1, section.hook + 0.04 * patch.suggestedVoicings.length),
    })),
  };
}

/** Invertible song morphism for one-tap apply / undo of a patch. */
export function buildSongPatchMorphism(params: {
  song: StudioSong;
  patch: ValidatedArrangementPatch;
}): StudioMorphism<StudioSong> {
  const nextSong = applyArrangementPatchToSong(params.song, params.patch);
  return createSliceMorphism<StudioSong, StudioSong>({
    id: `copilot_patch_${Date.now()}`,
    label: `Applied "${params.patch.headline}"`,
    select: (state) => state,
    patch: (_state, next) => next,
    nextSlice: nextSong,
  });
}
