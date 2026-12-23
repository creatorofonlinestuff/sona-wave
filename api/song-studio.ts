/**
 * /api/song-studio - multi-provider song generation gateway (Vercel Edge).
 *
 * Provider cascade: Gemini -> OpenAI -> Mistral -> OpenRouter -> local
 * composer. Gemini leads because it answers fastest in production; providers
 * that return 402/429/503 are tripped on a rolling circuit breaker for a
 * cooldown window so later requests skip them instead of burning the budget.
 *
 * A session-only BYOK key, when supplied, is tried first and never logged or
 * echoed. Every answer is validated through sonawave.song.v1 clamping, then
 * polished (lyrics, mud masking, chorus contrast) before it leaves the
 * function. When every upstream fails the deterministic corpus composer
 * answers with HTTP 200 - this endpoint never returns a dead 502.
 */

import {
  SONG_CRAFT_CORPUS,
  craftStudioSong,
  polishStudioSong,
} from '../src/lib/songStudioClient';
import {
  StudioContext,
  StudioSong,
  analyzeStudioSong,
  clampStudioSong,
  studioMasking,
} from '../src/lib/songStudio';
import { getTala, scoreProsody } from '../src/lib/physics/prosodySync';
import { matchCraftProfile } from '../src/lib/songCraft';
import {
  AUDIENCE_MODES,
  AudienceMode,
  audiencePromptContext,
} from '../src/lib/studio/audienceProfiles';

declare const process: { env: Record<string, string | undefined> };

export const config = { runtime: 'edge' };

export const SONG_STUDIO_SCHEMA = 'sonawave.songstudio.v1' as const;

export type SongProviderId = 'gemini' | 'openai' | 'mistral' | 'openrouter' | 'local';

export interface SongProviderAttempt {
  provider: SongProviderId;
  ok: boolean;
  status?: number;
  error?: string;
  latencyMs: number;
  skipped?: boolean;
}

export interface SongStudioEnvelope {
  schema: typeof SONG_STUDIO_SCHEMA;
  provider: SongProviderId;
  model: string | null;
  latencyMs: number;
  attempts: SongProviderAttempt[];
  song: StudioSong;
  analysis: ReturnType<typeof analyzeStudioSong>;
  masking: ReturnType<typeof studioMasking>;
  prosody: ReturnType<typeof scoreProsody>;
  error?: string;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<FetchResponseLike>;

export interface SongStudioDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  now?: () => number;
  totalBudgetMs?: number;
  perProviderMs?: number;
}

export interface SongStudioResult {
  status: number;
  body: SongStudioEnvelope | { error: string; schema: string };
}

const PROVIDER_ORDER: Array<Exclude<SongProviderId, 'local'>> = ['gemini', 'openai', 'mistral', 'openrouter'];
const KEY_NAMES: Record<Exclude<SongProviderId, 'local'>, string> = {
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  mistral: 'MISTRAL_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};
const MODEL_NAMES: Record<Exclude<SongProviderId, 'local'>, string> = {
  gemini: 'GEMINI_MODEL',
  openai: 'OPENAI_MODEL',
  mistral: 'MISTRAL_MODEL',
  openrouter: 'OPENROUTER_MODEL',
};
const DEFAULT_MODELS: Record<Exclude<SongProviderId, 'local'>, string> = {
  gemini: 'gemini-flash-lite-latest',
  openai: 'gpt-4o-mini',
  mistral: 'mistral-small-latest',
  openrouter: 'openai/gpt-4o-mini',
};

/** Providers tripped by 402/429/503 stay skipped until this timestamp. */
const circuitOpenUntil = new Map<Exclude<SongProviderId, 'local'>, number>();

export function resetSongStudioCircuit(): void {
  circuitOpenUntil.clear();
}

export function songStudioCircuitState(now = Date.now()): Record<string, number> {
  const state: Record<string, number> = {};
  for (const [provider, until] of circuitOpenUntil) {
    if (until > now) state[provider] = until - now;
  }
  return state;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

class ProviderError extends Error {
  status: number;
  constructor(provider: string, status: number) {
    super(`${provider} responded ${status}`);
    this.name = 'ProviderError';
    this.status = status;
  }
}

export interface SongByokKey {
  provider: Exclude<SongProviderId, 'local'>;
  key: string;
}

/** Validate an optional session-only key; it is never logged or returned. */
export function parseSongByok(raw: unknown): SongByokKey | null {
  if (!isRecord(raw)) return null;
  const provider =
    typeof raw.provider === 'string'
      ? PROVIDER_ORDER.find((candidate) => candidate === raw.provider)
      : undefined;
  const key = typeof raw.key === 'string' ? raw.key.replace(/[^\x21-\x7e]/g, '') : '';
  if (!provider || key.length < 8 || key.length > 256) return null;
  return { provider, key };
}

export function scrubSongSecrets(
  text: string,
  env: Record<string, string | undefined>,
  extraSecrets: string[] = [],
): string {
  let output = text;
  for (const name of Object.values(KEY_NAMES)) {
    const secret = env[name];
    if (secret && secret.length >= 4) output = output.split(secret).join('[redacted]');
  }
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 4) output = output.split(secret).join('[redacted]');
  }
  return output.replace(/([?&](?:key|api_key|api-key)=)[^&\s]+/gi, '$1[redacted]').slice(0, 180);
}

