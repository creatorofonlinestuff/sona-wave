/**
 * Hybrid raga / Roman-numeral harmonic graph.
 *
 * Carnatic melakarta scales are generated combinatorially (72 janaka ragas),
 * janya derivatives and Western modes are added as curated graphs, and chords
 * are compared against a raga with a weighted-Jaccard + interval-vector score.
 */

import { WESTERN_MODES } from '../harmony';
import { swaraForPc } from '../tuning';
import { intervalClass, mod, pitchClass } from './pitchAlgebra';

export type RagaTradition = 'carnatic' | 'hindustani' | 'western';
export type RagaNodeRole = 'vadi' | 'samvadi' | 'nyasa' | 'normal';
export type RagaEdgeDirection = 'arohana' | 'avarohana' | 'both';
export type RagaEdgeKind = 'step' | 'vakra' | 'pakad';

export interface RagaDefinition {
  id: string;
  name: string;
  tradition: RagaTradition;
  /** Melakarta janaka number when this is a Carnatic derivative. */
  parentMelakarta?: number;
  arohana: number[];
  avarohana: number[];
  vadi: number;
  samvadi: number;
  pakad: number[];
  /** Optional explicit swara spelling by pitch class. */
  swaras?: Record<number, string>;
}

export interface RagaNode {
  pc: number;
  swara: string;
  role: RagaNodeRole;
  weight: number;
}

export interface RagaEdge {
  from: number;
  to: number;
  direction: RagaEdgeDirection;
  kind: RagaEdgeKind;
  weight: number;
}

export interface RagaGraph extends RagaDefinition {
  scale: number[];
  nodes: RagaNode[];
  edges: RagaEdge[];
}

function uniquePcs(notes: number[]): number[] {
  return [...new Set(notes.map((note) => mod(note)))].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// 72 Melakarta janaka ragas
// ---------------------------------------------------------------------------

export const MELAKARTA_NAMES: readonly string[] = [
  'Kanakangi', 'Ratnangi', 'Ganamurti', 'Vanaspati', 'Manavati', 'Tanarupi',
  'Senavati', 'Hanumatodi', 'Dhenuka', 'Natakapriya', 'Kokilapriya', 'Rupavati',
  'Gayakapriya', 'Vakulabharanam', 'Mayamalavagowla', 'Chakravakam', 'Suryakantam', 'Hatakambari',
  'Jhankaradhvani', 'Natabhairavi', 'Keeravani', 'Kharaharapriya', 'Gourimanohari', 'Varunapriya',
  'Mararanjani', 'Charukesi', 'Sarasangi', 'Harikambhoji', 'Dheerasankarabharanam', 'Naganandini',
  'Yagapriya', 'Ragavardhini', 'Gangeyabhushani', 'Vagadheeswari', 'Shulini', 'Chalanata',
  'Salagam', 'Jalarnavam', 'Jhalavarali', 'Navaneetam', 'Pavani', 'Raghupriya',
  'Gavambhodi', 'Bhavapriya', 'Shubhapantuvarali', 'Shadvidamargini', 'Suvarnangi', 'Divyamani',
  'Dhavalambari', 'Namanarayani', 'Kamavardhini', 'Ramapriya', 'Gamanashrama', 'Vishwambhari',
  'Shyamalangi', 'Shanmukhapriya', 'Simhendramadhyamam', 'Hemavati', 'Dharmavati', 'Neetimati',
  'Kantamani', 'Rishabhapriya', 'Latangi', 'Vachaspati', 'Mechakalyani', 'Chitrambari',
  'Sucharitra', 'Jyotiswarupini', 'Dhatuvardhini', 'Nasikabhushani', 'Kosalam', 'Rasikapriya',
];

const RI_GA_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4],
];
const DA_NI_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [8, 9], [8, 10], [8, 11], [9, 10], [9, 11], [10, 11],
];
const RI_GA_SWARAS: ReadonlyArray<readonly [string, string]> = [
  ['R1', 'G1'], ['R1', 'G2'], ['R1', 'G3'], ['R2', 'G2'], ['R2', 'G3'], ['R3', 'G3'],
];
const DA_NI_SWARAS: ReadonlyArray<readonly [string, string]> = [
  ['D1', 'N1'], ['D1', 'N2'], ['D1', 'N3'], ['D2', 'N2'], ['D2', 'N3'], ['D3', 'N3'],
];

