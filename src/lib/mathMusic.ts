import { getScale, scaleMidi } from './harmony';
import { Arrangement, DrumPattern, TrackNote, generateArrangement } from './producer';
import { hashString, mulberry32 } from './random';

export type MathModel = 'markov' | 'euclidean' | 'logistic' | 'l-system' | 'golden';

export interface MathModelInfo {
  id: MathModel;
  label: string;
  blurb: string;
}

export const MATH_MODELS: MathModelInfo[] = [
  { id: 'markov', label: 'Markov walk', blurb: 'First-order transition matrix' },
  { id: 'euclidean', label: 'Euclidean rhythm', blurb: 'Maximally even onsets' },
  { id: 'logistic', label: 'Logistic chaos', blurb: 'x → r·x(1 − x)' },
  { id: 'l-system', label: 'L-system motif', blurb: 'Grammar rewriting' },
  { id: 'golden', label: 'Golden canon', blurb: 'φ spacing + Fibonacci' },
];

export interface MathMusicParams {
  model: MathModel;
  seed: number;
  density: number;
  chaos: number;
}

export interface MathMusicResult {
  arrangement: Arrangement;
  model: MathModel;
  title: string;
  summary: string;
  formula: string;
}

export const PHI = (1 + Math.sqrt(5)) / 2;

const MODEL_SCALE: Record<MathModel, string> = {
  markov: 'yaman',
  euclidean: 'kafi',
  logistic: 'harmonic-minor',
  'l-system': 'dorian',
  golden: 'major',
};

export function euclideanRhythm(pulses: number, steps: number, rotation = 0): number[] {
  const pattern = new Array<number>(steps).fill(0);
  if (pulses <= 0 || steps <= 0) return pattern;
  let bucket = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      pattern[i] = 1;
    }
  }
  const firstOnset = pattern.indexOf(1);
  const anchored =
    firstOnset > 0 ? pattern.map((_, index) => pattern[(index + firstOnset) % steps]) : pattern;
  if (rotation === 0) return anchored;
  return anchored.map((_, index) => anchored[(index - rotation + steps * 2) % steps]);
}

export function markovWalk(size: number, steps: number, rng: () => number): number[] {
  const matrix = Array.from({ length: size }, (_, from) => {
    const row = Array.from(
      { length: size },
      (_, to) => Math.exp(-Math.abs(from - to) * 0.85) + (to === 0 ? 0.12 : 0),
    );
    const total = row.reduce((sum, value) => sum + value, 0);
    return row.map((value) => value / total);
  });

  let state = Math.floor(rng() * size);
  const walk: number[] = [];
  for (let i = 0; i < steps; i++) {
    walk.push(state);
    const row = matrix[state];
    let draw = rng();
    let next = 0;
    while (draw > row[next] && next < size - 1) {
      draw -= row[next];
      next++;
    }
    state = next;
  }
  return walk;
}

export function logisticSequence(initial: number, r: number, count: number): number[] {
  let x = Math.min(0.95, Math.max(0.05, initial));
  const values: number[] = [];
  for (let i = 0; i < count; i++) {
    x = r * x * (1 - x);
    values.push(x);
  }
  return values;
}

export function expandLSystem(
  axiom: string,
  rules: Record<string, string>,
  iterations: number,
): string {
  let value = axiom;
  for (let i = 0; i < iterations; i++) {
    let next = '';
    for (const symbol of value) next += rules[symbol] ?? symbol;
    value = next;
    if (value.length > 4000) break;
  }
  return value;
}

export function fibonacci(n: number): number {
  let a = 0;
  let b = 1;
  for (let i = 0; i < n; i++) {
    const next = a + b;
    a = b;
    b = next;
  }
  return a;
}

export function goldenPositions(count: number, steps = 16): number[] {
  return Array.from({ length: count }, (_, index) =>
    Math.floor((((index + 1) * PHI) % 1) * steps),
  );
}

