/**
 * Continuous pitch-glide, ornament dynamics and nonlinear resonator kernel.
 *
 * 1. A driven cubic-restoring oscillator is integrated with a fixed-step
 *    fourth-order Runge-Kutta solver at a 240 Hz control rate. The four
 *    ornament shapes are oscillatory deflection, asymmetric slow swing,
 *    continuous portamento and overshoot stress.
 * 2. Smooth repulsive barriers for omitted (varjya) scale degrees and
 *    attractor wells at the primary/secondary resting degrees keep a
 *    trajectory inside the grammar of the active raga.
 * 3. Instantaneous sensory roughness (Plomp-Levelt curve summed over
 *    harmonic pairs) is evaluated against a four-string drone spectrum with
 *    bridge-buzz spectral tilt, and low-roughness/low-velocity frames are
 *    flagged as beat-locked pockets.
 * 4. Acoustic body colouration is a parallel bank of damped second-order
 *    modes, exported both as a complex response and as normalized Web Audio
 *    biquad coefficients.
 */

export type GamakaType = 'kampita' | 'andolan' | 'meend' | 'nokku';
export type AcousticBodyPreset = 'tanpura_gourd' | 'acoustic_guitar' | 'grand_piano';

export interface GamakaConstraintSpec {
  /** Allowed 22-shruti / scale anchor positions in cents [0, 1200) */
  allowedCents: readonly number[];
  /** Forbidden (varjya) pitch zones in cents [0, 1200) */
  varjyaCents: readonly number[];
  /** Primary resting pitch (vadi) in cents [0, 1200) */
  vadiCents: number;
  /** Secondary resting pitch (samvadi) in cents [0, 1200) */
  samvadiCents: number;
  /** True if the raga permits zig-zag traversal near forbidden degrees */
  allowVakraBypass?: boolean;
}

export interface GamakaTrajectoryParams {
  type: GamakaType;
  /** Starting pitch in cents relative to Sa (e.g. 386.31 for Shuddha Ga) */
  startCents: number;
  /** Target pitch in cents relative to Sa */
  targetCents: number;
  /** Duration in seconds */
  durationSec: number;
  /** Oscillation frequency in Hz for kampita/andolan (typically 3.5-7.5 Hz) */
  oscillationHz: number;
  /** Peak excursion depth in cents */
  depthCents: number;
  /** Damping ratio (0.05 = lively ring, 0.35 = damped glide) */
  dampingZeta: number;
  /** Cubic stiffness (cents^-2) controlling asymmetric swing sharpness */
  cubicStiffness: number;
  constraints: GamakaConstraintSpec;
}

export interface TrajectoryFrame {
  timeSec: number;
  cents: number;
  velocityCentsPerSec: number;
  frequencyHz: number;
  tanpuraRoughness: number;
  isZeroBeatPocket: boolean;
}

export interface ResonatorMode {
  centerHz: number;
  qFactor: number;
  linearGain: number;
}

