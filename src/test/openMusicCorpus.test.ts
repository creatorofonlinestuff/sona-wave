import { describe, expect, it } from 'vitest';
import {
  FEATURE_KEYS,
  OPEN_MUSIC_CORPUS,
  closestTradition,
  corpusFeatureVector,
  corpusInsights,
  corpusRecord,
  corpusRecordToStudioSong,
  cosineSimilarity,
  importOpenMusicJson,
  matchCorpus,
  normaliseFeatures,
  sampleCorpusRecords,
  songFeatures,
  validateOpenCorpus,
} from '../lib/corpus/openMusicCorpus';
import { clampStudioSong, type StudioSong } from '../lib/songStudio';

const SONG: StudioSong = {
  schema: 'sonawave.song.v1',
  title: 'Corpus probe',
  prompt: '',
  bpm: 104,
  scaleId: 'yaman',
  rootMidi: 60,
  seed: 3,
  sections: [
    { name: 'Intro', bars: 2, amplitude: 0.3, tension: 0.35, density: 0.25, hook: 0.2 },
    { name: 'Verse', bars: 4, amplitude: 0.45, tension: 0.4, density: 0.4, hook: 0.35 },
    { name: 'Chorus', bars: 4, amplitude: 0.72, tension: 0.55, density: 0.6, hook: 0.7 },
  ],
  tracks: [
    {
      id: 'lead',
      voice: 'bansuri',
      gainDb: 0,
      notes: [
        { step: 0, midi: 72, length: 2, velocity: 0.8 },
        { step: 2, midi: 74, length: 1, velocity: 0.7 },
        { step: 4, midi: 76, length: 4, velocity: 0.8 },
      ],
    },
    {
      id: 'bass',
      voice: 'bass',
      gainDb: -6,
      notes: [
        { step: 0, midi: 36, length: 4, velocity: 0.7 },
        { step: 4, midi: 43, length: 4, velocity: 0.7 },
      ],
    },
    { id: 'tabla', voice: 'percussion', gainDb: -8, notes: [{ step: 0, midi: 36, length: 1, velocity: 0.8 }] },
  ],
  lyrics: [],
};

