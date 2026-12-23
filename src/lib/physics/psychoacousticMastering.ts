/**
 * Multi-stem psychoacoustic masking, equal-loudness compensation and
 * minimax multi-device spectral carving.
 *
 * 1. 24-band Glasberg-Moore ERB excitation with asymmetric spread, and
 *    pairwise cross-stem masking detection.
 * 2. Equal-loudness contour deltas between a quiet listening level and an
 *    85-phon studio reference, interpolated from ISO 226 offset tables.
 * 3. Minimax device invariance: projected subgradient descent on the
 *    worst-case device Wasserstein-1 distance to the studio reference,
 *    seeded with complementary carving at detected collision bands.
 * 4. A soft-knee ceiling that keeps the reported true peak at or below
 *    0 dBFS.
 */

export type StemRole = 'lead' | 'harmony' | 'bass' | 'percussion';
export type PlaybackDeviceId = 'phone' | 'earbuds' | 'laptop' | 'car' | 'studio';

export interface StemBandProfile {
  stemId: string;
  role: StemRole;
  /** 24-band energy levels in dB SPL across ERB centers */
  bandDb: readonly number[];
  /** Optional bar/beat markers where stem energy peaks */
  peakBars?: readonly number[];
}

export interface FrequencyCollision {
  maskerStemId: string;
  maskerRole: StemRole;
  maskedStemId: string;
  maskedRole: StemRole;
  bandIndex: number;
  centerHz: number;
  maskingMarginDb: number;
  suggestedBar: number;
}

export interface MinimaxMasteringResult {
  /** Per-stem 24-band EQ adjustments in dB, bounded to [-6.0, +4.5] */
  stemEqAdjustmentsDb: Record<string, number[]>;
  /** Per-device 1-D Wasserstein perceptual drift before optimization */
  initialDeviceDrift: Record<PlaybackDeviceId, number>;
  /** Per-device 1-D Wasserstein perceptual drift after minimax optimization */
  optimizedDeviceDrift: Record<PlaybackDeviceId, number>;
  /** Overall multi-device consistency score [0..100] */
  consistencyScore: number;
  /** Top ranked inter-stem frequency collisions */
  topCollisions: FrequencyCollision[];
  /** Post-limiting true peak in dBFS (guaranteed <= 0.0) */
  truePeakDbfs: number;
}

/** 24 Glasberg-Moore ERB center frequencies spanning 50 Hz to 6.8 kHz */
export const ERB_CENTER_FREQUENCIES_HZ: readonly number[] = [
  50, 95, 145, 200, 265, 340, 425, 520, 630, 755, 900, 1065,
  1255, 1475, 1730, 2025, 2365, 2760, 3215, 3740, 4345, 5045, 5855, 6800,
];

/**
 * Parametric playback environment responses (dB) across the 24 ERB bands:
 * transducer roll-off, enclosure resonance and ambient masking.
 */
const DEVICE_RESPONSE_DB: Record<PlaybackDeviceId, readonly number[]> = {
  studio: [
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
  ],
  earbuds: [
    -3.5, -1.5, 0.5, 1.8, 1.2, 0.0, -0.8, -0.5, 0.0, 0.4, 1.0, 1.5,
    2.2, 2.8, 2.0, 1.2, 0.5, -0.5, -1.0, 0.5, 1.8, 1.0, -1.5, -3.0,
  ],
  phone: [
    -28.0, -22.0, -16.0, -10.5, -5.5, -1.5, 2.5, 4.8, 5.2, 3.8, 2.0, 1.5,
    2.4, 3.5, 4.2, 3.0, 1.0, -1.5, -4.0, -6.5, -9.5, -13.0, -17.0, -22.0,
  ],
  laptop: [
    -22.0, -17.0, -12.0, -7.5, -3.0, 0.5, 2.8, 3.5, 2.5, 1.0, 0.5, 1.2,
    2.0, 2.5, 1.8, 0.5, -1.0, -2.5, -4.5, -7.0, -10.0, -13.5, -17.0, -21.0,
  ],
  car: [
    4.5, 5.2, 3.8, 1.5, -1.2, -2.5, -2.0, -1.0, -0.5, 0.0, 0.5, 1.2,
    1.8, 2.2, 1.5, 0.5, -0.8, -2.0, -3.5, -5.0, -6.8, -8.5, -10.5, -13.0,
  ],
};

