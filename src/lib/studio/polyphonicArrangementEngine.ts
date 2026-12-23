/**
 * Polyphonic voice-leading, polyrhythm and deterministic local arrangement.
 *
 * 1. Pitch-class voice leading scored by L1 motion, parallel perfect
 *    interval penalties and drone-consonance rewards, weighted per audience
 *    mode (strict counterpoint for students, drone locking for classical).
 * 2. Euclidean pulse distribution, Layakari subdivision multipliers and a
 *    modular cadence solver whose phrase arithmetic lands on Sam.
 * 3. An offline patch generator that turns the active audience mode, tonic
 *    and corpus neighbour into concrete voicings, a rhythm grid and
 *    plain-English coaching.
 */

export type AudienceMode = 'songwriter' | 'classical' | 'producer' | 'student';
export type TalaName = 'teentaal' | 'jhaptal' | 'rupak' | 'dadra' | 'keherwa';

export interface VoicedChord {
  symbol: string;
  /** MIDI note numbers sorted ascending [bass, ..., soprano] */
  midiNotes: readonly number[];
}

export interface VoiceLeadingCandidate {
  midiNotes: number[];
  l1MotionSemitones: number;
  parallelPenalty: number;
  droneConsonanceBonus: number;
  totalCost: number;
}

export interface TihaiCadenceSolution {
  tala: TalaName;
  avartanBeats: number;
  layakariMultiplier: number;
  pallaSubdivisions: number;
  gapSubdivisions: number;
  totalSubdivisions: number;
  /** Step-by-step onset grid (1 = stroke/accent, 0 = rest) ending on Sam */
  onsetGrid: number[];
}

export interface CorpusNeighborHint {
  title: string;
  tradition: string;
  keyOrRaga: string;
  tempoBpm: number;
  featureDistance: number;
}

export interface LocalCopilotArrangementPatch {
  headline: string;
  actionSummary: string;
  suggestedVoicings: VoicedChord[];
  rhythmPattern: TihaiCadenceSolution;
  corpusInspirationNote: string;
}

const TALA_AVARTAN_BEATS: Record<TalaName, number> = {
  teentaal: 16,
  jhaptal: 10,
  rupak: 7,
  dadra: 6,
  keherwa: 8,
};

/**
 * Counts parallel perfect fifths (7 mod 12) and octaves (0 mod 12) between
 * two chords where both voices move in the same non-zero direction.
 */
function countParallelPerfects(prev: readonly number[], next: readonly number[]): number {
  const n = Math.min(prev.length, next.length);
  let parallels = 0;

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const moveI = next[i] - prev[i];
      const moveJ = next[j] - prev[j];
      if (moveI === 0 || moveJ === 0 || Math.sign(moveI) !== Math.sign(moveJ)) continue;

      const prevInt = Math.abs(prev[j] - prev[i]) % 12;
      const nextInt = Math.abs(next[j] - next[i]) % 12;
      if ((prevInt === 7 && nextInt === 7) || (prevInt === 0 && nextInt === 0)) {
        parallels++;
      }
    }
  }

  return parallels;
}

/** Rewards pitches that sit on the tonic or fifth (Sa / Pa), then Ma. */
function computeDroneAlignment(midiNotes: readonly number[], tonicPitchClass: number): number {
  let score = 0.0;
  for (const note of midiNotes) {
    const pc = (((note - tonicPitchClass) % 12) + 12) % 12;
    if (pc === 0 || pc === 7) score += 1.5;
    else if (pc === 5 || pc === 4) score += 0.6;
  }
  return score;
}

/**
 * Generates close/open voicings for the target pitch classes and returns the
 * minimum-cost transition for the active audience mode.
 */