export function melakartaScale(number: number): number[] {
  const n = Math.min(72, Math.max(1, Math.round(number)));
  const riGa = RI_GA_PAIRS[Math.floor(((n - 1) % 36) / 6)];
  const daNi = DA_NI_PAIRS[(n - 1) % 6];
  const madhyama = n > 36 ? 6 : 5;
  return [0, riGa[0], riGa[1], madhyama, 7, daNi[0], daNi[1]];
}

function melakartaDefinition(number: number): RagaDefinition {
  const n = Math.min(72, Math.max(1, Math.round(number)));
  const scale = melakartaScale(n);
  const riGa = Math.floor(((n - 1) % 36) / 6);
  const daNi = (n - 1) % 6;
  const swaras: Record<number, string> = {
    [scale[0]]: 'Sa',
    [scale[1]]: RI_GA_SWARAS[riGa][0],
    [scale[2]]: RI_GA_SWARAS[riGa][1],
    [scale[3]]: n > 36 ? 'M2' : 'M1',
    [scale[4]]: 'Pa',
    [scale[5]]: DA_NI_SWARAS[daNi][0],
    [scale[6]]: DA_NI_SWARAS[daNi][1],
  };
  return {
    id: `melakarta-${n}`,
    name: `${MELAKARTA_NAMES[n - 1]} · Melakarta ${n}`,
    tradition: 'carnatic',
    parentMelakarta: n,
    arohana: scale,
    avarohana: [...scale].reverse(),
    vadi: scale[4],
    samvadi: scale[0],
    pakad: [...scale.slice(0, 4), ...scale.slice(0, 4).reverse().slice(1)],
    swaras,
  };
}

// ---------------------------------------------------------------------------
// Curated janya / Hindustani derivatives
// ---------------------------------------------------------------------------

const JANYA_DEFINITIONS: RagaDefinition[] = [
  {
    id: 'yaman',
    name: 'Raag Yaman',
    tradition: 'hindustani',
    arohana: [0, 2, 4, 6, 7, 9, 11],
    avarohana: [11, 9, 7, 6, 4, 2, 0],
    vadi: 4,
    samvadi: 11,
    pakad: [11, 2, 4, 6, 7, 6, 11, 9, 7, 6, 4, 2, 0],
  },
  {
    id: 'bhairav',
    name: 'Raag Bhairav',
    tradition: 'hindustani',
    arohana: [0, 1, 4, 5, 7, 8, 11],
    avarohana: [11, 8, 7, 5, 4, 1, 0],
    vadi: 8,
    samvadi: 1,
    pakad: [7, 8, 11, 7, 5, 4, 1, 0],
  },
  {
    id: 'kafi',
    name: 'Raag Kafi',
    tradition: 'hindustani',
    arohana: [0, 2, 3, 5, 7, 9, 10],
    avarohana: [10, 9, 7, 5, 3, 2, 0],
    vadi: 3,
    samvadi: 10,
    pakad: [0, 2, 3, 5, 3, 2, 0],
  },
  {
    id: 'bhairavi',
    name: 'Raag Bhairavi',
    tradition: 'hindustani',
    arohana: [0, 1, 3, 5, 7, 8, 10],
    avarohana: [10, 8, 7, 5, 3, 1, 0],
    vadi: 1,
    samvadi: 5,
    pakad: [0, 1, 3, 5, 7, 5, 3, 1, 0],
  },
  {
    id: 'hamsadhwani',
    name: 'Hamsadhwani',
    tradition: 'carnatic',
    parentMelakarta: 29,
    arohana: [0, 2, 4, 7, 11],
    avarohana: [11, 7, 4, 2, 0],
    vadi: 4,
    samvadi: 11,
    pakad: [0, 2, 4, 7, 11, 7, 4, 2, 0],
  },
  {
    id: 'mohanam',
    name: 'Mohanam',
    tradition: 'carnatic',
    parentMelakarta: 28,
    arohana: [0, 2, 4, 7, 9],
    avarohana: [9, 7, 4, 2, 0],
    vadi: 4,
    samvadi: 9,
    pakad: [0, 2, 4, 7, 9, 7, 4, 2, 0],
  },
  {
    id: 'hindolam',
    name: 'Hindolam',
    tradition: 'carnatic',
    parentMelakarta: 20,
    arohana: [0, 3, 5, 8, 10],
    avarohana: [10, 8, 5, 3, 0],
    vadi: 8,
    samvadi: 3,
    pakad: [0, 3, 5, 8, 10, 8, 5, 3, 0],
  },
  {
    id: 'kalyani',
    name: 'Kalyani (janya reading)',
    tradition: 'carnatic',
    parentMelakarta: 65,
    arohana: [0, 2, 4, 6, 7, 9, 11],
    avarohana: [11, 9, 7, 6, 4, 2, 0],
    vadi: 6,
    samvadi: 9,
    pakad: [0, 2, 4, 6, 7, 9, 11, 9, 7, 6, 4, 2, 0],
  },
  {
    id: 'shankarabharanam',
    name: 'Shankarabharanam',
    tradition: 'carnatic',
    parentMelakarta: 29,
    arohana: [0, 2, 4, 5, 7, 9, 11],
    avarohana: [11, 9, 7, 5, 4, 2, 0],
    vadi: 4,
    samvadi: 7,
    pakad: [0, 2, 4, 5, 7, 9, 11, 9, 7, 5, 4, 2, 0],
  },
];

