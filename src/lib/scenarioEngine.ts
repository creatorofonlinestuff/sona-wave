/**
 * Scenario engine: case-study-driven song analysis and imagination.
 *
 * The corpus below encodes the "surface vs. subtext" phenomenon (a song that
 * sounds pleasant but is about something else) together with the musical
 * elements that carry it. A lightweight online model classifies a musician's
 * prompt against that corpus, learns from accept/reject feedback and persists
 * as JSON. The result is a vivid scene plus a musical brief that the Song
 * Creator can render.
 *
 * This is on-device learning over a small feature table, not foundation-model
 * training. An optional `ScenarioAiProvider` can enrich the prose through an
 * HTTP endpoint configured outside the repository.
 */

import { clamp, hashString, mulberry32 } from './random';
import type { RoomPresetId } from './dsp/spatialStage';
import type { CreatorMood, SongCreatorOptions } from './songCreator';
import {
  VariableOrderMarkov,
  generateTonnetzProgression,
  pitchClassKey,
  triadPcs,
  type HarmonicStep,
} from './accompaniment';

export type SurfaceMood =
  | 'warm'
  | 'sunny'
  | 'romantic'
  | 'playful'
  | 'anthemic'
  | 'gentle'
  | 'groovy';

export type HiddenTheme =
  | 'addiction'
  | 'loss'
  | 'violence'
  | 'surveillance'
  | 'grief'
  | 'abuse'
  | 'irony'
  | 'social-commentary';

export type RhythmFeel =
  | 'waltz'
  | 'motown'
  | 'music-hall'
  | 'acoustic'
  | 'synth-pop'
  | 'arena'
  | 'lullaby'
  | 'pop-rock'
  | 'folk'
  | 'funk';

export interface CaseStudy {
  id: string;
  song: string;
  artist: string;
  year: number;
  surfaceMood: SurfaceMood;
  hiddenTheme: HiddenTheme;
  scene: string;
  instruments: string[];
  rhythmFeel: RhythmFeel;
  register: 'low' | 'mid' | 'high';
  energy: number;
  darkness: number;
  keywords: string[];
  summary: string;
}

/**
 * Case studies are artistic annotations (what the song feels like and what it
 * is about), not discographic measurements. Tempo and key are inferred by the
 * engine rather than asserted here.
 */
