import { SCALES, ScaleDef, TuningSystem } from './harmony';

export function mod12(value: number): number {
  return ((Math.round(value) % 12) + 12) % 12;
}

export function pitchClassMask(notes: number[]): number {
  return notes.reduce((mask, note) => mask | (1 << mod12(note)), 0);
}

export function maskToPcs(mask: number): number[] {
  const pcs: number[] = [];
  for (let pc = 0; pc < 12; pc++) if (mask & (1 << pc)) pcs.push(pc);
  return pcs;
}

export function transposeMask(mask: number, semitones: number): number {
  const shift = ((semitones % 12) + 12) % 12;
  const shifted = mask << shift;
  return ((shifted | (shifted >> 12)) & 0xfff) >>> 0;
}

export function invertMask(mask: number): number {
  let result = 0;
  for (let pc = 0; pc < 12; pc++) {
    if (mask & (1 << pc)) result |= 1 << ((12 - pc) % 12);
  }
  return result;
}

export function intervalVector(mask: number): number[] {
  const pcs = maskToPcs(mask);
  const vector = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < pcs.length; i++) {
    for (let j = i + 1; j < pcs.length; j++) {
      const distance = mod12(pcs[j] - pcs[i]);
      const intervalClass = Math.min(distance, 12 - distance);
      if (intervalClass >= 1 && intervalClass <= 6) vector[intervalClass - 1] += 1;
    }
  }
  return vector;
}

export function popcount(mask: number): number {
  let value = mask >>> 0;
  let count = 0;
  while (value) {
    value &= value - 1;
    count++;
  }
  return count;
}

export interface ShrutiDef {
  index: number;
  ratio: number;
  ratioLabel: string;
  cents: number;
  pitchClass: number;
  swara: string;
  variant: string;
}

const SHRUTI_RATIO_TABLE: Array<[number, number, string]> = [
  [1, 1, '1/1'],
  [256, 243, '256/243'],
  [16, 15, '16/15'],
  [10, 9, '10/9'],
  [9, 8, '9/8'],
  [32, 27, '32/27'],
  [6, 5, '6/5'],
  [5, 4, '5/4'],
  [81, 64, '81/64'],
  [4, 3, '4/3'],
  [27, 20, '27/20'],
  [45, 32, '45/32'],
  [729, 512, '729/512'],
  [3, 2, '3/2'],
  [128, 81, '128/81'],
  [8, 5, '8/5'],
  [5, 3, '5/3'],
  [27, 16, '27/16'],
  [16, 9, '16/9'],
  [9, 5, '9/5'],
  [15, 8, '15/8'],
  [243, 128, '243/128'],
];

export const SWARA_NAMES = [
  'Sa',
  'komal Re',
  'Re',
  'komal Ga',
  'Ga',
  'Ma',
  'tivra Ma',
  'Pa',
  'komal Dha',
  'Dha',
  'komal Ni',
  'Ni',
];

export function swaraForPc(pc: number): string {
  return SWARA_NAMES[mod12(pc)];
}

function variantFor(cents: number, pitchClass: number): string {
  const offset = cents - pitchClass * 100;
  if (offset < -14) return 'Ati-komal';
  if (offset < -3) return 'Komal';
  if (offset <= 3) return 'Madhya';
  if (offset < 14) return 'Tivra';
  return 'Tivratara';
}

export const SHRUTI_22: ShrutiDef[] = SHRUTI_RATIO_TABLE.map(([numerator, denominator, ratioLabel], index) => {
  const ratio = numerator / denominator;
  const cents = 1200 * Math.log2(ratio);
  const pitchClass = mod12(Math.round(cents / 100));
  return {
    index,
    ratio,
    ratioLabel,
    cents,
    pitchClass,
    swara: swaraForPc(pitchClass),
    variant: variantFor(cents, pitchClass),
  };
});

export const DEFAULT_12_SHRUTI = [0, 2, 4, 6, 7, 9, 11, 13, 15, 16, 19, 20];

