import { Chord, ScaleDef, noteName } from './harmony';
import { TrackNote } from './producer';

export type CheckSeverity = 'ok' | 'info' | 'warn' | 'fix';

export interface CheckIssue {
  id: string;
  severity: CheckSeverity;
  title: string;
  detail: string;
  how?: string;
}

export interface MixStats {
  momentaryLufs: number;
  shortTermLufs: number;
  integratedLufs: number;
  truePeakDbtp: number;
  correlation: number;
  crestFactor: number;
  bands: { sub: number; low: number; mid: number; presence: number; air: number };
}

const pc = (midi: number) => ((Math.round(midi) % 12) + 12) % 12;

export function checkHarmony(
  chords: Chord[],
  options: { scale?: ScaleDef; tonicMidi?: number } = {},
): CheckIssue[] {
  const issues: CheckIssue[] = [];
  if (chords.length < 2) {
    issues.push({
      id: 'harmony-short',
      severity: 'info',
      title: 'Add a second chord to unlock the voice-leading audit',
      detail: 'The checker looks for parallel motion between adjacent chords; low-end spacing is still checked.',
    });
  }

  let parallels = 0;
  for (let i = 1; i < chords.length; i++) {
    const previous = [...chords[i - 1].notes].sort((a, b) => a - b);
    const current = [...chords[i].notes].sort((a, b) => a - b);
    const size = Math.min(previous.length, current.length);
    for (let a = 0; a < size; a++) {
      for (let b = a + 1; b < size; b++) {
        const motionA = Math.sign(current[a] - previous[a]);
        const motionB = Math.sign(current[b] - previous[b]);
        if (motionA === 0 || motionA !== motionB) continue;
        const previousInterval = Math.abs(previous[b] - previous[a]) % 12;
        const currentInterval = Math.abs(current[b] - current[a]) % 12;
        if (
          (previousInterval === 7 && currentInterval === 7) ||
          (previousInterval === 0 && currentInterval === 0)
        ) {
          parallels += 1;
        }
      }
    }
  }
  if (parallels > 0) {
    issues.push({
      id: 'parallels',
      severity: 'info',
      title: `${parallels} parallel fifth${parallels > 1 ? 's' : ''} or octave${parallels > 1 ? 's' : ''}`,
      detail:
        'Parallel perfect intervals are idiomatic in pop, raga and power chords - smooth them only if you want classical counterpoint.',
      how: 'Two voices moving in the same direction while keeping an interval class of 0 or 7 semitones.',
    });
  }

  const lowClashes: Array<{ low: number; high: number }> = [];
  for (const chord of chords) {
    const notes = [...new Set(chord.notes)].sort((a, b) => a - b);
    for (let i = 0; i < notes.length; i++) {
      for (let j = i + 1; j < notes.length; j++) {
        if (notes[i] >= 52) continue;
        const interval = (notes[j] - notes[i]) % 12;
        if (interval >= 1 && interval <= 4) lowClashes.push({ low: notes[i], high: notes[j] });
      }
    }
  }
  if (lowClashes.length > 0) {
    const example = lowClashes[0];
    issues.push({
      id: 'low-intervals',
      severity: 'warn',
      title: 'Muddy low-end interval',
      detail: `Bass and chords collide around ${noteName(example.low)} and ${noteName(example.high)} - shift the chord inversion up an octave.`,
      how: 'Intervals of a minor 2nd to major 3rd below E3 (~165 Hz) fall inside one critical band and mask each other.',
    });
  }

  if (options.scale && options.tonicMidi !== undefined) {
    const tonicPc = pc(options.tonicMidi);
    const leading = (tonicPc + 11) % 12;
    const last = chords[chords.length - 1];
    const lastPcs = new Set(last.notes.map(pc));
    const leadingBefore = chords
      .slice(0, -1)
      .some((chord) => chord.notes.some((note) => pc(note) === leading));
    if (leadingBefore && !lastPcs.has(tonicPc)) {
      issues.push({
        id: 'leading-tone',
        severity: 'info',
        title: 'Leading tone left hanging',
        detail: `The cadence ends on ${last.name} without resolving the leading tone home to ${noteName(options.tonicMidi)}.`,
        how: 'Scale degree 7 has a strong tendency to resolve up by semitone to the tonic in functional harmony.',
      });
    }
  }

  if (issues.length === 0) {
    issues.push({
      id: 'harmony-ok',
      severity: 'ok',
      title: 'No harmonic red flags',
      detail: 'Voice leading is clear, the low end is uncluttered and the cadence resolves.',
    });
  }
  return issues;
}