describe('open music corpus', () => {
  it('ships a valid, multi-tradition reference library', () => {
    expect(OPEN_MUSIC_CORPUS.records.length).toBeGreaterThanOrEqual(15);
    const sources = new Set(OPEN_MUSIC_CORPUS.records.map((record) => record.source));
    expect(sources.has('compmusic')).toBe(true);
    expect(sources.has('hooktheory')).toBe(true);
    expect(sources.has('acousticbrainz')).toBe(true);
    const ids = new Set<string>();
    for (const record of OPEN_MUSIC_CORPUS.records) {
      expect(ids.has(record.id)).toBe(false);
      ids.add(record.id);
      expect(record.title.length).toBeGreaterThan(2);
      for (const key of FEATURE_KEYS) {
        const value = record.features[key];
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        if (key !== 'bpm') expect(value).toBeLessThanOrEqual(1);
      }
      expect(record.features.bpm).toBeGreaterThanOrEqual(30);
      expect(record.features.bpm).toBeLessThanOrEqual(260);
    }
    expect(corpusRecord('comp-yaman-evening')?.raga?.prahar).toBe(6);
    expect(sampleCorpusRecords(6)).toHaveLength(6);
  });

  it('validates the native schema and clamps bad records', () => {
    const good = validateOpenCorpus({ schema: 'sonawave.opencorpus.v1', records: [{ id: 'x', features: { harmonicTension: 4 } }] });
    expect(good.records[0].features.harmonicTension).toBe(1);
    expect(good.records[0].features.bpm).toBe(96);
    const bad = validateOpenCorpus({ schema: 'wrong', records: [] });
    expect(bad.valid).toBe(false);
    expect(bad.issues.length).toBeGreaterThan(0);
    expect(validateOpenCorpus(null).records).toEqual([]);
  });

  it('imports native and generic open JSON', () => {
    const native = importOpenMusicJson(JSON.stringify(OPEN_MUSIC_CORPUS));
    expect(native.kind).toBe('native');
    expect(native.records.length).toBe(OPEN_MUSIC_CORPUS.records.length);

    const generic = importOpenMusicJson({
      title: 'Pasted record',
      tradition: 'Fusion',
      features: { harmonicTension: 5, melodicContour: -2, bpm: 900 },
    });
    expect(generic.kind).toBe('generic');
    expect(generic.records).toHaveLength(1);
    expect(generic.records[0].features.harmonicTension).toBe(1);
    expect(generic.records[0].features.melodicContour).toBe(0);
    expect(generic.records[0].features.bpm).toBe(260);
    expect(normaliseFeatures({ tempo: 10 }).bpm).toBe(30);
  });

  it('adapts Hooktheory progression JSON', () => {
    const result = importOpenMusicJson({
      title: 'TheoryTab probe',
      key: 'C',
      mode: 'major',
      bpm: 100,
      chords: [
        { root: 'C', duration: 4 },
        { root: 'G', duration: 4 },
        { root: 'A', duration: 2 },
        { root: 'F', duration: 2 },
      ],
    });
    expect(result.kind).toBe('hooktheory');
    expect(result.records).toHaveLength(1);
    expect(result.records[0].source).toBe('hooktheory');
    expect(result.records[0].progression).toHaveLength(4);
    expect(result.records[0].features.hookRepetition).toBeGreaterThan(0);
    expect(result.records[0].features.bpm).toBe(100);
  });

  it('adapts CompMusic raga telemetry', () => {
    const result = importOpenMusicJson({
      title: 'Dunya probe',
      raga: {
        name: 'Yaman',
        arohana: ['S', 'R', 'G', 'M', 'P', 'D', 'N'],
        avarohana: ['N', 'D', 'P', 'M', 'G', 'R', 'S'],
        vadi: 4,
        samvadi: 7,
        prahar: 6,
      },
      tala: 'teentaal',
      phrase: ['N', 'D', 'P', 'M', 'G', 'R', 'S'],
    });
    expect(result.kind).toBe('compmusic');
    expect(result.records).toHaveLength(1);
    expect(result.records[0].raga?.scaleId).toBe('yaman');
    expect(result.records[0].raga?.vadi).toBe(4);
    expect(result.records[0].raga?.prahar).toBe(6);
    expect(result.records[0].tala).toBe('teentaal');
    expect(result.records[0].features.energyArc).toBeGreaterThan(0.5);
  });

  it('adapts AcousticBrainz high-level and low-level JSON', () => {
    const result = importOpenMusicJson({
      title: 'AB probe',
      highlevel: { mood: { happy: 0.8, sad: 0.1 }, genre_dortmund: { value: 'pop' } },
      lowlevel: { bpm: 118, danceability: 0.7, dynamic_complexity: 4, spectral_centroid: { mean: 2400 } },
    });
    expect(result.kind).toBe('acousticbrainz');
    expect(result.records).toHaveLength(1);
    expect(result.records[0].tradition).toBe('pop');
    expect(result.records[0].features.bpm).toBe(118);
    expect(result.records[0].features.rhythmicDensity).toBeCloseTo(0.7, 9);
    expect(result.records[0].features.energyArc).toBeGreaterThan(0.5);
  });

  it('rejects unrecognised input without throwing', () => {
    expect(importOpenMusicJson('not json').issues.length).toBeGreaterThan(0);
    expect(importOpenMusicJson('{"hello":"world"}').records).toEqual([]);
    expect(importOpenMusicJson([{ nothing: true }]).records).toEqual([]);
    expect(importOpenMusicJson(42).kind).toBe('unknown');
  });

  it('extracts bounded structural features from a song', () => {
    const features = songFeatures(SONG);
    for (const key of FEATURE_KEYS) {
      expect(Number.isFinite(features[key])).toBe(true);
    }
    expect(features.bpm).toBe(104);
    expect(features.harmonicTension).toBeCloseTo((0.35 + 0.4 + 0.55) / 3, 9);
    expect(features.energyArc).toBeCloseTo(0.42, 9);
    expect(features).toEqual(songFeatures(SONG));
  });

  it('ranks the closest reference and explains it in plain language', () => {
    const target = corpusRecord('ab-bhangra-live')!;
    const matches = matchCorpus(target.features, OPEN_MUSIC_CORPUS.records, 3);
    expect(matches[0].record.id).toBe(target.id);
    expect(matches[0].distance).toBeLessThan(1e-9);
    expect(matches[0].similarity).toBe(1);
    expect(closestTradition(matches)).toBe(target.tradition);

    const features = songFeatures(SONG);
    const insights = corpusInsights(features, matchCorpus(features, OPEN_MUSIC_CORPUS.records));
    expect(insights.length).toBeGreaterThan(0);
    expect(insights.length).toBeLessThanOrEqual(3);
    const joined = insights.join(' ');
    expect(joined).toMatch(/energy|harmony|groove|parts/i);
    expect(joined).not.toMatch(/Wasserstein|Kantorovich|Sinkhorn|Dirichlet|eigenvalue|\bERB\b|FFT bin|JSON schema/i);
    expect(corpusInsights(features, [])).toEqual([]);
    expect(matchCorpus(features, [], 3)).toEqual([]);
  });

  it('measures vector similarity safely', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1, 12);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 12);
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
    const record = OPEN_MUSIC_CORPUS.records[0];
    expect(corpusFeatureVector(record)).toHaveLength(FEATURE_KEYS.length);
  });

  it('turns a reference record into a playable studio song', () => {
    const record = corpusRecord('comp-yaman-evening')!;
    const song = corpusRecordToStudioSong(record);
    expect(song.title).toBe(record.title);
    expect(song.tracks.length).toBeGreaterThanOrEqual(4);
    expect(song.tracks.some((track) => track.voice === 'tanpura')).toBe(true);
    expect(song.tracks.some((track) => track.voice === 'percussion')).toBe(true);
    expect(clampStudioSong(song)).not.toBeNull();
    expect(song.bpm).toBe(record.features.bpm);
  });
});
