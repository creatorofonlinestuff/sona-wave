import {
  Chord,
  NOTE_NAMES,
  ProgressionStyle,
  ScaleDef,
  generateProgression,
  getScale,
  neoRiemannian,
  scaleMidi,
  suggestHarmonicUpgrades,
  upgradeChord,
} from './harmony';
import { clamp, hashString, mulberry32 } from './random';
import { MidiTrack } from './midi';

export interface TrackNote {
  step: number;
  midi: number;
  length: number;
  velocity: number;
  offset: number;
}

export interface DrumPattern {
  kick: number[];
  snare: number[];
  hat: number[];
  tabla: number[];
}

export interface Arrangement {
  title: string;
  vibe: string;
  bpm: number;
  swing: number;
  scaleId: string;
  rootMidi: number;
  steps: number;
  progression: Chord[];
  drums: DrumPattern;
  bass: TrackNote[];
  chords: TrackNote[];
  melody: TrackNote[];
  tags: string[];
}

export interface CriticSuggestion {
  title: string;
  detail: string;
  chord: Chord | null;
}

export interface ArrangementOptions {
  progression?: Chord[];
  scaleId?: string;
  rootMidi?: number;
  bpm?: number;
  swing?: number;
}

interface VibePreset {
  id: string;
  label: string;
  test: RegExp;
  title: string;
  bpm: number;
  swing: number;
  scaleId: string;
  style: ProgressionStyle;
  rootMidi: number;
  tags: string[];
  drums: DrumPattern;
}

function pattern(hits: Record<number, number>): number[] {
  const steps = new Array<number>(16).fill(0);
  for (const [step, velocity] of Object.entries(hits)) steps[Number(step)] = velocity;
  return steps;
}

const INDIPOP_DRUMS: DrumPattern = {
  kick: pattern({ 0: 0.95, 4: 0.8, 8: 0.9, 12: 0.8 }),
  snare: pattern({ 4: 0.65, 12: 0.72 }),
  hat: pattern({ 2: 0.32, 6: 0.42, 10: 0.32, 14: 0.46 }),
  tabla: pattern({ 6: 0.5, 14: 0.42 }),
};

const LOFI_DRUMS: DrumPattern = {
  kick: pattern({ 0: 0.9, 7: 0.6, 10: 0.52 }),
  snare: pattern({ 4: 0.5, 12: 0.58 }),
  hat: pattern({ 2: 0.2, 6: 0.26, 10: 0.2, 14: 0.28 }),
  tabla: pattern({ 3: 0.36, 11: 0.32 }),
};

const YAMAN_DRUMS: DrumPattern = {
  kick: pattern({ 0: 0.7, 8: 0.58 }),
  snare: pattern({}),
  hat: pattern({ 4: 0.18, 12: 0.2 }),
  tabla: pattern({ 0: 0.5, 3: 0.34, 6: 0.44, 8: 0.38, 11: 0.32, 14: 0.46 }),
};

const SYNTHWAVE_DRUMS: DrumPattern = {
  kick: pattern({ 0: 0.95, 4: 0.85, 8: 0.95, 12: 0.85 }),
  snare: pattern({ 4: 0.72, 12: 0.78 }),
  hat: pattern({ 2: 0.38, 6: 0.48, 10: 0.38, 14: 0.5 }),
  tabla: pattern({}),
};

const NEOSOUL_DRUMS: DrumPattern = {
  kick: pattern({ 0: 0.88, 3: 0.5, 6: 0.68, 10: 0.58, 14: 0.46 }),
  snare: pattern({ 4: 0.5, 12: 0.56 }),
  hat: pattern({ 2: 0.24, 5: 0.16, 7: 0.2, 10: 0.22, 13: 0.16, 15: 0.26 }),
  tabla: pattern({ 9: 0.24 }),
};

const RAGAFUSION_DRUMS: DrumPattern = {
  kick: pattern({ 0: 0.82, 8: 0.7 }),
  snare: pattern({ 4: 0.4, 12: 0.46 }),
  hat: pattern({ 2: 0.24, 6: 0.3, 10: 0.24, 14: 0.3 }),
  tabla: pattern({ 3: 0.5, 7: 0.34, 11: 0.5, 15: 0.4 }),
};