export interface ShrutiReading {
  degree: string;
  semitones: number;
  ratio: string;
  cents: number;
  shruti: string;
}

export function shrutiTelemetry(scale: ScaleDef, tuning: TuningSystem): ShrutiReading[] {
  return scale.intervals.map((semitones, index) => {
    const degree = scale.degrees[index] ?? `deg ${index + 1}`;
    if (tuning === '12-TET') {
      return {
        degree,
        semitones,
        ratio: `${semitones} st`,
        cents: semitones * 100,
        shruti: '',
      };
    }
    const shruti = SHRUTI_22[DEFAULT_12_SHRUTI[semitones % 12]];
    return {
      degree,
      semitones,
      ratio: shruti.ratioLabel,
      cents: Math.round(shruti.cents),
      shruti: `${shruti.swara} ${shruti.variant}`,
    };
  });
}

export interface TuningConfig {
  mode: '12-TET' | 'shruti';
  tonicMidi: number;
  tonicFreq: number;
  ratios: number[];
  shrutiIndices: number[];
}

export function buildTuningConfig(
  tonicMidi: number,
  tuning: TuningSystem,
  tonicFreq = 440 * Math.pow(2, (tonicMidi - 69) / 12),
): TuningConfig {
  return {
    mode: tuning === 'just' ? 'shruti' : '12-TET',
    tonicMidi,
    tonicFreq,
    ratios: DEFAULT_12_SHRUTI.map((index) => SHRUTI_22[index].ratio),
    shrutiIndices: [...DEFAULT_12_SHRUTI],
  };
}

export function tetFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function frequencyForMidi(midi: number, config: TuningConfig): number {
  if (config.mode === '12-TET') return tetFrequency(midi);
  const relative = midi - config.tonicMidi;
  const octave = Math.floor(relative / 12);
  const pc = mod12(relative);
  return config.tonicFreq * config.ratios[pc] * Math.pow(2, octave);
}

export function centsDeviation(midi: number, config: TuningConfig): number {
  if (config.mode === '12-TET') return 0;
  return 1200 * Math.log2(frequencyForMidi(midi, config) / tetFrequency(midi));
}

export function shrutiFrequency(index: number, saHz = 261.625565, octave = 0): number {
  const shruti = SHRUTI_22[((index % 22) + 22) % 22];
  return saHz * shruti.ratio * Math.pow(2, octave);
}

export function nearestShruti(cents: number): { shruti: ShrutiDef; deviation: number } {
  const wrapped = ((cents % 1200) + 1200) % 1200;
  let best = SHRUTI_22[0];
  let bestDeviation = Number.POSITIVE_INFINITY;
  for (const shruti of SHRUTI_22) {
    let deviation = wrapped - shruti.cents;
    if (deviation > 600) deviation -= 1200;
    if (deviation < -600) deviation += 1200;
    if (Math.abs(deviation) < Math.abs(bestDeviation)) {
      best = shruti;
      bestDeviation = deviation;
    }
  }
  return { shruti: best, deviation: bestDeviation };
}

export interface SwaraReading {
  swara: string;
  variant: string;
  shrutiIndex: number;
  ratioLabel: string;
  deviationCents: number;
  relativeCents: number;
}

export function swaraReading(frequency: number, saFrequency: number): SwaraReading | null {
  if (!Number.isFinite(frequency) || frequency <= 0) return null;
  if (!Number.isFinite(saFrequency) || saFrequency <= 0) return null;
  const relativeCents = 1200 * Math.log2(frequency / saFrequency);
  const { shruti, deviation } = nearestShruti(relativeCents);
  return {
    swara: shruti.swara,
    variant: shruti.variant,
    shrutiIndex: shruti.index,
    ratioLabel: shruti.ratioLabel,
    deviationCents: deviation,
    relativeCents,
  };
}