function circuitCooldownMs(env: Record<string, string | undefined>): number {
  const raw = Number(env.SONG_STUDIO_COOLDOWN_MS);
  return Number.isFinite(raw) && raw > 0 ? clamp(raw, 1000, 600_000) : 60_000;
}

/**
 * Providers to try: BYOK provider first (if valid), then the canonical
 * Gemini-first cascade, skipping providers without keys or with an open
 * circuit.
 */
export function resolveSongProviderOrder(
  env: Record<string, string | undefined>,
  byokProvider?: Exclude<SongProviderId, 'local'>,
  now = Date.now(),
): Array<Exclude<SongProviderId, 'local'>> {
  const available = PROVIDER_ORDER.filter((provider) => {
    const hasKey = Boolean(env[KEY_NAMES[provider]]?.trim()) || provider === byokProvider;
    const tripped = (circuitOpenUntil.get(provider) ?? 0) > now;
    return hasKey && !tripped;
  });
  if (byokProvider && available.includes(byokProvider)) {
    return [byokProvider, ...available.filter((provider) => provider !== byokProvider)];
  }
  return available;
}

export function clampSongContext(raw: unknown): StudioContext {
  const record = isRecord(raw) ? raw : {};
  const scaleId =
    typeof record.scaleId === 'string' && record.scaleId.trim()
      ? record.scaleId.trim().slice(0, 48)
      : 'yaman';
  const rootMidi =
    typeof record.rootMidi === 'number' && Number.isFinite(record.rootMidi)
      ? Math.round(clamp(record.rootMidi, 0, 127))
      : 62;
  const bpm =
    typeof record.bpm === 'number' && Number.isFinite(record.bpm)
      ? Math.round(clamp(record.bpm, 40, 220))
      : 96;
  const seed =
    typeof record.seed === 'number' && Number.isFinite(record.seed)
      ? Math.abs(Math.round(record.seed)) % 2_147_483_647
      : 0;
  const audience =
    typeof record.audience === 'string' && (AUDIENCE_MODES as string[]).includes(record.audience)
      ? record.audience
      : undefined;
  const localHour =
    typeof record.localHour === 'number' && Number.isFinite(record.localHour)
      ? Math.round(clamp(record.localHour, 0, 23))
      : undefined;
  return {
    scaleId,
    rootMidi,
    bpm,
    seed,
    ...(audience ? { audience } : {}),
    ...(localHour !== undefined ? { localHour } : {}),
  };
}

function systemPrompt(): string {
  return [
    "You are SonaWave's song composer for Hindustani/Carnatic fusion.",
    `Return ONLY a JSON object: {"song":{...}} matching ${SONG_STUDIO_SCHEMA}. No prose, no code fences.`,
    'song: {"title":string,"prompt":string,"bpm":40-220,"scaleId":string,"rootMidi":0-127,"seed":integer,',
    '"sections":[{"name":string,"bars":1-16,"amplitude":0-1,"tension":0-1,"density":0-1,"hook":0-1}],',
    '"tracks":[{"id":string,"voice":"bansuri"|"sitar"|"piano"|"bass"|"percussion"|"tanpura",',
    '"gainDb":-24..6,"notes":[{"step":0-255,"midi":0-127,"length":1-16,"velocity":0-1}]}],',
    '"lyrics":[{"section":string,"text":string}]}.',
    'Include Intro, Verse, Pre-Chorus, Chorus and Outro. Use at least 4 tracks.',
    'The chorus must lift at least 0.15 amplitude above the verse; keep only two voices in 250-800 Hz.',
    'Align lyric syllables to strong tala beats and keep one lyric line per section.',
  ].join(' ');
}

