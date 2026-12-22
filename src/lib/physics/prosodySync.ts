/**
 * Lyric prosody alignment.
 *
 * A lyric line is split into syllables, then each syllable is placed on the
 * tala grid so that heavy syllables and open vowels land on strong matras
 * (sam and vibhag starts) while fast subdivisions stay free of awkward
 * consonant clusters. tonal supplies the register context for sustained high
 * notes, where closed vowels are hardest to sing.
 */

import { Note } from 'tonal';

export interface Tala {
  id: string;
  name: string;
  matras: number;
  /** Matra counts per vibhag; the first entry starts on sam. */
  vibhags: number[];
}

export const TALAS: Tala[] = [
  { id: 'teentaal', name: 'Teentaal', matras: 16, vibhags: [4, 4, 4, 4] },
  { id: 'jhaptal', name: 'Jhaptal', matras: 10, vibhags: [2, 3, 2, 3] },
  { id: 'rupak', name: 'Rupak', matras: 7, vibhags: [3, 2, 2] },
  { id: 'dadra', name: 'Dadra', matras: 6, vibhags: [3, 3] },
  { id: 'keherwa', name: 'Keherwa', matras: 8, vibhags: [4, 4] },
];

export function getTala(id: string): Tala {
  return TALAS.find((tala) => tala.id === id) ?? TALAS[0];
}

/** 2 on sam, 1 on any other vibhag start, 0 elsewhere. */
export function talaStrength(tala: Tala, matra: number): number {
  const index = ((Math.round(matra) % tala.matras) + tala.matras) % tala.matras;
  let boundary = 0;
  for (const size of tala.vibhags) {
    if (boundary === index) return boundary === 0 ? 2 : 1;
    boundary += size;
  }
  return 0;
}

const VOWEL_CHARS = 'aeiouy';

function isVowel(char: string): boolean {
  return VOWEL_CHARS.includes(char);
}

export interface Syllable {
  text: string;
  onset: string;
  vowel: string;
  coda: string;
  /** 0 light, 1 heavy (long vowel or a closing consonant cluster). */
  weight: number;
}

/**
 * Split each word into syllables using vowel groups. A single consonant
 * between vowels joins the next onset; a cluster leaves its first consonant
 * as the previous coda.
 */
