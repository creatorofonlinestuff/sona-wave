import { clamp, hashString, mulberry32 } from './random';

export type TuningSystem = '12-TET' | 'just';
export type Tradition = 'western' | 'indian';

export interface ScaleDef {
  id: string;
  name: string;
  tradition: Tradition;
  mood: string;
  intervals: number[];
  degrees: string[];
}

export interface Chord {
  degree: number;
  name: string;
  roman: string;
  swara: string;
  rootMidi: number;
  notes: number[];
  inversion: number;
  tension: number;
}

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

export function romanAnalysis(degree: number, notes: number[], _scale: ScaleDef): string {
  const base = ROMAN_NUMERALS[((degree % 7) + 7) % 7];
  if (notes.length < 3) return base;
  const third = notes[1] - notes[0];
  const fifth = notes[2] - notes[0];
  const seventh = notes.length > 3 ? notes[3] - notes[0] : null;
  const minor = third === 3 && fifth === 7;
  const dim = third === 3 && fifth === 6;
  const aug = third === 4 && fifth === 8;

  let numeral = minor || dim ? base.toLowerCase() : base;
  if (dim) numeral += seventh === 10 ? 'ø' : '°';
  else if (aug) numeral += '+';

  if (seventh !== null) {
    if (seventh === 10) numeral += '7';
    else if (seventh === 11) numeral += 'maj7';
    else if (seventh === 9) numeral += dim ? '7' : '6';
    else if (seventh === 6) numeral += 'b5';
  }
  return numeral;
}

export type ProgressionStyle =
  | 'indipop'
  | 'lofi'
  | 'yaman'
  | 'synthwave'
  | 'bollywood'
  | 'ambient';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export const WESTERN_MODES: ScaleDef[] = [
  {
    id: 'major',
    name: 'Major (Ionian)',
    tradition: 'western',
    mood: 'Bright, open, resolved',
    intervals: [0, 2, 4, 5, 7, 9, 11],
    degrees: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'],
  },
  {
    id: 'dorian',
    name: 'Dorian',
    tradition: 'western',
    mood: 'Wistful, groovy, hopeful',
    intervals: [0, 2, 3, 5, 7, 9, 10],
    degrees: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'],
  },
  {
    id: 'mixolydian',
    name: 'Mixolydian',
    tradition: 'western',
    mood: 'Warm, bluesy, anthemic',
    intervals: [0, 2, 4, 5, 7, 9, 10],
    degrees: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'],
  },
  {
    id: 'harmonic-minor',
    name: 'Harmonic Minor',
    tradition: 'western',
    mood: 'Dramatic, classical, yearning',
    intervals: [0, 2, 3, 5, 7, 8, 11],
    degrees: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'],
  },
  {
    id: 'minor',
    name: 'Natural Minor (Aeolian)',
    tradition: 'western',
    mood: 'Melancholic, honest, grounded',
    intervals: [0, 2, 3, 5, 7, 8, 10],
    degrees: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'],
  },
  {
    id: 'melodic-minor',
    name: 'Melodic Minor',
    tradition: 'western',
    mood: 'Jazzy, ascending, bittersweet',
    intervals: [0, 2, 3, 5, 7, 9, 11],
    degrees: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'],
  },
  {
    id: 'lydian',
    name: 'Lydian',
    tradition: 'western',
    mood: 'Floating, cinematic, wonder',
    intervals: [0, 2, 4, 6, 7, 9, 11],
    degrees: ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'],
  },
];