const PRESETS: VibePreset[] = [
  {
    id: 'indipop',
    label: '’90s Indipop',
    test: /indipop|biddu|alisha|synth.?pop|90s|bollywood|breezy/i,
    title: 'Breezy Indipop Hook',
    bpm: 112,
    swing: 0.08,
    scaleId: 'dorian',
    style: 'indipop',
    rootMidi: 66,
    tags: ['synth-pop', 'retro', 'hooky'],
    drums: INDIPOP_DRUMS,
  },
  {
    id: 'lofi',
    label: 'Himalayan Lo-Fi',
    test: /lofi|lo-fi|rain|night|chill|himalayan|melancholic|study/i,
    title: 'Himalayan Rain Lo-Fi',
    bpm: 78,
    swing: 0.18,
    scaleId: 'kafi',
    style: 'lofi',
    rootMidi: 57,
    tags: ['lo-fi', 'nocturnal', 'warm'],
    drums: LOFI_DRUMS,
  },
  {
    id: 'ragafusion',
    label: 'Raga Fusion',
    test: /raga fusion|fusion|charukeshi|east.?west/i,
    title: 'Raga Fusion Drive',
    bpm: 92,
    swing: 0.06,
    scaleId: 'charukeshi',
    style: 'ambient',
    rootMidi: 62,
    tags: ['raga', 'fusion', 'tabla'],
    drums: RAGAFUSION_DRUMS,
  },
  {
    id: 'neosoul',
    label: 'Neo-Soul',
    test: /neo.?soul|jazz|soul|rhodes|sultry/i,
    title: 'Velvet Neo-Soul',
    bpm: 84,
    swing: 0.16,
    scaleId: 'dorian',
    style: 'lofi',
    rootMidi: 58,
    tags: ['neo-soul', 'lush', 'laid-back'],
    drums: NEOSOUL_DRUMS,
  },
  {
    id: 'yaman',
    label: 'Yaman Ambient',
    test: /yaman|raga|raag|ambient|meditat|pad|dawn|classical|indian/i,
    title: 'Yaman Dawn Pad',
    bpm: 66,
    swing: 0.04,
    scaleId: 'yaman',
    style: 'yaman',
    rootMidi: 62,
    tags: ['raga', 'ambient', 'spacious'],
    drums: YAMAN_DRUMS,
  },
  {
    id: 'synthwave',
    label: 'Analog Synthwave',
    test: /synthwave|analog|retro|80s|neon|drive|cinematic/i,
    title: 'Analog Synthwave Drive',
    bpm: 104,
    swing: 0.02,
    scaleId: 'harmonic-minor',
    style: 'synthwave',
    rootMidi: 60,
    tags: ['synthwave', 'analog', 'anthemic'],
    drums: SYNTHWAVE_DRUMS,
  },
];

const DEFAULT_PRESET: VibePreset = {
  id: 'default',
  label: 'Studio Sketch',
  test: /.*/,
  title: 'Midnight Studio Sketch',
  bpm: 96,
  swing: 0.1,
  scaleId: 'major',
  style: 'indipop',
  rootMidi: 60,
  tags: ['sketch', 'balanced', 'open'],
  drums: INDIPOP_DRUMS,
};

export const VIBE_PRESETS = PRESETS.map(({ id, label, title }) => ({
  id,
  label,
  title,
  vibe:
    id === 'indipop'
      ? '1995 Biddu / Alisha Chinai breezy synth-pop hook'
      : id === 'lofi'
        ? 'melancholic late-night Himalayan rain lo-fi'
        : id === 'yaman'
          ? 'Raag Yaman dawn ambient pad'
          : 'analog synthwave neon drive',
}));

function findPreset(vibe: string): VibePreset {
  return PRESETS.find((preset) => preset.test.test(vibe)) ?? DEFAULT_PRESET;
}

const SCALE_KEYWORDS: Array<[RegExp, string]> = [
  [/harmonic minor/i, 'harmonic-minor'],
  [/mixolydian/i, 'mixolydian'],
  [/dorian/i, 'dorian'],
  [/lydian/i, 'lydian'],
  [/bhairav/i, 'bhairav'],
  [/bhairavi/i, 'bhairavi'],
  [/charukeshi/i, 'charukeshi'],
  [/kirwani/i, 'kirwani'],
  [/kafi/i, 'kafi'],
  [/yaman/i, 'yaman'],
  [/major/i, 'major'],
];

function detectScaleId(vibe: string): string | null {
  for (const [test, id] of SCALE_KEYWORDS) if (test.test(vibe)) return id;
  return null;
}

