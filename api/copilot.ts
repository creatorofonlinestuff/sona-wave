/**
 * /api/copilot - multi-provider AI co-pilot gateway (Vercel Edge Function).
 *
 * Provider cascade: OpenRouter -> Gemini -> OpenAI -> Mistral -> local engine.
 * Keys live only in the server environment; the client knows one endpoint.
 * Every model answer is parsed through sonawave.copilot.v1 validation and
 * pitch/tala clamping before it leaves this function. The deterministic
 * SonaWave engine is the final fallback, so the endpoint never returns an
 * empty suggestion list.
 *
 * The network core (`handleCopilotRequest`) is pure and dependency-injected so
 * the failover path is unit-testable without touching a real provider.
 */

import {
  CoPilotContext,
  CoPilotSuggestion,
  generateCoPilotSuggestions,
  parseCoPilotResponse,
} from '../src/lib/aiCoPilot';
import { buildDeterministicCopilotPatch } from '../src/lib/studio/copilotFallback';
import type { LocalCopilotArrangementPatch } from '../src/lib/studio/polyphonicArrangementEngine';

declare const process: { env: Record<string, string | undefined> };

export const config = { runtime: 'edge' };

export type CopilotProviderId = 'openrouter' | 'gemini' | 'openai' | 'mistral' | 'local';

export interface ProviderAttempt {
  provider: CopilotProviderId;
  ok: boolean;
  status?: number;
  error?: string;
  latencyMs: number;
}

export interface CopilotEnvelope {
  schema: 'sonawave.copilot.v1';
  provider: CopilotProviderId;
  model: string | null;
  latencyMs: number;
  attempts: ProviderAttempt[];
  suggestions: CoPilotSuggestion[];
  context: CoPilotContext;
  /** Playable deterministic arrangement, present whenever the local engine answers. */
  arrangementPatch?: LocalCopilotArrangementPatch;
  error?: string;
}

/** Minimal response surface, so tests can inject plain objects. */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}

/** Minimal fetch surface used by the provider adapters. */
export type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    signal?: AbortSignal;
  },
) => Promise<FetchResponseLike>;

export interface CopilotDeps {
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  now?: () => number;
  /** Hard ceiling for the whole provider cascade, in milliseconds. */
  totalBudgetMs?: number;
  /** Ceiling for one provider attempt, in milliseconds. */
  perProviderMs?: number;
}

export interface CopilotResult {
  status: number;
  body: CopilotEnvelope | { error: string; schema: string };
}

