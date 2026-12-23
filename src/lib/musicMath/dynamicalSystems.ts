/**
 * Dynamical-systems and information-theoretic studio intelligence.
 *
 * Three pure models, no dependencies:
 * 1. Kuramoto coupled oscillators for groove pocket alignment (RK4).
 * 2. Shannon interval entropy + Kaspar-Schuster Lempel-Ziv motif complexity.
 * 3. Zwicker-Terhardt Bark critical-band spectral masking.
 *
 * Every user-facing string returned here is warm musician language; the
 * numerics stay in the typed fields for meters and tests.
 */

export type TalaGroovePreset = 'teental' | 'jhaptal' | 'rupak' | 'laid_back' | 'straight';

export interface StemTimingTrack {
  id: string;
  label: string;
  /** Onset timestamps in seconds within the current cycle. */
  onsetsSec: readonly number[];
  /** Target phase offset relative to the master pulse, in radians. */
  targetPhaseOffsetRad?: number;
  /** Stiffness/weight in [0.1, 2.0]; higher anchors the pocket. */
  anchorWeight?: number;
}

export interface PocketTrackAdjustment {
  id: string;
  label: string;
  /** Mean timing drift in milliseconds (+ = dragging, - = rushing). */
  driftMs: number;
  /** Suggested timing nudge in milliseconds to lock into the pocket. */
  nudgeMs: number;
  tightenedOnsetsSec: number[];
  /** Final collective phase angle in radians, for the orbit view. */
  phaseRad: number;
  /** Anchor weight in [0.1, 2]. */
  weight: number;
}

export interface KuramotoPocketAnalysis {
  /** Order parameter R in [0, 1]; 1 means a locked pocket. */
  coherence: number;
  meanPhaseRad: number;
  summary: string;
  tracks: PocketTrackAdjustment[];
}

export interface MotifNoteEvent {
  /** MIDI pitch number [0, 127]. */
  pitch: number;
  /** Duration in beats. */
  durationBeats: number;
}

export type MemorabilityZone = 'predictable' | 'memorable' | 'complex';

export interface MotifCraftAnalysis {
  intervalEntropyBits: number;
  normalizedComplexity: number;
  zone: MemorabilityZone;
  /** 0-100 hook and singability score. */
  hookScore: number;
  nudge: string;
}

export interface SpectralPartial {
  freqHz: number;
  amplitude: number;
}

export interface BarkBandCollision {
  bandIndex: number;
  registerName: string;
  overlapSeverity: number;
}

export interface SpectralMaskingAnalysis {
  clarityScore: number;
  maskingRatio: number;
  collisions: BarkBandCollision[];
  /** Per-band contention in [0, 1] for the space ribbons. */
  bandOverlap: number[];
  suggestedSupportGainScale: number;
  nudge: string;
}

const TWO_PI = Math.PI * 2;

function wrapAngle(rad: number): number {
  let wrapped = (rad + Math.PI) % TWO_PI;
  if (wrapped < 0) wrapped += TWO_PI;
  return wrapped - Math.PI;
}

const GROOVE_PHASE_OFFSETS: Record<TalaGroovePreset, readonly number[]> = {
  teental: [0, 0.03, -0.02, 0.04],
  jhaptal: [0, 0.04, 0, -0.03, 0.03],
  rupak: [0.05, -0.02, 0.02],
  laid_back: [0, 0.08, 0.02, 0.09],
  straight: [0, 0, 0, 0],
};

/**
 * Integrates the Kuramoto phase ODE with RK4 and reports how tightly the
 * rhythmic parts lock together, plus per-part micro-timing corrections.
 */