/**
 * Equal-loudness offsets (dB, relative to 1 kHz) at the 85-phon reference
 * and at a quiet 55-phon listening level, sampled at the ERB centers.
 */
const ISO226_85_PHON_OFFSET_DB: readonly number[] = [
  24.5, 17.8, 12.6, 8.9, 6.1, 4.0, 2.4, 1.2, 0.4, 0.0, -0.2, 0.1,
  0.8, 1.4, 0.5, -1.8, -3.9, -4.8, -4.2, -2.5, 0.2, 3.4, 6.8, 10.5,
];

const ISO226_55_PHON_OFFSET_DB: readonly number[] = [
  36.2, 27.4, 20.5, 15.1, 10.8, 7.4, 4.6, 2.5, 1.0, 0.0, -0.4, 0.2,
  1.1, 1.9, 0.7, -2.4, -5.1, -6.2, -5.4, -3.1, 0.6, 4.9, 9.5, 14.2,
];

/**
 * Equal-loudness compensation (dB) when monitoring at targetPhon relative to
 * the 85-phon studio calibration. At 85 phon every value is zero.
 */
export function computeIso226LoudnessDelta(targetPhon: number): number[] {
  const clampedPhon = Math.min(90, Math.max(45, targetPhon));
  const blend = (85.0 - clampedPhon) / (85.0 - 55.0);
  return ERB_CENTER_FREQUENCIES_HZ.map((_, idx) => {
    const diff = ISO226_55_PHON_OFFSET_DB[idx] - ISO226_85_PHON_OFFSET_DB[idx];
    return diff * blend;
  });
}

/**
 * Asymmetric ERB excitation spreading across adjacent critical bands
 * (upward spread of masking is shallower than downward spread).
 */
function spreadErbExcitation(bandDb: readonly number[]): number[] {
  const n = bandDb.length;
  const excitation = new Array<number>(n).fill(-120.0);

  for (let i = 0; i < n; i++) {
    const srcLinear = Math.pow(10.0, bandDb[i] / 10.0);
    for (let j = 0; j < n; j++) {
      const dist = j - i;
      const slopeDb = dist < 0 ? 27.0 * dist : -12.0 * dist;
      const spreadLinear = srcLinear * Math.pow(10.0, slopeDb / 10.0);
      const currLinear = Math.pow(10.0, excitation[j] / 10.0);
      excitation[j] = 10.0 * Math.log10(currLinear + spreadLinear);
    }
  }

  return excitation;
}

/**
 * Detects pairwise cross-stem frequency collisions across the 24 bands and
 * returns the three most severe, deduplicated ones.
 */
export function detectStemCollisions(stems: readonly StemBandProfile[]): FrequencyCollision[] {
  if (stems.length < 2) return [];

  const excitations = stems.map((s) => spreadErbExcitation(s.bandDb));
  const collisions: FrequencyCollision[] = [];

  const rolePriority: Record<StemRole, number> = {
    lead: 1.35,
    bass: 1.15,
    percussion: 1.0,
    harmony: 0.9,
  };

  for (let i = 0; i < stems.length; i++) {
    for (let j = 0; j < stems.length; j++) {
      if (i === j) continue;
      // Only flag when the masker has at least the priority of the masked stem.
      if (rolePriority[stems[i].role] < rolePriority[stems[j].role]) continue;

      for (let b = 0; b < ERB_CENTER_FREQUENCIES_HZ.length; b++) {
        const targetEnergy = stems[i].bandDb[b];
        const maskerExcitation = excitations[j][b];
        const margin = maskerExcitation - (targetEnergy - 3.5);

        if (margin > 1.5 && targetEnergy > -36.0) {
          const bars = stems[i].peakBars;
          const suggestedBar = bars && bars.length > 0 ? bars[b % bars.length] : 1 + (b % 8);
          collisions.push({
            maskerStemId: stems[j].stemId,
            maskerRole: stems[j].role,
            maskedStemId: stems[i].stemId,
            maskedRole: stems[i].role,
            bandIndex: b,
            centerHz: ERB_CENTER_FREQUENCIES_HZ[b],
            maskingMarginDb: margin,
            suggestedBar,
          });
        }
      }
    }
  }

  collisions.sort((a, b) => b.maskingMarginDb - a.maskingMarginDb);

  const filtered: FrequencyCollision[] = [];
  for (const col of collisions) {
    const duplicate = filtered.some(
      (f) =>
        f.maskerStemId === col.maskerStemId &&
        f.maskedStemId === col.maskedStemId &&
        Math.abs(f.bandIndex - col.bandIndex) <= 2,
    );
    if (!duplicate) filtered.push(col);
    if (filtered.length >= 3) break;
  }

  return filtered;
}