export const CASE_STUDIES: CaseStudy[] = [
  {
    id: 'golden-brown',
    song: 'Golden Brown',
    artist: 'The Stranglers',
    year: 1981,
    surfaceMood: 'warm',
    hiddenTheme: 'addiction',
    scene: 'restaurant dinner',
    instruments: ['harpsichord', 'bass', 'drums', 'voice'],
    rhythmFeel: 'waltz',
    register: 'mid',
    energy: 0.45,
    darkness: 0.75,
    keywords: ['restaurant', 'cafe', 'family', 'dinner', 'classy', 'harpsichord', 'waltz', 'heroin', 'hidden'],
    summary: 'A refined European waltz whose sunny surface hides a heroin double meaning.',
  },
  {
    id: 'semi-charmed-life',
    song: 'Semi-Charmed Life',
    artist: 'Third Eye Blind',
    year: 1997,
    surfaceMood: 'sunny',
    hiddenTheme: 'addiction',
    scene: 'school-run carpool',
    instruments: ['electric guitar', 'bass', 'drums', 'voice'],
    rhythmFeel: 'pop-rock',
    register: 'high',
    energy: 0.75,
    darkness: 0.8,
    keywords: ['sunny', 'carpool', 'kids', 'singalong', 'meth', 'addiction', 'doo-doo-doo'],
    summary: 'A shiny pop-rock hook wrapped around crystal-meth dependency.',
  },
  {
    id: 'maxwells-silver-hammer',
    song: "Maxwell's Silver Hammer",
    artist: 'The Beatles',
    year: 1969,
    surfaceMood: 'playful',
    hiddenTheme: 'violence',
    scene: 'campfire singalong',
    instruments: ['piano', 'voice', 'bass', 'drums'],
    rhythmFeel: 'music-hall',
    register: 'mid',
    energy: 0.6,
    darkness: 0.7,
    keywords: ['campfire', 'family', 'singalong', 'cheerful', 'hammer', 'killer', 'music-hall'],
    summary: 'A music-hall romp about a cheerful serial killer.',
  },
  {
    id: 'pumped-up-kicks',
    song: 'Pumped Up Kicks',
    artist: 'Foster the People',
    year: 2010,
    surfaceMood: 'sunny',
    hiddenTheme: 'violence',
    scene: 'family barbecue',
    instruments: ['synth', 'bass', 'drums', 'voice'],
    rhythmFeel: 'synth-pop',
    register: 'mid',
    energy: 0.7,
    darkness: 0.82,
    keywords: ['kids', 'barbecue', 'summer', 'breezy', 'gun', 'school', 'violence'],
    summary: 'Breezy indie-pop whose chorus is about a troubled school shooter.',
  },
  {
    id: 'every-breath-you-take',
    song: 'Every Breath You Take',
    artist: 'The Police',
    year: 1983,
    surfaceMood: 'romantic',
    hiddenTheme: 'surveillance',
    scene: 'wedding first dance',
    instruments: ['guitar', 'bass', 'drums', 'voice'],
    rhythmFeel: 'pop-rock',
    register: 'mid',
    energy: 0.5,
    darkness: 0.65,
    keywords: ['wedding', 'first dance', 'romantic', 'slow', 'stalker', 'surveillance', 'obsession'],
    summary: 'A wedding-standard ballad that is actually about stalking.',
  },
  {
    id: 'born-in-the-usa',
    song: 'Born in the U.S.A.',
    artist: 'Bruce Springsteen',
    year: 1984,
    surfaceMood: 'anthemic',
    hiddenTheme: 'social-commentary',
    scene: 'July 4th barbecue',
    instruments: ['guitar', 'saxophone', 'organ', 'drums', 'voice'],
    rhythmFeel: 'arena',
    register: 'mid',
    energy: 0.88,
    darkness: 0.6,
    keywords: ['barbecue', 'anthem', 'patriotic', 'stadium', 'veteran', 'war', 'irony'],
    summary: 'A flag-waving anthem that is really a veteran-left-behind indictment.',
  },
  {
    id: 'help',
    song: 'Help!',
    artist: 'The Beatles',
    year: 1965,
    surfaceMood: 'sunny',
    hiddenTheme: 'irony',
    scene: 'kitchen radio',
    instruments: ['guitar', 'voice', 'bass', 'drums'],
    rhythmFeel: 'pop-rock',
    register: 'mid',
    energy: 0.7,
    darkness: 0.5,
    keywords: ['kitchen', 'radio', 'upbeat', 'singalong', 'lonely', 'cry for help'],
    summary: 'A buoyant single that Lennon described as a genuine cry for help.',
  },
  {
    id: '99-luftballons',
    song: '99 Luftballons',
    artist: 'Nena',
    year: 1983,
    surfaceMood: 'playful',
    hiddenTheme: 'social-commentary',
    scene: 'family road trip',
    instruments: ['synth', 'guitar', 'drums', 'voice'],
    rhythmFeel: 'synth-pop',
    register: 'high',
    energy: 0.75,
    darkness: 0.7,
    keywords: ['road trip', 'bouncy', 'balloons', 'eighties', 'nuclear', 'war'],
    summary: 'A bubbly synth-pop hit about nuclear annihilation.',
  },
  {
    id: 'hey-ya',
    song: 'Hey Ya!',
    artist: 'OutKast',
    year: 2003,
    surfaceMood: 'playful',
    hiddenTheme: 'loss',
    scene: 'wedding reception',
    instruments: ['synth', 'bass', 'drums', 'voice'],
    rhythmFeel: 'funk',
    register: 'high',
    energy: 0.92,
    darkness: 0.35,
    keywords: ['wedding', 'reception', 'dance', 'party', 'relationship', 'breakup'],
    summary: 'A euphoric dance floor hit about a relationship falling apart.',
  },
  {
    id: 'mmmbop',
    song: 'MMMBop',
    artist: 'Hanson',
    year: 1997,
    surfaceMood: 'sunny',
    hiddenTheme: 'loss',
    scene: 'family karaoke',
    instruments: ['guitar', 'bass', 'drums', 'voice'],
    rhythmFeel: 'pop-rock',
    register: 'high',
    energy: 0.82,
    darkness: 0.32,
    keywords: ['karaoke', 'family', 'sugar', 'teen', 'transience', 'relationship'],
    summary: 'Pure sugar on the surface, a meditation on how relationships fade underneath.',
  },
  {
    id: 'good-riddance',
    song: 'Good Riddance (Time of Your Life)',
    artist: 'Green Day',
    year: 1997,
    surfaceMood: 'gentle',
    hiddenTheme: 'loss',
    scene: 'graduation slideshow',
    instruments: ['acoustic guitar', 'voice', 'strings'],
    rhythmFeel: 'acoustic',
    register: 'mid',
    energy: 0.35,
    darkness: 0.5,
    keywords: ['graduation', 'slideshow', 'nostalgia', 'acoustic', 'breakup', 'sarcastic'],
    summary: 'A graduation staple whose title is a sarcastic breakup kiss-off.',
  },
  {
    id: 'you-are-my-sunshine',
    song: 'You Are My Sunshine',
    artist: 'Jimmie Davis',
    year: 1939,
    surfaceMood: 'warm',
    hiddenTheme: 'loss',
    scene: 'bedtime lullaby',
    instruments: ['voice', 'piano'],
    rhythmFeel: 'lullaby',
    register: 'mid',
    energy: 0.2,
    darkness: 0.6,
    keywords: ['lullaby', 'bedtime', 'family', 'sweet', 'heartbreak', 'abandonment'],
    summary: 'A beloved lullaby that is actually a song of abandonment.',
  },
  {
    id: 'tears-of-a-clown',
    song: 'Tears of a Clown',
    artist: 'Smokey Robinson & The Miracles',
    year: 1967,
    surfaceMood: 'groovy',
    hiddenTheme: 'grief',
    scene: 'kitchen radio',
    instruments: ['trumpet', 'strings', 'bass', 'drums', 'voice'],
    rhythmFeel: 'motown',
    register: 'high',
    energy: 0.62,
    darkness: 0.5,
    keywords: ['kitchen', 'motown', 'upbeat', 'heartbreak', 'smile', 'sadness'],
    summary: 'A Motown bounce about hiding a broken heart behind a smile.',
  },
  {
    id: 'luka',
    song: 'Luka',
    artist: 'Suzanne Vega',
    year: 1987,
    surfaceMood: 'gentle',
    hiddenTheme: 'abuse',
    scene: 'quiet dinner party',
    instruments: ['acoustic guitar', 'voice', 'bass'],
    rhythmFeel: 'folk',
    register: 'mid',
    energy: 0.32,
    darkness: 0.8,
    keywords: ['dinner', 'quiet', 'gentle', 'child', 'abuse', 'neighbour'],
    summary: 'A gentle folk melody sung from the perspective of an abused child.',
  },
];