const SCHEMA = 'sonawave.copilot.v1' as const;
const PROVIDER_ORDER: Exclude<CopilotProviderId, 'local'>[] = [
  'openrouter',
  'gemini',
  'openai',
  'mistral',
];
const KEY_NAMES: Record<Exclude<CopilotProviderId, 'local'>, string> = {
  openrouter: 'OPENROUTER_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  mistral: 'MISTRAL_API_KEY',
};
const MODEL_NAMES: Record<Exclude<CopilotProviderId, 'local'>, string> = {
  openrouter: 'OPENROUTER_MODEL',
  gemini: 'GEMINI_MODEL',
  openai: 'OPENAI_MODEL',
  mistral: 'MISTRAL_MODEL',
};
const DEFAULT_MODELS: Record<Exclude<CopilotProviderId, 'local'>, string> = {
  openrouter: 'openai/gpt-4o-mini',
  gemini: 'gemini-flash-lite-latest',
  openai: 'gpt-4o-mini',
  mistral: 'mistral-small-latest',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function mod12(value: number): number {
  return ((value % 12) + 12) % 12;
}

/** Normalise untrusted request context into the engine's contract. */
export function clampCopilotContext(raw: unknown): CoPilotContext {
  const record = isRecord(raw) ? raw : {};
  const scaleId =
    typeof record.scaleId === 'string' && record.scaleId.trim()
      ? record.scaleId.trim().slice(0, 48)
      : 'yaman';
  const rootMidi =
    typeof record.rootMidi === 'number' && Number.isFinite(record.rootMidi)
      ? Math.round(clamp(record.rootMidi, 0, 127))
      : 60;
  const chordPcs = Array.isArray(record.chordPcs)
    ? [...new Set(record.chordPcs
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
        .map((value) => mod12(Math.round(value))))].slice(0, 12)
    : [];
  const bpm =
    typeof record.bpm === 'number' && Number.isFinite(record.bpm)
      ? Math.round(clamp(record.bpm, 20, 320))
      : 96;
  const progression = Array.isArray(record.progression)
    ? record.progression
        .filter((item): item is number[] => Array.isArray(item))
        .slice(0, 16)
        .map((item) =>
          item
            .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
            .map((value) => mod12(Math.round(value)))
            .slice(0, 8),
        )
    : undefined;
  const seed =
    typeof record.seed === 'number' && Number.isFinite(record.seed)
      ? Math.abs(Math.round(record.seed)) % 2_147_483_647
      : 0;
  const audience =
    typeof record.audience === 'string' &&
    ['songwriter', 'indian_classical', 'producer', 'student'].includes(record.audience)
      ? record.audience
      : undefined;
  const localHour =
    typeof record.localHour === 'number' && Number.isFinite(record.localHour)
      ? Math.round(clamp(record.localHour, 0, 23))
      : undefined;
  return { scaleId, rootMidi, chordPcs, bpm, progression, seed, audience, localHour };
}

export interface ByokKey {
  provider: Exclude<CopilotProviderId, 'local'>;
  key: string;
}

/** Validate an optional session-only key from the client; never logged. */
export function parseByok(raw: unknown): ByokKey | null {
  if (!isRecord(raw)) return null;
  const provider =
    typeof raw.provider === 'string'
      ? PROVIDER_ORDER.find((candidate) => candidate === raw.provider)
      : undefined;
  const key = typeof raw.key === 'string' ? raw.key.replace(/[^\x21-\x7e]/g, '') : '';
  if (!provider || key.length < 8 || key.length > 256) return null;
  return { provider, key };
}

/** Keep configured secrets out of provider error strings and the response. */
export function scrubSecrets(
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

function configuredProviders(env: Record<string, string | undefined>): Exclude<CopilotProviderId, 'local'>[] {
  return PROVIDER_ORDER.filter((provider) => {
    const key = env[KEY_NAMES[provider]];
    return typeof key === 'string' && key.trim().length > 0;
  });
}

/**
 * Providers to try for this request. An explicit provider from the client is
 * tried first, then the canonical cascade, skipping providers without keys.
 */
export function resolveProviderOrder(
  requested: unknown,
  env: Record<string, string | undefined>,
  byokProvider?: Exclude<CopilotProviderId, 'local'>,
): Exclude<CopilotProviderId, 'local'>[] {
  const available = PROVIDER_ORDER.filter(
    (provider) => Boolean(env[KEY_NAMES[provider]]?.trim()) || provider === byokProvider,
  );
  if (typeof requested !== 'string') return available;
  const match = PROVIDER_ORDER.find((provider) => provider === requested);
  if (!match || !available.includes(match)) return available;
  return [match, ...available.filter((provider) => provider !== match)];
}

function systemPrompt(): string {
  return [
    "You are SonaWave's raga co-pilot, a Carnatic/Hindustani music theorist.",
    `Return ONLY a JSON object matching ${SCHEMA}: {"suggestions":[...]}. No prose, no code fences.`,
    'Each suggestion:',
    '{"kind":"graha-bhedam"|"reharmonize"|"tala-variation"|"patch"|"drone",',
    '"title":string,"detail":string,',
    '"notes":[{"step":0-63,"midi":0-127,"length":1-16,"velocity":1-127}],',
    'optional "chordPcs":[pitch classes 0-11],',
    'optional "tala":{"id":string,"name":string,"matras":1-64,"pattern":[0..1 per matra]},',
    'optional "patch":{"waveA"|"waveB":"sine"|"triangle"|"sawtooth"|"square",',
    '"cutoff":80-12000,"attack":0.001-1.5,"decay":0.01-1.5,"sustain":0.02-1,',
    '"release":0.02-2.5,"chorus":0-1,"reverb":0-1,"detune":-24..24,"mix":0-1},',
    'optional "drone":{"mode":"sa-pa"|"sa-ma","levelDb":-60..0},',
    '"metrics":{"tenneyDistance":0-64,"roughnessBefore":0-64,"roughnessAfter":0-64,',
    '"roughnessDelta":-64..64,"sharedPivots":[0-11],"compatibility":0-1}}.',
    'Give exactly 1 suggestion. It must contain playable notes.',
    'Prefer 5-limit just ratios, real Melakarta/Janya ragas and valid tala cycles.',
  ].join(' ');
}

function userPrompt(prompt: string, context: CoPilotContext): string {
  const audience = context.audience
    ? `Audience: ${context.audience.replace(/_/g, ' ')}. Local hour: ${context.localHour ?? 12}.`
    : '';
  return [
    `Request: ${prompt || 'Suggest a musical next step for this context.'}`,
    `Context JSON: ${JSON.stringify(context)}`,
    audience,
    'Keep MIDI notes inside the playable range and the tala pattern length equal to matras.',
  ]
    .filter(Boolean)
    .join('\n');
}

interface ProviderReply {
  payload: unknown;
  model: string;
}

async function callOpenAiStyle(
  provider: 'openrouter' | 'openai' | 'mistral',
  key: string,
  env: Record<string, string | undefined>,
  prompt: string,
  context: CoPilotContext,
  fetchImpl: FetchLike,
  signal: AbortSignal,
): Promise<ProviderReply> {
  const model = env[MODEL_NAMES[provider]]?.trim() || DEFAULT_MODELS[provider];
  const url =
    provider === 'openrouter'
      ? 'https://openrouter.ai/api/v1/chat/completions'
      : provider === 'openai'
        ? 'https://api.openai.com/v1/chat/completions'
        : 'https://api.mistral.ai/v1/chat/completions';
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
        { role: 'user', content: userPrompt(prompt, context) },
      ],
      temperature: 0.4,
      max_tokens: 900,
      response_format: { type: 'json_object' },
    }),
    signal,
  });
  if (!response.ok) throw new Error(`${provider} responded ${response.status}`);
  const json = (await response.json()) as {
    choices?: Array<{ message?: { content?: unknown } }>;
  };
  return { payload: json.choices?.[0]?.message?.content ?? null, model };
}