export function splitSyllables(line: string): Syllable[] {
  const syllables: Syllable[] = [];
  const words = String(line ?? '')
    .toLowerCase()
    .split(/[^a-z']+/)
    .filter(Boolean);
  for (const word of words) {
    const vowels: Array<[number, number]> = [];
    let index = 0;
    while (index < word.length) {
      if (isVowel(word[index])) {
        let end = index + 1;
        while (end < word.length && isVowel(word[end])) end++;
        vowels.push([index, end]);
        index = end;
      } else {
        index++;
      }
    }
    if (vowels.length === 0) {
      syllables.push({ text: word, onset: word, vowel: '', coda: '', weight: 1 });
      continue;
    }
    vowels.forEach(([start, end], position) => {
      const previousEnd = position > 0 ? vowels[position - 1][1] : 0;
      const nextStart = position + 1 < vowels.length ? vowels[position + 1][0] : word.length;
      let onset = word.slice(previousEnd, start);
      let coda = word.slice(end, nextStart);
      if (position + 1 < vowels.length && coda.length === 1) {
        // A single consonant between vowels belongs to the next onset.
        onset = coda;
        coda = '';
      }
      const vowel = word.slice(start, end);
      const weight = vowel.length > 1 || coda.length >= 2 || /[aeo]/.test(vowel) ? 1 : 0.4;
      syllables.push({ text: onset + vowel + coda, onset, vowel, coda, weight });
    });
  }
  return syllables;
}

const OPENNESS: Record<string, number> = { a: 1, o: 0.9, e: 0.72, u: 0.68, i: 0.5, y: 0.4 };

/** How open and easy to sustain a vowel is, 0..1. */
export function vowelOpenness(vowel: string): number {
  const first = String(vowel ?? '').charAt(0);
  return OPENNESS[first] ?? 0.6;
}

export interface Placement {
  syllable: string;
  step: number;
  matra: number;
  strength: number;
  openness: number;
}

export interface AlignmentOptions {
  tala?: Tala;
  /** Grid steps per matra: 1 matra, 2 eighths, 4 sixteenths. */
  subdivision?: number;
  /** Melody MIDI note at each syllable, optional. */
  melodyMidi?: number[];
}

export interface ProsodyReport {
  score: number;
  tala: Tala;
  subdivision: number;
  syllables: Syllable[];
  placements: Placement[];
  issues: string[];
}

function octaveForMidi(midi: number): number {
  const name = Note.fromMidi(Math.max(0, Math.min(127, Math.round(midi))));
  return Note.octave(name) ?? 4;
}

/**
 * Greedy left-to-right placement: heavy or very open syllables jump to the
 * next strong matra when there is room, everything else takes the next step.
 */
export function alignSyllables(
  syllables: Syllable[],
  options: AlignmentOptions = {},
): Placement[] {
  const tala = options.tala ?? TALAS[0];
  const subdivision = Math.max(1, Math.min(4, Math.round(options.subdivision ?? 1)));
  const totalSteps = tala.matras * subdivision;
  const strengthAt = (step: number): number => talaStrength(tala, Math.floor(step / subdivision));
  const strongSteps: number[] = [];
  for (let step = 0; step < totalSteps; step++) {
    if (strengthAt(step) > 0) strongSteps.push(step);
  }
  const placements: Placement[] = [];
  let cursor = 0;
  syllables.forEach((syllable, index) => {
    const remaining = syllables.length - index;
    const stepsLeft = totalSteps - cursor;
    const wantsStrong = syllable.weight >= 0.9 || vowelOpenness(syllable.vowel) >= 0.85;
    const strong = strongSteps.find((step) => step >= cursor);
    let step = cursor;
    if (wantsStrong && strong !== undefined && strong - cursor <= Math.max(1, Math.floor(stepsLeft / remaining) - 1 + subdivision)) {
      step = strong;
    }
    // Never run past the cycle; wrap into the next one if the line is long.
    step = step % totalSteps;
    placements.push({
      syllable: syllable.text,
      step,
      matra: Math.floor(step / subdivision),
      strength: strengthAt(step),
      openness: vowelOpenness(syllable.vowel),
    });
    cursor = (step + 1) % totalSteps === 0 ? 0 : step + 1;
    if (cursor >= totalSteps) cursor = 0;
  });
  return placements;
}

/** Judge a lyric line against a tala and optional melody register. */
export function scoreProsody(
  line: string,
  options: AlignmentOptions = {},
): ProsodyReport {
  const tala = options.tala ?? TALAS[0];
  const subdivision = Math.max(1, Math.min(4, Math.round(options.subdivision ?? 1)));
  const syllables = splitSyllables(line);
  const placements = alignSyllables(syllables, { ...options, tala, subdivision });
  const issues: string[] = [];

  let alignment = 0;
  let weightTotal = 0;
  placements.forEach((placement, index) => {
    const weight = syllables[index]?.weight ?? 0.5;
    weightTotal += weight;
    alignment += (placement.strength / 2) * weight;
  });
  const alignmentScore = weightTotal > 0 ? alignment / weightTotal : 0;

  let penalty = 0;
  placements.forEach((placement, index) => {
    const syllable = syllables[index];
    if (!syllable) return;
    if (subdivision >= 4 && syllable.onset.length >= 2 && placement.strength === 0) {
      penalty += 0.09;
      if (issues.length < 3) issues.push(`"${syllable.text}" crowds a fast beat with a consonant cluster.`);
    }
    const midi = options.melodyMidi?.[index];
    if (typeof midi === 'number' && midi >= 72 && placement.openness < 0.55) {
      penalty += 0.08;
      if (issues.length < 3) issues.push(`"${syllable.text}" is a closed vowel on a high note (${octaveForMidi(midi)}th octave).`);
    }
  });

  const score = Math.max(0, Math.min(1, 0.5 + alignmentScore * 0.42 - penalty));
  if (issues.length === 0) issues.push('Every syllable sits comfortably on the cycle.');
  return { score, tala, subdivision, syllables, placements, issues };
}
