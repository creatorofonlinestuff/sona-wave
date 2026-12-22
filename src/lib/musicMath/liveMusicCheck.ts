/**
 * Real-time "Music Check" diagnostics: vivadi / off-scale detection, parallel
 * perfect intervals, voice-leading leaps, tuning drift in cents and rhythmic
 * timing jitter. Pure functions so the UI can run them on every note event.
 */

import type { CheckIssue } from '../musicCheck';
import { centsBetween, mod } from './pitchAlgebra';

export interface NoteEvent {
  midi: number;
  timeMs: number;
  velocity?: number;
  durationMs?: number;
}

export type LiveFixKind = 'snap-scale' | 'revoice' | 'quantize' | 'retune';

export interface LiveFix {
  kind: LiveFixKind;
  label: string;
  detail: string;
}

export interface LiveCheckIssue extends CheckIssue {
  fix?: LiveFix;
}

/** Pitch classes of a note stream that lie outside the scale (vivadi). */
export function vivadiNotes(pcs: number[], scaleIntervals: number[], rootPc = 0): number[] {
  const allowed = new Set(scaleIntervals.map((interval) => mod(rootPc + interval)));
  return [...new Set(pcs.map((pc) => mod(pc)))].filter((pc) => !allowed.has(pc));
}

export interface ParallelPerfect {
  fromChord: number;
  toChord: number;
  kind: 'fifth' | 'octave';
  voices: [number, number];
  fromInterval: number;
  toInterval: number;
}

/** Parallel fifths/octaves between adjacent chords, pairing voices by index. */
export function parallelPerfects(chords: number[][]): ParallelPerfect[] {
  const found: ParallelPerfect[] = [];
  for (let index = 1; index < chords.length; index++) {
    const previous = [...chords[index - 1]].sort((a, b) => a - b);
    const current = [...chords[index]].sort((a, b) => a - b);
    const size = Math.min(previous.length, current.length);
    for (let a = 0; a < size; a++) {
      for (let b = a + 1; b < size; b++) {
        const motionA = Math.sign(current[a] - previous[a]);
        const motionB = Math.sign(current[b] - previous[b]);
        if (motionA === 0 || motionA !== motionB) continue;
        const fromInterval = mod(previous[b] - previous[a]);
        const toInterval = mod(current[b] - current[a]);
        if (fromInterval !== toInterval) continue;
        if (fromInterval === 7) {
          found.push({ fromChord: index - 1, toChord: index, kind: 'fifth', voices: [a, b], fromInterval, toInterval });
        } else if (fromInterval === 0) {
          found.push({ fromChord: index - 1, toChord: index, kind: 'octave', voices: [a, b], fromInterval, toInterval });
        }
      }
    }
  }
  return found;
}

export interface VoiceLeadingReport {
  total: number;
  maxLeap: number;
  leaps: number[];
  average: number;
}

/** Sum, max and per-voice absolute motion between two voicings. */
export function voiceLeadingDistance(previous: number[], next: number[]): VoiceLeadingReport {
  const a = [...previous].sort((x, y) => x - y);
  const b = [...next].sort((x, y) => x - y);
  const size = Math.min(a.length, b.length);
  const leaps: number[] = [];
  for (let i = 0; i < size; i++) leaps.push(Math.abs(b[i] - a[i]));
  const total = leaps.reduce((sum, leap) => sum + leap, 0);
  return {
    total,
    maxLeap: leaps.length > 0 ? Math.max(...leaps) : 0,
    leaps,
    average: leaps.length > 0 ? total / leaps.length : 0,
  };
}

export interface TuningDrift {
  meanCents: number;
  maxCents: number;
  stdCents: number;
  deviations: number[];
}

/** Cent deviation between measured and expected frequencies. */
export function tuningDrift(measuredHz: number[], expectedHz: number[]): TuningDrift {
  const size = Math.min(measuredHz.length, expectedHz.length);
  const deviations: number[] = [];
  for (let i = 0; i < size; i++) {
    if (measuredHz[i] > 0 && expectedHz[i] > 0) {
      deviations.push(centsBetween(expectedHz[i], measuredHz[i]));
    }
  }
  if (deviations.length === 0) return { meanCents: 0, maxCents: 0, stdCents: 0, deviations: [] };
  const mean = deviations.reduce((sum, value) => sum + value, 0) / deviations.length;
  const variance =
    deviations.reduce((sum, value) => sum + (value - mean) ** 2, 0) / deviations.length;
  return {
    meanCents: mean,
    maxCents: Math.max(...deviations.map(Math.abs)),
    stdCents: Math.sqrt(variance),
    deviations,
  };
}

