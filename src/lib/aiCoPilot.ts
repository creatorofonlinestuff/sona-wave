/**
 * Structured AI music co-pilot.
 *
 * The deterministic engine always produces playable, audible suggestions with a
 * mathematical rationale (Tenney distance, Plomp-Levelt roughness delta, shared
 * pivots, raga-chord compatibility). A remote provider is optional: its response
 * is strictly validated into the same schema and any failure falls back to the
 * local engine. API keys stay on the server - the client only knows an endpoint.
 */

import { getScale } from './harmony';
import { hashString, mulberry32 } from './random';
import {
  chordDissonance,
  harmonicDistanceOfRatio,
  midiToHz,
  mod,
} from './musicMath/pitchAlgebra';
import {
  MELAKARTA_RAGAS,
  ragaChordCompatibility,
  ragaForScaleId,
  romanToPitchClasses,
  tritoneSubstitute,
  type RagaGraph,
} from './musicMath/ragaHarmonyGraph';
import { TALAS, talaWithEuclidean } from './musicMath/rhythmLattice';
import {
  parseCopilotResponse,
  type ValidatedArrangementPatch,
} from './copilot/arrangementPatchParser';

export type CoPilotKind = 'graha-bhedam' | 'reharmonize' | 'tala-variation' | 'patch' | 'drone';

export interface CoPilotNote {
  step: number;
  midi: number;
  length: number;
  velocity: number;
}

export interface CoPilotTala {
  id: string;
  name: string;
  matras: number;
  pattern: number[];
}

export type CoPilotWave = 'sine' | 'triangle' | 'sawtooth' | 'square';

export interface CoPilotPatch {
  waveA: CoPilotWave;
  waveB: CoPilotWave;
  cutoff: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  chorus: number;
  reverb: number;
  detune: number;
  mix: number;
}

export interface CoPilotDrone {
  mode: 'sa-pa' | 'sa-ma';
  levelDb: number;
}

export interface CoPilotMetrics {
  tenneyDistance: number;
  roughnessBefore: number;
  roughnessAfter: number;
  roughnessDelta: number;
  sharedPivots: number[];
  compatibility: number;
}

export interface CoPilotSuggestion {
  id: string;
  kind: CoPilotKind;
  title: string;
  detail: string;
  rasa?: string;
  notes: CoPilotNote[];
  chordPcs?: number[];
  tala?: CoPilotTala;
  patch?: CoPilotPatch;
  drone?: CoPilotDrone;
  scaleId?: string;
  metrics: CoPilotMetrics;
}

export interface CoPilotContext {
  scaleId: string;
  rootMidi: number;
  chordPcs: number[];
  bpm: number;
  progression?: number[][];
  seed?: number;
  /** Active audience mode id, used to prioritise suggestion kinds. */
  audience?: string;
  /** Listener's local hour, 0-23, for time-of-day colour. */
  localHour?: number;
}

export type CoPilotRemoteProvider = 'openrouter' | 'gemini' | 'openai' | 'mistral';

export interface CoPilotRequest {
  prompt?: string;
  context: CoPilotContext;
  fetchImpl?: typeof fetch;
  endpoint?: string;
  provider?: string;
  headers?: Record<string, string>;
  /** Optional session-only key; passed to the server and never persisted. */
  byok?: { provider: CoPilotRemoteProvider; key: string };
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type CoPilotProvider = 'openrouter' | 'gemini' | 'openai' | 'mistral' | 'local';

const COPILOT_PROVIDERS: CoPilotProvider[] = ['openrouter', 'gemini', 'openai', 'mistral', 'local'];

export const COPILOT_PROVIDER_LABELS: Record<CoPilotProvider, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Gemini',
  openai: 'OpenAI',
  mistral: 'Mistral',
  local: 'Local math',
};

