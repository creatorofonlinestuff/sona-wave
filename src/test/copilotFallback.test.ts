import { describe, expect, it } from 'vitest';
import { STUDIO_JARGON } from '../lib/songStudio';
import {
  buildDeterministicCopilotPatch,
  normalizeCopilotContext,
  resolveCopilotWithFallback,
} from '../lib/studio/copilotFallback';
import { handleCopilotRequest, type CopilotEnvelope } from '../../api/copilot';

describe('copilotFallback', () => {
  it('clamps untrusted context into valid domain bounds', () => {
    const ctx = normalizeCopilotContext({
      prompt: '  Help brighten my chorus  ',
      mode: 'invalid_mode',
      tonicPitchClass: -5,
      tala: 'unknown_tala',
      currentProgression: [
        { symbol: 'Intro', midiNotes: [48, 55, 60, 999] },
        { symbol: 'Bad', midiNotes: [] },
      ],
      nearestCorpus: {
        title: '  Evening Alap  ',
        tradition: 'Hindustani',
        keyOrRaga: 'Yaman',
        tempoBpm: 999,
        featureDistance: -4,
      },
    });

    expect(ctx.prompt).toBe('Help brighten my chorus');
    expect(ctx.mode).toBe('songwriter');
    expect(ctx.tonicPitchClass).toBe(7);
    expect(ctx.tala).toBeUndefined();
    expect(ctx.currentProgression).toHaveLength(1);
    expect(ctx.currentProgression[0].midiNotes).toEqual([48, 55, 60]);
    expect(ctx.nearestCorpus?.tempoBpm).toBe(240);
    expect(ctx.nearestCorpus?.featureDistance).toBe(0);
  });

  it('maps the app audience vocabulary onto the arrangement engine', () => {
    expect(normalizeCopilotContext({ mode: 'indian_classical' }).mode).toBe('classical');
    expect(normalizeCopilotContext({ mode: 'classical' }).mode).toBe('classical');
    expect(normalizeCopilotContext({ mode: 'producer' }).mode).toBe('producer');
    expect(normalizeCopilotContext({ mode: 'student' }).mode).toBe('student');
  });

  it.each([
    ['quota exhausted', new Error('HTTP 402 Payment Required: sk-or-v1-secretkey')],
    ['rate limited', new Error('HTTP 429 Too Many Requests')],
    ['unavailable', new Error('HTTP 503 Service Unavailable')],
    ['timed out', new Error('The operation was aborted')],
  ])('degrades gracefully on %s without leaking keys or stack traces', async (_label, error) => {
    const result = await resolveCopilotWithFallback(
      {
        mode: 'classical',
        tonicPitchClass: 2,
        tala: 'jhaptal',
        nearestCorpus: {
          title: 'Kajri Folk Motif',
          tradition: 'North Indian',
          keyOrRaga: 'Kafi',
          tempoBpm: 92,
          featureDistance: 0.24,
        },
      },
      async () => {
        throw error;
      },
    );

    expect(result.ok).toBe(true);
    expect(result.source).toBe('local-deterministic');
    expect(result.provider).toBe('sonawave-local-engine');
    for (const leaked of ['402', '429', '503', 'sk-or-v1', 'Error:', '    at ']) {
      expect(result.reply).not.toContain(leaked);
    }
    expect(result.patch.suggestedVoicings).toHaveLength(3);
    expect(result.patch.rhythmPattern.avartanBeats).toBe(10);
  });

  it('keeps a successful remote reply and attaches a playable patch', async () => {
    const result = await resolveCopilotWithFallback({ mode: 'producer', tonicPitchClass: 5 }, async () => ({
      provider: 'gemini',
      reply: 'Try widening the upper voices to give your low end more room.',
    }));

    expect(result.source).toBe('remote');
    expect(result.provider).toBe('gemini');
    expect(result.reply).toContain('widening the upper voices');
    expect(result.patch.suggestedVoicings).toHaveLength(3);
  });

  it('emits zero studio jargon across all four audience modes', () => {
    const modes = ['songwriter', 'classical', 'producer', 'student'] as const;
    for (const mode of modes) {
      const patch = buildDeterministicCopilotPatch({ mode, tonicPitchClass: 0 });
      const text = [
        patch.headline,
        patch.actionSummary,
        patch.corpusInspirationNote,
        ...patch.suggestedVoicings.map((voicing) => voicing.symbol),
      ]
        .join(' ')
        .toLowerCase();
      for (const banned of STUDIO_JARGON) {
        expect(text).not.toContain(banned.toLowerCase());
      }
    }
  });

  it('adds a deterministic arrangement patch to the local API fallback', async () => {
    const result = await handleCopilotRequest(
      {
        prompt: 'Give me a landing phrase',
        context: { scaleId: 'yaman', rootMidi: 62, chordPcs: [0, 4, 7], bpm: 88 },
        tala: 'jhaptal',
      },
      { env: {} },
    );

    expect(result.status).toBe(200);
    const body = result.body as CopilotEnvelope;
    expect(body.provider).toBe('local');
    expect(body.arrangementPatch).toBeDefined();
    expect(body.arrangementPatch?.suggestedVoicings.length).toBe(3);
    expect(body.arrangementPatch?.rhythmPattern.avartanBeats).toBe(10);
    expect(JSON.stringify(body)).not.toMatch(/sk-[a-z0-9-]{8,}/i);
  });

  it('returns HTTP 200 with the local patch when every provider fails', async () => {
    const result = await handleCopilotRequest(
      { prompt: 'Darken the ending', context: { rootMidi: 57 } },
      {
        env: { OPENROUTER_API_KEY: 'sk-or-v1-test-key-value' },
        fetchImpl: async () => ({
          ok: false,
          status: 429,
          json: async () => ({}),
        }),
      },
    );

    expect(result.status).toBe(200);
    const body = result.body as CopilotEnvelope;
    expect(body.provider).toBe('local');
    expect(body.arrangementPatch?.suggestedVoicings.length).toBe(3);
    expect(JSON.stringify(body)).not.toContain('sk-or-v1-test-key-value');
    expect(JSON.stringify(body)).not.toContain('stack');
  });
});
