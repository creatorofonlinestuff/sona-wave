import { describe, expect, it } from 'vitest';
import {
  CASE_STUDIES,
  ScenarioModel,
  analyzeScenario,
  briefToCreatorOptions,
  createHttpScenarioProvider,
  loadScenarioModel,
  saveScenarioModel,
  tokenize,
} from '../lib/scenarioEngine';

describe('case-study corpus', () => {
  it('has unique ids and bounded annotations', () => {
    expect(CASE_STUDIES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(CASE_STUDIES.map((study) => study.id)).size).toBe(CASE_STUDIES.length);
    for (const study of CASE_STUDIES) {
      expect(study.energy).toBeGreaterThanOrEqual(0);
      expect(study.energy).toBeLessThanOrEqual(1);
      expect(study.darkness).toBeGreaterThanOrEqual(0);
      expect(study.darkness).toBeLessThanOrEqual(1);
      expect(study.instruments.length).toBeGreaterThan(0);
      expect(study.summary.length).toBeGreaterThan(10);
    }
  });

  it('tokenises away stopwords and punctuation', () => {
    const tokens = tokenize('The family restaurant, with a HIDDEN meaning!');
    expect(tokens).toContain('family');
    expect(tokens).toContain('restaurant');
    expect(tokens).toContain('hidden');
    expect(tokens).not.toContain('the');
    expect(tokens).not.toContain('with');
  });
});

describe('scenario analysis', () => {
  it('maps a family restaurant harpsichord prompt to Golden Brown', () => {
    const analysis = analyzeScenario(
      'A family restaurant dinner with a classy harpsichord waltz that hides something dark',
    );
    expect(analysis.match.study.id).toBe('golden-brown');
    expect(analysis.elements.setting).toContain('restaurant');
    expect(analysis.elements.hiddenTheme).toBe('addiction');
    expect(analysis.elements.bpm).toBeGreaterThanOrEqual(52);
    expect(analysis.elements.bpm).toBeLessThanOrEqual(176);
    expect(analysis.elements.room).toBe('intimate-studio');
  });

  it('maps a wedding first-dance prompt to the surveillance ballad', () => {
    const analysis = analyzeScenario('A wedding first dance that is secretly possessive and a bit stalker-ish');
    expect(analysis.match.study.id).toBe('every-breath-you-take');
    expect(analysis.elements.setting).toContain('wedding');
  });

  it('maps a graduation slideshow prompt to the sarcastic acoustic song', () => {
    const analysis = analyzeScenario('A graduation slideshow with an acoustic nostalgia song that is really a breakup');
    expect(analysis.match.study.id).toBe('good-riddance');
  });

  it('is deterministic for the same prompt, seed and model', () => {
    const first = analyzeScenario('family barbecue with a breezy summer hit', { seed: 5 });
    const second = analyzeScenario('family barbecue with a breezy summer hit', { seed: 5 });
    expect(second.match.study.id).toBe(first.match.study.id);
    expect(second.scene).toBe(first.scene);
    expect(second.brief.bpm).toBe(first.brief.bpm);
  });

  it('always produces a usable brief and creator options', () => {
    const analysis = analyzeScenario('a quiet dinner party where the gentle folk song is about something awful');
    const options = briefToCreatorOptions(analysis.brief, 3);
    expect(analysis.brief.bpm).toBeGreaterThanOrEqual(40);
    expect(analysis.brief.bpm).toBeLessThanOrEqual(208);
    expect(analysis.brief.density).toBeGreaterThan(0);
    expect(analysis.brief.energyCurve).toHaveLength(4);
    expect(options.seed).toBe(3);
    expect(options.scaleId).toBe(analysis.brief.scaleId);
    expect(options.mood).toBe(analysis.brief.mood);
  });

  it('imagines a scene with a surface and a subtext', () => {
    const analysis = analyzeScenario('restaurant playlist with a hidden meaning');
    expect(analysis.scene.toLowerCase()).toContain('surface');
    expect(analysis.scene.toLowerCase()).toContain('underneath');
    expect(analysis.scene.length).toBeGreaterThan(80);
    expect(analysis.aiPrompt).toContain('cinematic scene');
  });

  it('plans a smooth Tonnetz path from the surface mood to the subtext', () => {
    const analysis = analyzeScenario('A family restaurant dinner with a classy harpsichord waltz');
    const plan = analysis.brief.harmonicPlan;
    expect(plan.length).toBe(4);
    expect(plan[0].operation).toBe('start');
    expect(plan[0].name).toBe('F');
    expect(plan[plan.length - 1].name).toBe('Am');
    for (let index = 1; index < plan.length; index++) {
      expect(['P', 'L', 'R']).toContain(plan[index].operation);
      expect(plan[index].voiceLeading).toBeLessThanOrEqual(2);
    }
    const again = analyzeScenario('A family restaurant dinner with a classy harpsichord waltz');
    expect(again.brief.harmonicPlan.map((step) => step.name)).toEqual(plan.map((step) => step.name));
  });

  it('degrades gracefully on an empty prompt', () => {
    const analysis = analyzeScenario('');
    expect(analysis.elements.bpm).toBeGreaterThanOrEqual(52);
    expect(Number.isFinite(analysis.elements.energy)).toBe(true);
    expect(analysis.scene.length).toBeGreaterThan(20);
  });
});