export interface CoPilotResponse {
  suggestions: CoPilotSuggestion[];
  source: 'remote' | 'fallback';
  provider?: CoPilotProvider;
  model?: string | null;
  latencyMs?: number;
  error?: string;
  /** Bounded, jargon-scrubbed arrangement idea from the local fallback. */
  arrangementPatch?: ValidatedArrangementPatch;
}

const KINDS: CoPilotKind[] = ['graha-bhedam', 'reharmonize', 'tala-variation', 'patch', 'drone'];
const WAVES: CoPilotWave[] = ['sine', 'triangle', 'sawtooth', 'square'];

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : fallback;
}

function clampMidi(value: number): number {
  return Math.max(0, Math.min(127, Math.round(value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function samePcSet(a: number[], b: number[]): boolean {
  const setA = new Set(a.map((pc) => mod(pc)));
  const setB = new Set(b.map((pc) => mod(pc)));
  return setA.size === setB.size && [...setA].every((pc) => setB.has(pc));
}

function roughness(pcs: number[], rootMidi: number): number {
  return chordDissonance(pcs.map((pc) => midiToHz(rootMidi + pc)));
}

function scalePhrase(pcs: number[], rootMidi: number): CoPilotNote[] {
  const ascending = [...new Set(pcs.map((pc) => mod(pc)))];
  const sequence = [...ascending, ...[...ascending].reverse().slice(1)];
  return sequence.slice(0, 16).map((pc, index) => ({
    step: index,
    midi: clampMidi(rootMidi + pc + (index >= ascending.length ? 12 : 0)),
    length: 1,
    velocity: 74 + Math.round(20 * ((index % 3) / 2)),
  }));
}

function chordPhrase(pcs: number[], rootMidi: number): CoPilotNote[] {
  return [...new Set(pcs.map((pc) => mod(pc)))].map((pc, index) => ({
    step: index * 2,
    midi: clampMidi(rootMidi + 12 + pc),
    length: 2,
    velocity: 82,
  }));
}

const RASA_RULES: Array<{ test: RegExp; rasa: string; patch: CoPilotPatch }> = [
  {
    test: /shanta|shānta|peace|calm|serene/i,
    rasa: 'Shanta',
    patch: { waveA: 'sine', waveB: 'triangle', cutoff: 1800, attack: 0.4, decay: 0.6, sustain: 0.7, release: 2, chorus: 0.2, reverb: 0.55, detune: -4, mix: 0.35 },
  },
  {
    test: /bhayanaka|bhayānaka|fear|dark|haunt/i,
    rasa: 'Bhayanaka',
    patch: { waveA: 'sawtooth', waveB: 'square', cutoff: 900, attack: 0.01, decay: 0.5, sustain: 0.5, release: 0.8, chorus: 0.3, reverb: 0.4, detune: -14, mix: 0.55 },
  },
  {
    test: /veera|vīra|hero|bold|courage/i,
    rasa: 'Veera',
    patch: { waveA: 'square', waveB: 'sawtooth', cutoff: 5200, attack: 0.005, decay: 0.25, sustain: 0.6, release: 0.4, chorus: 0.15, reverb: 0.18, detune: 8, mix: 0.5 },
  },
  {
    test: /shringara|śṛṅgāra|love|romance|devotion/i,
    rasa: 'Shringara',
    patch: { waveA: 'triangle', waveB: 'sine', cutoff: 3200, attack: 0.05, decay: 0.4, sustain: 0.7, release: 1.2, chorus: 0.4, reverb: 0.45, detune: 6, mix: 0.4 },
  },
  {
    test: /karuna|karuṇā|sad|longing|compassion/i,
    rasa: 'Karuna',
    patch: { waveA: 'sine', waveB: 'triangle', cutoff: 1400, attack: 0.25, decay: 0.8, sustain: 0.6, release: 2.2, chorus: 0.25, reverb: 0.6, detune: -6, mix: 0.3 },
  },
  {
    test: /hasya|hāsya|joy|playful|laugh/i,
    rasa: 'Hasya',
    patch: { waveA: 'square', waveB: 'triangle', cutoff: 4200, attack: 0.01, decay: 0.18, sustain: 0.5, release: 0.3, chorus: 0.5, reverb: 0.2, detune: 4, mix: 0.45 },
  },
  {
    test: /adbhuta|wonder|mystic|cosmic/i,
    rasa: 'Adbhuta',
    patch: { waveA: 'sine', waveB: 'sawtooth', cutoff: 2600, attack: 0.1, decay: 0.9, sustain: 0.55, release: 1.5, chorus: 0.35, reverb: 0.5, detune: 12, mix: 0.4 },
  },
  {
    test: /raudra|rauḍra|anger|fierce/i,
    rasa: 'Raudra',
    patch: { waveA: 'sawtooth', waveB: 'square', cutoff: 3800, attack: 0.004, decay: 0.2, sustain: 0.5, release: 0.5, chorus: 0.12, reverb: 0.25, detune: -18, mix: 0.6 },
  },
];

export const DEFAULT_COPILOT_PATCH: CoPilotPatch = {
  waveA: 'triangle',
  waveB: 'sine',
  cutoff: 2800,
  attack: 0.03,
  decay: 0.35,
  sustain: 0.62,
  release: 1.1,
  chorus: 0.24,
  reverb: 0.32,
  detune: 4,
  mix: 0.4,
};

function rasaForPrompt(prompt: string): { rasa: string; patch: CoPilotPatch } {
  const rule = RASA_RULES.find((candidate) => candidate.test.test(prompt));
  return rule ? { rasa: rule.rasa, patch: { ...rule.patch } } : { rasa: 'Neutral', patch: { ...DEFAULT_COPILOT_PATCH } };
}

function jitterPatch(patch: CoPilotPatch, rng: () => number): CoPilotPatch {
  const vary = (value: number, factor: number, min: number, max: number) =>
    Math.max(min, Math.min(max, value * (1 - factor / 2 + rng() * factor)));
  return {
    ...patch,
    cutoff: Math.round(vary(patch.cutoff, 0.25, 80, 12000) / 10) * 10,
    attack: Number(vary(patch.attack, 0.4, 0.001, 1.5).toFixed(3)),
    decay: Number(vary(patch.decay, 0.4, 0.01, 1.5).toFixed(3)),
    release: Number(vary(patch.release, 0.4, 0.02, 2.5).toFixed(3)),
    chorus: Number(vary(patch.chorus, 0.3, 0, 1).toFixed(2)),
    reverb: Number(vary(patch.reverb, 0.3, 0, 1).toFixed(2)),
  };
}

function emptyMetrics(compatibility: number): CoPilotMetrics {
  return {
    tenneyDistance: 0,
    roughnessBefore: 0,
    roughnessAfter: 0,
    roughnessDelta: 0,
    sharedPivots: [],
    compatibility,
  };
}

function melakartaFor(scale: number[]): RagaGraph | undefined {
  return MELAKARTA_RAGAS.find((raga) => samePcSet(raga.scale, scale));
}

/** Deterministic, fully playable co-pilot suggestions. */
export function generateCoPilotSuggestions({
  prompt = '',
  context,
}: {
  prompt?: string;
  context: CoPilotContext;
}): CoPilotSuggestion[] {
  const raga = ragaForScaleId(context.scaleId);
  const scale = getScale(context.scaleId);
  const chord = [...new Set(context.chordPcs.map((pc) => mod(pc)))].sort((a, b) => a - b);
  const rootMidi = context.rootMidi;
  const rng = mulberry32(
    hashString(`${prompt}|${context.scaleId}|${rootMidi}|${chord.join(',')}|${context.seed ?? 0}`),
  );
  const compatibility = ragaChordCompatibility(raga, chord).score;
  const roughnessBefore = roughness(chord.length > 0 ? chord : scale.intervals, rootMidi);
  const promptLower = prompt.toLowerCase();
  const signature = hashString(`${prompt}|${context.scaleId}|${chord.join(',')}`).toString(16);
  const suggestions = new Map<CoPilotKind, CoPilotSuggestion>();

  // 1. Graha bhedam: move Sa to a shared pivot and name the resulting melakarta.
  const pivots = chord.filter((pc) => raga.scale.includes(pc));
  const pivot = pivots.length > 0 ? pivots[Math.floor(rng() * pivots.length)] : raga.vadi;
  const shifted = raga.scale.map((pc) => mod(pc - pivot));
  const shiftedRaga = melakartaFor(shifted);
  const pivotRatio = Math.pow(2, (pivot - (chord[0] ?? 0)) / 12);
  const afterGraha = roughness(shifted.slice(0, 4), rootMidi);
  suggestions.set('graha-bhedam', {
    id: `copilot-graha-${signature}`,
    kind: 'graha-bhedam',
    title: `Graha bhedam → ${shiftedRaga?.name ?? `Sa on pc ${pivot}`}`,
    detail: `Treat pitch class ${pivot} as the new Sa. ${shiftedRaga ? `${shiftedRaga.name} emerges from the same swara set` : 'The shifted collection keeps every interval class'}, so the modulation is a pure pivot, not a key change.`,
    notes: scalePhrase(shiftedRaga?.scale ?? shifted, rootMidi),
    scaleId: context.scaleId,
    metrics: {
      tenneyDistance: harmonicDistanceOfRatio(pivotRatio),
      roughnessBefore,
      roughnessAfter: afterGraha,
      roughnessDelta: afterGraha - roughnessBefore,
      sharedPivots: [pivot],
      compatibility: ragaChordCompatibility(shiftedRaga ?? raga, chord).score,
    },
  });

  // 2. Reharmonisation: tritone substitution or a secondary dominant.
  const useTritone = rng() > 0.45;
  const reharmPcs = useTritone
    ? tritoneSubstitute(chord)
    : romanToPitchClasses('V7', chord[0] ?? mod(rootMidi));
  const afterReharm = roughness(reharmPcs, rootMidi);
  suggestions.set('reharmonize', {
    id: `copilot-reharm-${signature}`,
    kind: 'reharmonize',
    title: useTritone ? 'Tritone substitution' : 'Secondary dominant',
    detail: useTritone
      ? `Swap the dominant for its tritone partner: the guide tones stay, the bass moves by six semitones, and roughness changes by ${(afterReharm - roughnessBefore).toFixed(3)}.`
      : `Approach the chord through its own V7. The shared pivot keeps the resolution inside the raga collection.`,
    notes: chordPhrase(reharmPcs, rootMidi),
    chordPcs: reharmPcs,
    metrics: {
      tenneyDistance: harmonicDistanceOfRatio(
        Math.pow(2, ((reharmPcs[0] ?? 0) - (chord[0] ?? 0)) / 12),
      ),
      roughnessBefore,
      roughnessAfter: afterReharm,
      roughnessDelta: afterReharm - roughnessBefore,
      sharedPivots: reharmPcs.filter((pc) => chord.includes(pc)),
      compatibility: ragaChordCompatibility(raga, reharmPcs).score,
    },
  });

  // 3. Tala variation.
  const namedTala = TALAS.find(
    (item) => promptLower.includes(item.id) || promptLower.includes(item.name.toLowerCase()),
  );
  const tala = namedTala ?? TALAS[Math.floor(rng() * TALAS.length)];
  const pulses = Math.max(1, Math.min(tala.matras, 3 + Math.floor(rng() * (tala.matras - 2))));
  const variation = talaWithEuclidean(tala, pulses, Math.floor(rng() * tala.matras));
  const talaNotes: CoPilotNote[] = variation.combined.flatMap((accent, step) =>
    accent > 0
      ? [
          {
            step,
            midi: clampMidi(rootMidi + scale.intervals[step % scale.intervals.length] + (step % 2 === 0 ? 12 : 0)),
            length: 1,
            velocity: Math.round(50 + accent * 70),
          },
        ]
      : [],
  );
  suggestions.set('tala-variation', {
    id: `copilot-tala-${signature}`,
    kind: 'tala-variation',
    title: `${tala.name} × E(${pulses}, ${tala.matras})`,
    detail: `Euclidean gate ${variation.euclid.join('')} laid over the ${tala.name} accent vector (sam ${tala.sam + 1}, khali ${tala.khali.map((m) => m + 1).join(', ') || 'none'}).`,
    notes: talaNotes,
    tala: {
      id: tala.id,
      name: tala.name,
      matras: tala.matras,
      pattern: variation.combined,
    },
    metrics: emptyMetrics(compatibility),
  });

  // 4. Rasa patch.
  const { rasa, patch } = rasaForPrompt(prompt);
  const patchNotes = scalePhrase(scale.intervals, rootMidi);
  suggestions.set('patch', {
    id: `copilot-patch-${signature}`,
    kind: 'patch',
    title: `${rasa} synth patch`,
    detail: `Rasa ${rasa} maps to ${patch.waveA}/${patch.waveB}, a ${patch.cutoff < 1500 ? 'warm' : patch.cutoff < 4000 ? 'clear' : 'bright'} tone, a ${patch.attack < 0.05 ? 'quick' : 'soft'} attack and ${patch.reverb.toFixed(2)} room.`,
    rasa,
    notes: patchNotes,
    patch: jitterPatch(patch, rng),
    metrics: emptyMetrics(compatibility),
  });

  // 5. Drone bed.
  const hasMa = raga.scale.includes(5);
  const droneMode: 'sa-pa' | 'sa-ma' = hasMa ? (rng() > 0.5 ? 'sa-ma' : 'sa-pa') : 'sa-pa';
  suggestions.set('drone', {
    id: `copilot-drone-${signature}`,
    kind: 'drone',
    title: `Tanpura ${droneMode === 'sa-ma' ? 'Sa–Ma' : 'Sa–Pa'} bed`,
    detail: `Continuous just-intonation drone at ${droneMode === 'sa-ma' ? '4/3' : '3/2'} with the tonic doubled, sitting gently under the mix.`,
    notes: [0, droneMode === 'sa-ma' ? 5 : 7, 12].map((pc, index) => ({
      step: index * 4,
      midi: clampMidi(rootMidi + pc),
      length: 4,
      velocity: 60,
    })),
    drone: { mode: droneMode, levelDb: -34 + Math.round(rng() * 8) },
    metrics: emptyMetrics(compatibility),
  });

  const priority: CoPilotKind[] = [];
  if (/graha|modul|pivot|bhedam/.test(promptLower)) priority.push('graha-bhedam');
  if (/reharm|chord|dominant|tritone|substitut/.test(promptLower)) priority.push('reharmonize');
  if (/tala|rhythm|teental|jhaptal|rupak|dadra|jhoomra|poly/.test(promptLower)) priority.push('tala-variation');
  if (/patch|timbre|sound|rasa|shanta|veera|bhayanaka|karuna|hasya|raudra/.test(promptLower)) priority.push('patch');
  if (/drone|tanpura|sa.?pa|sa.?ma/.test(promptLower)) priority.push('drone');
  const audiencePriority: Record<string, CoPilotKind[]> = {
    songwriter: ['reharmonize', 'graha-bhedam'],
    indian_classical: ['tala-variation', 'drone'],
    producer: ['patch', 'reharmonize'],
    student: ['tala-variation', 'patch'],
  };
  const order = [
    ...new Set([...priority, ...(audiencePriority[context.audience ?? ''] ?? []), ...KINDS]),
  ];
  return order.map((kind) => suggestions.get(kind)).filter((item): item is CoPilotSuggestion => Boolean(item));
}

function parseNote(raw: unknown): CoPilotNote | null {
  if (!isRecord(raw)) return null;
  return {
    step: Math.round(clampNumber(raw.step, 0, 63, 0)),
    midi: clampMidi(clampNumber(raw.midi, 0, 127, 60)),
    length: Math.round(clampNumber(raw.length, 1, 16, 1)),
    velocity: Math.round(clampNumber(raw.velocity, 1, 127, 80)),
  };
}

function parsePatch(raw: unknown): CoPilotPatch | undefined {
  if (!isRecord(raw)) return undefined;
  const wave = (value: unknown, fallback: CoPilotWave): CoPilotWave =>
    typeof value === 'string' && (WAVES as string[]).includes(value) ? (value as CoPilotWave) : fallback;
  return {
    waveA: wave(raw.waveA, 'triangle'),
    waveB: wave(raw.waveB, 'sine'),
    cutoff: clampNumber(raw.cutoff, 80, 12000, 2800),
    attack: clampNumber(raw.attack, 0.001, 1.5, 0.03),
    decay: clampNumber(raw.decay, 0.01, 1.5, 0.35),
    sustain: clampNumber(raw.sustain, 0.02, 1, 0.62),
    release: clampNumber(raw.release, 0.02, 2.5, 1.1),
    chorus: clampNumber(raw.chorus, 0, 1, 0.24),
    reverb: clampNumber(raw.reverb, 0, 1, 0.32),
    detune: clampNumber(raw.detune, -24, 24, 4),
    mix: clampNumber(raw.mix, 0, 1, 0.4),
  };
}

function parseTala(raw: unknown): CoPilotTala | undefined {
  if (!isRecord(raw)) return undefined;
  const matras = Math.round(clampNumber(raw.matras, 1, 64, 16));
  const pattern = Array.isArray(raw.pattern)
    ? raw.pattern.slice(0, matras).map((value) => clampNumber(value, 0, 1, 0))
    : [];
  while (pattern.length < matras) pattern.push(0);
  return {
    id: typeof raw.id === 'string' ? raw.id : 'custom',
    name: typeof raw.name === 'string' ? raw.name : 'Custom tala',
    matras,
    pattern,
  };
}

const KIND_ALIASES: Array<[RegExp, CoPilotKind]> = [
  [/graha|bhedam?/, 'graha-bhedam'],
  [/reharm|harmon/, 'reharmonize'],
  [/tala|rhythm|groove/, 'tala-variation'],
  [/patch|timbre|synth|sound/, 'patch'],
  [/drone|tanpura|shruti/, 'drone'],
];

/** Accept canonical kinds, provider spellings, or infer from the payload. */
function normalizeKind(value: unknown, item: Record<string, unknown>): CoPilotKind | null {
  if (typeof value === 'string') {
    const text = value.toLowerCase().trim();
    if ((KINDS as string[]).includes(text)) return text as CoPilotKind;
    for (const [pattern, kind] of KIND_ALIASES) {
      if (pattern.test(text)) return kind;
    }
  }
  if (isRecord(item.tala)) return 'tala-variation';
  if (isRecord(item.patch)) return 'patch';
  if (isRecord(item.drone)) return 'drone';
  if (Array.isArray(item.chordPcs)) return 'reharmonize';
  if (Array.isArray(item.notes ?? item.melody ?? item.pattern)) return 'graha-bhedam';
  return null;
}

/**
 * Coerce provider note shapes into the local note contract: objects with
 * aliases (pitch/start/dur/vel), [step, midi, length, velocity] tuples, bare
 * MIDI numbers, step-keyed maps, or a chord-only suggestion.
 */
function normalizeNotes(raw: unknown, item: Record<string, unknown>): CoPilotNote[] {
  const notes: CoPilotNote[] = [];
  const push = (note: CoPilotNote | null) => {
    if (note) notes.push(note);
  };
  const fromRecord = (entry: Record<string, unknown>, index: number) =>
    push(
      parseNote({
        step: entry.step ?? entry.start ?? entry.position ?? entry.tick ?? index,
        midi: entry.midi ?? entry.pitch ?? entry.note ?? entry.midiNote,
        length: entry.length ?? entry.duration ?? entry.dur ?? 1,
        velocity: entry.velocity ?? entry.vel ?? entry.volume ?? 80,
      }),
    );
  if (Array.isArray(raw)) {
    raw.forEach((entry, index) => {
      if (Array.isArray(entry)) {
        push(parseNote({ step: entry[0], midi: entry[1], length: entry[2], velocity: entry[3] }));
      } else if (typeof entry === 'number') {
        push(parseNote({ step: index, midi: entry, length: 1, velocity: 80 }));
      } else if (isRecord(entry)) {
        fromRecord(entry, index);
      }
    });
  } else if (isRecord(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      const step = Number(key);
      if (isRecord(value)) fromRecord({ ...value, step: value.step ?? (Number.isFinite(step) ? step : 0) }, 0);
      else if (typeof value === 'number') push(parseNote({ step: Number.isFinite(step) ? step : 0, midi: value }));
    }
  }
  if (notes.length === 0 && Array.isArray(item.chordPcs)) {
    item.chordPcs.forEach((pc, index) => {
      if (typeof pc !== 'number' || !Number.isFinite(pc)) return;
      push(parseNote({ step: index * 2, midi: 60 + (((Math.round(pc) % 12) + 12) % 12), length: 2, velocity: 70 }));
    });
  }
  if (notes.length === 0 && typeof item.midi === 'number') {
    push(parseNote({ step: 0, midi: item.midi }));
  }
  return notes.slice(0, 32);
}

function normalizeSuggestionItem(raw: unknown): Record<string, unknown> | null {
  if (!isRecord(raw)) return null;
  const kind = normalizeKind(raw.kind ?? raw.type ?? raw.suggestionType, raw);
  if (!kind) return null;
  return {
    ...raw,
    kind,
    notes: normalizeNotes(raw.notes ?? raw.melody ?? raw.pattern, raw),
  };
}

/** Strictly validate a remote payload into the local suggestion schema. */
export function parseCoPilotResponse(raw: unknown, context: CoPilotContext): CoPilotSuggestion[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.suggestions)
      ? raw.suggestions
      : isRecord(raw) && isRecord(raw.suggestions)
        ? Object.values(raw.suggestions)
        : isRecord(raw) && raw.suggestion !== undefined
          ? [raw.suggestion]
          : isRecord(raw) && (raw.kind !== undefined || raw.notes !== undefined || raw.chordPcs !== undefined)
            ? [raw]
            : [];
  const seen = new Set<string>();
  const parsed: CoPilotSuggestion[] = [];
  for (const rawItem of list) {
    const item = normalizeSuggestionItem(rawItem);
    if (!item) continue;
    const kind = item.kind as CoPilotKind;
    const notes = Array.isArray(item.notes) ? (item.notes as CoPilotNote[]) : [];
    if (notes.length === 0) continue;
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : `${kind} suggestion`;
    let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `remote-${kind}`;
    while (seen.has(id)) id = `${id}-x`;
    seen.add(id);
    const metricsRaw = isRecord(item.metrics) ? item.metrics : {};
    const metrics: CoPilotMetrics = {
      tenneyDistance: clampNumber(metricsRaw.tenneyDistance, 0, 64, 0),
      roughnessBefore: clampNumber(metricsRaw.roughnessBefore, 0, 64, 0),
      roughnessAfter: clampNumber(metricsRaw.roughnessAfter, 0, 64, 0),
      roughnessDelta: clampNumber(metricsRaw.roughnessDelta, -64, 64, 0),
      sharedPivots: Array.isArray(metricsRaw.sharedPivots)
        ? metricsRaw.sharedPivots
            .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
            .map((value) => mod(value))
        : [],
      compatibility: clampNumber(metricsRaw.compatibility, 0, 1, ragaChordCompatibility(ragaForScaleId(context.scaleId), context.chordPcs).score),
    };
    const droneRaw = isRecord(item.drone) ? item.drone : null;
    const drone = droneRaw
      ? {
          mode: droneRaw.mode === 'sa-ma' ? ('sa-ma' as const) : ('sa-pa' as const),
          levelDb: clampNumber(droneRaw.levelDb, -60, 0, -32),
        }
      : undefined;
    parsed.push({
      id,
      kind,
      title,
      detail: typeof item.detail === 'string' ? item.detail : '',
      rasa: typeof item.rasa === 'string' ? item.rasa : undefined,
      notes,
      chordPcs: Array.isArray(item.chordPcs)
        ? item.chordPcs
            .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
            .map((value) => mod(value))
        : undefined,
      tala: parseTala(item.tala),
      patch: parsePatch(item.patch),
      drone,
      scaleId: typeof item.scaleId === 'string' ? item.scaleId : undefined,
      metrics,
    });
    if (parsed.length >= 8) break;
  }
  return parsed;
}

/** Client patience, overridable at build time for slower provider networks. */
export function clientTimeoutMs(): number {
  const configured =
    typeof import.meta !== 'undefined' ? Number(import.meta.env?.VITE_AI_TIMEOUT_MS) : Number.NaN;
  return Number.isFinite(configured) && configured >= 1000 ? configured : 4500;
}

/**
 * Ask a configured server endpoint for suggestions and validate the answer.
 * Any network, timeout, schema or empty-result failure returns the local engine.
 */
export async function requestCoPilotSuggestions({
  prompt = '',
  context,
  fetchImpl,
  endpoint,
  provider,
  headers,
  byok,
  timeoutMs = clientTimeoutMs(),
  signal,
}: CoPilotRequest): Promise<CoPilotResponse> {
  const fallback = (): CoPilotResponse => ({
    suggestions: generateCoPilotSuggestions({ prompt, context }),
    source: 'fallback',
  });
  const doFetch = fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return { ...fallback(), error: 'fetch unavailable' };

  const controller = !signal && typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
  const url =
    endpoint ??
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_AI_ENDPOINT
      ? String(import.meta.env.VITE_AI_ENDPOINT)
      : '/api/copilot');
  try {
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
      body: JSON.stringify({
        prompt,
        context,
        provider: provider ?? 'default',
        schema: 'sonawave.copilot.v1',
        responseFormat: 'json',
        ...(byok && byok.key ? { byok: { provider: byok.provider, key: byok.key } } : {}),
      }),
      signal: signal ?? controller?.signal,
    });
    if (!response.ok) throw new Error(`Co-pilot endpoint responded ${response.status}`);
    const json: unknown = await response.json();
    const suggestions = parseCoPilotResponse(json, context);
    if (suggestions.length === 0) throw new Error('Co-pilot returned no playable suggestions');
    const envelope = isRecord(json) ? json : {};
    const arrangementPatch = parseCopilotResponse(json).arrangementPatch ?? undefined;
    const providerId =
      typeof envelope.provider === 'string' &&
      (COPILOT_PROVIDERS as string[]).includes(envelope.provider)
        ? (envelope.provider as CoPilotProvider)
        : undefined;
    const model = typeof envelope.model === 'string' ? envelope.model : undefined;
    const latencyMs =
      typeof envelope.latencyMs === 'number' && Number.isFinite(envelope.latencyMs)
        ? Math.max(0, envelope.latencyMs)
        : undefined;
    if (providerId === 'local') {
      return {
        suggestions,
        source: 'fallback',
        provider: providerId,
        model,
        latencyMs,
        arrangementPatch,
        error: typeof envelope.error === 'string' ? envelope.error : 'Provider cascade fell back to local math',
      };
    }
    return { suggestions, source: 'remote', provider: providerId, model, latencyMs, arrangementPatch };
  } catch (error) {
    return {
      ...fallback(),
      error: error instanceof Error ? error.message : 'Co-pilot request failed',
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