export interface ThaatMatch {
  name: string;
  mask: number;
  overlap: number;
  exact: boolean;
}

const THAATS: Array<[string, number[]]> = [
  ['Bilawal', [0, 2, 4, 5, 7, 9, 11]],
  ['Khamaj', [0, 2, 4, 5, 7, 9, 10]],
  ['Kafi', [0, 2, 3, 5, 7, 9, 10]],
  ['Asavari', [0, 2, 3, 5, 7, 8, 10]],
  ['Bhairavi', [0, 1, 3, 5, 7, 8, 10]],
  ['Bhairav', [0, 1, 4, 5, 7, 8, 11]],
  ['Kalyan', [0, 2, 4, 6, 7, 9, 11]],
  ['Marwa', [0, 1, 4, 6, 7, 9, 11]],
  ['Poorvi', [0, 1, 4, 6, 7, 8, 11]],
  ['Todi', [0, 1, 3, 6, 7, 8, 11]],
];

export const THAAT_MASKS = THAATS.map(([name, intervals]) => ({
  name,
  mask: pitchClassMask(intervals),
}));

export function matchThaat(mask: number): ThaatMatch[] {
  return THAAT_MASKS.map(({ name, mask: thaatMask }) => ({
    name,
    mask: thaatMask,
    overlap: popcount(mask & thaatMask),
    exact: (mask & thaatMask) === mask && popcount(mask) === popcount(thaatMask),
  })).sort((a, b) => Number(b.exact) - Number(a.exact) || b.overlap - a.overlap);
}

const RI_GA_PAIRS: Array<[number, number]> = [
  [1, 2],
  [1, 3],
  [1, 4],
  [2, 3],
  [2, 4],
  [3, 4],
];

const DA_NI_PAIRS: Array<[number, number]> = [
  [8, 9],
  [8, 10],
  [8, 11],
  [9, 10],
  [9, 11],
  [10, 11],
];

const MELAKARTA_NAMES: Record<number, string> = {
  15: 'Mayamalavagowla',
  22: 'Kharaharapriya',
  28: 'Harikambhoji',
  29: 'Dheerashankarabharanam',
  65: 'Kalyani',
};

export interface MelakartaMatch {
  number: number;
  name: string;
}

export function melakartaNumber(mask: number): MelakartaMatch | null {
  const pcs = maskToPcs(mask);
  if (pcs.length !== 7 || !pcs.includes(0) || !pcs.includes(7)) return null;
  const sorted = [...pcs].sort((a, b) => a - b);
  const ri = sorted.find((pc) => pc > 0 && pc < 7);
  if (ri === undefined) return null;
  const ga = sorted.find((pc) => pc > ri && pc < 7);
  if (ga === undefined) return null;
  const da = sorted.find((pc) => pc > 7 && pc < 12);
  if (da === undefined) return null;
  const ni = sorted.find((pc) => pc > da);
  if (ni === undefined) return null;

  const riGa = RI_GA_PAIRS.findIndex(([r, g]) => r === ri && g === ga);
  const daNi = DA_NI_PAIRS.findIndex(([d, n]) => d === da && n === ni);
  if (riGa < 0 || daNi < 0) return null;
  const hasM2 = pcs.includes(6);
  const number = 1 + (hasM2 ? 36 : 0) + riGa * 6 + daNi;
  return { number, name: MELAKARTA_NAMES[number] ?? `Melakarta ${number}` };
}

export function scaleMatches(mask: number): Array<{ scale: ScaleDef; tonicPc: number; exact: boolean }> {
  const results: Array<{ scale: ScaleDef; tonicPc: number; exact: boolean }> = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const scale of SCALES) {
      const scaleMask = transposeMask(pitchClassMask(scale.intervals), tonic);
      if ((scaleMask & mask) === mask) {
        results.push({ scale, tonicPc: tonic, exact: scaleMask === mask });
      }
    }
  }
  return results.sort((a, b) => Number(b.exact) - Number(a.exact));
}