export interface BiquadCoefficients {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export interface SpectralPartial {
  freqHz: number;
  amp: number;
}

const CONTROL_RATE_HZ = 240;
const DT = 1.0 / CONTROL_RATE_HZ;
const TWO_PI = 2.0 * Math.PI;

/**
 * Unwraps a pitch to the nearest octave-equivalent of a reference so glides
 * across Sa (0 / 1200 cents) stay continuous instead of snapping back.
 */
function unwrapCents(cents: number, referenceCents: number): number {
  let diff = cents - referenceCents;
  while (diff > 600) diff -= 1200;
  while (diff < -600) diff += 1200;
  return referenceCents + diff;
}

function wrapToOctave(cents: number): number {
  const m = cents % 1200;
  return m < 0 ? m + 1200 : m;
}

function signedOctaveDelta(a: number, b: number): number {
  let delta = wrapToOctave(a) - wrapToOctave(b);
  if (delta > 600) delta -= 1200;
  if (delta < -600) delta += 1200;
  return delta;
}

/**
 * Restoring acceleration contributed by the raga field:
 * - omitted degrees repel with a steep localized Gaussian force
 * - the two resting degrees pull gently within roughly a quarter tone
 *
 * Amplitudes scale with the squared natural frequency so the field stays
 * meaningful relative to the oscillator's own restoring force.
 */
function evaluateRagaFieldForce(
  thetaUnwrapped: number,
  constraints: GamakaConstraintSpec,
  omega0Squared: number,
): number {
  const barrierHalfWidth = 22.0; // ~1 shruti
  const barrierScale = constraints.allowVakraBypass ? 0.3 : 1.0;
  // Potential amplitude A = 2 * k * w^2; peak force ~0.039 A.
  const barrierStrength = 2.0 * omega0Squared * barrierHalfWidth * barrierHalfWidth * barrierScale;

  let force = 0.0;

  for (const forbidden of constraints.varjyaCents) {
    const rawDelta = signedOctaveDelta(thetaUnwrapped, forbidden);
    // The barrier center is a symmetric equilibrium: break the tie so an
    // exact forbidden pitch always escapes instead of sitting still.
    const delta = Math.abs(rawDelta) < 1e-6 ? 1e-3 : rawDelta;
    if (Math.abs(delta) < 90.0) {
      const norm = delta / barrierHalfWidth;
      const gauss = Math.exp(-(norm * norm));
      // Negative gradient of U(delta) = A * exp(-(delta/w)^2).
      force += barrierStrength * (2.0 * norm / barrierHalfWidth) * gauss;
    }
  }

  const attractors: ReadonlyArray<readonly [number, number]> = [
    [constraints.vadiCents, 1.0],
    [constraints.samvadiCents, 0.65],
  ];
  const attractorGain = 0.02 * omega0Squared;

  for (const [anchor, weight] of attractors) {
    const delta = signedOctaveDelta(thetaUnwrapped, anchor);
    if (Math.abs(delta) < 55.0) {
      const norm = delta / 30.0;
      force -= attractorGain * weight * delta * Math.exp(-(norm * norm));
    }
  }

  return force;
}

interface DrivingProfile {
  equilibrium: number;
  externalDrive: number;
}

/**
 * Equilibrium guide path and external forcing for one ornament shape.
 */
function evaluateDrivingProfile(
  t: number,
  params: GamakaTrajectoryParams,
  unwrappedTarget: number,
  omega0: number,
): DrivingProfile {
  const progress = Math.min(1.0, Math.max(0.0, t / Math.max(1e-4, params.durationSec)));
  // C2 quintic Hermite interpolation for the glide baseline.
  const smooth = progress * progress * progress * (progress * (progress * 6.0 - 15.0) + 10.0);
  const equilibrium = params.startCents + (unwrappedTarget - params.startCents) * smooth;

  switch (params.type) {
    case 'meend':
      return { equilibrium, externalDrive: 0.0 };
    case 'kampita': {
      // Tapered envelope prevents a click at the boundaries.
      const env = Math.sin(Math.PI * progress);
      const drive =
        env * params.depthCents * (omega0 * omega0) * Math.sin(TWO_PI * params.oscillationHz * t);
      return { equilibrium, externalDrive: drive };
    }
    case 'andolan': {
      // Slower, asymmetric swing biased toward the upper shruti.
      const env = Math.sin(Math.PI * progress);
      const omegaDrive = TWO_PI * Math.min(3.5, params.oscillationHz);
      const wave = Math.sin(omegaDrive * t) + 0.28 * Math.sin(2.0 * omegaDrive * t);
      return {
        equilibrium,
        externalDrive: env * (params.depthCents * 0.78) * (omega0 * omega0) * wave,
      };
    }
    case 'nokku': {
      // Sharp decaying overshoot settling onto the target.
      const impulse =
        params.depthCents * (omega0 * omega0) * Math.exp(-14.0 * t) * Math.cos(TWO_PI * 6.0 * t);
      return { equilibrium: unwrappedTarget, externalDrive: impulse };
    }
  }
}

/**
 * Integrates the continuous ornament trajectory with fixed-step RK4 and
 * annotates each frame with drone roughness.
 */
export function solveGamakaTrajectory(
  params: GamakaTrajectoryParams,
  tonicHz = 130.81278265, // C3 default Sa
): TrajectoryFrame[] {
  const totalSteps = Math.max(2, Math.ceil(params.durationSec * CONTROL_RATE_HZ));
  const unwrappedTarget = unwrapCents(params.targetCents, params.startCents);

  const naturalHz = Math.max(4.5, params.oscillationHz * 1.45);
  const omega0 = TWO_PI * naturalHz;
  const omega0Squared = omega0 * omega0;
  const twoZetaOmega = 2.0 * Math.max(0.04, params.dampingZeta) * omega0;
  const beta = params.cubicStiffness;

  const dronePartials = buildTanpuraSpectrum(tonicHz, 1.15);

  let theta = params.startCents;
  let vel =
    params.type === 'nokku' ? (params.startCents - unwrappedTarget) * 18.0 : 0.0;

  const acceleration = (t: number, x: number, v: number): number => {
    const { equilibrium, externalDrive } = evaluateDrivingProfile(
      t,
      params,
      unwrappedTarget,
      omega0,
    );
    const disp = x - equilibrium;
    const restoring = -omega0Squared * disp - beta * disp * disp * disp;
    const damping = -twoZetaOmega * v;
    const fieldForce = evaluateRagaFieldForce(x, params.constraints, omega0Squared);
    return restoring + damping + externalDrive + fieldForce;
  };

  const frames: TrajectoryFrame[] = [];

  for (let step = 0; step <= totalSteps; step++) {
    const t = step * DT;
    const freqHz = tonicHz * Math.pow(2.0, theta / 1200.0);
    const roughness = computeTanpuraRoughness(freqHz, dronePartials);

    frames.push({
      timeSec: t,
      cents: theta,
      velocityCentsPerSec: vel,
      frequencyHz: freqHz,
      tanpuraRoughness: roughness,
      isZeroBeatPocket: roughness < 0.14 && Math.abs(vel) < 180.0,
    });

    if (step === totalSteps) break;

    const k1x = vel;
    const k1v = acceleration(t, theta, vel);

    const k2x = vel + 0.5 * DT * k1v;
    const k2v = acceleration(t + 0.5 * DT, theta + 0.5 * DT * k1x, k2x);

    const k3x = vel + 0.5 * DT * k2v;
    const k3v = acceleration(t + 0.5 * DT, theta + 0.5 * DT * k2x, k3x);

    const k4x = vel + DT * k3v;
    const k4v = acceleration(t + DT, theta + DT * k3x, k4x);

    theta += (DT / 6.0) * (k1x + 2.0 * k2x + 2.0 * k3x + k4x);
    vel += (DT / 6.0) * (k1v + 2.0 * k2v + 2.0 * k3v + k4v);
  }

  return frames;
}

/**
 * Harmonic partials of a four-string tanpura (Pa - Sa' - Sa' - Sa) with
 * bridge-buzz overtone tilt controlled by jivariBrightness.
 */
export function buildTanpuraSpectrum(
  tonicHz: number,
  jivariBrightness = 1.15,
): SpectralPartial[] {
  const strings: ReadonlyArray<{ ratio: number; weight: number; harmonics: number }> = [
    { ratio: 0.75, weight: 0.85, harmonics: 10 }, // Mandra Pa
    { ratio: 1.0, weight: 1.0, harmonics: 12 }, // Madhya Sa
    { ratio: 1.0, weight: 0.95, harmonics: 12 }, // Madhya Sa
    { ratio: 0.5, weight: 0.9, harmonics: 14 }, // Kharaj Sa
  ];

  const partials: SpectralPartial[] = [];
  const alpha = Math.max(0.75, 1.85 - 0.6 * jivariBrightness);

  for (const string of strings) {
    const f0 = tonicHz * string.ratio;
    for (let n = 1; n <= string.harmonics; n++) {
      partials.push({ freqHz: f0 * n, amp: string.weight / Math.pow(n, alpha) });
    }
  }

  return partials;
}

/**
 * Sensory roughness between a six-harmonic melodic voice and the drone
 * spectrum, normalized to [0, 1].
 */
export function computeTanpuraRoughness(
  melodicHz: number,
  dronePartials: readonly SpectralPartial[],
): number {
  const voiceHarmonics = 6;
  let totalDissonance = 0.0;

  for (let h = 1; h <= voiceHarmonics; h++) {
    const f1 = melodicHz * h;
    const a1 = 1.0 / Math.pow(h, 1.1);

    for (const partial of dronePartials) {
      const f2 = partial.freqHz;
      const a2 = partial.amp;
      const fMin = Math.min(f1, f2);
      const fDiff = Math.abs(f1 - f2);
      if (fDiff < 1e-4) continue;

      // Sethares critical-bandwidth scaling.
      const s = 0.24 / (0.021 * fMin + 19.0);
      const x = s * fDiff;
      if (x > 3.5) continue;

      const pairRoughness = Math.min(a1, a2) * 5.0 * (Math.exp(-3.5 * x) - Math.exp(-5.75 * x));
      totalDissonance += Math.max(0.0, pairRoughness);
    }
  }

  return Math.min(1.0, totalDissonance / 4.2);
}

/** Modal acoustic body presets: air cavity, top-plate dipole and upper modes. */
export const ACOUSTIC_BODY_MODES: Record<AcousticBodyPreset, readonly ResonatorMode[]> = {
  tanpura_gourd: [
    { centerHz: 86.0, qFactor: 9.5, linearGain: 1.35 },
    { centerHz: 174.0, qFactor: 12.0, linearGain: 1.15 },
    { centerHz: 348.0, qFactor: 14.0, linearGain: 0.9 },
    { centerHz: 695.0, qFactor: 16.0, linearGain: 0.72 },
  ],
  acoustic_guitar: [
    { centerHz: 98.0, qFactor: 11.0, linearGain: 1.4 }, // Helmholtz air resonance
    { centerHz: 196.0, qFactor: 14.0, linearGain: 1.25 }, // Main top-plate dipole
    { centerHz: 392.0, qFactor: 15.0, linearGain: 0.85 },
    { centerHz: 540.0, qFactor: 18.0, linearGain: 0.65 },
  ],
  grand_piano: [
    { centerHz: 110.0, qFactor: 8.0, linearGain: 1.15 },
    { centerHz: 261.6, qFactor: 10.5, linearGain: 1.1 },
    { centerHz: 523.3, qFactor: 12.0, linearGain: 0.95 },
    { centerHz: 1318.5, qFactor: 15.0, linearGain: 0.8 }, // Duplex stringing shimmer
  ],
};

/**
 * Complex response of the parallel modal bank at probe frequencies, plus
 * normalized peaking biquad coefficients for each mode.
 */
export function evaluateBodyFrequencyResponse(
  modes: readonly ResonatorMode[],
  sampleRate: number,
  evalFrequenciesHz: readonly number[],
): {
  magnitudesDb: number[];
  phasesRad: number[];
  biquads: BiquadCoefficients[];
} {
  const biquads: BiquadCoefficients[] = modes.map((mode) => {
    const w0 = (TWO_PI * mode.centerHz) / sampleRate;
    const sinW0 = Math.sin(w0);
    const cosW0 = Math.cos(w0);
    const alpha = sinW0 / (2.0 * Math.max(0.5, mode.qFactor));
    const amp = Math.sqrt(Math.max(0.05, mode.linearGain));

    const b0 = 1.0 + alpha * amp;
    const b1 = -2.0 * cosW0;
    const b2 = 1.0 - alpha * amp;
    const a0 = 1.0 + alpha / amp;
    const a1 = -2.0 * cosW0;
    const a2 = 1.0 - alpha / amp;

    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  });

  const magnitudesDb: number[] = [];
  const phasesRad: number[] = [];

  for (const probeHz of evalFrequenciesHz) {
    const omega = (TWO_PI * probeHz) / sampleRate;
    const cos1 = Math.cos(-omega);
    const sin1 = Math.sin(-omega);
    const cos2 = Math.cos(-2.0 * omega);
    const sin2 = Math.sin(-2.0 * omega);

    // Cascade: H(e^{jw}) = product of each biquad's response.
    let totalRe = 1.0;
    let totalIm = 0.0;

    for (const c of biquads) {
      const numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2;
      const numIm = c.b1 * sin1 + c.b2 * sin2;
      const denRe = 1.0 + c.a1 * cos1 + c.a2 * cos2;
      const denIm = c.a1 * sin1 + c.a2 * sin2;
      const denMagSq = Math.max(1e-18, denRe * denRe + denIm * denIm);

      const hRe = (numRe * denRe + numIm * denIm) / denMagSq;
      const hIm = (numIm * denRe - numRe * denIm) / denMagSq;
      const nextRe = totalRe * hRe - totalIm * hIm;
      const nextIm = totalRe * hIm + totalIm * hRe;
      totalRe = nextRe;
      totalIm = nextIm;
    }

    const mag = Math.sqrt(totalRe * totalRe + totalIm * totalIm);
    magnitudesDb.push(20.0 * Math.log10(Math.max(1e-9, mag)));
    phasesRad.push(Math.atan2(totalIm, totalRe));
  }

  return { magnitudesDb, phasesRad, biquads };
}