export function analyzeAndTightenPocket(
  tracks: readonly StemTimingTrack[],
  bpm: number,
  preset: TalaGroovePreset = 'straight',
  couplingStrength = 2.4,
  integrationSteps = 24,
  dt = 0.05,
): KuramotoPocketAnalysis {
  if (tracks.length === 0 || !Number.isFinite(bpm) || bpm <= 0) {
    return {
      coherence: 1,
      meanPhaseRad: 0,
      summary: 'Add rhythmic parts to check how tightly they lock together.',
      tracks: [],
    };
  }

  const beatDurationSec = 60 / bpm;
  const omega = TWO_PI / beatDurationSec;
  const presetOffsets = GROOVE_PHASE_OFFSETS[preset];
  const steps = Math.max(4, Math.min(240, Math.round(integrationSteps)));
  const stepSize = Math.max(0.005, Math.min(0.25, dt));
  const coupling = Math.max(0, Math.min(12, couplingStrength));

  const initialPhases = tracks.map((track, index) => {
    const targetOffset =
      track.targetPhaseOffsetRad ?? presetOffsets[index % presetOffsets.length] ?? 0;
    if (track.onsetsSec.length === 0) return targetOffset;

    let sinSum = 0;
    let cosSum = 0;
    for (const onset of track.onsetsSec) {
      if (!Number.isFinite(onset)) continue;
      const beatPhase = wrapAngle((onset / beatDurationSec) * TWO_PI);
      sinSum += Math.sin(beatPhase);
      cosSum += Math.cos(beatPhase);
    }
    return wrapAngle(Math.atan2(sinSum, cosSum) - targetOffset);
  });

  const weights = tracks.map((track) => Math.max(0.1, Math.min(2, track.anchorWeight ?? 1)));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);

  let initSin = 0;
  let initCos = 0;
  initialPhases.forEach((phase, index) => {
    initSin += weights[index] * Math.sin(phase);
    initCos += weights[index] * Math.cos(phase);
  });
  const coherence = Math.min(1, Math.hypot(initSin / totalWeight, initCos / totalWeight));
  const meanPhaseRad = Math.atan2(initSin, initCos);

  const derivative = (phases: readonly number[]): number[] =>
    phases.map((phase, i) => {
      let interaction = 0;
      for (let j = 0; j < phases.length; j++) {
        if (i !== j) interaction += weights[j] * Math.sin(phases[j] - phase);
      }
      return (coupling / totalWeight) * interaction;
    });

  let theta = [...initialPhases];
  for (let step = 0; step < steps; step++) {
    const k1 = derivative(theta);
    const k2 = derivative(theta.map((value, i) => value + 0.5 * stepSize * k1[i]));
    const k3 = derivative(theta.map((value, i) => value + 0.5 * stepSize * k2[i]));
    const k4 = derivative(theta.map((value, i) => value + stepSize * k3[i]));
    theta = theta.map((value, i) =>
      wrapAngle(value + (stepSize / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])),
    );
  }

  const adjustedTracks: PocketTrackAdjustment[] = tracks.map((track, index) => {
    const initialDeviation = wrapAngle(initialPhases[index] - meanPhaseRad);
    const residualDeviation = wrapAngle(theta[index] - meanPhaseRad);
    const correction = wrapAngle(residualDeviation - initialDeviation);
    const driftSec = initialDeviation / omega;
    const nudgeSec = correction / omega;
    return {
      id: track.id,
      label: track.label,
      driftMs: Number((driftSec * 1000).toFixed(1)),
      nudgeMs: Number((nudgeSec * 1000).toFixed(1)),
      tightenedOnsetsSec: track.onsetsSec.map((onset) =>
        Math.max(0, Number((onset + nudgeSec).toFixed(5))),
      ),
      phaseRad: Number(theta[index].toFixed(4)),
      weight: weights[index],
    };
  });

  let summary: string;
  if (coherence >= 0.92) {
    summary = 'The groove is locked in - all rhythmic parts sit cleanly in the pocket.';
  } else if (coherence >= 0.72) {
    const loosest = [...adjustedTracks].sort(
      (a, b) => Math.abs(b.driftMs) - Math.abs(a.driftMs),
    )[0];
    const direction =
      loosest && loosest.driftMs > 0 ? 'dragging slightly behind' : 'rushing ahead of';
    summary = `${loosest?.label ?? 'A part'} is ${direction} the pulse - tighten the pocket to lock it in.`;
  } else {
    summary = 'Rhythmic parts are pulling apart - pull them together into a tighter groove.';
  }

  return {
    coherence: Number(coherence.toFixed(4)),
    meanPhaseRad: Number(meanPhaseRad.toFixed(4)),
    summary,
    tracks: adjustedTracks,
  };
}