function trackNote(step: number, midi: number, length: number, velocity: number): TrackNote {
  return { step, midi, length, velocity, offset: 0 };
}

function drumPattern(
  kick: number[],
  snare: number[],
  hat: number[],
  tabla: number[],
): DrumPattern {
  const velocity = (pattern: number[], level: number) =>
    pattern.map((hit) => (hit ? level : 0));
  return {
    kick: velocity(kick, 0.9),
    snare: velocity(snare, 0.62),
    hat: velocity(hat, 0.34),
    tabla: velocity(tabla, 0.48),
  };
}

export function generateMathArrangement({
  model,
  seed,
  density,
  chaos,
}: MathMusicParams): MathMusicResult {
  const rng = mulberry32(
    hashString(`${model}|${seed}|${density.toFixed(2)}|${chaos.toFixed(2)}`),
  );
  const base = generateArrangement('midnight studio sketch', Math.max(1, seed), {
    scaleId: MODEL_SCALE[model],
    rootMidi: 60 + (((seed % 12) + 12) % 12),
  });
  const scale = getScale(base.scaleId);
  const root = base.rootMidi;
  const progression = base.progression;
  const densityAmount = Math.max(0, Math.min(1, density));

  let melody: TrackNote[] = [];
  let bass: TrackNote[] = [];
  let drums: DrumPattern = base.drums;
  let title = '';
  let summary = '';
  let formula = '';

  if (model === 'markov') {
    const walk = markovWalk(scale.intervals.length, 16, rng);
    walk.forEach((degree, step) => {
      if (rng() > 0.35 + densityAmount * 0.55) return;
      melody.push(
        trackNote(
          step,
          scaleMidi(scale, degree + 7, root),
          rng() > 0.72 ? 2 : 1,
          70 + Math.floor(rng() * 28),
        ),
      );
    });
    bass = [0, 4, 8, 12].map((step, index) =>
      trackNote(step, progression[index % progression.length].rootMidi - 24, 3, 92),
    );
    drums = drumPattern(
      euclideanRhythm(4, 16),
      euclideanRhythm(3, 16, 4),
      euclideanRhythm(6 + Math.round(densityAmount * 4), 16, 2),
      euclideanRhythm(4, 16, 6),
    );
    title = 'Markov Nocturne';
    summary =
      'Each note picks the next scale degree from an exponential-decay transition matrix, so phrases drift but keep resolving home.';
    formula = 'P(dₙ₊₁ = j | dₙ = i) ∝ e^(−0.85·|i − j|)';
  } else if (model === 'euclidean') {
    const pulses = 3 + Math.round(densityAmount * 6);
    const rotation = Math.floor(rng() * 16);
    const gates = euclideanRhythm(pulses, 16, rotation);
    gates.forEach((hit, step) => {
      if (!hit) return;
      melody.push(trackNote(step, scaleMidi(scale, (step % 7) + 7, root), 1, 68 + ((step * 7) % 30)));
    });
    bass = euclideanRhythm(4, 16).flatMap((hit, step) =>
      hit
        ? [trackNote(step, progression[Math.floor(step / 4) % progression.length].rootMidi - 24, 2, 90)]
        : [],
    );
    drums = drumPattern(
      euclideanRhythm(4, 16),
      euclideanRhythm(3, 16, 4),
      euclideanRhythm(8, 16, 2),
      euclideanRhythm(5, 16, 6),
    );
    title = 'Euclidean Pulse';
    summary =
      'Onsets are spread as evenly as possible across the bar - the same math behind West African bell patterns and tabla theka.';
    formula = 'E(k, n): k onsets over n steps, maximally even (Bjorklund)';
  } else if (model === 'logistic') {
    const r = 3.2 + chaos * 0.8;
    const values = logisticSequence(0.18 + (seed % 17) / 40, r, 16);
    values.forEach((x, step) => {
      const degree = Math.min(scale.intervals.length - 1, Math.floor(x * scale.intervals.length));
      if (x > 0.28) {
        melody.push(
          trackNote(step, scaleMidi(scale, degree + 7, root), x > 0.7 ? 2 : 1, Math.round(55 + x * 70)),
        );
      }
    });
    bass = [0, 6, 8, 14].map((step, index) =>
      trackNote(step, progression[(index + 1) % progression.length].rootMidi - 24, 1, 86),
    );
    drums = drumPattern(
      values.map((x) => (x > 0.74 ? 1 : 0)),
      values.map((x, index) => (x > 0.6 && index % 4 === 0 ? 1 : 0)),
      euclideanRhythm(6, 16, 2),
      values.map((x) => (x > 0.82 ? 1 : 0)),
    );
    title = 'Logistic Bloom';
    summary =
      'A chaotic map seeds pitch, dynamics and drum gates; a tiny change in the seed blooms into a completely different groove.';
    formula = 'xₙ₊₁ = r·xₙ(1 − xₙ), r = 3.2 + 0.8·chaos';
  } else if (model === 'l-system') {
    const iterations = 2 + Math.round(densityAmount * 2);
    const sequence = expandLSystem('M', { M: 'M L M', L: 'R M' }, iterations);
    let degree = 4;
    let step = 0;
    for (const symbol of sequence) {
      if (step >= 16) break;
      if (symbol === 'M') {
        melody.push(trackNote(step, scaleMidi(scale, degree + 7, root), 1, 68 + ((step * 3) % 30)));
        step++;
      } else if (symbol === 'L') {
        degree += 1;
      } else if (symbol === 'R') {
        degree -= 1;
      }
    }
    bass = [0, 6, 8, 14].map((stepIndex, index) =>
      trackNote(stepIndex, progression[index % progression.length].rootMidi - 24, 1, 86),
    );
    drums = drumPattern(
      euclideanRhythm(4, 16),
      euclideanRhythm(2, 16, 4),
      euclideanRhythm(7, 16, 2),
      euclideanRhythm(3, 16, 10),
    );
    title = 'L-System Canon';
    summary =
      'A tiny grammar rewrites itself into a fractal motif; M sounds a note while L and R bend the scale degree.';
    formula = `M → M L M, L → R M · ${iterations} rewrites`;
  } else {
    const positions = [...new Set(goldenPositions(8 + Math.round(densityAmount * 8), 16))].sort(
      (a, b) => a - b,
    );
    positions.forEach((step, index) => {
      melody.push(
        trackNote(
          step,
          scaleMidi(scale, (fibonacci(index + 2) % 7) + 7, root),
          fibonacci(index + 1) % 3 === 0 ? 2 : 1,
          66 + (fibonacci(index + 3) % 38),
        ),
      );
    });
    bass = [0, 5, 8, 13].map((step, index) =>
      trackNote(step, progression[index % progression.length].rootMidi - 24, 2, 88),
    );
    drums = drumPattern(
      Array.from({ length: 16 }, (_, step) => (positions.includes(step) ? 1 : 0)),
      euclideanRhythm(3, 16, 4),
      euclideanRhythm(8, 16, 2),
      euclideanRhythm(4, 16, 9),
    );
    title = 'Golden Canon';
    summary =
      'Golden-ratio spacing and Fibonacci pitch classes produce a canon that never quite repeats.';
    formula = 'φ = (1 + √5)/2 · onsetᵢ = ⌊16·{iφ}⌋ · pitchᵢ = Fᵢ mod 7';
  }

  if (melody.length === 0) {
    melody.push(trackNote(0, scaleMidi(scale, 7, root), 2, 80));
  }

  const arrangement: Arrangement = {
    ...base,
    title,
    melody,
    bass,
    drums,
    tags: [...base.tags.filter((tag) => tag !== 'sketch'), model, scale.name],
  };

  return { arrangement, model, title, summary, formula };
}