async function callGemini(
  key: string,
  env: Record<string, string | undefined>,
  prompt: string,
  context: CoPilotContext,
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
          parts: [{ text: `${systemPrompt()}\n\n${userPrompt(prompt, context)}` }],
        },
      ],
      generationConfig: {
        temperature: 0.4,
        maxOutputTokens: 900,
        responseMimeType: 'application/json',
      },
    }),
    signal,
  });
  if (!response.ok) throw new Error(`gemini responded ${response.status}`);
  const json = (await response.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>;
  };
  const text = (json.candidates?.[0]?.content?.parts ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('');
  return { payload: text || null, model };
}

/** Accept raw JSON, a JSON string, or a fenced JSON block from a provider. */
export function parseProviderPayload(payload: unknown): unknown {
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

/** Map a clamped co-pilot context into the deterministic arrangement engine. */
function arrangementPatchFor(context: CoPilotContext, body: unknown): LocalCopilotArrangementPatch {
  const record = isRecord(body) ? body : {};
  const progression = (context.progression ?? []).map((pcs, index) => ({
    symbol: `Chord ${index + 1}`,
    midiNotes: [...new Set(pcs.map((pc) => 60 + pc))].sort((a, b) => a - b),
  }));
  return buildDeterministicCopilotPatch({
    mode: context.audience,
    tonicPitchClass: mod12(context.rootMidi),
    currentProgression: progression,
    tala: record.tala,
    nearestCorpus: record.nearestCorpus,
  });
}

/**
 * Run the provider cascade and always answer with a playable envelope.
 * `deps` is fully injectable: no real network or clock is needed in tests.
 */
export async function handleCopilotRequest(
  body: unknown,
  deps: CopilotDeps = {},
): Promise<CopilotResult> {
  if (!isRecord(body)) {
    return { status: 400, body: { error: 'Expected a JSON object body', schema: SCHEMA } };
  }
  const env = deps.env ?? process.env;
  const byok = parseByok(body.byok);
  // A session key only fills a missing server key; it never overrides one.
  const effectiveEnv =
    byok && !env[KEY_NAMES[byok.provider]]?.trim()
      ? { ...env, [KEY_NAMES[byok.provider]]: byok.key }
      : env;
  const now = deps.now ?? (() => Date.now());
  const started = now();
  const fetchImpl =
    deps.fetchImpl ??
    ((url, init) => fetch(url, init) as unknown as Promise<FetchResponseLike>);
  const prompt =
    typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 600) : '';
  const context = clampCopilotContext(body.context);
  const order = resolveProviderOrder(body.provider, effectiveEnv, byok?.provider);
  const envBudget = Number(env.COPILOT_TIMEOUT_MS);
  const totalBudgetMs = clamp(
    deps.totalBudgetMs ?? (Number.isFinite(envBudget) && envBudget > 0 ? envBudget : 3800),
    100,
    30_000,
  );
  const perProviderMs = clamp(
    deps.perProviderMs ?? Math.min(4800, totalBudgetMs),
    50,
    totalBudgetMs,
  );
  const attempts: ProviderAttempt[] = [];

  for (const provider of order) {
    const remaining = totalBudgetMs - (now() - started);
    if (remaining <= 50) {
      attempts.push({ provider, ok: false, error: 'deadline exceeded', latencyMs: 0 });
      continue;
    }
    const key = effectiveEnv[KEY_NAMES[provider]]!.trim();
    const attemptStart = now();
    const { signal, cancel } = timeoutSignal(Math.min(perProviderMs, remaining));
    try {
      const reply =
        provider === 'gemini'
          ? await callGemini(key, effectiveEnv, prompt, context, fetchImpl, signal)
          : await callOpenAiStyle(
              provider,
              key,
              effectiveEnv,
              prompt,
              context,
              fetchImpl,
              signal,
            );
      const suggestions = parseCoPilotResponse(parseProviderPayload(reply.payload), context);
      if (suggestions.length === 0) throw new Error('schema validation returned no playable suggestions');
      const latencyMs = now() - attemptStart;
      attempts.push({ provider, ok: true, latencyMs });
      return {
        status: 200,
        body: {
          schema: SCHEMA,
          provider,
          model: reply.model,
          latencyMs: now() - started,
          attempts,
          suggestions,
          context,
        },
      };
    } catch (error) {
      const raw = error instanceof Error ? `${error.name}: ${error.message}` : 'provider failed';
      attempts.push({
        provider,
        ok: false,
        error: scrubSecrets(raw, effectiveEnv, byok ? [byok.key] : []),
        latencyMs: now() - attemptStart,
      });
    } finally {
      cancel();
    }
  }

  const localStart = now();
  const suggestions = generateCoPilotSuggestions({ prompt, context });
  const arrangementPatch = arrangementPatchFor(context, body);
  const latencyMs = now() - localStart;
  attempts.push({ provider: 'local', ok: true, latencyMs });
  return {
    status: 200,
    body: {
      schema: SCHEMA,
      provider: 'local',
      model: 'sonawave.copilot.v1',
      latencyMs: now() - started,
      attempts,
      suggestions,
      context,
      arrangementPatch,
      error:
        order.length === 0
          ? 'No provider keys configured; using the local music-theory engine'
          : 'All providers failed; using the local music-theory engine',
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Vercel Edge entry point. GET is a provider health probe; POST runs the
 * cascade. The client never sees an API key, only provider names and models.
 */
export default async function handler(request: Request): Promise<Response> {
  const env = process.env;
  if (request.method === 'GET') {
    return jsonResponse({
      ok: true,
      schema: SCHEMA,
      providers: configuredProviders(env),
      localEngine: 'sonawave.copilot.v1',
    });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed', schema: SCHEMA }, 405);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body', schema: SCHEMA }, 400);
  }
  const result = await handleCopilotRequest(body);
  return jsonResponse(result.body, result.status);
}