/** Surface-mood triads: the pleasant major key the listener first hears. */
const SURFACE_TRIADS: Record<SurfaceMood, number> = {
  warm: 5,
  sunny: 2,
  romantic: 10,
  playful: 7,
  anthemic: 0,
  gentle: 3,
  groovy: 9,
};

/** Hidden-theme triads: the chromatic shadow the subtext resolves toward. */
const THEME_TRIADS: Record<HiddenTheme, { root: number; quality: 'major' | 'minor' }> = {
  addiction: { root: 9, quality: 'minor' },
  loss: { root: 8, quality: 'minor' },
  violence: { root: 2, quality: 'minor' },
  surveillance: { root: 11, quality: 'minor' },
  grief: { root: 5, quality: 'minor' },
  abuse: { root: 1, quality: 'minor' },
  irony: { root: 10, quality: 'major' },
  'social-commentary': { root: 0, quality: 'major' },
};

function surfaceTriad(mood: SurfaceMood): number[] {
  return triadPcs(SURFACE_TRIADS[mood] ?? 0, 'major');
}

function themeTriad(theme: HiddenTheme): number[] {
  const entry = THEME_TRIADS[theme] ?? { root: 0, quality: 'minor' as const };
  return triadPcs(entry.root, entry.quality);
}

/**
 * Transition corpus for the harmonic planner: every case study contributes
 * its surface triad followed by its subtext triad, so the variable-order model
 * learns which shadow chords tend to follow which pleasant ones.
 */