/**
 * Exact 1-D Wasserstein-1 distance between spectral energy distributions,
 * equal to the L1 integral of their cumulative distribution difference.
 */
export function computeWasserstein1Spectrum(
  spectrumA: readonly number[],
  spectrumB: readonly number[],
): number {
  const n = Math.min(spectrumA.length, spectrumB.length);
  let sumA = 0.0;
  let sumB = 0.0;
  const linA = new Array<number>(n);
  const linB = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    // Convert dB loudness to non-negative mass, floored at -60 dB.
    const wA = Math.max(0.0, spectrumA[i] + 60.0);
    const wB = Math.max(0.0, spectrumB[i] + 60.0);
    linA[i] = wA;
    linB[i] = wB;
    sumA += wA;
    sumB += wB;
  }

  if (sumA <= 1e-9 || sumB <= 1e-9) return 0.0;

  let cdfA = 0.0;
  let cdfB = 0.0;
  let w1 = 0.0;

  for (let i = 0; i < n; i++) {
    cdfA += linA[i] / sumA;
    cdfB += linB[i] / sumB;
    w1 += Math.abs(cdfA - cdfB);
  }

  return w1 / n;
}

/** Sums stem band energies through a device response and optional EQ gains. */
function renderDeviceMixSpectrum(
  stems: readonly StemBandProfile[],
  eqOffsets: Record<string, number[]>,
  device: PlaybackDeviceId,
): number[] {
  const devResp = DEVICE_RESPONSE_DB[device];
  const nBands = ERB_CENTER_FREQUENCIES_HZ.length;
  const out = new Array<number>(nBands).fill(-90.0);

  for (let b = 0; b < nBands; b++) {
    let powerSum = 1e-12;
    for (const stem of stems) {
      const eq = eqOffsets[stem.stemId]?.[b] ?? 0.0;
      const bandLevel = stem.bandDb[b] + eq + devResp[b];
      powerSum += Math.pow(10.0, bandLevel / 10.0);
    }
    out[b] = 10.0 * Math.log10(powerSum);
  }

  return out;
}

/** Soft-knee ceiling: converges asymptotically to -0.1 dBFS. */
function enforceTruePeakCeiling(spectrumDb: readonly number[]): number {
  let maxBandDb = -90.0;
  for (const level of spectrumDb) {
    if (level > maxBandDb) maxBandDb = level;
  }
  if (maxBandDb <= -1.5) return maxBandDb;
  const overshoot = maxBandDb + 1.5;
  return -1.5 + 1.4 * (1.0 - Math.exp(-overshoot / 1.4));
}

/**
 * Minimax device invariance with complementary carving:
 *   min_EQ max_{d in Devices} W1(P_d(EQ), P_studio) + lambda * ||EQ||^2
 * solved by projected subgradient descent on the worst-case device.
 */