describe('online learning', () => {
  it('counts observations and reinforces the predicted theme when accepted', () => {
    const model = new ScenarioModel();
    const predicted = model.classify('restaurant harpsichord secret').best.study.hiddenTheme;
    model.observe('restaurant harpsichord secret', true);
    expect(model.observations).toBe(1);
    expect(model.snapshot.themeBias[predicted]).toBeGreaterThan(0);
  });

  it('demotes a rejected theme and credits the runner-up', () => {
    const model = new ScenarioModel();
    const { best, runnerUp } = model.classify('wedding dance romantic slow ballad');
    model.observe('wedding dance romantic slow ballad', false);
    expect(model.snapshot.themeBias[best.study.hiddenTheme]).toBeLessThan(0);
    if (runnerUp.study.hiddenTheme !== best.study.hiddenTheme) {
      expect(model.snapshot.themeBias[runnerUp.study.hiddenTheme]).toBeGreaterThan(0);
    }
  });

  it('round-trips its state and rejects corrupt JSON', () => {
    const model = new ScenarioModel();
    model.observe('graduation slideshow acoustic', true);
    const restored = ScenarioModel.fromJSON(model.toJSON());
    expect(restored.observations).toBe(1);
    expect(restored.classify('graduation slideshow acoustic').best.study).toBeDefined();
    expect(ScenarioModel.fromJSON('{not json').observations).toBe(0);
    expect(ScenarioModel.fromJSON(null).observations).toBe(0);
  });

  it('persists through a storage shim', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, value);
      },
    };
    const model = new ScenarioModel();
    model.observe('restaurant waltz', true);
    expect(saveScenarioModel(storage, model)).toBe(true);
    expect(loadScenarioModel(storage).observations).toBe(1);
    expect(loadScenarioModel(null).observations).toBe(0);
  });
});

describe('AI provider integration', () => {
  const analysis = analyzeScenario('restaurant');

  it('parses an OpenAI-compatible payload', async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'A candlelit scene.' } }] }),
    })) as unknown as typeof fetch;
    const provider = createHttpScenarioProvider({ endpoint: 'https://example.test/ai', fetchImpl: fakeFetch });
    await expect(provider.imagine({ prompt: 'restaurant', analysis })).resolves.toBe('A candlelit scene.');
    expect(provider.name).toContain('http:');
  });

  it('parses a flat text payload', async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ text: 'A flat scene.' }),
    })) as unknown as typeof fetch;
    const provider = createHttpScenarioProvider({ endpoint: 'https://example.test/ai', fetchImpl: fakeFetch });
    await expect(provider.imagine({ prompt: 'restaurant', analysis })).resolves.toBe('A flat scene.');
  });

  it('returns null on network or HTTP failure', async () => {
    const failing = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    await expect(
      createHttpScenarioProvider({ endpoint: 'https://example.test/ai', fetchImpl: failing }).imagine({
        prompt: 'restaurant',
        analysis,
      }),
    ).resolves.toBeNull();
    const notOk = (async () => ({ ok: false })) as unknown as typeof fetch;
    await expect(
      createHttpScenarioProvider({ endpoint: 'https://example.test/ai', fetchImpl: notOk }).imagine({
        prompt: 'restaurant',
        analysis,
      }),
    ).resolves.toBeNull();
  });
});