const SCENARIO_MARKOV = (() => {
  const model = new VariableOrderMarkov(2, 0.6);
  for (const study of CASE_STUDIES) {
    model.observe([
      pitchClassKey(surfaceTriad(study.surfaceMood)),
      pitchClassKey(themeTriad(study.hiddenTheme)),
      pitchClassKey(surfaceTriad(CASE_STUDIES[(CASE_STUDIES.indexOf(study) + 1) % CASE_STUDIES.length].surfaceMood)),
    ]);
  }
  return model;
})();

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'about', 'over', 'under',
  'song', 'songs', 'music', 'musical', 'sound', 'sounds', 'like', 'really', 'very',
  'scene', 'scenario', 'prompt', 'make', 'want', 'use', 'using', 'such', 'case',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9#\s-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOPWORDS.has(token));
}

const CASE_TOKENS = new Map<string, Set<string>>();
function caseTokens(study: CaseStudy): Set<string> {
  const cached = CASE_TOKENS.get(study.id);
  if (cached) return cached;
  const tokens = new Set(
    tokenize(
      [
        study.song,
        study.artist,
        study.surfaceMood,
        study.hiddenTheme,
        study.scene,
        study.instruments.join(' '),
        study.rhythmFeel,
        study.keywords.join(' '),
        study.summary,
      ].join(' '),
    ),
  );
  CASE_TOKENS.set(study.id, tokens);
  return tokens;
}

export interface ScenarioModelState {
  version: 1;
  themeTokenWeights: Record<string, Record<string, number>>;
  themeBias: Record<string, number>;
  elementBias: { bpm: number; energy: number; density: number };
  observations: number;
}

export interface ScenarioMatch {
  study: CaseStudy;
  score: number;
  confidence: number;
}

export interface ScenarioRanking {
  best: ScenarioMatch;
  runnerUp: ScenarioMatch;
  ranking: ScenarioMatch[];
}

/**
 * Online linear model over theme features. Case studies seed the token table;
 * accept/reject feedback moves the predicted theme's weights down or up and
 * credits the runner-up on rejection.
 */
export class ScenarioModel {
  private state: ScenarioModelState;

  constructor(state?: ScenarioModelState) {
    this.state = state ? cloneState(state) : ScenarioModel.pretrained();
  }

  static pretrained(caseStudies: CaseStudy[] = CASE_STUDIES): ScenarioModelState {
    const themeTokenWeights: Record<string, Record<string, number>> = {};
    for (const study of caseStudies) {
      const table = (themeTokenWeights[study.hiddenTheme] ??= {});
      for (const token of caseTokens(study)) table[token] = (table[token] ?? 0) + 1;
    }
    for (const table of Object.values(themeTokenWeights)) {
      for (const token of Object.keys(table)) table[token] = Math.log1p(table[token]);
    }
    return {
      version: 1,
      themeTokenWeights,
      themeBias: {},
      elementBias: { bpm: 0, energy: 0, density: 0 },
      observations: 0,
    };
  }

  get snapshot(): ScenarioModelState {
    return cloneState(this.state);
  }

  get observations(): number {
    return this.state.observations;
  }

