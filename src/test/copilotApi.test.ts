import { describe, expect, it } from 'vitest';
import {
  CopilotEnvelope,
  FetchLike,
  FetchResponseLike,
  clampCopilotContext,
  handleCopilotRequest,
  parseProviderPayload,
  resolveProviderOrder,
} from '../../api/copilot';

const suggestion = {
  kind: 'patch',
  title: 'Provider shimmer',
  detail: 'Validated remote suggestion',
  notes: [{ step: 0, midi: 60, length: 1, velocity: 90 }],
  patch: { waveA: 'sine', cutoff: 2200 },
  metrics: { tenneyDistance: 1.5, compatibility: 0.7, sharedPivots: [14] },
};

function ok(body: unknown): FetchResponseLike {
  return { ok: true, status: 200, json: async () => body };
}

function chatBody(content: unknown): FetchResponseLike {
  return ok({ choices: [{ message: { content: JSON.stringify(content) } }] });
}

function geminiBody(content: unknown): FetchResponseLike {
  return ok({ candidates: [{ content: { parts: [{ text: JSON.stringify(content) }] } }] });
}

function envelopeBody(result: Awaited<ReturnType<typeof handleCopilotRequest>>): CopilotEnvelope {
  expect(result.status).toBe(200);
  if (!('suggestions' in result.body)) throw new Error('expected a copilot envelope');
  return result.body;
}

const context = { scaleId: 'yaman', rootMidi: 62, chordPcs: [0, 4, 7], bpm: 96, seed: 3 };

describe('copilot context + provider routing', () => {
  it('clamps hostile context into playable ranges', () => {
    const clamped = clampCopilotContext({
      scaleId: 'x'.repeat(200),
      rootMidi: 999,
      chordPcs: [13, -1, Number.NaN, 4.6, 'x'],
      bpm: -20,
      seed: -5,
    });
    expect(clamped.scaleId).toHaveLength(48);
    expect(clamped.rootMidi).toBe(127);
    expect(clamped.chordPcs).toEqual([1, 11, 5]);
    expect(clamped.bpm).toBe(20);
    expect(clamped.seed).toBe(5);
  });

  it('falls back to a usable default context', () => {
    expect(clampCopilotContext(null)).toMatchObject({
      scaleId: 'yaman',
      rootMidi: 60,
      chordPcs: [],
      bpm: 96,
      seed: 0,
    });
  });

  it('skips providers without keys and honours an explicit provider', () => {
    const env = { OPENROUTER_API_KEY: 'a', OPENAI_API_KEY: 'b' };
    expect(resolveProviderOrder(undefined, env)).toEqual(['openrouter', 'openai']);
    expect(resolveProviderOrder('openai', env)).toEqual(['openai', 'openrouter']);
    expect(resolveProviderOrder('gemini', env)).toEqual(['openrouter', 'openai']);
    expect(resolveProviderOrder(undefined, {})).toEqual([]);
  });

  it('parses raw, fenced and embedded JSON provider payloads', () => {
    const object = { suggestions: [suggestion] };
    expect(parseProviderPayload(object)).toEqual(object);
    expect(parseProviderPayload(JSON.stringify(object))).toEqual(object);
    expect(parseProviderPayload('```json\n' + JSON.stringify(object) + '\n```')).toEqual(object);
    expect(parseProviderPayload('noise {"a":1} tail')).toEqual({ a: 1 });
    expect(parseProviderPayload('not json')).toBeNull();
    expect(parseProviderPayload('')).toBeNull();
  });
});