export interface TimingJitter {
  meanOffsetMs: number;
  meanAbsoluteMs: number;
  stdMs: number;
  maxMs: number;
  offsets: number[];
}

/** Deviation of event times from the nearest rhythmic grid line. */
export function timingJitter(timesMs: number[], gridMs: number): TimingJitter {
  if (gridMs <= 0 || timesMs.length === 0) {
    return { meanOffsetMs: 0, meanAbsoluteMs: 0, stdMs: 0, maxMs: 0, offsets: [] };
  }
  const offsets = timesMs.map((time) => time - Math.round(time / gridMs) * gridMs);
  const mean = offsets.reduce((sum, value) => sum + value, 0) / offsets.length;
  const variance =
    offsets.reduce((sum, value) => sum + (value - mean) ** 2, 0) / offsets.length;
  return {
    meanOffsetMs: mean,
    meanAbsoluteMs: offsets.reduce((sum, value) => sum + Math.abs(value), 0) / offsets.length,
    stdMs: Math.sqrt(variance),
    maxMs: Math.max(...offsets.map(Math.abs)),
    offsets,
  };
}

/** Cluster near-simultaneous note events into chord onsets. */
export function groupNoteEvents(events: NoteEvent[], windowMs = 35): number[][] {
  const sorted = [...events].sort((a, b) => a.timeMs - b.timeMs);
  const chords: number[][] = [];
  let current: number[] = [];
  let anchor = Number.NEGATIVE_INFINITY;
  for (const event of sorted) {
    if (event.timeMs - anchor > windowMs && current.length > 0) {
      chords.push(current);
      current = [];
    }
    if (current.length === 0) anchor = event.timeMs;
    current.push(event.midi);
  }
  if (current.length > 0) chords.push(current);
  return chords;
}

export interface LiveCheckInput {
  notes: NoteEvent[];
  heldNotes?: number[];
  scaleIntervals: number[];
  rootMidi?: number;
  gridMs?: number;
  measuredHz?: number[];
  expectedHz?: number[];
}

/**
 * Run every live diagnostic and return plain-language issues with optional
 * one-click fixes. An empty result is never returned: a passing card is added.
 */