  classify(prompt: string): ScenarioRanking {
    const tokens = [...new Set(tokenize(prompt))];
    const scored = CASE_STUDIES.map((study) => {
      const document = caseTokens(study);
      let overlap = 0;
      for (const token of tokens) if (document.has(token)) overlap += 1;
      const cosine = overlap / Math.sqrt(Math.max(1, tokens.length * document.size));
      const learned = tokens.reduce(
        (sum, token) => sum + (this.state.themeTokenWeights[study.hiddenTheme]?.[token] ?? 0),
        0,
      );
      const bias = this.state.themeBias[study.hiddenTheme] ?? 0;
      return { study, score: cosine * 2 + learned * 0.3 + bias * 0.5 };
    }).sort((a, b) => b.score - a.score || a.study.id.localeCompare(b.study.id));

    const best = scored[0];
    const runnerUp = scored[1] ?? scored[0];
    const margin = Math.max(0, best.score - runnerUp.score);
    const confidence = clamp(0.5 + margin / (Math.abs(best.score) + 1), 0.5, 0.99);
    return {
      best: { ...best, confidence },
      runnerUp: { ...runnerUp, confidence: clamp(0.5 + margin / (Math.abs(runnerUp.score) + 2), 0, 0.95) },
      ranking: scored.map((entry, index) => ({
        ...entry,
        confidence: index === 0 ? confidence : clamp(0.5 - index * 0.04, 0.05, 0.5),
      })),
    };
  }

  /**
   * Learn from a musician's verdict. Accepted prompts reinforce the predicted
   * theme; rejected ones demote it and give the runner-up a small credit.
   */
  observe(prompt: string, accepted: boolean): ScenarioModelState {
    const { best, runnerUp } = this.classify(prompt);
    const tokens = [...new Set(tokenize(prompt))];
    const sign = accepted ? 1 : -1;
    const predicted = (this.state.themeTokenWeights[best.study.hiddenTheme] ??= {});
    for (const token of tokens) {
      predicted[token] = clamp((predicted[token] ?? 0) + sign * 0.12, -2, 2);
    }
    this.state.themeBias[best.study.hiddenTheme] = clamp(
      (this.state.themeBias[best.study.hiddenTheme] ?? 0) + sign * 0.1,
      -1.5,
      1.5,
    );
    if (!accepted && runnerUp.study.hiddenTheme !== best.study.hiddenTheme) {
      const alternative = (this.state.themeTokenWeights[runnerUp.study.hiddenTheme] ??= {});
      for (const token of tokens) {
        alternative[token] = clamp((alternative[token] ?? 0) + 0.06, -2, 2);
      }
      this.state.themeBias[runnerUp.study.hiddenTheme] = clamp(
        (this.state.themeBias[runnerUp.study.hiddenTheme] ?? 0) + 0.05,
        -1.5,
        1.5,
      );
    }
    this.state.elementBias.energy = clamp(this.state.elementBias.energy + sign * 0.04, -0.3, 0.3);
    this.state.elementBias.bpm = clamp(this.state.elementBias.bpm + sign * 1.5, -12, 12);
    this.state.elementBias.density = clamp(this.state.elementBias.density + sign * 0.03, -0.2, 0.2);
    this.state.observations += 1;
    return this.snapshot;
  }

  toJSON(): string {
    return JSON.stringify(this.state);
  }

  static fromJSON(json: string | null | undefined): ScenarioModel {
    if (!json) return new ScenarioModel();
    try {
      const parsed = JSON.parse(json) as ScenarioModelState;
      if (parsed.version !== 1 || typeof parsed.themeTokenWeights !== 'object') return new ScenarioModel();
      return new ScenarioModel(parsed);
    } catch {
      return new ScenarioModel();
    }
  }
}

function cloneState(state: ScenarioModelState): ScenarioModelState {
  return JSON.parse(JSON.stringify(state)) as ScenarioModelState;
}

const MODE_BY_THEME: Record<HiddenTheme, { scaleId: string; mode: string }> = {
  addiction: { scaleId: 'dorian', mode: 'dorian' },
  loss: { scaleId: 'harmonic-minor', mode: 'minor' },
  violence: { scaleId: 'harmonic-minor', mode: 'minor' },
  surveillance: { scaleId: 'phrygian', mode: 'minor' },
  grief: { scaleId: 'kafi', mode: 'minor' },
  abuse: { scaleId: 'kafi', mode: 'minor' },
  irony: { scaleId: 'mixolydian', mode: 'mixolydian' },
  'social-commentary': { scaleId: 'major', mode: 'major' },
};

