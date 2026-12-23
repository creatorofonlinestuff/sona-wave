/**
 * Deterministic arrangement fallback for the co-pilot.
 *
 * Untrusted request fields are clamped into the arrangement engine's domain
 * before anything is computed. When a remote provider fails (quota, rate limit,
 * outage or timeout) the caller still receives a playable patch, and no
 * provider error text, key or stack trace ever reaches the response.
 */

import {
  buildLocalCopilotPatch,
  type AudienceMode,
  type CorpusNeighborHint,
  type LocalCopilotArrangementPatch,
  type TalaName,
  type VoicedChord,
} from './polyphonicArrangementEngine';

export const ARRANGEMENT_MODES: readonly AudienceMode[] = [
  'songwriter',
  'classical',
  'producer',
  'student',
];

export const ARRANGEMENT_TALAS: readonly TalaName[] = [
  'teentaal',
  'jhaptal',
  'rupak',
  'dadra',
  'keherwa',
];

export interface NormalizedCopilotContext {
  prompt: string;
  mode: AudienceMode;
  tonicPitchClass: number;
  currentProgression: VoicedChord[];
  tala?: TalaName;
  nearestCorpus?: CorpusNeighborHint;
}

export interface ArrangementCopilotResponse {
  ok: true;
  source: 'remote' | 'local-deterministic';
  provider: string;
  reply: string;
  patch: LocalCopilotArrangementPatch;
}

export interface RemoteCopilotReply {
  provider: string;
  reply: string;
  patch?: LocalCopilotArrangementPatch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * The app audience vocabulary uses `indian_classical`; the arrangement engine
 * uses `classical`. Both spellings normalise to the engine's value.
 */
export function toArrangementMode(raw: unknown): AudienceMode {
  if (typeof raw !== 'string') return 'songwriter';
  if (raw === 'indian_classical') return 'classical';
  return (ARRANGEMENT_MODES as readonly string[]).includes(raw)
    ? (raw as AudienceMode)
    : 'songwriter';
}

/** Clamp every untrusted field into a bounded, typed context. */
export function normalizeCopilotContext(raw: unknown): NormalizedCopilotContext {
  const body = isRecord(raw) ? raw : {};

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 1200) : '';

  const rawTonic = Number(body.tonicPitchClass);
  const tonicPitchClass = Number.isFinite(rawTonic)
    ? ((Math.round(rawTonic) % 12) + 12) % 12
    : 0;

  const currentProgression: VoicedChord[] = [];
  if (Array.isArray(body.currentProgression)) {
    for (const item of body.currentProgression.slice(0, 16)) {
      if (!isRecord(item) || !Array.isArray(item.midiNotes)) continue;
      const notes = item.midiNotes
        .map((note) => Number(note))
        .filter((note) => Number.isFinite(note) && note >= 21 && note <= 108)
        .slice(0, 8);
      if (notes.length === 0) continue;
      currentProgression.push({
        symbol:
          typeof item.symbol === 'string' && item.symbol.trim()
            ? item.symbol.trim().slice(0, 48)
            : 'Chord',
        midiNotes: notes,
      });
    }
  }

  const tala =
    typeof body.tala === 'string' &&
    (ARRANGEMENT_TALAS as readonly string[]).includes(body.tala)
      ? (body.tala as TalaName)
      : undefined;

  let nearestCorpus: CorpusNeighborHint | undefined;
  if (isRecord(body.nearestCorpus) && typeof body.nearestCorpus.title === 'string') {
    const title = body.nearestCorpus.title.trim();
    if (title) {
      const tempo = Number(body.nearestCorpus.tempoBpm);
      const distance = Number(body.nearestCorpus.featureDistance);
      nearestCorpus = {
        title: title.slice(0, 120),
        tradition:
          typeof body.nearestCorpus.tradition === 'string'
            ? body.nearestCorpus.tradition.trim().slice(0, 80)
            : 'Open archive',
        keyOrRaga:
          typeof body.nearestCorpus.keyOrRaga === 'string'
            ? body.nearestCorpus.keyOrRaga.trim().slice(0, 60)
            : 'Natural scale',
        tempoBpm: Number.isFinite(tempo) ? clamp(tempo, 40, 240) : 100,
        featureDistance: Number.isFinite(distance) ? Math.max(0, distance) : 0.5,
      };
    }
  }

  return { prompt, mode: toArrangementMode(body.mode), tonicPitchClass, currentProgression, tala, nearestCorpus };
}

/** Build the deterministic patch for any untrusted arrangement context. */
export function buildDeterministicCopilotPatch(raw: unknown): LocalCopilotArrangementPatch {
  const context = normalizeCopilotContext(raw);
  return buildLocalCopilotPatch({
    mode: context.mode,
    tonicPitchClass: context.tonicPitchClass,
    currentProgression: context.currentProgression,
    tala: context.tala,
    nearestCorpus: context.nearestCorpus,
  });
}

/**
 * Try a remote reply first, then always fall back to the local arrangement
 * engine. Upstream failures are swallowed: the response never echoes an error,
 * a provider key or a stack trace.
 */
export async function resolveCopilotWithFallback(
  rawBody: unknown,
  remoteInvoker?: (
    context: NormalizedCopilotContext,
    signal: AbortSignal,
  ) => Promise<RemoteCopilotReply>,
  timeoutMs = 6500,
): Promise<ArrangementCopilotResponse> {
  const context = normalizeCopilotContext(rawBody);
  const localPatch = buildDeterministicCopilotPatch(rawBody);

  if (remoteInvoker) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), clamp(timeoutMs, 1, 60_000));
    try {
      const upstream = await remoteInvoker(context, controller.signal);
      const reply = typeof upstream?.reply === 'string' ? upstream.reply.trim() : '';
      if (reply) {
        return {
          ok: true,
          source: 'remote',
          provider: upstream.provider || 'remote',
          reply,
          patch: upstream.patch ?? localPatch,
        };
      }
    } catch {
      // Quota, rate limit, outage, timeout: fall through to the local engine.
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: true,
    source: 'local-deterministic',
    provider: 'sonawave-local-engine',
    reply: `${localPatch.headline}. ${localPatch.actionSummary} ${localPatch.corpusInspirationNote}`,
    patch: localPatch,
  };
}