export function runLiveMusicCheck({
  notes,
  heldNotes = [],
  scaleIntervals,
  rootMidi = 60,
  gridMs,
  measuredHz = [],
  expectedHz = [],
}: LiveCheckInput): LiveCheckIssue[] {
  const issues: LiveCheckIssue[] = [];
  const rootPc = mod(rootMidi);

  if (notes.length === 0 && heldNotes.length === 0) {
    return [
      {
        id: 'live-idle',
        severity: 'info',
        title: 'Play the piano or guitar to start the live check',
        detail:
          'Scale membership, parallel perfects, leap distance, tuning drift and timing jitter all update on each note.',
        how: 'Vivadi = pitch class not in the active raga/thaat; jitter = deviation from the nearest rhythmic grid line.',
      },
    ];
  }

  const playedPcs = [...heldNotes, ...notes.map((note) => note.midi)].map((midi) => mod(midi));
  const offScale = vivadiNotes(playedPcs, scaleIntervals, rootPc);
  if (offScale.length > 0) {
    issues.push({
      id: 'live-vivadi',
      severity: 'warn',
      title: `${offScale.length} vivadi / off-scale pitch class${offScale.length > 1 ? 'es' : ''}`,
      detail: `Pitch classes ${offScale.join(', ')} sit outside the active scale - they read as tension, not error, in raga phrasing.`,
      how: 'A swara is vivadi when its pitch class is absent from the scale interval set transposed to the tonic.',
      fix: {
        kind: 'snap-scale',
        label: 'Snap to nearest scale tone',
        detail: 'Quantise the flagged notes to the closest swara of the active scale.',
      },
    });
  } else {
    issues.push({
      id: 'live-in-scale',
      severity: 'ok',
      title: 'Every played note is in scale',
      detail: 'No vivadi pitch classes in the current phrase.',
    });
  }

  const chords = groupNoteEvents(notes);
  const parallels = parallelPerfects(chords);
  if (parallels.length > 0) {
    const fifths = parallels.filter((item) => item.kind === 'fifth').length;
    const octaves = parallels.length - fifths;
    issues.push({
      id: 'live-parallels',
      severity: 'info',
      title: `${fifths} parallel fifth${fifths === 1 ? '' : 's'} · ${octaves} parallel octave${octaves === 1 ? '' : 's'}`,
      detail:
        'Perfect parallels are idiomatic in raga, rock and power chords - smooth them only for strict counterpoint.',
      how: 'Two voices moving in the same direction while preserving interval class 0 (octave) or 7 (fifth).',
      fix: {
        kind: 'revoice',
        label: 'Revoice the upper voice',
        detail: 'Move the upper voice by step in the opposite direction.',
      },
    });
  }

  if (chords.length >= 2) {
    let worst = 0;
    let worstPair = 0;
    for (let i = 1; i < chords.length; i++) {
      const report = voiceLeadingDistance(chords[i - 1], chords[i]);
      if (report.maxLeap > worst) {
        worst = report.maxLeap;
        worstPair = i;
      }
    }
    if (worst > 12) {
      issues.push({
        id: 'live-leap',
        severity: 'info',
        title: `Large voice-leading leap · ${worst} semitones`,
        detail: `Voices jump ${worst} semitones between chord ${worstPair} and ${worstPair + 1}. A passing tone or inversion would connect them.`,
        how: 'Leap = max |next[i] - previous[i]| after sorting each voicing by pitch.',
        fix: {
          kind: 'revoice',
          label: 'Find a closer inversion',
          detail: 'Choose the inversion with the smallest total voice motion.',
        },
      });
    }
  }

  const drift = tuningDrift(measuredHz, expectedHz);
  if (drift.deviations.length > 0) {
    if (Math.abs(drift.meanCents) > 10 || drift.maxCents > 20) {
      issues.push({
        id: 'live-tuning',
        severity: 'warn',
        title: `Tuning drift · ${drift.meanCents > 0 ? '+' : ''}${drift.meanCents.toFixed(1)}¢`,
        detail: `Worst deviation ${drift.maxCents.toFixed(1)}¢ (σ ${drift.stdCents.toFixed(1)}¢). Check the instrument tuning or intonation.`,
        how: 'Δc = 1200 log2(f_measured / f_expected), averaged over matched partials.',
        fix: {
          kind: 'retune',
          label: 'Retune to just shruti',
          detail: 'Snap frequencies to the nearest 22-shruti ratio.',
        },
      });
    } else {
      issues.push({
        id: 'live-tuning-ok',
        severity: 'ok',
        title: `Tuning locked · ${drift.meanCents > 0 ? '+' : ''}${drift.meanCents.toFixed(1)}¢`,
        detail: `Max ${drift.maxCents.toFixed(1)}¢ across ${drift.deviations.length} partials.`,
      });
    }
  }

  if (gridMs && notes.length >= 4) {
    const jitter = timingJitter(notes.map((note) => note.timeMs), gridMs);
    if (jitter.stdMs > 20 || jitter.maxMs > 45) {
      issues.push({
        id: 'live-jitter',
        severity: 'info',
        title: `Timing jitter · σ ${jitter.stdMs.toFixed(0)} ms`,
        detail: `Mean absolute offset ${jitter.meanAbsoluteMs.toFixed(0)} ms, worst ${jitter.maxMs.toFixed(0)} ms against a ${gridMs} ms grid.`,
        how: 'σ_Δt = standard deviation of (t_event - nearest grid line).',
        fix: {
          kind: 'quantize',
          label: 'Quantize to the grid',
          detail: 'Snap each onset to the nearest subdivision.',
        },
      });
    } else {
      issues.push({
        id: 'live-jitter-ok',
        severity: 'ok',
        title: `Tight timing · σ ${jitter.stdMs.toFixed(0)} ms`,
        detail: 'Onsets sit comfortably inside the groove window.',
      });
    }
  }

  return issues;
}
