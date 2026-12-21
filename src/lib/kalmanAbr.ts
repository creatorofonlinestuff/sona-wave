import { clamp, mulberry32 } from './random';

export interface KalmanOptions {
  dt?: number;
  processNoise?: number;
  measurementNoise?: number;
  initialBandwidth?: number;
  initialTrend?: number;
}

export interface BandwidthEstimate {
  bandwidth: number;
  trend: number;
  uncertainty: number;
}

export class BandwidthKalman {
  private x: [number, number];
  private p: [number, number, number, number];
  private readonly dt: number;
  private readonly q: number;
  private readonly r: number;

  constructor(options: KalmanOptions = {}) {
    this.dt = options.dt ?? 1;
    this.q = options.processNoise ?? 6;
    this.r = options.measurementNoise ?? 12;
    this.x = [options.initialBandwidth ?? 128, options.initialTrend ?? 0];
    this.p = [64, 0, 0, 16];
  }

  predict(dt = this.dt): void {
    const [position, velocity] = this.x;
    this.x = [position + dt * velocity, velocity];
    const [p00, p01, p10, p11] = this.p;
    const a00 = p00 + dt * p10;
    const a01 = p01 + dt * p11;
    const a10 = p10;
    const a11 = p11;
    this.p = [
      a00 + dt * a01 + (this.q * dt ** 3) / 3,
      a01 + (this.q * dt ** 2) / 2,
      a10 + dt * a11 + (this.q * dt ** 2) / 2,
      a11 + this.q * dt,
    ];
  }

  update(observation: number): BandwidthEstimate {
    const [p00, p01, , p11] = this.p;
    const innovationVariance = p00 + this.r;
    const k0 = p00 / innovationVariance;
    const k1 = p01 / innovationVariance;
    const innovation = observation - this.x[0];
    this.x = [this.x[0] + k0 * innovation, this.x[1] + k1 * innovation];
    this.p = [
      p00 - k0 * p00,
      p01 - k0 * p01,
      p01 - k1 * p00,
      p11 - k1 * p01,
    ];
    return this.estimate();
  }

  estimate(): BandwidthEstimate {
    return {
      bandwidth: Math.max(8, this.x[0]),
      trend: this.x[1],
      uncertainty: Math.sqrt(Math.max(0, this.p[0])),
    };
  }
}

export const BITRATE_LADDER = [48, 64, 96, 128, 160, 192, 256] as const;

export interface AbrState {
  bufferSeconds: number;
  capacitySeconds: number;
  currentBitrate: number;
}

export interface AbrDecision {
  bitrate: number;
  prefetchBurst: boolean;
  stallRisk: number;
  action: 'ramp-up' | 'hold' | 'step-down' | 'emergency';
}

export function lyapunovAbr(
  state: AbrState,
  estimate: BandwidthEstimate,
  options: { targetBuffer?: number; qualityWeight?: number } = {},
): AbrDecision {
  const target = options.targetBuffer ?? 6;
  const safeBandwidth = Math.max(
    16,
    estimate.bandwidth - 1.4 * Math.max(0, estimate.uncertainty),
  );
  const sustainable =
    [...BITRATE_LADDER].reverse().find((rate) => rate <= safeBandwidth * 0.82) ?? BITRATE_LADDER[0];

  const deficit = Math.max(0, target - state.bufferSeconds);
  const urgency = clamp(deficit / target, 0, 1);
  const netDrain = state.currentBitrate - estimate.bandwidth;
  const secondsToEmpty =
    netDrain > 0
      ? (state.bufferSeconds * state.currentBitrate) / netDrain
      : Number.POSITIVE_INFINITY;
  const stallRisk = Number.isFinite(secondsToEmpty)
    ? clamp(1 - secondsToEmpty / 5, 0, 1)
    : 0;

  let bitrate = state.currentBitrate;
  let action: AbrDecision['action'] = 'hold';

  if (state.bufferSeconds < 1.5 || stallRisk > 0.8) {
    bitrate = BITRATE_LADDER[0];
    action = 'emergency';
  } else if (urgency > 0.55) {
    bitrate = Math.min(state.currentBitrate, sustainable);
    action = bitrate < state.currentBitrate ? 'step-down' : 'hold';
  } else if (sustainable > state.currentBitrate * 1.2 && state.bufferSeconds > target * 0.9) {
    bitrate = sustainable;
    action = 'ramp-up';
  } else if (sustainable < state.currentBitrate * 0.85) {
    bitrate = sustainable;
    action = 'step-down';
  }

  const prefetchBurst =
    estimate.trend > 5 &&
    state.bufferSeconds < state.capacitySeconds * 0.65 &&
    urgency < 0.5 &&
    stallRisk < 0.25;

  return { bitrate, prefetchBurst, stallRisk, action };
}