// ---------------------------------------------------------------------------
// Graph construction
// ---------------------------------------------------------------------------

function swaraName(pc: number, swaras?: Record<number, string>): string {
  return swaras?.[pc] ?? swaraForPc(pc);
}

export function buildRagaGraph(definition: RagaDefinition): RagaGraph {
  const arohana = uniquePcsInOrder(definition.arohana);
  const avarohana = uniquePcsInOrder(definition.avarohana);
  const scale = uniquePcs([...arohana, ...avarohana]);
  const swaras = definition.swaras;

  const nodes: RagaNode[] = scale.map((pc) => {
    const role: RagaNodeRole =
      pc === mod(definition.vadi) ? 'vadi' : pc === mod(definition.samvadi) ? 'samvadi' : 'normal';
    const weight = role === 'vadi' ? 2.5 : role === 'samvadi' ? 1.8 : 1;
    return { pc, swara: swaraName(pc, swaras), role, weight };
  });

  const edgeMap = new Map<string, RagaEdge>();
  const addEdge = (
    from: number,
    to: number,
    direction: RagaEdgeDirection,
    kind: RagaEdgeKind,
    weight: number,
  ) => {
    if (from === to) return;
    const key = `${from}->${to}:${direction}:${kind}`;
    const existing = edgeMap.get(key);
    if (existing) existing.weight += weight;
    else edgeMap.set(key, { from, to, direction, kind, weight });
  };

  for (let i = 1; i < arohana.length; i++) {
    const step = mod(arohana[i] - arohana[i - 1]);
    addEdge(arohana[i - 1], arohana[i], 'arohana', step === 1 || step === 2 ? 'step' : 'vakra', 1);
  }
  for (let i = 1; i < avarohana.length; i++) {
    const step = mod(avarohana[i - 1] - avarohana[i]);
    addEdge(avarohana[i - 1], avarohana[i], 'avarohana', step === 1 || step === 2 ? 'step' : 'vakra', 1);
  }
  for (let i = 1; i < definition.pakad.length; i++) {
    addEdge(definition.pakad[i - 1], definition.pakad[i], 'both', 'pakad', 2.2);
  }

  return {
    ...definition,
    arohana,
    avarohana,
    scale,
    nodes,
    edges: [...edgeMap.values()],
  };
}