/**
 * Kaspar-Schuster Lempel-Ziv phrase count c(n).
 */
function lempelZivPhraseCount(symbols: readonly string[]): number {
  const n = symbols.length;
  if (n === 0) return 0;
  if (n === 1) return 1;

  let complexity = 1;
  let index = 0;
  let matchLength = 1;
  let maxMatch = 1;
  let prefixLength = 1;

  while (prefixLength + matchLength <= n) {
    if (symbols[index + matchLength - 1] === symbols[prefixLength + matchLength - 1]) {
      matchLength++;
      if (prefixLength + matchLength > n) {
        complexity++;
        break;
      }
    } else {
      if (matchLength > maxMatch) maxMatch = matchLength;
      index++;
      if (index === prefixLength) {
        complexity++;
        prefixLength += maxMatch;
        index = 0;
        matchLength = 1;
        maxMatch = 1;
      } else {
        matchLength = 1;
      }
    }
  }

  return complexity;
}

/** LZ complexity normalised by the asymptotic random bound n / log_k(n). */
export function computeNormalizedLempelZiv(symbols: readonly string[]): number {
  const n = symbols.length;
  if (n <= 1) return 0;
  const alphabetSize = Math.max(2, new Set(symbols).size);
  const bound = n / (Math.log(n) / Math.log(alphabetSize));
  if (!Number.isFinite(bound) || bound <= 0) return 0;
  return Number(Math.max(0, lempelZivPhraseCount(symbols) / bound).toFixed(4));
}

/** Melodic memorability from interval entropy and motif repetition. */
export function analyzeMotifCraft(notes: readonly MotifNoteEvent[]): MotifCraftAnalysis {
  if (notes.length < 3) {
    return {
      intervalEntropyBits: 0,
      normalizedComplexity: 0,
      zone: 'predictable',
      hookScore: 40,
      nudge: 'Add a few more notes to shape a memorable melodic phrase.',
    };
  }

  const tokens: string[] = [];
  const counts = new Map<number, number>();
  for (let i = 1; i < notes.length; i++) {
    const diff = Math.max(-12, Math.min(12, Math.round(notes[i].pitch - notes[i - 1].pitch)));
    counts.set(diff, (counts.get(diff) ?? 0) + 1);
    const durationBucket =
      notes[i].durationBeats <= 0.35 ? 'S' : notes[i].durationBeats <= 0.85 ? 'M' : 'L';
    tokens.push(`${diff}:${durationBucket}`);
  }

  let entropy = 0;
  const total = notes.length - 1;
  for (const count of counts.values()) {
    const p = count / total;
    entropy -= p * Math.log2(p);
  }

  const normalizedComplexity = computeNormalizedLempelZiv(tokens);
  let zone: MemorabilityZone;
  let nudge: string;
  let hookScore: number;

  if (normalizedComplexity < 0.35 || entropy < 1.1) {
    zone = 'predictable';
    hookScore = Math.round(Math.min(65, 38 + normalizedComplexity * 22));
    nudge = 'The melody repeats very closely - try lifting the third phrase by a step for a stronger hook.';
  } else if (normalizedComplexity <= 0.78 && entropy <= 3.2) {
    zone = 'memorable';
    hookScore = Math.round(Math.max(78, 96 - Math.abs(normalizedComplexity - 0.5) * 40));
    nudge = 'Strong melodic balance - familiar enough to sing back right away, with a fresh turn at the end.';
  } else {
    zone = 'complex';
    hookScore = Math.round(Math.max(42, 84 - (normalizedComplexity - 0.78) * 60));
    nudge = 'Lots of wide leaps in this phrase - repeating your opening two-note motif will make it stickier.';
  }

  return {
    intervalEntropyBits: Number(entropy.toFixed(3)),
    normalizedComplexity,
    zone,
    hookScore: Math.max(0, Math.min(100, hookScore)),
    nudge,
  };
}