export const RAGAS: ScaleDef[] = [
  {
    id: 'yaman',
    name: 'Raag Yaman',
    tradition: 'indian',
    mood: 'Serene, devotional, evening',
    intervals: [0, 2, 4, 6, 7, 9, 11],
    degrees: ['Sa', 'Re', 'Ga', 'Ma#', 'Pa', 'Dha', 'Ni'],
  },
  {
    id: 'bhairav',
    name: 'Raag Bhairav',
    tradition: 'indian',
    mood: 'Solemn, meditative, dawn',
    intervals: [0, 1, 4, 5, 7, 8, 11],
    degrees: ['Sa', 're', 'Ga', 'Ma', 'Pa', 'dha', 'Ni'],
  },
  {
    id: 'kafi',
    name: 'Raag Kafi',
    tradition: 'indian',
    mood: 'Earthy, playful, folk',
    intervals: [0, 2, 3, 5, 7, 9, 10],
    degrees: ['Sa', 'Re', 'ga', 'Ma', 'Pa', 'Dha', 'ni'],
  },
  {
    id: 'bhairavi',
    name: 'Raag Bhairavi',
    tradition: 'indian',
    mood: 'Tender, concluding, deep',
    intervals: [0, 1, 3, 5, 7, 8, 10],
    degrees: ['Sa', 're', 'ga', 'Ma', 'Pa', 'dha', 'ni'],
  },
  {
    id: 'charukeshi',
    name: 'Raag Charukeshi',
    tradition: 'indian',
    mood: 'Longing, bittersweet, rare',
    intervals: [0, 2, 4, 5, 7, 8, 10],
    degrees: ['Sa', 'Re', 'Ga', 'Ma', 'Pa', 'dha', 'ni'],
  },
  {
    id: 'kirwani',
    name: 'Raag Kirwani',
    tradition: 'indian',
    mood: 'Brooding, nocturnal, lyrical',
    intervals: [0, 2, 3, 5, 7, 8, 11],
    degrees: ['Sa', 'Re', 'ga', 'Ma', 'Pa', 'dha', 'Ni'],
  },
];

export const SCALES: ScaleDef[] = [...WESTERN_MODES, ...RAGAS];

export const JUST_RATIOS = [
  1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8,
];

export const JUST_RATIO_LABELS = [
  '1/1',
  '16/15',
  '9/8',
  '6/5',
  '5/4',
  '4/3',
  '45/32',
  '3/2',
  '8/5',
  '5/3',
  '9/5',
  '15/8',
];

export const SHRUTI_RATIOS = [
  1, 256 / 243, 16 / 15, 10 / 9, 9 / 8, 32 / 27, 6 / 5, 5 / 4, 81 / 64, 4 / 3, 27 / 20,
  45 / 32, 729 / 512, 3 / 2, 128 / 81, 8 / 5, 5 / 3, 27 / 16, 16 / 9, 9 / 5, 15 / 8, 2,
];

const STYLE_DEGREES: Record<ProgressionStyle, number[]> = {
  indipop: [0, 5, 3, 4],
  lofi: [1, 4, 0, 5],
  yaman: [0, 3, 4, 1],
  synthwave: [0, 5, 3, 4],
  bollywood: [0, 3, 4, 2],
  ambient: [0, 4, 3, 5],
};

export function getScale(id: string): ScaleDef {
  return SCALES.find((scale) => scale.id === id) ?? SCALES[0];
}

export function midiToFreq(midi: number, tuning: TuningSystem = '12-TET', rootMidi = 60): number {
  if (tuning === '12-TET') return 440 * Math.pow(2, (midi - 69) / 12);
  const rootFreq = 440 * Math.pow(2, (rootMidi - 69) / 12);
  const relative = midi - rootMidi;
  const octave = Math.floor(relative / 12);
  const pc = ((Math.round(relative) % 12) + 12) % 12;
  return rootFreq * JUST_RATIOS[pc] * Math.pow(2, octave);
}

export function noteName(midi: number): string {
  const rounded = Math.round(midi);
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}

export function scaleMidi(scale: ScaleDef, degreeIndex: number, rootMidi: number): number {
  const len = scale.intervals.length;
  const octave = Math.floor(degreeIndex / len);
  const index = ((degreeIndex % len) + len) % len;
  return rootMidi + scale.intervals[index] + 12 * octave;
}

function chordQuality(notes: number[]): { suffix: string; minor: boolean } {
  if (notes.length < 3) return { suffix: '', minor: false };
  const third = notes[1] - notes[0];
  const fifth = notes[2] - notes[0];
  const seventh = notes.length > 3 ? notes[3] - notes[0] : null;
  let suffix = '';
  let minor = false;
  if (third === 3 && fifth === 6) suffix = 'dim';
  else if (third === 4 && fifth === 8) suffix = 'aug';
  else if (third === 3) {
    suffix = 'm';
    minor = true;
  }
  if (seventh !== null) {
    if (seventh === 11) suffix += 'maj7';
    else if (seventh === 10) suffix += '7';
    else if (seventh === 9) suffix += '6';
    else if (seventh === 6) suffix += 'b5';
  }
  return { suffix, minor };
}