/** Preserve the melodic order of a raga while removing immediate duplicates. */
function uniquePcsInOrder(notes: number[]): number[] {
  const result: number[] = [];
  for (const note of notes) {
    const pc = mod(note);
    if (result[result.length - 1] !== pc) result.push(pc);
  }
  return result;
}

export const MELAKARTA_RAGAS: RagaGraph[] = Array.from({ length: 72 }, (_, index) =>
  buildRagaGraph(melakartaDefinition(index + 1)),
);

export const JANYA_RAGAS: RagaGraph[] = JANYA_DEFINITIONS.map(buildRagaGraph);

export const WESTERN_RAGA_GRAPHS: RagaGraph[] = WESTERN_MODES.map((mode, index) =>
  buildRagaGraph({
    id: `western-${mode.id}`,
    name: mode.name,
    tradition: 'western',
    arohana: mode.intervals,
    avarohana: [...mode.intervals].reverse(),
    vadi: mode.intervals[4] ?? 7,
    samvadi: mode.intervals[0] ?? 0,
    pakad: [mode.intervals[0], mode.intervals[2] ?? 4, mode.intervals[4] ?? 7, mode.intervals[0]],
    swaras: Object.fromEntries(mode.intervals.map((pc, i) => [pc, mode.degrees[i] ?? swaraForPc(pc)])),
  }),
);

export const ALL_RAGAS: RagaGraph[] = [...MELAKARTA_RAGAS, ...JANYA_RAGAS, ...WESTERN_RAGA_GRAPHS];

export function getRagaGraph(id: string): RagaGraph | undefined {
  return ALL_RAGAS.find((raga) => raga.id === id);
}

const SCALE_TO_RAGA_ID: Record<string, string> = {
  yaman: 'yaman',
  bhairav: 'bhairav',
  kafi: 'kafi',
  bhairavi: 'bhairavi',
  charukeshi: 'melakarta-26',
  kirwani: 'melakarta-21',
  major: 'western-major',
  dorian: 'western-dorian',
  mixolydian: 'western-mixolydian',
  'harmonic-minor': 'western-harmonic-minor',
  minor: 'western-minor',
  'melodic-minor': 'western-melodic-minor',
  lydian: 'western-lydian',
};

/** Best raga graph for a studio scale id, defaulting to Shankarabharanam. */
export function ragaForScaleId(scaleId: string): RagaGraph {
  return getRagaGraph(SCALE_TO_RAGA_ID[scaleId] ?? 'melakarta-29') ?? MELAKARTA_RAGAS[28];
}

export interface RagaGraphStats {
  nodes: number;
  edges: number;
  density: number;
  averageDegree: number;
  connected: boolean;
}

export function ragaGraphStats(graph: RagaGraph): RagaGraphStats {
  const n = graph.nodes.length;
  const undirected = new Set<string>();
  const degree = new Map<number, number>();
  for (const edge of graph.edges) {
    undirected.add([edge.from, edge.to].sort((a, b) => a - b).join('-'));
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  const adjacency = new Map<number, Set<number>>();
  for (const edge of graph.edges) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, new Set());
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, new Set());
    adjacency.get(edge.from)?.add(edge.to);
    adjacency.get(edge.to)?.add(edge.from);
  }
  let connected = n > 0;
  if (n > 0) {
    const seen = new Set<number>();
    const start = graph.nodes[0].pc;
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const current = queue.shift() as number;
      for (const next of adjacency.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    connected = seen.size === n;
  }
  const averageDegree =
    n > 0 ? [...degree.values()].reduce((sum, value) => sum + value, 0) / n : 0;
  return {
    nodes: n,
    edges: graph.edges.length,
    density: n > 1 ? undirected.size / ((n * (n - 1)) / 2) : 0,
    averageDegree,
    connected,
  };
}

export interface RagaValidation {
  valid: boolean;
  issues: string[];
}

