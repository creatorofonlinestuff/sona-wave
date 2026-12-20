import { getScale } from './harmony';
import { TrackNote } from './producer';
import { mulberry32 } from './random';

export type JugalbandiMode = 'answer' | 'tihai';

export interface JugalbandiInput {
  call: TrackNote[];
  scaleId: string;
  rootMidi: number;
  seed?: number;
  grid?: number;
  mode?: JugalbandiMode;
}

export interface JugalbandiAnswer {
  phrase: TrackNote[];
  mode: JugalbandiMode;
  samStep: number;
  summary: string;
  callSpan: number;
}

export interface CallAnalysis {
  noteCount: number;
  pitchClasses: number[];
  ascending: boolean;
  span: number;
  restingMidi: number;
  density: number;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function analyzeCall(call: TrackNote[], rootMidi: number): CallAnalysis {
  const sorted = [...call].sort((a, b) => a.step - b.step || a.midi - b.midi);
  const first = sorted[0]?.midi ?? rootMidi;
  const last = sorted[sorted.length - 1]?.midi ?? rootMidi;
  const span = sorted.length > 1 ? Math.max(...sorted.map((note) => note.midi)) - Math.min(...sorted.map((note) => note.midi)) : 0;
  return {
    noteCount: sorted.length,
    pitchClasses: [...new Set(sorted.map((note) => ((note.midi - rootMidi) % 12 + 12) % 12))],
    ascending: last >= first,
    span,
    restingMidi: last,
    density: sorted.length === 0 ? 0 : Math.min(1, sorted.length / 16),
  };
}

function scalePool(scaleId: string, rootMidi: number): number[] {
  const scale = getScale(scaleId);
  const pool = new Set<number>();
  for (let octave = -1; octave <= 2; octave++) {
    for (const interval of scale.intervals) pool.add(rootMidi + octave * 12 + interval);
  }
  return [...pool].sort((a, b) => a - b);
}

function snapToPool(midi: number, pool: number[]): number {
  let best = pool[0] ?? midi;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of pool) {
    const distance = Math.abs(candidate - midi);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}

function degreeIndex(midi: number, rootMidi: number, intervals: number[]): number {
  const relative = midi - rootMidi;
  const octave = Math.floor(relative / 12);
  const pc = ((relative % 12) + 12) % 12;
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  intervals.forEach((interval, index) => {
    const distance = Math.abs(interval - pc);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  });
  return best + octave * intervals.length;
}

function degreeToMidi(degree: number, rootMidi: number, intervals: number[]): number {
  const length = intervals.length;
  const octave = Math.floor(degree / length);
  const index = ((degree % length) + length) % length;
  return rootMidi + octave * 12 + intervals[index];
}

function makeNote(step: number, midi: number, length: number, velocity: number): TrackNote {
  return { step: Math.max(0, step), midi, length: Math.max(1, length), velocity, offset: 0 };
}

export function generateJugalbandiAnswer(input: JugalbandiInput): JugalbandiAnswer {
  const grid = Math.max(16, input.grid ?? 64);
  const seed = input.seed ?? 1;
  const mode = input.mode ?? 'answer';
  const scale = getScale(input.scaleId);
  const intervals = scale.intervals;
  const pool = scalePool(input.scaleId, input.rootMidi);
  const rand = mulberry32((seed * 2654435761 + input.call.length * 97) >>> 0);
  const analysis = analyzeCall(input.call, input.rootMidi);
  const sorted = [...input.call].sort((a, b) => a.step - b.step).filter((note) => note.step < grid);
  const callSpan = sorted.length > 0 ? Math.min(grid, Math.max(...sorted.map((note) => note.step + note.length))) : 0;

  const degrees = sorted.map((note) => degreeIndex(note.midi, input.rootMidi, intervals));
  const center = degrees.length > 0 ? Math.round(median(degrees)) : intervals.length - 1;
  const direction = analysis.ascending ? -1 : 1;

  const rhythm = [...new Set(sorted.map((note) => note.step))].slice(0, 12);
  const fallbackRhythm = [2, 6, 10, 14, 20, 24, 30, 36, 42, 48, 54, 60];
  const skeleton = rhythm.length >= 3 ? rhythm : fallbackRhythm;

  const phrase: TrackNote[] = [];

  if (mode === 'tihai') {
    const motifDegrees = [
      center + direction,
      center + 2 * direction,
      center,
      0,
    ].map((degree) => Math.round(degree));
    const motifLengths = [1, 1, 2, 2];
    const motifSpan = motifLengths.reduce((sum, value) => sum + value, 0);
    const spacing = Math.max(motifSpan, Math.floor((grid - motifSpan) / 2));
    for (let repeat = 0; repeat < 3; repeat++) {
      let step = repeat * spacing;
      motifDegrees.forEach((degree, index) => {
        const midi = snapToPool(degreeToMidi(degree, input.rootMidi, intervals), pool);
        const length = motifLengths[index];
        phrase.push(makeNote(step, midi, length, 92 + repeat * 6 + index * 2));
        step += length;
      });
    }
  } else {
    const count = Math.max(5, Math.min(10, skeleton.length));
    let degree = degrees.length > 0 ? degrees[degrees.length - 1] : 0;
    for (let index = 0; index < count; index++) {
      const step = skeleton[index % skeleton.length] + (index >= skeleton.length ? 2 : 0);
      if (step >= grid - 2) break;
      const contour = index === count - 1 ? 0 : direction * (index % 3 === 2 ? -1 : 1);
      const jitter = Math.floor(rand() * 3) - 1;
      degree = degree + contour + jitter;
      degree = Math.max(-intervals.length, Math.min(intervals.length * 2, degree));
      if (index === Math.floor(count / 2)) degree += direction;
      const midi = snapToPool(degreeToMidi(degree, input.rootMidi, intervals), pool);
      phrase.push(makeNote(step, midi, index % 4 === 3 ? 2 : 1, 82 + Math.floor(rand() * 20)));
    }
    const last = phrase[phrase.length - 1];
    if (!last) {
      phrase.push(makeNote(0, input.rootMidi, 2, 88));
    } else {
      last.midi = snapToPool(input.rootMidi, pool);
      last.length = Math.max(2, last.length);
    }
  }

  const deduped = new Map<number, TrackNote>();
  for (const note of phrase) {
    const step = Math.min(grid - 1, note.step);
    if (!deduped.has(step)) deduped.set(step, { ...note, step });
  }
  const finalPhrase = [...deduped.values()].sort((a, b) => a.step - b.step);

  return {
    phrase: finalPhrase,
    mode,
    samStep: grid,
    summary:
      mode === 'tihai'
        ? `Tihai · 3× motif · ${scale.name} · lands on sam`
        : `Raga answer · ${scale.name} · ${finalPhrase.length} notes · resolves to Sa`,
    callSpan,
  };
}