export function buildChord(
  scale: ScaleDef,
  degree: number,
  rootMidi = 60,
  size: 3 | 4 = 3,
): Chord {
  const notes: number[] = [];
  for (let i = 0; i < size; i++) notes.push(scaleMidi(scale, degree + i * 2, rootMidi));
  const { suffix } = chordQuality(notes);
  const root = notes[0];
  const swara = scale.degrees[((degree % scale.degrees.length) + scale.degrees.length) % scale.degrees.length];
  return {
    degree,
    name: `${NOTE_NAMES[((root % 12) + 12) % 12]}${suffix}`,
    roman: romanAnalysis(degree, notes, scale),
    swara,
    rootMidi: root,
    notes,
    inversion: 0,
    tension: 0,
  };
}

export function invertChord(chord: Chord, inversion: number): Chord {
  const notes = [...chord.notes].sort((a, b) => a - b);
  const count = ((inversion % notes.length) + notes.length) % notes.length;
  for (let i = 0; i < count; i++) {
    const lowest = notes.shift();
    if (lowest !== undefined) notes.push(lowest + 12);
  }
  return { ...chord, notes, inversion: count };
}

export function movementCost(from: number[], to: number[]): number {
  const a = [...from].sort((x, y) => x - y);
  const b = [...to].sort((x, y) => x - y);
  const size = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < size; i++) sum += Math.abs(a[i] - b[i]);
  return sum;
}

export function voiceLead(chords: Chord[]): Chord[] {
  if (chords.length === 0) return [];
  const result: Chord[] = [chords[0]];
  for (let i = 1; i < chords.length; i++) {
    let best = chords[i];
    let bestCost = Number.POSITIVE_INFINITY;
    for (let inversion = 0; inversion < chords[i].notes.length; inversion++) {
      const candidate = invertChord(chords[i], inversion);
      const cost = movementCost(result[i - 1].notes, candidate.notes);
      if (cost < bestCost - 1e-9) {
        bestCost = cost;
        best = candidate;
      }
    }
    result.push(best);
  }
  return result;
}

export interface ProgressionOptions {
  scale: ScaleDef;
  rootMidi?: number;
  length?: number;
  seed?: number;
  style?: ProgressionStyle;
  seventh?: boolean;
}

export function generateProgression({
  scale,
  rootMidi = 60,
  length = 4,
  seed = 1,
  style = 'indipop',
  seventh = true,
}: ProgressionOptions): Chord[] {
  const pattern = STYLE_DEGREES[style] ?? STYLE_DEGREES.indipop;
  const rng = mulberry32(hashString(`${scale.id}:${seed}:${style}:${rootMidi}`));
  const rotation = Math.floor(rng() * pattern.length);
  const degrees: number[] = [];
  for (let i = 0; i < length; i++) {
    const base = pattern[(i + rotation) % pattern.length];
    const lift = rng() < 0.16 ? 1 : 0;
    degrees.push(base + lift);
  }
  const chords = degrees.map((degree) => buildChord(scale, degree, rootMidi, seventh ? 4 : 3));
  const led = voiceLead(chords);
  const tensions = tensionCurve(led);
  return led.map((chord, i) => ({ ...chord, tension: tensions[i] ?? 0 }));
}

export function mediumTensionLabel(value: number): string {
  if (value < 0.2) return 'Resolved';
  if (value < 0.42) return 'Warm';
  if (value < 0.66) return 'Open';
  if (value < 0.86) return 'Tense';
  return 'Aching';
}

export function tensionCurve(
  chords: Chord[],
  tuning: TuningSystem = '12-TET',
  frequency?: (midi: number) => number,
): number[] {
  if (chords.length === 0) return [];
  const raw = chords.map((chord, i) => {
    const freqs = chord.notes.map((note) =>
      frequency ? frequency(note) : midiToFreq(note, tuning, chords[0].rootMidi),
    );
    const rough = chordRoughness(freqs);
    const motion = i === 0 ? 0 : movementCost(chords[i - 1].notes, chord.notes);
    const rootMotion = i === 0 ? 0 : Math.abs(chord.rootMidi - chords[i - 1].rootMidi) % 12;
    const tritone = rootMotion === 6 ? 0.8 : 0;
    return rough * 3.2 + motion * 0.014 + tritone;
  });
  const min = Math.min(...raw);
  const max = Math.max(...raw);
  if (max - min < 1e-9) return raw.map(() => 0.5);
  return raw.map((value) => clamp((value - min) / (max - min), 0, 1));
}

