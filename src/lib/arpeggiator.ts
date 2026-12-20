import { ScaleDef, scaleMidi } from './harmony';
import { TrackNote } from './producer';
import { hashString, mulberry32 } from './random';

export type ArpMode = 'up' | 'down' | 'converge' | 'euclidean' | 'aroha' | 'avaroha';

export interface ArpModeInfo {
  id: ArpMode;
  label: string;
  blurb: string;
}

export const ARP_MODES: ArpModeInfo[] = [
  { id: 'up', label: 'Up', blurb: 'ascending chord tones' },
  { id: 'down', label: 'Down', blurb: 'descending chord tones' },
  { id: 'converge', label: 'Converge', blurb: 'outside-in' },
  { id: 'euclidean', label: 'Euclidean', blurb: 'maximally even gates' },
  { id: 'aroha', label: 'Aroha', blurb: 'raga ascending contour' },
  { id: 'avaroha', label: 'Avaroha', blurb: 'raga descending contour' },
];

export interface ArpParams {
  mode: ArpMode;
  octaves: number;
  steps: number;
  gate: number;
  euclideanPulses: number;
  /** Second Euclidean layer for true polyrhythm (0 = off). */
  polyPulses: number;
}

export const DEFAULT_ARP_PARAMS: ArpParams = {
  mode: 'up',
  octaves: 1,
  steps: 16,
  gate: 0.5,
  euclideanPulses: 5,
  polyPulses: 0,
};

export interface ArpEvent {
  step: number;
  midi: number;
  velocity: number;
  gate: number;
}

export function arohaContour(scale: ScaleDef, rootMidi: number, octaves = 1): number[] {
  const count = scale.intervals.length * octaves + 1;
  return Array.from({ length: count }, (_, index) => scaleMidi(scale, index, rootMidi));
}

export function avarohaContour(scale: ScaleDef, rootMidi: number, octaves = 1): number[] {
  return arohaContour(scale, rootMidi, octaves).reverse();
}

export function euclideanGates(pulses: number, steps: number): boolean[] {
  const pattern = new Array<number>(steps).fill(0);
  let bucket = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      pattern[i] = 1;
    }
  }
  const first = pattern.indexOf(1);
  const anchored =
    first > 0 ? pattern.map((_, index) => pattern[(index + first) % steps]) : pattern;
  return anchored.map((value) => value === 1);
}

/** Union of a primary and secondary Euclidean layer, with accent flags. */
export function polyrhythmLayers(
  primaryPulses: number,
  secondaryPulses: number,
  steps: number,
): { gates: boolean[]; accents: boolean[] } {
  const primary = euclideanGates(Math.max(1, Math.min(steps, primaryPulses)), steps);
  const secondary =
    secondaryPulses > 0
      ? euclideanGates(Math.max(1, Math.min(steps, secondaryPulses)), steps)
      : new Array<boolean>(steps).fill(false);
  return {
    gates: primary.map((on, step) => on || secondary[step]),
    accents: primary.map((on, step) => on && secondary[step]),
  };
}

export function buildArpSequence(notes: number[], params: ArpParams): ArpEvent[] {
  const sorted = [...new Set(notes)].sort((a, b) => a - b);
  if (sorted.length === 0) return [];

  const octaves = Math.max(1, Math.min(4, params.octaves));
  const expanded: number[] = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const note of sorted) expanded.push(note + octave * 12);
  }

  const steps = Math.max(4, Math.min(32, params.steps));
  const gate = Math.max(0.1, Math.min(1, params.gate));

  const { gates, accents } = polyrhythmLayers(
    params.euclideanPulses,
    params.polyPulses,
    steps,
  );

  if (params.mode === 'euclidean') {
    let cursor = 0;
    const events: ArpEvent[] = [];
    gates.forEach((on, step) => {
      if (!on) return;
      events.push({
        step,
        midi: expanded[cursor % expanded.length],
        velocity: accents[step] ? 112 : step % 4 === 0 ? 96 : 74,
        gate,
      });
      cursor += 1;
    });
    return events;
  }

  let order: number[];
  if (params.mode === 'down' || params.mode === 'avaroha') {
    order = [...expanded].reverse();
  } else if (params.mode === 'converge') {
    order = [];
    let low = 0;
    let high = expanded.length - 1;
    while (low <= high) {
      order.push(expanded[low++]);
      if (low <= high) order.push(expanded[high--]);
    }
  } else {
    order = expanded;
  }

  return Array.from({ length: steps }, (_, step) => ({
    step,
    midi: order[step % order.length],
    velocity: Math.min(
      127,
      (step % 4 === 0 ? 96 : 72 + ((step * 5) % 18)) + (accents[step] ? 18 : 0),
    ),
    gate,
  }));
}

export function generatePakad(scale: ScaleDef, rootMidi: number, seed = 1): TrackNote[] {
  const rng = mulberry32(hashString(`pakad:${scale.id}:${rootMidi}:${seed}`));
  const motif = [0, 2, 4, 3, 2, 4, 5, 7, 4, 2, 0];
  return motif.map((degree, step) => {
    const lift = rng() < 0.16 ? 7 : 0;
    return {
      step,
      midi: scaleMidi(scale, degree + lift, rootMidi),
      length: rng() < 0.28 ? 2 : 1,
      velocity: 64 + Math.floor(rng() * 32),
      offset: (rng() - 0.5) * 0.03,
    };
  });
}