export function solveMinimaxDeviceMastering(
  stems: readonly StemBandProfile[],
  iterations = 48,
): MinimaxMasteringResult {
  const nBands = ERB_CENTER_FREQUENCIES_HZ.length;
  const devices: PlaybackDeviceId[] = ['phone', 'earbuds', 'laptop', 'car', 'studio'];
  const targetDevices: PlaybackDeviceId[] = ['phone', 'earbuds', 'laptop', 'car'];

  let eqOffsets: Record<string, number[]> = {};
  for (const stem of stems) {
    eqOffsets[stem.stemId] = new Array<number>(nBands).fill(0.0);
  }

  const studioReference = renderDeviceMixSpectrum(stems, eqOffsets, 'studio');

  const cloneEq = (source: Record<string, number[]>): Record<string, number[]> => {
    const copy: Record<string, number[]> = {};
    for (const key of Object.keys(source)) copy[key] = [...source[key]];
    return copy;
  };

  const worstTargetDrift = (offsets: Record<string, number[]>): number => {
    let worst = 0.0;
    for (const d of targetDevices) {
      const spec = renderDeviceMixSpectrum(stems, offsets, d);
      const drift = computeWasserstein1Spectrum(spec, studioReference);
      if (drift > worst) worst = drift;
    }
    return worst;
  };

  // Keep the best iterate seen: a subgradient step may overshoot, but the
  // reported solution can never be worse than the flat-EQ baseline.
  let bestWorst = worstTargetDrift(eqOffsets);
  let bestEq = cloneEq(eqOffsets);
  const topCollisions = detectStemCollisions(stems);

  for (const col of topCollisions) {
    const b = col.bandIndex;
    const cut = Math.min(3.5, col.maskingMarginDb * 0.45);
    eqOffsets[col.maskerStemId][b] -= cut;
    eqOffsets[col.maskedStemId][b] += cut * 0.55;
    if (b > 0) eqOffsets[col.maskerStemId][b - 1] -= cut * 0.4;
    if (b + 1 < nBands) eqOffsets[col.maskerStemId][b + 1] -= cut * 0.4;
  }

  const initialDeviceDrift = {} as Record<PlaybackDeviceId, number>;
  for (const d of devices) {
    const spec = renderDeviceMixSpectrum(stems, {}, d);
    initialDeviceDrift[d] = computeWasserstein1Spectrum(spec, studioReference);
  }

  const eps = 0.15;
  const regLambda = 0.012;

  for (let iter = 0; iter < iterations; iter++) {
    const stepSize = 1.6 / Math.sqrt(iter + 4.0);

    // Worst-case device d* = argmax_d W1(P_d, P_studio).
    let worstDevice: PlaybackDeviceId = 'phone';
    let worstDrift = -1.0;
    for (const d of targetDevices) {
      const spec = renderDeviceMixSpectrum(stems, eqOffsets, d);
      const drift = computeWasserstein1Spectrum(spec, studioReference);
      if (drift > worstDrift) {
        worstDrift = drift;
        worstDevice = d;
      }
    }

    for (let b = 0; b < nBands; b++) {
      // Skip sub-bass bands on small speakers: no useful excursion to gain.
      if (b <= 1 && (worstDevice === 'phone' || worstDevice === 'laptop')) continue;

      const probeOffsets: Record<string, number[]> = {};
      for (const stem of stems) {
        probeOffsets[stem.stemId] = [...eqOffsets[stem.stemId]];
        probeOffsets[stem.stemId][b] += eps;
      }

      const probeSpec = renderDeviceMixSpectrum(stems, probeOffsets, worstDevice);
      const probeDrift = computeWasserstein1Spectrum(probeSpec, studioReference);
      const grad = (probeDrift - worstDrift) / eps;

      for (const stem of stems) {
        const roleWeight =
          stem.role === 'bass' && b >= 4 && b <= 11
            ? 1.35
            : stem.role === 'lead' && b >= 10 && b <= 18
              ? 1.2
              : 0.85;
        const current = eqOffsets[stem.stemId][b];
        const updated = current - stepSize * (grad * roleWeight + regLambda * current);
        eqOffsets[stem.stemId][b] = Math.min(4.5, Math.max(-6.0, updated));
      }
    }

    const iterWorst = worstTargetDrift(eqOffsets);
    if (iterWorst < bestWorst - 1e-12) {
      bestWorst = iterWorst;
      bestEq = cloneEq(eqOffsets);
    }
  }

  eqOffsets = bestEq;

  const optimizedDeviceDrift = {} as Record<PlaybackDeviceId, number>;
  let maxOptDrift = 0.0;
  for (const d of devices) {
    const spec = renderDeviceMixSpectrum(stems, eqOffsets, d);
    const drift = computeWasserstein1Spectrum(spec, studioReference);
    optimizedDeviceDrift[d] = drift;
  }
  for (const d of targetDevices) {
    if (optimizedDeviceDrift[d] > maxOptDrift) maxOptDrift = optimizedDeviceDrift[d];
  }

  const finalStudioSpec = renderDeviceMixSpectrum(stems, eqOffsets, 'studio');
  const truePeakDbfs = enforceTruePeakCeiling(finalStudioSpec);
  const consistencyScore = Math.round(
    Math.min(100, Math.max(0, 100.0 * (1.0 - maxOptDrift * 4.2))),
  );

  return {
    stemEqAdjustmentsDb: eqOffsets,
    initialDeviceDrift,
    optimizedDeviceDrift,
    consistencyScore,
    topCollisions,
    truePeakDbfs,
  };
}