function userPrompt(
  prompt: string,
  context: StudioContext,
  talaId: string,
  profile: ReturnType<typeof matchCraftProfile>,
): string {
  const reference = {
    name: profile.name,
    genre: profile.genre,
    bpm: profile.bpm,
    scaleId: profile.scaleId,
    motif: profile.motif,
    sections: profile.sections,
  };
  const audience = (context.audience as AudienceMode | undefined) ?? 'songwriter';
  return [
    `Request: ${prompt || 'A warm monsoon fusion piece'}`,
    `Context JSON: ${JSON.stringify(context)}`,
    `Tala: ${getTala(talaId).name} (${getTala(talaId).matras} matras)`,
    `Audience direction: ${audiencePromptContext(audience, {
      localHour: context.localHour,
      talaId,
      scaleId: context.scaleId,
    })}`,
    `Reference shape JSON: ${JSON.stringify(reference)}`,
    'Keep the same emotional arc as the reference but write an original title and lyric lines.',
  ].join('\n');
}

interface ProviderReply {
  payload: unknown;
  model: string;
}

async function callOpenAiStyle(
  provider: 'openai' | 'mistral' | 'openrouter',
  key: string,
  env: Record<string, string | undefined>,
  prompt: string,
  context: StudioContext,
  talaId: string,
  profile: ReturnType<typeof matchCraftProfile>,
  fetchImpl: FetchLike,
  signal: AbortSignal,
): Promise<ProviderReply> {
  const model = env[MODEL_NAMES[provider]]?.trim() || DEFAULT_MODELS[provider];
  const url =
    provider === 'openai'
      ? 'https://api.openai.com/v1/chat/completions'
      : provider === 'mistral'
        ? 'https://api.mistral.ai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${key}`,
  };
  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://sona-wave.vercel.app';
    headers['X-Title'] = 'SonaWave';
  }
  const response = await fetchImpl(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPrompt() },
        { role: 'user', content: userPrompt(prompt, context, talaId, profile) },
      ],
      temperature: 0.7,
      max_tokens: 1800,
      response_format: { type: 'json_object' },
    }),
    signal,
  });
  if (!response.ok) throw new ProviderError(provider, response.status);
  const json = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
  return { payload: json.choices?.[0]?.message?.content ?? null, model };
}