export interface SimulationOptions {
  seed?: number;
  seconds?: number;
  chunksPerSecond?: number;
  baseBandwidth?: number;
  jitter?: number;
  cliffAt?: number;
  cliffFactor?: number;
  capacitySeconds?: number;
}

export interface SimulationSample {
  time: number;
  trueBandwidth: number;
  estimate: number;
  buffer: number;
  bitrate: number;
  stalled: boolean;
}

export interface SimulationResult {
  samples: SimulationSample[];
  stalls: number;
  stallSeconds: number;
  meanBitrate: number;
  baselineStalls: number;
  prefetchBursts: number;
  finalEstimate: number;
}

function runNetwork(options: Required<SimulationOptions>, adaptive: boolean): {
  samples: SimulationSample[];
  stalls: number;
  stallSeconds: number;
  meanBitrate: number;
  prefetchBursts: number;
} {
  const rand = mulberry32(options.seed);
  const kilter = new BandwidthKalman({ dt: 1 / options.chunksPerSecond, measurementNoise: 18 });
  let buffer = 3;
  let bitrate = 128;
  let stalls = 0;
  let stallSeconds = 0;
  let bitrateSum = 0;
  let prefetchBursts = 0;
  const samples: SimulationSample[] = [];
  const total = options.seconds * options.chunksPerSecond;
  const dt = 1 / options.chunksPerSecond;

  for (let chunk = 0; chunk < total; chunk++) {
    const time = chunk / options.chunksPerSecond;
    const cliff = time >= options.cliffAt && time < options.cliffAt + 9;
    const shape = 1 + 0.18 * Math.sin(time / 3.1) + 0.1 * Math.sin(time / 1.3);
    const trueBandwidth = Math.max(
      24,
      options.baseBandwidth * shape * (cliff ? options.cliffFactor : 1),
    );
    const observation = Math.max(
      16,
      trueBandwidth * (1 + (rand() * 2 - 1) * options.jitter),
    );

    kilter.predict();
    const estimate = kilter.update(observation);

    if (adaptive) {
      const decision = lyapunovAbr(
        { bufferSeconds: buffer, capacitySeconds: options.capacitySeconds, currentBitrate: bitrate },
        estimate,
      );
      bitrate = decision.bitrate;
      if (decision.prefetchBurst) prefetchBursts += 1;
    }

    buffer += dt * (trueBandwidth / bitrate - 1);
    let stalled = false;
    if (buffer <= 0) {
      stalled = true;
      stalls += 1;
      stallSeconds += dt;
      buffer = 0;
    }
    buffer = Math.min(options.capacitySeconds, buffer);
    bitrateSum += bitrate;
    samples.push({ time, trueBandwidth, estimate: estimate.bandwidth, buffer, bitrate, stalled });
  }

  return { samples, stalls, stallSeconds, meanBitrate: bitrateSum / Math.max(1, total), prefetchBursts };
}

export function simulateAdaptiveStream(options: SimulationOptions = {}): SimulationResult {
  const resolved: Required<SimulationOptions> = {
    seed: options.seed ?? 7,
    seconds: options.seconds ?? 60,
    chunksPerSecond: options.chunksPerSecond ?? 4,
    baseBandwidth: options.baseBandwidth ?? 220,
    jitter: options.jitter ?? 0.35,
    cliffAt: options.cliffAt ?? 24,
    cliffFactor: options.cliffFactor ?? 0.32,
    capacitySeconds: options.capacitySeconds ?? 24,
  };
  const adaptive = runNetwork(resolved, true);
  const baseline = runNetwork(resolved, false);
  return {
    samples: adaptive.samples,
    stalls: adaptive.stalls,
    stallSeconds: adaptive.stallSeconds,
    meanBitrate: adaptive.meanBitrate,
    baselineStalls: baseline.stalls,
    prefetchBursts: adaptive.prefetchBursts,
    finalEstimate: adaptive.samples[adaptive.samples.length - 1]?.estimate ?? 0,
  };
}