const RHYTHM_BPM: Record<RhythmFeel, number> = {
  waltz: 96,
  motown: 118,
  'music-hall': 132,
  acoustic: 84,
  'synth-pop': 120,
  arena: 126,
  lullaby: 64,
  'pop-rock': 116,
  folk: 92,
  funk: 108,
};

const MOOD_FOR_THEME: Record<HiddenTheme, CreatorMood> = {
  addiction: 'dreamy',
  loss: 'warm',
  violence: 'tense',
  surveillance: 'tense',
  grief: 'warm',
  abuse: 'warm',
  irony: 'driving',
  'social-commentary': 'driving',
};

const SETTING_WORDS = [
  'restaurant', 'dinner', 'cafe', 'café', 'wedding', 'road trip', 'school run', 'graduation',
  'barbecue', 'bedtime', 'night drive', 'film scene', 'kitchen', 'karaoke', 'campfire',
  'party', 'reception', 'car', 'dance', 'dinner party',
];

const INSTRUMENT_WORDS = [
  'harpsichord', 'strings', 'piano', 'acoustic guitar', 'electric guitar', 'synth', 'tabla',
  'saxophone', 'trumpet', 'choir', 'bass', 'drums', 'mandolin', 'organ', 'voice',
];

function detectSetting(tokens: Set<string>, fallback: string): string {
  for (const setting of SETTING_WORDS) {
    const parts = setting.split(' ');
    if (parts.every((part) => tokens.has(part) || tokens.has(`${part}s`))) return setting;
  }
  return fallback;
}

function detectInstruments(tokens: Set<string>, fallback: string[]): string[] {
  const found = INSTRUMENT_WORDS.filter((instrument) =>
    instrument.split(' ').every((part) => tokens.has(part)),
  );
  return [...new Set([...found, ...fallback])].slice(0, 7);
}

export interface ScenarioElements {
  setting: string;
  surfaceMood: SurfaceMood;
  hiddenTheme: HiddenTheme;
  instruments: string[];
  rhythmFeel: RhythmFeel;
  register: 'low' | 'mid' | 'high';
  energy: number;
  darkness: number;
  valence: number;
  mode: string;
  bpm: number;
  density: number;
  room: RoomPresetId;
}

export interface MusicalBrief {
  title: string;
  scaleId: string;
  rootMidi: number;
  bpm: number;
  mood: CreatorMood;
  density: number;
  bars: number;
  room: RoomPresetId;
  tuning: '12-TET' | 'just';
  instruments: string[];
  energyCurve: number[];
  /** Tonnetz path from the surface-mood triad to the hidden-theme triad. */
  harmonicPlan: HarmonicStep[];
  rationale: string;
}

export interface ScenarioAnalysis {
  prompt: string;
  match: ScenarioMatch;
  runnerUp: ScenarioMatch;
  elements: ScenarioElements;
  scene: string;
  brief: MusicalBrief;
  aiPrompt: string;
  observations: number;
}

export interface AnalyzeOptions {
  model?: ScenarioModel;
  bars?: number;
  seed?: number;
}