function unwrapAscending(notes: number[]): number[] {
  const result: number[] = [];
  for (const note of notes) {
    let value = note;
    while (result.length > 0 && value <= result[result.length - 1]) value += 12;
    result.push(value);
  }
  return result;
}

export function validateRagaGraph(graph: RagaGraph): RagaValidation {
  const issues: string[] = [];
  if (graph.arohana.length < 3) issues.push('arohana needs at least three swaras');
  if (graph.avarohana.length < 3) issues.push('avarohana needs at least three swaras');

  const ascending = unwrapAscending(graph.arohana);
  for (let i = 1; i < ascending.length; i++) {
    if (ascending[i] <= ascending[i - 1]) issues.push(`arohana is not ascending at ${i}`);
  }
  const descending = unwrapAscending(graph.avarohana.map((pc) => -pc));
  for (let i = 1; i < descending.length; i++) {
    if (descending[i] <= descending[i - 1]) issues.push(`avarohana is not descending at ${i}`);
  }

  const scale = new Set(graph.scale);
  if (!scale.has(mod(graph.vadi))) issues.push('vadi is outside the scale');
  if (!scale.has(mod(graph.samvadi))) issues.push('samvadi is outside the scale');
  for (const note of graph.pakad) {
    if (!scale.has(mod(note))) issues.push(`pakad note ${mod(note)} is outside the scale`);
  }
  for (let i = 1; i < graph.pakad.length; i++) {
    if (graph.pakad[i] === graph.pakad[i - 1]) issues.push(`pakad repeats ${graph.pakad[i]}`);
  }
  return { valid: issues.length === 0, issues };
}

// ---------------------------------------------------------------------------
// Roman numerals and Tonnetz geodesics
// ---------------------------------------------------------------------------

export type RomanQuality = 'auto' | 'major' | 'minor' | 'dim' | 'aug';
export type RomanExtension = '' | '7' | 'maj7' | 'dim7' | 'halfdim7' | '6' | '9';

export interface ParsedRoman {
  raw: string;
  degree: number;
  accidental: number;
  quality: RomanQuality;
  extension: RomanExtension;
  secondary: ParsedRoman | null;
  bassPc: number | null;
}

const ROMAN_TOKENS: ReadonlyArray<readonly [string, number]> = [
  ['VII', 6], ['VI', 5], ['V', 4], ['IV', 3], ['III', 2], ['II', 1], ['I', 0],
];

const NOTE_TO_PC: Record<string, number> = {
  C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11,
};

function parseAccidentals(text: string): { accidental: number; rest: string } {
  let accidental = 0;
  let index = 0;
  while (index < text.length && (text[index] === 'b' || text[index] === '#')) {
    accidental += text[index] === 'b' ? -1 : 1;
    index += 1;
  }
  return { accidental, rest: text.slice(index) };
}

function parseRomanPart(text: string): Omit<ParsedRoman, 'raw' | 'secondary' | 'bassPc'> | null {
  const { accidental, rest } = parseAccidentals(text.trim());
  const upper = rest.toUpperCase();
  const token = ROMAN_TOKENS.find(([roman]) => upper.startsWith(roman));
  if (!token) return null;
  const [roman, degree] = token;
  const literal = rest.slice(0, roman.length);
  const suffix = rest.slice(roman.length);
  let quality: RomanQuality = 'auto';
  if (/^(°|o|dim)/i.test(suffix)) quality = 'dim';
  else if (/^\+/.test(suffix)) quality = 'aug';
  else if (/^m(?!aj)/i.test(suffix)) quality = 'minor';
  else if (literal === literal.toLowerCase() && literal !== literal.toUpperCase()) quality = 'minor';
  else if (suffix.startsWith('M') || /maj/i.test(suffix)) quality = 'major';

  let extension: RomanExtension = '';
  if (/^(maj7|M7)/.test(suffix)) extension = 'maj7';
  else if (/^(ø7|halfdim7)/i.test(suffix)) extension = 'halfdim7';
  else if (/^(dim7|o7|°7)/i.test(suffix)) extension = 'dim7';
  else if (suffix.includes('9')) extension = '9';
  else if (suffix.includes('7')) extension = '7';
  else if (suffix.includes('6')) extension = '6';

  return { degree, accidental, quality, extension };
}