export function criticalBandwidth(freq: number): number {
  const f = Math.max(freq, 20) / 1000;
  return 25 + 75 * Math.pow(1 + 1.4 * f * f, 0.69);
}

export function plompLeveltDissonance(f1: number, f2: number): number {
  if (!Number.isFinite(f1) || !Number.isFinite(f2) || f1 <= 0 || f2 <= 0) return 0;
  const diff = Math.abs(f2 - f1);
  if (diff < 1e-9) return 0;
  const x = diff / criticalBandwidth(Math.min(f1, f2));
  return Math.exp(-3.5 * x) - Math.exp(-5.75 * x);
}

export function chordRoughness(freqs: number[], partials = 6): number {
  let total = 0;
  for (let a = 0; a < freqs.length; a++) {
    for (let b = a + 1; b < freqs.length; b++) {
      for (let pa = 1; pa <= partials; pa++) {
        for (let pb = 1; pb <= partials; pb++) {
          total += plompLeveltDissonance(freqs[a] * pa, freqs[b] * pb) / (pa * pb);
        }
      }
    }
  }
  return total;
}

export interface ShrutiReading {
  degree: string;
  semitones: number;
  ratio: string;
  cents: number;
}

export function shrutiTelemetry(scale: ScaleDef, tuning: TuningSystem): ShrutiReading[] {
  return scale.intervals.map((semitones, i) => {
    const just = JUST_RATIOS[semitones % 12];
    const ratio = tuning === 'just' ? JUST_RATIO_LABELS[semitones % 12] : `${Math.pow(2, semitones / 12).toFixed(4)}`;
    const cents =
      tuning === 'just' ? 1200 * Math.log2(just) : semitones * 100;
    return {
      degree: scale.degrees[i] ?? `deg ${i + 1}`,
      semitones,
      ratio,
      cents: Math.round(cents),
    };
  });
}

export function suggestHarmonicUpgrades(
  chords: Chord[],
  scale?: ScaleDef,
  tonicMidi?: number,
): { title: string; detail: string; chord: Chord | null }[] {
  if (chords.length < 2) return [];
  const suggestions: { title: string; detail: string; chord: Chord | null }[] = [];
  const last = chords[chords.length - 1];
  const cadence = chords[chords.length - 2];

  const dominant = buildChord(
    { ...WESTERN_MODES[0], intervals: [0, 2, 4, 5, 7, 9, 10] },
    4,
    cadence.rootMidi,
    4,
  );
  suggestions.push({
    title: 'Secondary dominant lift',
    detail: `Approach ${last.roman} through ${dominant.name} for a stronger pull into the cadence.`,
    chord: dominant,
  });

  const tritone = { ...dominant, name: `${NOTE_NAMES[(dominant.rootMidi + 6) % 12]}7`, rootMidi: dominant.rootMidi + 6, notes: dominant.notes.map((n) => n + 6) };
  suggestions.push({
    title: 'Tritone substitution',
    detail: `Swap ${dominant.name} for ${tritone.name} to keep the bass chromatic and the colour smoky.`,
    chord: tritone,
  });

  const parallel = buildChord(
    { ...WESTERN_MODES[0], intervals: [0, 2, 3, 5, 7, 8, 10] },
    0,
    last.rootMidi,
    4,
  );
  suggestions.push({
    title: 'Modal interchange',
    detail: `Borrow ${parallel.name} from the parallel minor for an instant cinematic shadow.`,
    chord: parallel,
  });

  const neoLabels: Record<NeoRiemannianOp, [string, string]> = {
    P: ['Parallel flip', 'same root, third bends a semitone'],
    L: ['Leading-tone glide', 'two common tones, one voice moves'],
    R: ['Relative shift', 'major and relative minor trade places'],
  };
  for (const op of ['P', 'L', 'R'] as const) {
    const transformed = neoRiemannian(last, op, scale, tonicMidi);
    if (!transformed) continue;
    suggestions.push({
      title: neoLabels[op][0],
      detail: `${last.name} → ${transformed.name}: ${neoLabels[op][1]}.`,
      chord: transformed,
    });
  }

  const ninth = upgradeChord(last, cadence.notes, '9th', scale, tonicMidi);
  suggestions.push({
    title: 'Lush 9th voicing',
    detail: `Extend ${last.name} to ${ninth.name} with the smallest possible voice movement.`,
    chord: ninth,
  });

  return suggestions;
}