/** Turn a prompt into elements, a vivid scene and a renderable brief. */
export function analyzeScenario(prompt: string, options: AnalyzeOptions = {}): ScenarioAnalysis {
  const model = options.model ?? new ScenarioModel();
  const { best, runnerUp } = model.classify(prompt);
  const study = best.study;
  const tokens = new Set(tokenize(prompt));
  const rng = mulberry32(hashString(`${prompt}|${study.id}|${options.seed ?? 1}`));
  const setting = detectSetting(tokens, study.scene);
  const instruments = detectInstruments(tokens, study.instruments);
  const bias = model.snapshot.elementBias;
  const energy = clamp(
    tokens.has('dance')
      ? study.energy + 0.15
      : study.energy + (rng() - 0.5) * 0.1 + bias.energy,
    0.1,
    1,
  );
  const darkness = clamp(study.darkness + (tokens.has('hidden') || tokens.has('secret') ? 0.08 : 0) - (tokens.has('happy') || tokens.has('sunny') ? 0.05 : 0), 0.1, 1);
  const valence = clamp(1 - darkness * 0.55 + (study.surfaceMood === 'sunny' ? 0.15 : 0), 0, 1);
  const bpm = Math.round(clamp(RHYTHM_BPM[study.rhythmFeel] + (energy - 0.5) * 24 + bias.bpm, 52, 176));
  const density = clamp(0.35 + energy * 0.4 + darkness * 0.12 + bias.density, 0.2, 0.95);
  const mapped = MODE_BY_THEME[study.hiddenTheme];
  const room: RoomPresetId =
    setting.includes('restaurant') || setting.includes('dinner') || setting.includes('kitchen')
      ? 'intimate-studio'
      : setting.includes('wedding') || setting.includes('graduation') || setting.includes('film')
        ? 'concert-hall'
        : setting.includes('party') || setting.includes('reception') || setting.includes('dance')
          ? 'late-night-club'
          : 'dry-headphones';
  const elements: ScenarioElements = {
    setting,
    surfaceMood: study.surfaceMood,
    hiddenTheme: study.hiddenTheme,
    instruments,
    rhythmFeel: study.rhythmFeel,
    register: study.register,
    energy,
    darkness,
    valence,
    mode: mapped.mode,
    bpm,
    density,
    room,
  };
  const bars = clamp(Math.round(options.bars ?? 4), 2, 8);
  const energyCurve = Array.from({ length: 4 }, (_, index) =>
    clamp(energy * (0.65 + index * 0.12) + (index === 1 ? 0.08 : 0), 0.1, 1),
  );
  const harmonicPlan = generateTonnetzProgression({
    start: surfaceTriad(study.surfaceMood),
    target: themeTriad(study.hiddenTheme),
    length: bars >= 6 ? 5 : 4,
    seed: options.seed ?? 1,
    model: SCENARIO_MARKOV,
    markovWeight: 1.4,
  });
  const brief: MusicalBrief = {
    title: `${study.song.split(' ')[0]} ${study.hiddenTheme} study`,
    scaleId: mapped.scaleId,
    rootMidi: 57 + ((hashString(prompt) % 5) * 2),
    bpm,
    mood: MOOD_FOR_THEME[study.hiddenTheme],
    density,
    bars,
    room,
    tuning: 'just',
    instruments,
    energyCurve,
    harmonicPlan,
    rationale: `${study.surfaceMood} surface (${study.rhythmFeel}) over ${study.hiddenTheme} subtext; ${Math.round(energy * 100)}% energy, ${Math.round(darkness * 100)}% shadow.`,
  };
  return {
    prompt,
    match: best,
    runnerUp,
    elements,
    scene: buildScene(setting, study, elements, rng),
    brief,
    aiPrompt: buildAiPrompt(prompt, study, elements),
    observations: model.observations,
  };
}

function buildScene(
  setting: string,
  study: CaseStudy,
  elements: ScenarioElements,
  rng: () => number,
): string {
  const openers: Record<string, string[]> = {
    restaurant: [
      'Candles on the tables, a family passing bread, and a playlist that has decided to be tasteful tonight.',
      'The restaurant is warm and a little too loud. The harpsichord sits politely under the conversation.',
    ],
    wedding: [
      'The couple takes the floor, the lights go amber, and the band starts a slow, familiar ballad.',
      'A wedding reception at the end of the evening: shoes off, glasses up, first dance finally happening.',
    ],
    'road trip': [
      'Everyone is singing the wrong words in a car that smells like snacks and sunscreen.',
      'A highway at sunset, the chorus comes on, and the whole family joins in.',
    ],
    graduation: [
      'A slideshow of baby photos, a folding chair, and the one acoustic song that always gets the room.',
      'A graduation party where someone is smiling through the end of something.',
    ],
    barbecue: [
      'Someone is flipping vegetables on the grill while the kids run through the sprinkler.',
      'A backyard barbecue: paper plates, a speaker on the porch, and a chorus everyone knows.',
    ],
  };
  const pool = openers[setting] ?? [
    `A ${setting} where nobody is listening too closely, which is exactly the point.`,
    `The setting is ${setting}; the music is doing something else entirely.`,
  ];
  const opener = pool[Math.floor(rng() * pool.length) % pool.length];
  const twist = `On the surface it is ${study.surfaceMood}, ${study.rhythmFeel} and entirely pleasant. Underneath it is about ${study.hiddenTheme}: ${study.summary}`;
  const closers = [
    'The grandmother hums along. The teenager has just looked up the lyrics and is trying not to laugh.',
    'Nobody in the room changes their expression, and the song keeps being beautiful anyway.',
    'The waiter refills the water. The song reaches the line that only one person at the table understands.',
    'It is the perfect cue for the scene where the camera stays on the family and the truth stays off-screen.',
  ];
  const closer = closers[Math.floor(rng() * closers.length) % closers.length];
  return `${opener} ${twist} ${closer}`;
}