export function checkMelody(melody: TrackNote[]): CheckIssue[] {
  if (melody.length < 2) {
    return [
      {
        id: 'melody-short',
        severity: 'info',
        title: 'Play or generate a few melody notes',
        detail: 'Singability needs at least two notes to measure range and motion.',
        how: 'Range and contour are computed from the MIDI pitches of the melody lane; at least two notes are needed.',
      },
    ];
  }
  const issues: CheckIssue[] = [];
  const pitches = melody.map((note) => note.midi);
  const low = Math.min(...pitches);
  const high = Math.max(...pitches);
  const span = high - low;

  if (span > 24) {
    issues.push({
      id: 'melody-range',
      severity: 'warn',
      title: `Wide range · ${span} semitones`,
      detail: `From ${noteName(low)} to ${noteName(high)} - consider tightening the tessitura for most singers.`,
      how: 'A comfortable amateur tessitura is roughly 12-19 semitones; operatic writing can exceed two octaves.',
    });
  } else {
    issues.push({
      id: 'melody-range-ok',
      severity: 'ok',
      title: `Friendly range · ${span} semitones`,
      detail: `${noteName(low)} to ${noteName(high)} sits inside a comfortable two-octave span.`,
    });
  }

  let leaps = 0;
  let steps = 0;
  for (let i = 1; i < pitches.length; i++) {
    const interval = Math.abs(pitches[i] - pitches[i - 1]);
    if (interval >= 5) leaps += 1;
    else if (interval > 0) steps += 1;
  }
  const ratio = leaps / Math.max(1, steps);
  if (ratio > 1.15) {
    issues.push({
      id: 'melody-leaps',
      severity: 'warn',
      title: 'Leap-heavy contour',
      detail: `${leaps} leaps against ${steps} steps - add passing tones so the line stays singable.`,
      how: 'Leap-to-step ratio = count(|interval| >= 5) / count(0 < |interval| < 5).',
    });
  } else {
    issues.push({
      id: 'melody-contour-ok',
      severity: 'ok',
      title: 'Balanced melodic contour',
      detail: `${steps} stepwise moves and ${leaps} leaps keep the line connected.`,
    });
  }

  const durations = new Set(melody.map((note) => note.length));
  if (durations.size === 1 && melody.length > 3) {
    issues.push({
      id: 'melody-rhythm',
      severity: 'info',
      title: 'Flat rhythmic motif',
      detail: 'Every note has the same gate - vary a few durations or rests for phrasing.',
    });
  }
  return issues;
}

export function spectralBands(spectrum: number[]): MixStats['bands'] {
  const sum = (from: number, to: number) =>
    spectrum.slice(from, to + 1).reduce((total, value) => total + value, 0);
  const raw = {
    sub: sum(0, 5),
    low: sum(6, 14),
    mid: sum(15, 27),
    presence: sum(28, 37),
    air: sum(38, 47),
  };
  const total = Object.values(raw).reduce((a, b) => a + b, 0) || 1;
  return {
    sub: raw.sub / total,
    low: raw.low / total,
    mid: raw.mid / total,
    presence: raw.presence / total,
    air: raw.air / total,
  };
}

export function emptyMixStats(): MixStats {
  return {
    momentaryLufs: -Infinity,
    shortTermLufs: -Infinity,
    integratedLufs: -Infinity,
    truePeakDbtp: -Infinity,
    correlation: 0,
    crestFactor: 0,
    bands: { sub: 0, low: 0, mid: 0, presence: 0, air: 0 },
  };
}