export type NeoRiemannianOp = 'P' | 'L' | 'R';
export type ChordExtension = '7th' | '9th' | 'sus' | 'altered';

function pc12(value: number): number {
  return ((Math.round(value) % 12) + 12) % 12;
}

export function chordPitchClasses(chord: Chord): number[] {
  return [...new Set(chord.notes.map(pc12))].sort((a, b) => a - b);
}

export function nearestMidiForPc(pc: number, target: number): number {
  const base = Math.round((target - pc) / 12) * 12 + pc;
  return [base - 12, base, base + 12].reduce(
    (best, value) => (Math.abs(value - target) < Math.abs(best - target) ? value : best),
    base,
  );
}

function triadRoot(pcs: number[]): number {
  for (const pc of pcs) {
    const hasThird = pcs.includes((pc + 3) % 12) || pcs.includes((pc + 4) % 12);
    if (hasThird && pcs.includes((pc + 7) % 12)) return pc;
  }
  return pcs[0] ?? 0;
}

function qualitySuffix(rootPc: number, pcs: number[]): string {
  const offsets = pcs.map((pc) => (pc - rootPc + 12) % 12);
  const third = offsets.find((offset) => offset === 3 || offset === 4);
  const hasFifth = offsets.includes(7);
  const flatFifth = offsets.includes(6);
  const sharpFifth = offsets.includes(8);
  if (third === 3 && flatFifth) return 'dim';
  if (third === 4 && sharpFifth) return 'aug';
  if (third === 3) return 'm';
  if (hasFifth) return '';
  return '';
}

export function minimalVoicing(previous: number[], targetPcs: number[]): number[] {
  const pcs = [...new Set(targetPcs.map(pc12))];
  if (pcs.length === 0) return [...previous];
  const reference = previous.length > 0 ? previous : [60];
  const referenceSorted = [...reference].sort((a, b) => a - b);
  const low = Math.min(...reference) - 12;
  const high = Math.max(...reference) + 12;

  const candidates = pcs.map((pc) => {
    const values: number[] = [];
    for (let midi = low; midi <= high; midi++) if (pc12(midi) === pc) values.push(midi);
    return values;
  });

  const score = (notes: number[]): number => {
    const sorted = [...notes].sort((a, b) => a - b);
    let l1 = 0;
    let l2 = 0;
    for (const note of sorted) {
      let nearest = referenceSorted[0];
      for (const anchor of referenceSorted) {
        if (Math.abs(note - anchor) < Math.abs(note - nearest)) nearest = anchor;
      }
      const delta = note - nearest;
      l1 += Math.abs(delta);
      l2 += delta * delta;
    }
    const center = sorted.reduce((sum, note) => sum + note, 0) / sorted.length;
    const referenceCenter =
      referenceSorted.reduce((sum, note) => sum + note, 0) / referenceSorted.length;
    return l1 + 0.15 * Math.sqrt(l2) + 0.1 * Math.abs(center - referenceCenter);
  };

  let bestScore = Number.POSITIVE_INFINITY;
  let bestNotes: number[] = [];
  const walk = (index: number, current: number[]) => {
    if (index === candidates.length) {
      const value = score(current);
      if (value < bestScore) {
        bestScore = value;
        bestNotes = [...current];
      }
      return;
    }
    for (const candidate of candidates[index]) walk(index + 1, [...current, candidate]);
  };
  walk(0, []);
  return bestNotes.sort((a, b) => a - b);
}

function chordFromVoicing(
  template: Chord,
  rootPc: number,
  notes: number[],
  scale?: ScaleDef,
  tonicMidi?: number,
): Chord {
  const pcs = [...new Set(notes.map(pc12))];
  const next: Chord = {
    ...template,
    name: `${NOTE_NAMES[rootPc]}${qualitySuffix(rootPc, pcs)}${pcs.length >= 4 ? '7' : ''}`,
    rootMidi: nearestMidiForPc(rootPc, template.rootMidi),
    notes,
    inversion: 0,
  };
  if (scale && tonicMidi !== undefined) next.roman = functionalRoman(next, scale, tonicMidi);
  return next;
}