export function parseRoman(input: string): ParsedRoman | null {
  const raw = input.trim();
  if (!raw) return null;
  const [head, tail] = raw.split('/');
  const base = parseRomanPart(head);
  if (!base) return null;
  let secondary: ParsedRoman | null = null;
  let bassPc: number | null = null;
  if (tail) {
    const parsedTail = parseRoman(tail);
    if (parsedTail) secondary = parsedTail;
    else {
      const noteMatch = /^([A-Ga-g])([#b]?)/.exec(tail.trim());
      if (noteMatch) {
        const letter = noteMatch[1].toUpperCase();
        const pc = NOTE_TO_PC[letter] ?? 0;
        bassPc = mod(pc + (noteMatch[2] === '#' ? 1 : noteMatch[2] === 'b' ? -1 : 0));
      }
    }
  }
  return { raw, ...base, secondary, bassPc };
}

const MAJOR_DEGREE_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const MAJOR_TRIAD_QUALITIES: RomanQuality[] = [
  'major', 'minor', 'minor', 'major', 'major', 'minor', 'dim',
];

function chordIntervals(quality: RomanQuality, extension: RomanExtension): number[] {
  const base =
    quality === 'minor' ? [0, 3, 7] : quality === 'dim' ? [0, 3, 6] : quality === 'aug' ? [0, 4, 8] : [0, 4, 7];
  if (extension === '7') return [...base, 10];
  if (extension === 'maj7') return [...base, 11];
  if (extension === 'dim7') return [...base, 9];
  if (extension === 'halfdim7') return [...base, 10];
  if (extension === '6') return [...base, 9];
  if (extension === '9') return [...base, 10, 2];
  return base;
}

function parsedRootPc(parsed: ParsedRoman, keyPc: number): number {
  if (parsed.secondary) {
    const targetRoot = parsedRootPc(parsed.secondary, keyPc);
    return mod(targetRoot + 7);
  }
  return mod(keyPc + MAJOR_DEGREE_SEMITONES[parsed.degree] + parsed.accidental);
}

/** Convert a Roman numeral (including V/x and tritone colours) into pitch classes. */
export function romanToPitchClasses(roman: string, keyPc = 0): number[] {
  const parsed = parseRoman(roman);
  if (!parsed) return [];
  if (parsed.secondary) {
    const root = parsedRootPc(parsed, keyPc);
    return [...new Set(chordIntervals('major', parsed.extension || '7').map((interval) => mod(root + interval)))].sort(
      (a, b) => a - b,
    );
  }
  const root = parsedRootPc(parsed, keyPc);
  const quality =
    parsed.quality !== 'auto'
      ? parsed.quality
      : parsed.accidental !== 0
        ? 'major'
        : MAJOR_TRIAD_QUALITIES[parsed.degree];
  const pcs = chordIntervals(quality, parsed.extension).map((interval) => mod(root + interval));
  if (parsed.bassPc !== null) pcs.push(parsed.bassPc);
  return [...new Set(pcs)].sort((a, b) => a - b);
}

export function romanRoot(roman: string, keyPc = 0): number | null {
  const parsed = parseRoman(roman);
  return parsed ? parsedRootPc(parsed, keyPc) : null;
}

/** Tritone substitution keeps the guide tones and moves the root by six semitones. */
export function tritoneSubstitute(pcs: number[]): number[] {
  return [...new Set(pcs.map((pc) => mod(pc + 6)))].sort((a, b) => a - b);
}

export function romanProgression(romans: string[], keyPc = 0): number[][] {
  return romans.map((roman) => romanToPitchClasses(roman, keyPc));
}

/**
 * Shortest-path metric on the pitch-class Tonnetz: adjacent moves are perfect
 * fifths (+7) and major thirds (+4), both traversable in either direction.
 */
const TONNETZ_DISTANCES: number[][] = (() => {
  const generators = [7, 4, -7, -4];
  const table: number[][] = [];
  for (let start = 0; start < 12; start++) {
    const distances = new Array<number>(12).fill(Number.POSITIVE_INFINITY);
    distances[start] = 0;
    const queue = [start];
    while (queue.length > 0) {
      const current = queue.shift() as number;
      for (const generator of generators) {
        const next = mod(current + generator);
        if (distances[next] > distances[current] + 1) {
          distances[next] = distances[current] + 1;
          queue.push(next);
        }
      }
    }
    table.push(distances);
  }
  return table;
})();

export function tonnetzDistance(a: number, b: number): number {
  return TONNETZ_DISTANCES[mod(a)][mod(b)];
}

export function tonnetzPath(a: number, b: number): number[] {
  const path = [mod(a)];
  let current = mod(a);
  const target = mod(b);
  let guard = 0;
  while (current !== target && guard++ < 12) {
    const next = [7, 4, -7, -4]
      .map((generator) => mod(current + generator))
      .find((candidate) => tonnetzDistance(candidate, target) === tonnetzDistance(current, target) - 1);
    if (next === undefined) break;
    path.push(next);
    current = next;
  }
  return path;
}

// ---------------------------------------------------------------------------
// Compatibility scoring
// ---------------------------------------------------------------------------

export function intervalVector(pcs: number[]): number[] {
  const vector = [0, 0, 0, 0, 0, 0];
  const notes = uniquePcs(pcs);
  for (let i = 0; i < notes.length; i++) {
    for (let j = i + 1; j < notes.length; j++) {
      const ic = intervalClass(notes[i], notes[j]);
      if (ic >= 1 && ic <= 6) vector[ic - 1] += 1;
    }
  }
  return vector;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const length = Math.max(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

export interface CompatibilityResult {
  score: number;
  weightedJaccard: number;
  intervalCosine: number;
  chordCoverage: number;
  sharedPcs: number[];
}

export function ragaChordCompatibility(graph: RagaGraph, chordPcs: number[]): CompatibilityResult {
  const ragaWeights = new Map(graph.nodes.map((node) => [node.pc, node.weight]));
  const ragaPcs = new Set(graph.scale);
  const chordSet = new Set(chordPcs.map((pc) => mod(pc)));
  let intersection = 0;
  let union = 0;
  const shared: number[] = [];
  for (let pc = 0; pc < 12; pc++) {
    const ragaWeight = ragaPcs.has(pc) ? ragaWeights.get(pc) ?? 1 : 0;
    const inChord = chordSet.has(pc);
    if (ragaWeight > 0 && inChord) {
      intersection += ragaWeight;
      shared.push(pc);
    }
    if (ragaWeight > 0 || inChord) union += Math.max(ragaWeight, inChord ? 1 : 0);
  }
  const weightedJaccard = union > 0 ? intersection / union : 0;
  const intervalCosine = cosineSimilarity(intervalVector([...ragaPcs]), intervalVector([...chordSet]));
  const chordCoverage = chordSet.size > 0 ? shared.length / chordSet.size : 0;
  const score = Math.max(0, Math.min(1, 0.6 * weightedJaccard + 0.4 * intervalCosine));
  return { score, weightedJaccard, intervalCosine, chordCoverage, sharedPcs: shared };
}

export interface RankedRaga {
  raga: RagaGraph;
  compatibility: CompatibilityResult;
}

export function rankRagasByChord(chordPcs: number[], limit = 6): RankedRaga[] {
  return ALL_RAGAS.map((raga) => ({ raga, compatibility: ragaChordCompatibility(raga, chordPcs) }))
    .sort((a, b) => b.compatibility.score - a.compatibility.score)
    .slice(0, limit);
}

/** Convenience: chord label from pitch classes, independent of a key spelling. */
export function chordPcSet(notes: number[]): number[] {
  return uniquePcs(notes.map((note) => pitchClass(note)));
}