export function checkMix(stats: MixStats): CheckIssue[] {
  const issues: CheckIssue[] = [];
  if (!Number.isFinite(stats.momentaryLufs)) {
    issues.push({
      id: 'mix-idle',
      severity: 'info',
      title: 'Start audio to meter the mix',
      detail: 'Press play or a piano key - loudness, phase and spectral checks need a live signal.',
      how: 'Loudness follows ITU-R BS.1770 K-weighting over overlapping blocks; phase is the L/R correlation; bands come from a 48-bin FFT averaged over the analyser window.',
    });
    return issues;
  }

  if (stats.truePeakDbtp > 0) {
    issues.push({
      id: 'mix-clipping',
      severity: 'fix',
      title: 'Clipping at the output',
      detail: `True peak is ${stats.truePeakDbtp.toFixed(1)} dBTP - pull the limiter ceiling down or reduce the master gain.`,
      how: 'dBTP = 20 log10(max |sample|) with an inter-sample margin.',
    });
  } else if (stats.truePeakDbtp > -1) {
    issues.push({
      id: 'mix-headroom',
      severity: 'warn',
      title: 'Little limiter headroom',
      detail: `Peak ${stats.truePeakDbtp.toFixed(1)} dBTP - leave at least 1 dB below 0 for lossy encoders.`,
    });
  }

  if (stats.integratedLufs > -9) {
    issues.push({
      id: 'mix-hot',
      severity: 'warn',
      title: 'Master is hot for streaming',
      detail: `${stats.integratedLufs.toFixed(1)} LUFS is louder than the -14 LUFS streaming target; turn the master gain down.`,
      how: 'ITU-R BS.1770 K-weighted, gated mean square energy.',
    });
  } else if (stats.integratedLufs < -20) {
    issues.push({
      id: 'mix-quiet',
      severity: 'info',
      title: 'Quiet master',
      detail: `${stats.integratedLufs.toFixed(1)} LUFS - lots of headroom; raise the limiter or master gain.`,
    });
  } else {
    issues.push({
      id: 'mix-loudness-ok',
      severity: 'ok',
      title: 'Streaming-friendly loudness',
      detail: `${stats.integratedLufs.toFixed(1)} LUFS is close to the -14 LUFS target.`,
    });
  }

  if (stats.correlation < 0) {
    issues.push({
      id: 'mix-phase',
      severity: 'warn',
      title: 'Mono compatibility risk',
      detail: `Phase correlation ${stats.correlation.toFixed(2)} - the mix partially cancels in mono. Narrow the widener or check the bass.`,
      how: 'Pearson correlation between left and right channels over the analysed window; +1 is mono, -1 is fully out of phase.',
    });
  } else if (stats.correlation < 0.25) {
    issues.push({
      id: 'mix-phase-narrow',
      severity: 'info',
      title: 'Very wide stereo image',
      detail: `Phase correlation ${stats.correlation.toFixed(2)} - wide but still mono-safe.`,
    });
  }

  if (stats.crestFactor > 0 && stats.crestFactor < 6) {
    issues.push({
      id: 'mix-crest',
      severity: 'warn',
      title: 'Over-compressed dynamics',
      detail: `Crest factor ${stats.crestFactor.toFixed(1)} dB - ease the bus compressor for more life.`,
      how: 'Crest factor = true peak dB - integrated LUFS.',
    });
  }

  const { sub, low, mid, presence, air } = stats.bands;
  if (sub + low > 0.62) {
    issues.push({
      id: 'mix-low-heavy',
      severity: 'warn',
      title: 'Low end is dominant',
      detail: `Sub + low bands hold ${Math.round((sub + low) * 100)}% of the spectrum - high-pass pads and check the bass.`,
      how: 'Log-spaced FFT bands aggregated into sub / low / mid / presence / air.',
    });
  }
  if (air < 0.04) {
    issues.push({
      id: 'mix-dull',
      severity: 'info',
      title: 'Dull top end',
      detail: 'Very little air above the presence band - a gentle high shelf may open the mix.',
    });
  }
  if (mid > 0.62) {
    issues.push({
      id: 'mix-mid-heavy',
      severity: 'info',
      title: 'Mid-forward spectrum',
      detail: `Mids hold ${Math.round(mid * 100)}% - clear space around ${'1–2 kHz'} for vocals.`,
    });
  }
  if (presence < 0.05) {
    issues.push({
      id: 'mix-presence',
      severity: 'info',
      title: 'Buried presence',
      detail: 'Little energy in the vocal presence band - try a small 2-4 kHz lift.',
    });
  }

  if (!issues.some((issue) => issue.severity === 'warn' || issue.severity === 'fix')) {
    issues.unshift({
      id: 'mix-ok',
      severity: 'ok',
      title: 'Mix passes the sanity check',
      detail: 'Loudness, phase and spectral balance are all in a healthy window.',
    });
  }
  return issues;
}