export function optimizeNextVoicing(
  previousChord: readonly number[],
  targetPitchClasses: readonly number[],
  mode: AudienceMode,
  tonicPitchClass = 0,
): VoiceLeadingCandidate {
  const pcs = targetPitchClasses.length > 0 ? targetPitchClasses : [0, 4, 7];
  const voiceCount = Math.max(3, Math.min(5, previousChord.length || pcs.length));

  const paddedPcs: number[] = [];
  for (let i = 0; i < voiceCount; i++) {
    paddedPcs.push(((pcs[i % pcs.length] % 12) + 12) % 12);
  }

  const candidates: number[][] = [];
  const baseAnchor = previousChord.length > 0 ? previousChord[0] : 48;

  for (let inversion = 0; inversion < paddedPcs.length; inversion++) {
    for (let octaveShift = -12; octaveShift <= 12; octaveShift += 12) {
      const voicing: number[] = [];
      let cursor = Math.max(36, Math.min(60, baseAnchor + octaveShift));

      for (let v = 0; v < voiceCount; v++) {
        const pc = paddedPcs[(v + inversion) % paddedPcs.length];
        while (((cursor % 12) + 12) % 12 !== pc) cursor++;
        voicing.push(cursor);
        cursor += mode === 'producer' || mode === 'classical' ? 4 : 3;
      }

      if (voicing[voicing.length - 1] <= 84) {
        candidates.push(voicing);
      }
    }
  }

  if (candidates.length === 0) {
    const fallback: number[] = [];
    let cursor = Math.max(36, Math.min(60, baseAnchor));
    for (let v = 0; v < voiceCount; v++) {
      const pc = paddedPcs[v % paddedPcs.length];
      while (((cursor % 12) + 12) % 12 !== pc) cursor++;
      fallback.push(cursor);
      cursor += 3;
    }
    candidates.push(fallback);
  }

  let best: VoiceLeadingCandidate = {
    midiNotes: candidates[0],
    l1MotionSemitones: Number.POSITIVE_INFINITY,
    parallelPenalty: 0,
    droneConsonanceBonus: 0,
    totalCost: Number.POSITIVE_INFINITY,
  };

  const parallelWeight = mode === 'student' ? 6.0 : mode === 'songwriter' ? 3.5 : 1.0;
  const droneWeight = mode === 'classical' ? 2.8 : 0.4;

  for (const cand of candidates) {
    let l1 = 0;
    const n = Math.min(previousChord.length, cand.length);
    for (let i = 0; i < n; i++) {
      l1 += Math.abs(cand[i] - previousChord[i]);
    }

    const parallelPenalty = countParallelPerfects(previousChord, cand) * parallelWeight;
    const droneConsonanceBonus = computeDroneAlignment(cand, tonicPitchClass) * droneWeight;

    // Muddy low-register seconds/thirds below MIDI 52.
    let lowMudPenalty = 0;
    for (let i = 0; i < cand.length - 1; i++) {
      if (cand[i] < 52 && cand[i + 1] - cand[i] <= 4) {
        lowMudPenalty += 3.0;
      }
    }

    const totalCost = l1 + parallelPenalty + lowMudPenalty - droneConsonanceBonus;
    if (totalCost < best.totalCost) {
      best = {
        midiNotes: cand,
        l1MotionSemitones: l1,
        parallelPenalty,
        droneConsonanceBonus,
        totalCost,
      };
    }
  }

  return best;
}

/** Euclidean pulse distribution: k onsets spread as evenly as possible over n steps. */
export function generateEuclideanPattern(pulses: number, steps: number): number[] {
  if (steps <= 0) return [];
  const n = Math.max(1, Math.floor(steps));
  const k = Math.max(0, Math.min(n, Math.floor(pulses)));
  if (k === 0) return new Array<number>(n).fill(0);
  if (k === n) return new Array<number>(n).fill(1);

  const pattern: number[] = [];
  let bucket = 0;
  for (let i = 0; i < n; i++) {
    bucket += k;
    if (bucket >= n) {
      bucket -= n;
      pattern.push(1);
    } else {
      pattern.push(0);
    }
  }

  return pattern;
}

/**
 * Solves the cadence arithmetic 3 * P + 2 * G = total subdivisions so the
 * third phrase repetition resolves exactly on Sam, with the remaining
 * subdivisions filled by an introductory lead pattern.
 */
export function solveTihaiCadence(
  tala: TalaName,
  layakariMultiplier: 1 | 2 | 3 | 4 = 2,
  cycles = 1,
): TihaiCadenceSolution {
  const avartanBeats = TALA_AVARTAN_BEATS[tala];
  const totalSubdivisions = avartanBeats * layakariMultiplier * Math.max(1, cycles);

  let chosenP = Math.max(3, Math.floor((totalSubdivisions - 2) / 3));
  let chosenG = 1;

  for (let g = 0; g <= 4; g++) {
    const rem = totalSubdivisions - 2 * g;
    if (rem >= 3 && rem % 3 === 0) {
      chosenP = rem / 3;
      chosenG = g;
      break;
    }
  }

  const phrasePulses = Math.max(2, Math.round(chosenP * 0.65));
  const pallaPattern = generateEuclideanPattern(phrasePulses, chosenP);
  const gapPattern = new Array<number>(chosenG).fill(0);

  const cadenceTail = [
    ...pallaPattern,
    ...gapPattern,
    ...pallaPattern,
    ...gapPattern,
    ...pallaPattern,
  ];

  const leadLength = Math.max(0, totalSubdivisions - cadenceTail.length);
  const leadPattern = generateEuclideanPattern(Math.ceil(leadLength / 2), leadLength);
  const onsetGrid = [...leadPattern, ...cadenceTail].slice(0, totalSubdivisions);

  return {
    tala,
    avartanBeats,
    layakariMultiplier,
    pallaSubdivisions: chosenP,
    gapSubdivisions: chosenG,
    totalSubdivisions,
    onsetGrid,
  };
}