async function callGemini(
  key: string,
  env: Record<string, string | undefined>,
  prompt: string,
  context: StudioContext,
  talaId: string,
  profile: ReturnType<typeof matchCraftProfile>,
  fetchImpl: FetchLike,
  signal: AbortSignal,
): Promise<ProviderReply> {
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_MODELS.gemini;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model,
  )}:generateContent?key=${encodeURIComponent(key)}`;
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [{ text: `${systemPrompt()}\n\n${userPrompt(prompt, context, talaId, profile)}` }],
        },
      ],
      generationConfig: { temperature: 0.7, maxOutputTokens: 1800, responseMimeType: 'application/json' },
    }),
    signal,
  });
  if (!response.ok) throw new ProviderError('gemini', response.status);
  const json = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
  };
  const text = (json.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('');
  return { payload: text || null, model };
}

/** Accept raw JSON, a JSON string, or a fenced JSON block. */
export function parseSongPayload(payload: unknown): unknown {
  if (typeof payload !== 'string') return payload;
  const trimmed = payload
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function timeoutSignal(ms: number): { signal: AbortSignal; cancel: () => void } {
  if (typeof AbortController === 'undefined') {
    return { signal: undefined as unknown as AbortSignal, cancel: () => undefined };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, ms));
  return { signal: controller.signal, cancel: () => clearTimeout(timer) };
}

function finalizeEnvelope({
  provider,
  model,
  attempts,
  song,
  talaId,
  latencyMs,
  error,
}: {
  provider: SongProviderId;
  model: string | null;
  attempts: SongProviderAttempt[];
  song: StudioSong;
  talaId: string;
  latencyMs: number;
  error?: string;
}): SongStudioEnvelope {
  const masking = studioMasking(song);
  const analysis = analyzeStudioSong(song);
  const prosody = scoreProsody(song.lyrics[0]?.text ?? '', {
    tala: getTala(talaId),
    subdivision: 2,
  });
  return {
    schema: SONG_STUDIO_SCHEMA,
    provider,
    model,
    latencyMs,
    attempts,
    song,
    analysis,
    masking,
    prosody,
    ...(error ? { error } : {}),
  };
}

/**
 * Run the provider cascade. Fully injectable (env, fetch, clock, budgets) so
 * the failover and circuit paths are unit-testable without a network.
 */
export async function handleSongStudioRequest(
  body: unknown,
  deps: SongStudioDeps = {},
): Promise<SongStudioResult> {
  if (!isRecord(body)) {
    return { status: 400, body: { error: 'Expected a JSON object body', schema: SONG_STUDIO_SCHEMA } };
  }
  const env = deps.env ?? process.env;
  const byok = parseSongByok(body.byok);
  const effectiveEnv =
    byok && !env[KEY_NAMES[byok.provider]]?.trim()
      ? { ...env, [KEY_NAMES[byok.provider]]: byok.key }
      : env;
  const now = deps.now ?? (() => Date.now());
  const started = now();
  const fetchImpl =
    deps.fetchImpl ?? ((url, init) => fetch(url, init) as unknown as Promise<FetchResponseLike>);
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 400) : '';
  const context = clampSongContext(body.context);
  const talaId = typeof body.talaId === 'string' ? body.talaId.trim().slice(0, 24) : 'teentaal';
  const profile = matchCraftProfile(prompt, SONG_CRAFT_CORPUS);
  const order = resolveSongProviderOrder(effectiveEnv, byok?.provider, now());
  const envBudget = Number(env.SONG_STUDIO_TIMEOUT_MS);
  const totalBudgetMs = clamp(
    deps.totalBudgetMs ?? (Number.isFinite(envBudget) && envBudget > 0 ? envBudget : 9000),
    200,
    30_000,
  );
  const perProviderMs = clamp(
    deps.perProviderMs ?? Math.min(6000, totalBudgetMs),
    100,
    totalBudgetMs,
  );
  const attempts: SongProviderAttempt[] = [];
  const cooldown = circuitCooldownMs(env);

  for (const provider of order) {
    const remaining = totalBudgetMs - (now() - started);
    if (remaining <= 80) {
      attempts.push({ provider, ok: false, error: 'deadline exceeded', latencyMs: 0, skipped: true });
      continue;
    }
    const key =
      byok && byok.provider === provider ? byok.key : effectiveEnv[KEY_NAMES[provider]]!.trim();
    const attemptStart = now();
    const { signal, cancel } = timeoutSignal(Math.min(perProviderMs, remaining));
    try {
      const reply =
        provider === 'gemini'
          ? await callGemini(key, effectiveEnv, prompt, context, talaId, profile, fetchImpl, signal)
          : await callOpenAiStyle(
              provider,
              key,
              effectiveEnv,
              prompt,
              context,
              talaId,
              profile,
              fetchImpl,
              signal,
            );
      const parsed = parseSongPayload(reply.payload);
      const clamped = clampStudioSong(parsed, context);
      if (!clamped) throw new Error('schema validation returned no playable song');
      const song = polishStudioSong(clamped, prompt, talaId);
      attempts.push({ provider, ok: true, latencyMs: now() - attemptStart });
      return {
        status: 200,
        body: finalizeEnvelope({
          provider,
          model: reply.model,
          attempts,
          song,
          talaId,
          latencyMs: now() - started,
        }),
      };
    } catch (error) {
      const status = error instanceof ProviderError ? error.status : undefined;
      if (status !== undefined && [402, 429, 503].includes(status)) {
        circuitOpenUntil.set(provider, now() + cooldown);
      }
      const raw = error instanceof Error ? `${error.name}: ${error.message}` : 'provider failed';
      attempts.push({
        provider,
        ok: false,
        ...(status !== undefined ? { status } : {}),
        error: scrubSongSecrets(raw, effectiveEnv, byok ? [byok.key] : []),
        latencyMs: now() - attemptStart,
      });
    } finally {
      cancel();
    }
  }

  const localStart = now();
  const song = craftStudioSong({
    prompt,
    context,
    profile,
    talaId,
    audience: context.audience as AudienceMode | undefined,
  });
  attempts.push({ provider: 'local', ok: true, latencyMs: now() - localStart });
  return {
    status: 200,
    body: finalizeEnvelope({
      provider: 'local',
      model: 'sonawave.songstudio.v1',
      attempts,
      song,
      talaId,
      latencyMs: now() - started,
      error:
        order.length === 0
          ? 'No provider keys configured; using the built-in composer'
          : 'All providers failed; using the built-in composer',
    }),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/**
 * Vercel Edge entry point. GET is a health probe (configured providers and
 * open circuits); POST generates a song.
 */
export default async function handler(request: Request): Promise<Response> {
  const env = process.env;
  if (request.method === 'GET') {
    return jsonResponse({
      ok: true,
      schema: SONG_STUDIO_SCHEMA,
      providers: PROVIDER_ORDER.filter((provider) => Boolean(env[KEY_NAMES[provider]]?.trim())),
      circuits: songStudioCircuitState(),
      localComposer: 'sonawave.songstudio.v1',
    });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed', schema: SONG_STUDIO_SCHEMA }, 405);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body', schema: SONG_STUDIO_SCHEMA }, 400);
  }
  const result = await handleSongStudioRequest(body);
  return jsonResponse(result.body, result.status);
}
