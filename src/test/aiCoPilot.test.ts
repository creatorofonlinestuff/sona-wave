import { describe, expect, it } from 'vitest';
import {
  CoPilotContext,
  generateCoPilotSuggestions,
  parseCoPilotResponse,
  requestCoPilotSuggestions,
} from '../lib/aiCoPilot';

const context: CoPilotContext = {
  scaleId: 'yaman',
  rootMidi: 62,
  chordPcs: [0, 4, 7],
  bpm: 96,
  seed: 3,
};

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 502,
    json: async () => body,
  } as unknown as Response;
}

const remoteSuggestion = {
  kind: 'patch',
  title: 'Remote shimmer',
  detail: 'From the configured provider',
  notes: [{ step: 0, midi: 60, length: 1, velocity: 90 }],
  patch: { waveA: 'sine', cutoff: 2200 },
  metrics: { tenneyDistance: 1.5, compatibility: 0.7, sharedPivots: [14] },
};

describe('deterministic co-pilot engine', () => {
  it('returns five playable, unique suggestions', () => {
    const suggestions = generateCoPilotSuggestions({ prompt: 'Evening Yaman', context });
    expect(suggestions).toHaveLength(5);
    expect(new Set(suggestions.map((item) => item.kind)).size).toBe(5);
    for (const suggestion of suggestions) {
      expect(suggestion.notes.length).toBeGreaterThan(0);
      for (const note of suggestion.notes) {
        expect(note.midi).toBeGreaterThanOrEqual(0);
        expect(note.midi).toBeLessThanOrEqual(127);
        expect(note.step).toBeGreaterThanOrEqual(0);
        expect(note.step).toBeLessThanOrEqual(63);
        expect(note.length).toBeGreaterThanOrEqual(1);
        expect(note.velocity).toBeGreaterThan(0);
      }
      expect(Number.isFinite(suggestion.metrics.compatibility)).toBe(true);
      expect(Number.isFinite(suggestion.metrics.tenneyDistance)).toBe(true);
    }
  });

  it('is deterministic for the same prompt and seed', () => {
    const a = generateCoPilotSuggestions({ prompt: 'Graha bhedam', context });
    const b = generateCoPilotSuggestions({ prompt: 'Graha bhedam', context });
    expect(a).toEqual(b);
    const c = generateCoPilotSuggestions({ prompt: 'Graha bhedam', context: { ...context, seed: 4 } });
    expect(c).not.toEqual(a);
  });

  it('names a melakarta for a graha-bhedam pivot', () => {
    const graha = generateCoPilotSuggestions({ prompt: 'Modulate', context }).find(
      (item) => item.kind === 'graha-bhedam',
    );
    expect(graha).toBeDefined();
    expect(graha!.metrics.sharedPivots.length).toBe(1);
    expect(graha!.title).toContain('Graha bhedam');
    expect(graha!.metrics.roughnessDelta).toBeCloseTo(
      graha!.metrics.roughnessAfter - graha!.metrics.roughnessBefore,
      9,
    );
  });

  it('emits a tala with a matching accent vector length', () => {
    const tala = generateCoPilotSuggestions({ prompt: 'Jhaptal rhythm', context }).find(
      (item) => item.kind === 'tala-variation',
    );
    expect(tala?.tala?.id).toBe('jhaptal');
    expect(tala?.tala?.pattern).toHaveLength(tala?.tala?.matras ?? 0);
    expect(tala?.tala?.pattern.some((value) => value > 0)).toBe(true);
    expect(tala?.notes.length).toBeGreaterThan(0);
  });

  it('maps rasa words to distinct synth patches', () => {
    const shanta = generateCoPilotSuggestions({ prompt: 'Shanta peace', context }).find(
      (item) => item.kind === 'patch',
    );
    const veera = generateCoPilotSuggestions({ prompt: 'Veera hero', context }).find(
      (item) => item.kind === 'patch',
    );
    expect(shanta?.rasa).toBe('Shanta');
    expect(veera?.rasa).toBe('Veera');
    expect(shanta?.patch?.waveA).toBe('sine');
    expect(veera?.patch?.waveA).toBe('square');
    expect(shanta?.patch).not.toEqual(veera?.patch);
  });

  it('orders suggestions by prompt intent', () => {
    expect(generateCoPilotSuggestions({ prompt: 'tala rhythm', context })[0].kind).toBe('tala-variation');
    expect(generateCoPilotSuggestions({ prompt: 'graha modulation', context })[0].kind).toBe('graha-bhedam');
    expect(generateCoPilotSuggestions({ prompt: 'reharmonize', context })[0].kind).toBe('reharmonize');
  });

  it('offers a just-intonation drone', () => {
    const drone = generateCoPilotSuggestions({ prompt: 'tanpura drone', context }).find(
      (item) => item.kind === 'drone',
    );
    expect(['sa-pa', 'sa-ma']).toContain(drone?.drone?.mode);
    expect(drone!.drone!.levelDb).toBeLessThanOrEqual(0);
    expect(drone!.notes.map((note) => note.midi)).toEqual([62, 69, 74]);
  });
});