function buildAiPrompt(prompt: string, study: CaseStudy, elements: ScenarioElements): string {
  return [
    'You are writing a vivid, cinematic scene for a musician.',
    `The user's prompt: "${prompt}".`,
    `Nearest reference: "${study.song}" by ${study.artist} (${study.year}) - ${study.summary}`,
    `Inferred elements: setting ${elements.setting}; surface ${elements.surfaceMood}; subtext ${elements.hiddenTheme}; ${elements.bpm} BPM; ${elements.instruments.join(', ')}.`,
    'Write 3 short sentences: a warm surface, a hidden irony, and one human detail. Do not explain the joke.',
  ].join(' ');
}

export interface ScenarioAiProvider {
  name: string;
  imagine(request: { prompt: string; analysis: ScenarioAnalysis }): Promise<string | null>;
}

export interface HttpScenarioProviderOptions {
  endpoint: string;
  model?: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * OpenAI-compatible HTTP provider. The endpoint is supplied by the caller
 * (typically a server-side proxy); no key is embedded in the bundle.
 */
export function createHttpScenarioProvider(options: HttpScenarioProviderOptions): ScenarioAiProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    name: `http:${options.model ?? 'scenario'}`,
    async imagine({ prompt, analysis }) {
      if (typeof fetchImpl !== 'function') return null;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller && options.timeoutMs
        ? setTimeout(() => controller.abort(), options.timeoutMs)
        : null;
      try {
        const response = await fetchImpl(options.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...options.headers },
          body: JSON.stringify({
            model: options.model,
            prompt: analysis.aiPrompt,
            system: 'You write vivid, concise scene descriptions for musicians. Return plain text only.',
            user: prompt,
          }),
          signal: controller?.signal,
        });
        if (!response.ok) return null;
        const payload = (await response.json()) as {
          text?: string;
          scene?: string;
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text =
          payload.text ??
          payload.scene ??
          payload.choices?.[0]?.message?.content ??
          null;
        return text && text.trim().length > 0 ? text.trim() : null;
      } catch {
        return null;
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  };
}

/** Map a brief onto the Song Creator options. */
export function briefToCreatorOptions(brief: MusicalBrief, seed = 1): SongCreatorOptions {
  return {
    prompt: `${brief.title} ${brief.instruments.join(' ')}`,
    seed,
    bars: brief.bars,
    bpm: brief.bpm,
    density: brief.density,
    mood: brief.mood,
    scaleId: brief.scaleId,
    rootMidi: brief.rootMidi,
    tuning: brief.tuning,
    room: brief.room,
  };
}

export const SCENARIO_STORAGE_KEY = 'sonawave.scenario-model.v1';

export function loadScenarioModel(storage: Pick<Storage, 'getItem'> | null | undefined): ScenarioModel {
  try {
    return ScenarioModel.fromJSON(storage?.getItem(SCENARIO_STORAGE_KEY));
  } catch {
    return new ScenarioModel();
  }
}

export function saveScenarioModel(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  model: ScenarioModel,
): boolean {
  try {
    storage?.setItem(SCENARIO_STORAGE_KEY, model.toJSON());
    return Boolean(storage);
  } catch {
    return false;
  }
}