const BARK_REGISTER_NAMES: readonly string[] = [
  'deep sub warmth',
  'low bass weight',
  'upper bass body',
  'warm low-mids',
  'chest and drone warmth',
  'lower vocal body',
  'core vocal presence',
  'upper presence',
  'crisp articulation',
  'airy shimmer',
];

/** Zwicker-Terhardt critical-band rate (Bark), bounded to [0, 23.99]. */
export function hzToBark(freqHz: number): number {
  const f = Math.max(20, Math.min(20_000, freqHz));
  const bark = 13 * Math.atan(0.00076 * f) + 3.5 * Math.atan(Math.pow(f / 7500, 2));
  return Math.max(0, Math.min(23.99, bark));
}

function registerLabelForBand(bandIndex: number): string {
  const bucket = Math.min(
    BARK_REGISTER_NAMES.length - 1,
    Math.floor((bandIndex / 24) * BARK_REGISTER_NAMES.length),
  );
  return BARK_REGISTER_NAMES[bucket];
}

/** Critical-band overlap between a lead part and a supporting bed. */
export function analyzeSpectralMasking(
  leadPartials: readonly SpectralPartial[],
  supportPartials: readonly SpectralPartial[],
): SpectralMaskingAnalysis {
  const leadEnergy = new Float64Array(24);
  const supportEnergy = new Float64Array(24);

  const accumulate = (partials: readonly SpectralPartial[], target: Float64Array) => {
    for (const partial of partials) {
      if (!Number.isFinite(partial.freqHz) || partial.freqHz <= 0) continue;
      if (!Number.isFinite(partial.amplitude) || partial.amplitude <= 0) continue;
      const center = Math.min(23, Math.max(0, Math.floor(hzToBark(partial.freqHz))));
      const energy = partial.amplitude * partial.amplitude;
      target[center] += energy;
      if (center > 0) target[center - 1] += energy * 0.22;
      if (center < 23) target[center + 1] += energy * 0.35;
    }
  };
  accumulate(leadPartials, leadEnergy);
  accumulate(supportPartials, supportEnergy);

  let totalLeadEnergy = 0;
  let maskedLeadEnergy = 0;
  const rawCollisions: BarkBandCollision[] = [];
  const bandOverlap = new Array<number>(24).fill(0);

  for (let band = 0; band < 24; band++) {
    const lead = leadEnergy[band];
    const support = supportEnergy[band];
    totalLeadEnergy += lead;
    if (lead > 1e-9 && support > 1e-9) {
      const contention = support / (lead + support);
      bandOverlap[band] = Number(Math.min(1, contention).toFixed(4));
      maskedLeadEnergy += lead * contention;
      if (contention >= 0.45) {
        rawCollisions.push({
          bandIndex: band,
          registerName: registerLabelForBand(band),
          overlapSeverity: Number(Math.min(1, contention).toFixed(3)),
        });
      }
    }
  }

  const maskingRatio =
    totalLeadEnergy > 1e-9 ? Math.min(1, maskedLeadEnergy / totalLeadEnergy) : 0;
  const clarityScore = Math.round(Math.max(0, Math.min(100, (1 - maskingRatio) * 100)));

  const byRegister = new Map<string, BarkBandCollision>();
  for (const collision of [...rawCollisions].sort(
    (a, b) => b.overlapSeverity - a.overlapSeverity,
  )) {
    if (!byRegister.has(collision.registerName)) byRegister.set(collision.registerName, collision);
  }
  const collisions = [...byRegister.values()].slice(0, 3);

  return {
    clarityScore,
    maskingRatio: Number(maskingRatio.toFixed(4)),
    collisions,
    bandOverlap,
    suggestedSupportGainScale: Number(Math.max(0.68, 1 - maskingRatio * 0.42).toFixed(3)),
    nudge:
      collisions.length === 0 || clarityScore >= 82
        ? 'Lead voice and accompaniment sit in clean, separate spaces.'
        : `Accompaniment crowds the ${collisions[0].registerName} - carve space automatically so the lead shines.`,
  };
}