export function neoRiemannian(
  chord: Chord,
  op: NeoRiemannianOp,
  scale?: ScaleDef,
  tonicMidi?: number,
): Chord | null {
  const rootPc = pc12(chord.rootMidi);
  const pcs = chordPitchClasses(chord);
  const offsets = pcs.map((pc) => (pc - rootPc + 12) % 12);
  const thirdOffset = offsets.find((offset) => offset === 3 || offset === 4);
  if (thirdOffset === undefined) return null;
  const major = thirdOffset === 4;

  let target: number[];
  if (op === 'P') target = [rootPc, rootPc + (major ? 3 : 4), rootPc + 7];
  else if (op === 'L') {
    target = major ? [rootPc + 4, rootPc + 7, rootPc + 11] : [rootPc + 8, rootPc, rootPc + 3];
  } else {
    target = major ? [rootPc + 9, rootPc, rootPc + 4] : [rootPc + 3, rootPc + 7, rootPc];
  }
  target = target.map(pc12);

  const notes = minimalVoicing(chord.notes, target);
  return chordFromVoicing(chord, triadRoot(target), notes, scale, tonicMidi);
}

export function upgradeChord(
  chord: Chord,
  previous: number[],
  kind: ChordExtension,
  scale?: ScaleDef,
  tonicMidi?: number,
): Chord {
  const rootPc = pc12(chord.rootMidi);
  const pcs = chordPitchClasses(chord);
  let target = [...pcs];

  if (kind === '7th') {
    target.push((rootPc + 10) % 12);
  } else if (kind === '9th') {
    target.push((rootPc + 10) % 12, (rootPc + 2) % 12);
  } else if (kind === 'sus') {
    target = target.filter((pc) => {
      const offset = (pc - rootPc + 12) % 12;
      return offset !== 3 && offset !== 4;
    });
    target.push((rootPc + 5) % 12);
  } else {
    target = target.filter((pc) => {
      const offset = (pc - rootPc + 12) % 12;
      return offset !== 6 && offset !== 7;
    });
    target.push((rootPc + 6) % 12, (rootPc + 1) % 12);
  }

  const notes = minimalVoicing(previous.length > 0 ? previous : chord.notes, target);
  const next = chordFromVoicing(chord, rootPc, notes, scale, tonicMidi);
  const label = kind === '7th' ? '7' : kind === '9th' ? '9' : kind === 'sus' ? 'sus4' : '7alt';
  next.name = `${NOTE_NAMES[rootPc]}${qualitySuffix(rootPc, [...new Set(notes.map(pc12))])}${label}`;
  return next;
}

export function functionalRoman(chord: Chord, scale: ScaleDef, tonicMidi: number): string {
  const tonicPc = pc12(tonicMidi);
  const rootPc = pc12(chord.rootMidi);
  const relativeRoot = (rootPc - tonicPc + 12) % 12;
  const degree = scale.intervals.indexOf(relativeRoot);
  const close = [0, ...chordPitchClasses(chord).map((pc) => (pc - rootPc + 12) % 12)]
    .filter((value, index, array) => array.indexOf(value) === index)
    .sort((a, b) => a - b);
  const bassPc = pc12(Math.min(...chord.notes));

  let numeral: string;
  if (degree >= 0) {
    numeral = romanAnalysis(degree, close, scale);
    const dominantShape = close[1] === 4 && close[2] === 7 && close[3] === 10;
    if (dominantShape && degree !== 4) {
      const diatonic = buildChord(scale, degree, tonicMidi + 12, 4);
      const diatonicDominant =
        diatonic.notes[1] - diatonic.notes[0] === 4 &&
        diatonic.notes[3] - diatonic.notes[0] === 10;
      if (!diatonicDominant) {
        const target = (degree + 3) % 7;
        const targetChord = buildChord(scale, target, tonicMidi + 12, 3);
        numeral = `V7/${targetChord.roman}`;
      }
    }
  } else {
    const target = scale.intervals.findIndex((interval) => (interval + 7) % 12 === relativeRoot);
    if (target >= 0) {
      const targetChord = buildChord(scale, target, tonicMidi + 12, 3);
      const quality = close[1] === 3 ? 'm' : close[3] === 10 ? '7' : '';
      numeral = `V${quality}/${targetChord.roman}`;
    } else {
      numeral = `${NOTE_NAMES[rootPc]}${qualitySuffix(rootPc, close)}`;
    }
  }

  if (bassPc !== rootPc && !numeral.includes('/')) {
    numeral += `/${NOTE_NAMES[bassPc]}`;
  }
  return numeral;
}