function detectRootMidi(vibe: string): number | null {
  const named = vibe.match(
    /\b([A-G])([#b]?)\s+(dorian|major|minor|lydian|mixolydian|harmonic minor|yaman|bhairav|kafi|bhairavi|charukeshi|kirwani)\b/i,
  );
  const inKey = vibe.match(/\bin\s+([A-G])([#b]?)\b/i);
  const match = named ?? inKey;
  if (!match) return null;
  const raw = `${match[1].toUpperCase()}${match[2] ?? ''}`.replace('b', '');
  let pc = NOTE_NAMES.indexOf(raw as (typeof NOTE_NAMES)[number]);
  if (pc < 0 && match[2] === 'b') {
    const natural = NOTE_NAMES.indexOf(match[1].toUpperCase() as (typeof NOTE_NAMES)[number]);
    pc = (natural + 11) % 12;
  }
  if (pc < 0) return null;
  return 60 + pc;
}

function jitter(base: number, rng: () => number, amount: number): number {
  return clamp(Math.round(base + (rng() * 2 - 1) * amount), 1, 127);
}

function humanize(rng: () => number, amount: number): number {
  return (rng() * 2 - 1) * amount;
}

function buildMelody(
  scale: ScaleDef,
  rootMidi: number,
  progression: Chord[],
  rng: () => number,
): TrackNote[] {
  const notes: TrackNote[] = [];
  let degree = 4 + Math.floor(rng() * 3);
  let step = 0;
  while (step < 16) {
    const rest = rng() < 0.28;
    if (!rest) {
      const chord = progression[Math.min(progression.length - 1, Math.floor(step / 4))];
      const useScale = rng() < 0.55;
      const midi = useScale
        ? scaleMidi(scale, degree + 7, rootMidi)
        : chord.notes[Math.floor(rng() * chord.notes.length)] + 12;
      const length = Math.min(step < 15 && rng() < 0.32 ? 2 : 1, 16 - step);
      notes.push({
        step,
        midi,
        length,
        velocity: jitter(72 + Math.floor(rng() * 22), rng, 6),
        offset: humanize(rng, 0.05),
      });
    }
    degree += Math.floor(rng() * 5) - 2;
    step += 1 + Math.floor(rng() * 2);
  }
  return notes;
}

export function generateArrangement(vibe: string, seed = 1, options: ArrangementOptions = {}): Arrangement {
  const preset = findPreset(vibe);
  const scaleId = options.scaleId ?? detectScaleId(vibe) ?? preset.scaleId;
  const scale = getScale(scaleId);
  const rootMidi = options.rootMidi ?? detectRootMidi(vibe) ?? preset.rootMidi;
  const rng = mulberry32(hashString(`${vibe}|${seed}|${preset.id}|${scaleId}`));
  const progression =
    options.progression ??
    generateProgression({
      scale,
      rootMidi,
      length: 4,
      seed,
      style: preset.style,
      seventh: true,
    });

  const chords: TrackNote[] = [];
  progression.forEach((chord, index) => {
    for (const midi of chord.notes) {
      chords.push({
        step: index * 4,
        midi,
        length: 4,
        velocity: jitter(72, rng, 8),
        offset: humanize(rng, 0.03),
      });
    }
  });

  const bassSteps = [0, 2, 3, 6, 8, 10, 11, 14];
  const bass: TrackNote[] = bassSteps.map((step, index) => {
    const chord = progression[Math.min(progression.length - 1, Math.floor(step / 4))];
    const useFifth = index % 4 === 3;
    const tone = useFifth ? chord.notes[2] ?? chord.notes[0] : chord.notes[0];
    return {
      step,
      midi: tone - 24,
      length: index % 4 === 0 ? 2 : 1,
      velocity: jitter(index % 4 === 0 ? 98 : 74, rng, 7),
      offset: humanize(rng, 0.03),
    };
  });

  const melody = buildMelody(scale, rootMidi, progression, rng);

  return {
    title: preset.title,
    vibe,
    bpm: options.bpm ?? preset.bpm,
    swing: options.swing ?? preset.swing,
    scaleId,
    rootMidi,
    steps: 16,
    progression,
    drums: {
      kick: [...preset.drums.kick],
      snare: [...preset.drums.snare],
      hat: [...preset.drums.hat],
      tabla: [...preset.drums.tabla],
    },
    bass,
    chords,
    melody,
    tags: [...preset.tags, scale.name],
  };
}

export function critiqueArrangement(arrangement: Arrangement): CriticSuggestion[] {
  return suggestHarmonicUpgrades(
    arrangement.progression,
    getScale(arrangement.scaleId),
    arrangement.rootMidi,
  ).map((suggestion) => ({
    title: suggestion.title,
    detail: suggestion.detail,
    chord: suggestion.chord,
  }));
}

export function arrangementToMidiTracks(
  arrangement: Arrangement,
  ppq = 480,
  centsFor?: (midi: number) => number,
): MidiTrack[] {
  const stepTicks = ppq / 4;
  const toMidiNote = (note: TrackNote) => ({
    midi: note.midi,
    startTick: Math.max(0, Math.round(note.step * stepTicks + note.offset * stepTicks)),
    durationTicks: Math.max(1, Math.round(note.length * stepTicks)),
    velocity: note.velocity,
    cents: centsFor ? centsFor(note.midi) : 0,
  });

  const drumNotes = [] as ReturnType<typeof toMidiNote>[];
  const drumMap: Array<[keyof DrumPattern, number]> = [
    ['kick', 36],
    ['snare', 38],
    ['hat', 42],
    ['tabla', 41],
  ];
  for (const [name, midi] of drumMap) {
    arrangement.drums[name].forEach((velocity, step) => {
      if (velocity > 0) {
        drumNotes.push({
          midi,
          startTick: step * stepTicks,
          durationTicks: stepTicks / 2,
          velocity: Math.round(velocity * 127),
          cents: 0,
        });
      }
    });
  }

  return [
    { name: 'Chords', channel: 0, notes: arrangement.chords.map(toMidiNote) },
    { name: 'Bass', channel: 1, notes: arrangement.bass.map(toMidiNote) },
    { name: 'Melody', channel: 2, notes: arrangement.melody.map(toMidiNote) },
    { name: 'Drums', channel: 9, notes: drumNotes },
  ];
}

export function activeSteps(notes: TrackNote[]): Set<number> {
  return new Set(notes.map((note) => note.step));
}

export function reharmonizeArrangement(arrangement: Arrangement, seed = 1): Arrangement {
  const rng = mulberry32(hashString(`reharm:${arrangement.title}:${arrangement.rootMidi}:${seed}`));
  const scale = getScale(arrangement.scaleId);
  const progression = arrangement.progression.map((chord, index) => {
    if (index === 0) return chord;
    const previous = arrangement.progression[index - 1].notes;
    const candidates: Chord[] = [];
    for (const op of ['P', 'L', 'R'] as const) {
      const transformed = neoRiemannian(chord, op, scale, arrangement.rootMidi);
      if (transformed) candidates.push(transformed);
    }
    candidates.push(
      upgradeChord(chord, previous, rng() < 0.5 ? '7th' : '9th', scale, arrangement.rootMidi),
    );
    return candidates[Math.floor(rng() * candidates.length)] ?? chord;
  });

  return {
    ...arrangement,
    progression,
    chords: progression.flatMap((chord, index) =>
      chord.notes.map((midi) => ({
        step: index * 4,
        midi,
        length: 4,
        velocity: 72,
        offset: 0,
      })),
    ),
    title: `${arrangement.title} · Reharm`,
  };
}

export function addCounterMelody(arrangement: Arrangement, seed = 1): Arrangement {
  const rng = mulberry32(
    hashString(`counter:${arrangement.title}:${arrangement.melody.length}:${seed}`),
  );
  const mainAverage =
    arrangement.melody.reduce((sum, note) => sum + note.midi, 0) /
    Math.max(1, arrangement.melody.length);
  const counter: TrackNote[] = [];
  for (let step = 0; step < 16; step += 2) {
    const chord = arrangement.progression[Math.min(arrangement.progression.length - 1, Math.floor(step / 4))];
    const anchor = arrangement.melody.find((note) => note.step === step);
    const contrary = anchor && anchor.midi > mainAverage ? -1 : 1;
    const tone = chord.notes[Math.floor(rng() * chord.notes.length)] - 12 + contrary;
    counter.push({
      step,
      midi: tone,
      length: 2,
      velocity: 52 + Math.floor(rng() * 18),
      offset: (rng() - 0.5) * 0.03,
    });
  }
  return {
    ...arrangement,
    melody: [...arrangement.melody, ...counter].sort((a, b) => a.step - b.step),
    title: `${arrangement.title} · Counter`,
  };
}

export function humanizeArrangement(arrangement: Arrangement, amount = 0.6, seed = 1): Arrangement {
  const rng = mulberry32(
    hashString(`human:${arrangement.title}:${arrangement.melody.length}:${seed}`),
  );
  const gaussian = () => {
    const u = Math.max(1e-9, rng());
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  const humanizeTrack = (notes: TrackNote[]): TrackNote[] => {
    let drift = 0;
    return notes.map((note) => {
      drift = drift * 0.86 + gaussian() * 2.1;
      return {
        ...note,
        offset: clamp(note.offset + gaussian() * 0.024 * amount, -0.14, 0.14),
        velocity: clamp(Math.round(note.velocity + drift * amount * 2.4), 1, 127),
      };
    });
  };

  return {
    ...arrangement,
    chords: humanizeTrack(arrangement.chords),
    bass: humanizeTrack(arrangement.bass),
    melody: humanizeTrack(arrangement.melody),
    title: `${arrangement.title} · Human`,
  };
}