describe('/api/copilot multi-provider failover', () => {
  it('returns the local engine when no provider keys exist', async () => {
    const result = await handleCopilotRequest(
      { prompt: 'Evening raga', context },
      { env: {}, fetchImpl: async () => ok({}) },
    );
    const envelope = envelopeBody(result);
    expect(envelope.provider).toBe('local');
    expect(envelope.model).toBe('sonawave.copilot.v1');
    expect(envelope.suggestions).toHaveLength(5);
    expect(envelope.attempts.map((attempt) => attempt.provider)).toEqual(['local']);
    expect(envelope.error).toMatch(/no provider keys/i);
  });

  it('cascades OpenRouter -> Gemini and reports the winning provider', async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      calls.push(url);
      if (url.includes('openrouter')) return { ok: false, status: 429, json: async () => ({}) };
      return geminiBody({ suggestions: [suggestion] });
    };
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { prompt: 'Shimmer', context },
        { env: { OPENROUTER_API_KEY: 'a', GEMINI_API_KEY: 'b' }, fetchImpl },
      ),
    );
    expect(envelope.provider).toBe('gemini');
    expect(envelope.model).toBe('gemini-flash-lite-latest');
    expect(envelope.suggestions[0].title).toBe('Provider shimmer');
    expect(envelope.attempts.map((attempt) => [attempt.provider, attempt.ok])).toEqual([
      ['openrouter', false],
      ['gemini', true],
    ]);
    expect(calls[0]).toContain('openrouter');
    expect(calls[1]).toContain('generativelanguage.googleapis.com');
  });

  it('rejects an invalid provider schema and tries the next provider', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('openrouter')) {
        return chatBody({ suggestions: [{ kind: 'not-a-kind', notes: [] }] });
      }
      return chatBody({ suggestions: [suggestion] });
    };
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { context },
        { env: { OPENROUTER_API_KEY: 'a', OPENAI_API_KEY: 'b' }, fetchImpl },
      ),
    );
    expect(envelope.provider).toBe('openai');
    expect(envelope.attempts[0]).toMatchObject({ provider: 'openrouter', ok: false });
    expect(envelope.attempts[0].error).toMatch(/schema/i);
  });

  it('falls back to local math when every provider fails', async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error('network down');
    };
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { prompt: 'Tala', context },
        {
          env: {
            OPENROUTER_API_KEY: 'a',
            GEMINI_API_KEY: 'b',
            OPENAI_API_KEY: 'c',
            MISTRAL_API_KEY: 'd',
          },
          fetchImpl,
        },
      ),
    );
    expect(envelope.provider).toBe('local');
    expect(envelope.suggestions).toHaveLength(5);
    expect(envelope.attempts.filter((attempt) => attempt.provider !== 'local')).toHaveLength(4);
    expect(envelope.attempts.every((attempt) => attempt.provider === 'local' || !attempt.ok)).toBe(true);
    expect(envelope.error).toMatch(/all providers failed/i);
  });

  it('aborts a stalled provider and still answers inside the budget', async () => {
    const fetchImpl: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const start = Date.now();
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { context },
        {
          env: { OPENROUTER_API_KEY: 'a' },
          fetchImpl,
          totalBudgetMs: 200,
          perProviderMs: 40,
        },
      ),
    );
    expect(envelope.provider).toBe('local');
    expect(envelope.attempts[0]).toMatchObject({ provider: 'openrouter', ok: false });
    expect(Date.now() - start).toBeLessThan(1000);
  });

  it('never leaks a configured key into an error string', async () => {
    const secret = 'super-secret-key-value';
    const fetchImpl: FetchLike = async () => {
      throw new Error(`upstream rejected ${secret}`);
    };
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { context },
        { env: { GEMINI_API_KEY: secret }, fetchImpl },
      ),
    );
    expect(envelope.provider).toBe('local');
    expect(envelope.attempts[0].error).not.toContain(secret);
    expect(envelope.attempts[0].error).toContain('[redacted]');
    expect(JSON.stringify(envelope)).not.toContain(secret);
  });

  it('uses a session BYOK key when the server has none, without echoing it', async () => {
    const key = 'byok-secret-key-123456';
    let upstreamUrl = '';
    const fetchImpl: FetchLike = async (url) => {
      upstreamUrl = url;
      return geminiBody({ suggestions: [suggestion] });
    };
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { context, byok: { provider: 'gemini', key } },
        { env: {}, fetchImpl },
      ),
    );
    expect(envelope.provider).toBe('gemini');
    expect(upstreamUrl).toContain('generativelanguage.googleapis.com');
    expect(upstreamUrl).toContain(encodeURIComponent(key));
    expect(JSON.stringify(envelope)).not.toContain(key);
  });

  it('never lets BYOK override a configured server key', async () => {
    const serverKey = 'server-key-abcdef';
    const clientKey = 'client-key-abcdef';
    let upstreamUrl = '';
    const fetchImpl: FetchLike = async (url) => {
      upstreamUrl = url;
      return geminiBody({ suggestions: [suggestion] });
    };
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { context, byok: { provider: 'gemini', key: clientKey } },
        { env: { GEMINI_API_KEY: serverKey }, fetchImpl },
      ),
    );
    expect(upstreamUrl).toContain(serverKey);
    expect(upstreamUrl).not.toContain(clientKey);
    expect(JSON.stringify(envelope)).not.toContain(serverKey);
    expect(JSON.stringify(envelope)).not.toContain(clientKey);
  });

  it('ignores malformed BYOK and scrubs a rejected BYOK key from errors', async () => {
    const ignored = envelopeBody(
      await handleCopilotRequest(
        { context, byok: { provider: 'gemini', key: 'short' } },
        { env: {}, fetchImpl: async () => ok({}) },
      ),
    );
    expect(ignored.provider).toBe('local');

    const key = 'byok-error-key-123456';
    const failing: FetchLike = async () => {
      throw new Error(`upstream rejected ${key}`);
    };
    const envelope = envelopeBody(
      await handleCopilotRequest(
        { context, byok: { provider: 'gemini', key } },
        { env: {}, fetchImpl: failing },
      ),
    );
    expect(envelope.provider).toBe('local');
    expect(envelope.attempts[0].error).not.toContain(key);
    expect(envelope.attempts[0].error).toContain('[redacted]');
    expect(JSON.stringify(envelope)).not.toContain(key);
  });

  it('rejects a non-object request body', async () => {
    const result = await handleCopilotRequest('not-an-object', { env: {} });
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ schema: 'sonawave.copilot.v1' });
  });

  it('clamps audience and local hour context', () => {
    expect(clampCopilotContext({ audience: 'producer', localHour: 25 })).toMatchObject({
      audience: 'producer',
      localHour: 23,
    });
    const hostile = clampCopilotContext({ audience: 'nope', localHour: -2 });
    expect(hostile.audience).toBeUndefined();
    expect(hostile.localHour).toBe(0);
  });

  it('prioritises suggestion kinds for the active audience', async () => {
    const classical = envelopeBody(
      await handleCopilotRequest(
        { prompt: 'evening raga', context: { ...context, audience: 'indian_classical', localHour: 19 } },
        { env: {} },
      ),
    );
    expect(classical.provider).toBe('local');
    expect(classical.suggestions[0].kind).toBe('tala-variation');

    const producer = envelopeBody(
      await handleCopilotRequest(
        { prompt: 'warm mix', context: { ...context, audience: 'producer' } },
        { env: {} },
      ),
    );
    expect(producer.suggestions[0].kind).toBe('patch');
  });
});