/**
 * Deterministic offline patch: concrete voicings, a cadence grid and
 * audience-aware coaching, grounded in an optional corpus neighbour.
 */
export function buildLocalCopilotPatch(params: {
  mode: AudienceMode;
  tonicPitchClass: number;
  currentProgression: readonly VoicedChord[];
  tala?: TalaName;
  nearestCorpus?: CorpusNeighborHint;
}): LocalCopilotArrangementPatch {
  const { mode, tonicPitchClass, currentProgression } = params;
  const tala = params.tala ?? (mode === 'classical' ? 'teentaal' : 'keherwa');
  const defaultRoot = 48 + (((tonicPitchClass % 12) + 12) % 12);

  const startChord =
    currentProgression[currentProgression.length - 1]?.midiNotes ?? [
      defaultRoot,
      defaultRoot + 7,
      defaultRoot + 12,
      defaultRoot + 16,
    ];

  const targetSequences: Record<AudienceMode, Array<{ label: string; intervals: number[] }>> = {
    songwriter: [
      { label: 'Warm lift', intervals: [5, 9, 0, 4] },
      { label: 'Open cadence', intervals: [7, 11, 2, 5] },
      { label: 'Home resolve', intervals: [0, 7, 11, 4] },
    ],
    classical: [
      { label: 'Drone anchor', intervals: [0, 7, 0, 4] },
      { label: 'Upper response', intervals: [5, 0, 4, 9] },
      { label: 'Home resting phrase', intervals: [0, 7, 11, 0] },
    ],
    producer: [
      { label: 'Wide color', intervals: [9, 0, 4, 7] },
      { label: 'Suspended tension', intervals: [2, 7, 0, 5] },
      { label: 'Deep release', intervals: [0, 7, 2, 4] },
    ],
    student: [
      { label: 'Subdominant step', intervals: [5, 9, 0] },
      { label: 'Dominant turn', intervals: [7, 11, 2] },
      { label: 'Clean home chord', intervals: [0, 4, 7] },
    ],
  };

  const suggestedVoicings: VoicedChord[] = [];
  let cursorNotes = startChord;

  for (const step of targetSequences[mode]) {
    const targetPcs = step.intervals.map((iv) => (tonicPitchClass + iv) % 12);
    const solved = optimizeNextVoicing(cursorNotes, targetPcs, mode, tonicPitchClass);
    suggestedVoicings.push({ symbol: step.label, midiNotes: solved.midiNotes });
    cursorNotes = solved.midiNotes;
  }

  const rhythmPattern = solveTihaiCadence(tala, mode === 'classical' ? 2 : 1, 1);

  const headlines: Record<AudienceMode, string> = {
    songwriter: 'Smoother chord flow with an uplifting pre-chorus turn',
    classical: 'Drone-locked phrase resolution landing squarely on beat one',
    producer: 'Wide mid-range spacing that leaves room for low-end punch',
    student: 'Stepwise voice movement with clean, balanced chord spacing',
  };

  const actionSummaries: Record<AudienceMode, string> = {
    songwriter:
      'Keep common tones steady between changes so the vocal melody sits effortlessly on top.',
    classical:
      'Anchor your resting notes against the drone and let the triple rhythmic phrase resolve onto the first beat.',
    producer:
      'Open up the middle register and avoid tight low intervals so the bass stays clear.',
    student:
      'Move each voice to the nearest chord tone and keep outer voices moving in opposite directions.',
  };

  const corpusInspirationNote = params.nearestCorpus
    ? `Closest match in your open library: "${params.nearestCorpus.title}" (${params.nearestCorpus.tradition}, ${Math.round(params.nearestCorpus.tempoBpm)} BPM) shares a similar melodic and rhythmic contour.`
    : 'Built locally using your active scale, drone tuning, and rhythmic cycle.';

  return {
    headline: headlines[mode],
    actionSummary: actionSummaries[mode],
    suggestedVoicings,
    rhythmPattern,
    corpusInspirationNote,
  };
}
