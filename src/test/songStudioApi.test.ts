import { beforeEach, describe, expect, it } from 'vitest';
import {
  FetchResponseLike,
  clampSongContext,
  handleSongStudioRequest,
  resetSongStudioCircuit,
  scrubSongSecrets,
  songStudioCircuitState,
} from '../../api/song-studio';
import { craftStudioSong } from '../lib/songStudioClient';

const referenceSong = craftStudioSong({ prompt: 'monsoon yaman fusion' });

function response(payload: unknown, status = 200): FetchResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => payload };
}

function geminiOk(): FetchResponseLike {
  return response({
    candidates: [{ content: { parts: [{ text: JSON.stringify({ song: referenceSong }) }] } }],
  });
}

function openAiOk(): FetchResponseLike {
  return response({ choices: [{ message: { content: JSON.stringify({ song: referenceSong }) } }] });
}

const allKeys = {
  GEMINI_API_KEY: 'test-gemini-key',
  OPENAI_API_KEY: 'test-openai-key',
  MISTRAL_API_KEY: 'test-mistral-key',
  OPENROUTER_API_KEY: 'test-openrouter-key',
};

function clock(): () => number {
  let value = 0;
  return () => (value += 10);
}

beforeEach(() => {
  resetSongStudioCircuit();
});

describe('song studio provider cascade', () => {
  it('tries Gemini first and validates its song', async () => {
    const seen: string[] = [];
    const result = await handleSongStudioRequest(
      { prompt: 'monsoon yaman fusion' },
      {
        env: allKeys,
        now: clock(),
        fetchImpl: async (url) => {
          seen.push(url);
          if (url.includes('generativelanguage')) return geminiOk();
          return response({}, 500);
        },
      },
    );
    expect(result.status).toBe(200);
    if (!('song' in result.body)) throw new Error('expected a song envelope');
    expect(result.body.provider).toBe('gemini');
    expect(result.body.attempts[0].provider).toBe('gemini');
    expect(result.body.attempts[0].ok).toBe(true);
    expect(result.body.song.tracks.length).toBeGreaterThan(0);
    expect(result.body.song.lyrics.length).toBeGreaterThan(0);
    expect(result.body.analysis).toBeDefined();
    expect(seen[0]).toContain('generativelanguage');
  });

  it('fails over past a 503 and trips the circuit breaker for later requests', async () => {
    const now = clock();
    const deps = {
      env: allKeys,
      now,
      fetchImpl: async (url: string): Promise<FetchResponseLike> => {
        if (url.includes('generativelanguage')) return response({}, 503);
        if (url.includes('openai.com')) return openAiOk();
        return response({}, 500);
      },
    };
    const first = await handleSongStudioRequest({ prompt: 'dawn raga' }, deps);
    if (!('song' in first.body)) throw new Error('expected a song envelope');
    expect(first.body.provider).toBe('openai');
    expect(first.body.attempts[0].provider).toBe('gemini');
    expect(first.body.attempts[0].status).toBe(503);
    expect(first.body.attempts.map((attempt) => attempt.provider)).toEqual(['gemini', 'openai']);
    expect(Object.keys(songStudioCircuitState(now()))).toContain('gemini');

    const second = await handleSongStudioRequest({ prompt: 'dawn raga' }, deps);
    if (!('song' in second.body)) throw new Error('expected a song envelope');
    expect(second.body.attempts[0].provider).toBe('openai');
    expect(second.body.provider).toBe('openai');
  });

  it('falls back to the built-in composer with HTTP 200 when every provider fails', async () => {
    const result = await handleSongStudioRequest(
      { prompt: 'electric monsoon' },
      {
        env: allKeys,
        now: clock(),
        fetchImpl: async () => response({}, 500),
      },
    );
    expect(result.status).toBe(200);
    if (!('song' in result.body)) throw new Error('expected a song envelope');
    expect(result.body.provider).toBe('local');
    expect(result.body.model).toBe('sonawave.songstudio.v1');
    expect(result.body.error).toContain('composer');
    expect(result.body.song.tracks.length).toBeGreaterThan(0);
    expect(result.body.attempts).toHaveLength(5);
    expect(result.body.attempts.at(-1)?.provider).toBe('local');
  });

  it('puts a session-only key first without logging it', async () => {
    const byokKey = 'sk-session-secret-123456';
    const result = await handleSongStudioRequest(
      { prompt: 'late night lofi', byok: { provider: 'mistral', key: byokKey } },
      {
        env: {},
        now: clock(),
        fetchImpl: async (url) => (url.includes('mistral') ? openAiOk() : response({}, 500)),
      },
    );
    if (!('song' in result.body)) throw new Error('expected a song envelope');
    expect(result.body.attempts[0].provider).toBe('mistral');
    expect(result.body.provider).toBe('mistral');
    expect(JSON.stringify(result.body)).not.toContain(byokKey);
    expect(scrubSongSecrets(`boom ${byokKey}`, {}, [byokKey])).not.toContain(byokKey);
  });

  it('rejects a non-object body', async () => {
    const result = await handleSongStudioRequest(null, { env: allKeys, now: clock() });
    expect(result.status).toBe(400);
  });

  it('clamps audience mode and local hour into the context', () => {
    expect(clampSongContext({ audience: 'indian_classical', localHour: 19.6 })).toMatchObject({
      audience: 'indian_classical',
      localHour: 20,
    });
    const hostile = clampSongContext({ audience: 'not-a-mode', localHour: -5 });
    expect(hostile.audience).toBeUndefined();
    expect(hostile.localHour).toBe(0);
    expect(clampSongContext({ localHour: 99 }).localHour).toBe(23);
  });

  it('adapts the local take and the provider direction to the audience', async () => {
    const local = await handleSongStudioRequest(
      { prompt: 'dawn devotional raga', context: { audience: 'indian_classical', localHour: 6 } },
      { env: {}, now: clock() },
    );
    if (!('song' in local.body)) throw new Error('expected a song envelope');
    expect(local.body.provider).toBe('local');
    expect(local.body.song.tracks.some((track) => track.voice === 'tanpura')).toBe(true);

    let captured = '';
    await handleSongStudioRequest(
      { prompt: 'evening raga', talaId: 'rupak', context: { audience: 'indian_classical', localHour: 19 } },
      {
        env: { GEMINI_API_KEY: 'test-gemini-key' },
        now: clock(),
        fetchImpl: async (_url, init) => {
          captured = init.body;
          return geminiOk();
        },
      },
    );
    const body = JSON.parse(captured) as { contents: Array<{ parts: Array<{ text: string }> }> };
    const text = body.contents[0].parts[0].text;
    expect(text).toContain('Audience direction');
    expect(text).toContain('Indian Classical');
    expect(text).toContain('Rupak');
    expect(text).toContain('Evening');
  });
});