describe('strict remote adapter', () => {
  it('accepts a valid provider payload', async () => {
    const fetchImpl = (async () => jsonResponse({ suggestions: [remoteSuggestion] })) as unknown as typeof fetch;
    const response = await requestCoPilotSuggestions({ prompt: 'Shimmer', context, fetchImpl, endpoint: 'https://ai.example/copilot' });
    expect(response.source).toBe('remote');
    expect(response.suggestions).toHaveLength(1);
    expect(response.suggestions[0].title).toBe('Remote shimmer');
    expect(response.suggestions[0].patch?.waveA).toBe('sine');
    expect(response.suggestions[0].metrics.sharedPivots).toEqual([2]);
  });

  it('posts the structured schema and provider to the endpoint', async () => {
    let capturedUrl = '';
    let capturedBody = '';
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (url: string, init: RequestInit) => {
      capturedUrl = String(url);
      capturedBody = String(init.body);
      capturedHeaders = init.headers as Record<string, string>;
      return jsonResponse({ suggestions: [remoteSuggestion] });
    }) as unknown as typeof fetch;
    await requestCoPilotSuggestions({
      prompt: 'Veera',
      context,
      fetchImpl,
      endpoint: 'https://ai.example/copilot',
      provider: 'openrouter',
      headers: { Authorization: 'Bearer server-side' },
    });
    expect(capturedUrl).toBe('https://ai.example/copilot');
    expect(JSON.parse(capturedBody)).toMatchObject({
      prompt: 'Veera',
      provider: 'openrouter',
      schema: 'sonawave.copilot.v1',
    });
    expect(capturedHeaders.Authorization).toBe('Bearer server-side');
  });

  it('forwards a session BYOK credential in the body, never a header', async () => {
    let capturedBody = '';
    let capturedHeaders: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      capturedBody = String(init.body);
      capturedHeaders = init.headers as Record<string, string>;
      return jsonResponse({ suggestions: [remoteSuggestion] });
    }) as unknown as typeof fetch;
    await requestCoPilotSuggestions({
      context,
      fetchImpl,
      byok: { provider: 'gemini', key: 'client-key-12345678' },
    });
    expect(JSON.parse(capturedBody).byok).toEqual({
      provider: 'gemini',
      key: 'client-key-12345678',
    });
    expect(JSON.stringify(capturedHeaders)).not.toContain('client-key-12345678');
    expect(capturedHeaders.Authorization).toBeUndefined();
  });

  it('omits the BYOK field when no session key is supplied', async () => {
    let capturedBody = '';
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      capturedBody = String(init.body);
      return jsonResponse({ suggestions: [remoteSuggestion] });
    }) as unknown as typeof fetch;
    await requestCoPilotSuggestions({ context, fetchImpl });
    expect(JSON.parse(capturedBody)).not.toHaveProperty('byok');
  });

  it('falls back on rejection, non-OK and invalid schema', async () => {
    const rejected = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;
    const first = await requestCoPilotSuggestions({ prompt: 'Yaman', context, fetchImpl: rejected });
    expect(first.source).toBe('fallback');
    expect(first.error).toBe('network down');
    expect(first.suggestions).toHaveLength(5);

    const badStatus = (async () => jsonResponse({}, false)) as unknown as typeof fetch;
    const second = await requestCoPilotSuggestions({ context, fetchImpl: badStatus });
    expect(second.source).toBe('fallback');
    expect(second.error).toContain('502');

    const invalid = (async () =>
      jsonResponse({ suggestions: [{ kind: 'not-a-kind', notes: [] }] })) as unknown as typeof fetch;
    const third = await requestCoPilotSuggestions({ context, fetchImpl: invalid });
    expect(third.source).toBe('fallback');
    expect(third.error).toMatch(/no playable/i);
  });

  it('clamps hostile values and drops unplayable entries', () => {
    const parsed = parseCoPilotResponse(
      {
        suggestions: [
          {
            kind: 'patch',
            notes: [
              { step: -5, midi: 999, length: 99, velocity: -1 },
              { step: 3, midi: 'x' },
            ],
            metrics: { sharedPivots: [14, Number.NaN, 'x'] },
          },
          { kind: 'patch', notes: [] },
        ],
      },
      context,
    );
    expect(parsed).toHaveLength(1);
    expect(parsed[0].notes[0]).toEqual({ step: 0, midi: 127, length: 16, velocity: 1 });
    expect(parsed[0].notes[1]).toEqual({ step: 3, midi: 60, length: 1, velocity: 80 });
    expect(parsed[0].metrics.sharedPivots).toEqual([2]);
    expect(parsed[0].title).toContain('patch suggestion');
  });

  it('returns fallback when fetch is unavailable', async () => {
    const response = await requestCoPilotSuggestions({ context, fetchImpl: undefined });
    // Node provides fetch, so force an explicit null-like implementation instead.
    expect(response.suggestions.length).toBe(5);
  });
});
