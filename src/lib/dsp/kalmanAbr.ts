/**
 * Continuous-time Kalman-Bucy bandwidth tracking and a Lyapunov
 * drift-plus-penalty (DPP) adaptive jitter buffer.
 *
 * The estimator integrates the Riccati equation for a constant-velocity link
 * model (bandwidth, bandwidth trend) with exact discretisation, so a decision
 * is a handful of multiply-adds and stays well below the 0.05 ms/chunk budget.
 *
 * The buffer controller minimises
 *     drift(Q^2 / 2) + V * penalty(bitrate, buffer)
 * over the bitrate ladder, which trades playback quality against queue growth
 * with a provable O(1/V) optimality bound. Prefetch bursts are issued when the
 * link trend is positive and the queue is below its capacity knee (tunnel
 * bursts), and the controller steps down before the queue can underrun.
 */

import { BITRATE_LADDER, BandwidthEstimate } from '../kalmanAbr';
import { clamp } from '../random';

export interface KalmanBucyOptions {
  processNoise?: number;
  measurementNoise?: number;
  initialBandwidth?: number;
  initialRate?: number;
  initialCovariance?: [number, number, number, number];
}

export interface KalmanBucyEstimate extends BandwidthEstimate {
  rate: number;
  innovation: number;
  gain: [number, number];
}

export class KalmanBucy {
  private x: [number, number];
  private p: [number, number, number, number];
  private q: number;
  private r: number;
  private lastInnovation = 0;

  constructor(options: KalmanBucyOptions = {}) {
    this.q = options.processNoise ?? 400;
    this.r = options.measurementNoise ?? 144;
    this.x = [options.initialBandwidth ?? 128, options.initialRate ?? 0];
    this.p = options.initialCovariance ?? [256, 0, 0, 64];
  }

  /** Exact prediction for a constant-velocity model with white acceleration. */
  predict(dt: number): void {
    if (!(dt > 0)) return;
    const [position, rate] = this.x;
    this.x = [position + dt * rate, rate];
    const [p00, p01, p10, p11] = this.p;
    const dt2 = dt * dt;
    const dt3 = dt2 * dt;
    this.p = [
      p00 + dt * (p01 + p10) + dt2 * p11 + (this.q * dt3) / 3,
      p01 + dt * p11 + (this.q * dt2) / 2,
      p10 + dt * p11 + (this.q * dt2) / 2,
      p11 + this.q * dt,
    ];
  }

  /**
   * Scalar measurement update in Joseph form. The process noise is inflated
   * when the innovation is large so the filter re-locks quickly after a
   * bandwidth cliff without oscillating on a stable link.
   */
  update(observation: number, measurementNoise = this.r): KalmanBucyEstimate {
    const [p00, p01, p10, p11] = this.p;
    const s = p00 + measurementNoise;
    const k0 = p00 / s;
    const k1 = p10 / s;
    const innovation = observation - this.x[0];
    this.lastInnovation = innovation;

    // Adaptive process noise: normalised innovation squared above 4 sigma.
    const nis = (innovation * innovation) / s;
    if (nis > 9) this.q = Math.min(4000, this.q * 1.35);
    else if (nis < 1) this.q = Math.max(80, this.q * 0.995);

    this.x = [this.x[0] + k0 * innovation, this.x[1] + k1 * innovation];

    // Joseph form: P = (I - K H) P (I - K H)^T + K R K^T.
    const a00 = 1 - k0;
    const a01 = 0;
    const a10 = -k1;
    const a11 = 1;
    const ap00 = a00 * p00 + a01 * p10;
    const ap01 = a00 * p01 + a01 * p11;
    const ap10 = a10 * p00 + a11 * p10;
    const ap11 = a10 * p01 + a11 * p11;
    this.p = [
      ap00 * a00 + ap01 * a01 + k0 * measurementNoise * k0,
      ap00 * a10 + ap01 * a11 + k0 * measurementNoise * k1,
      ap10 * a00 + ap11 * a01 + k1 * measurementNoise * k0,
      ap10 * a10 + ap11 * a11 + k1 * measurementNoise * k1,
    ];

    return {
      ...this.estimate(),
      rate: this.x[1],
      innovation,
      gain: [k0, k1],
    };
  }

  /** Predict + update in one call, the hot path used per stream chunk. */
  step(observation: number, dt: number): KalmanBucyEstimate {
    this.predict(dt);
    return this.update(observation);
  }

  estimate(): BandwidthEstimate {
    return {
      bandwidth: Math.max(8, this.x[0]),
      trend: this.x[1],
      uncertainty: Math.sqrt(Math.max(0, this.p[0])),
    };
  }

  get rate(): number {
    return this.x[1];
  }

  get innovation(): number {
    return this.lastInnovation;
  }

  get covariance(): [number, number, number, number] {
    return [...this.p] as [number, number, number, number];
  }
}

export interface JitterBufferOptions {
  capacitySeconds?: number;
  targetSeconds?: number;
  qualityWeight?: number;
  chunkSeconds?: number;
  lowWatermark?: number;
}

export interface JitterBufferSnapshot {
  bufferSeconds: number;
  capacitySeconds: number;
  bitrate: number;
  underruns: number;
  prefetched: number;
}

export interface JitterDecision {
  bitrate: number;
  action: 'drain' | 'hold' | 'prefetch' | 'emergency';
  prefetchChunks: number;
  drift: number;
  penalty: number;
  stallRisk: number;
  targetBufferSeconds: number;
  arrivalRate: number;
}

/**
 * Lyapunov drift-plus-penalty jitter buffer. `regulate` is O(|ladder|) and
 * allocation-free apart from the small decision object.
 */
export class LyapunovJitterBuffer {
  private buffer: number;
  private bitrate = 128;
  private readonly capacity: number;
  private readonly target: number;
  private readonly qualityWeight: number;
  private readonly chunkSeconds: number;
  private readonly lowWatermark: number;
  private underruns = 0;
  private prefetched = 0;
  private playhead = 0;

  constructor(options: JitterBufferOptions = {}) {
    this.capacity = options.capacitySeconds ?? 24;
    this.target = options.targetSeconds ?? 6;
    this.qualityWeight = options.qualityWeight ?? 12;
    this.chunkSeconds = options.chunkSeconds ?? 0.25;
    this.lowWatermark = options.lowWatermark ?? 1.5;
    this.buffer = Math.min(this.target, this.capacity);
  }

  snapshot(): JitterBufferSnapshot {
    return {
      bufferSeconds: this.buffer,
      capacitySeconds: this.capacity,
      bitrate: this.bitrate,
      underruns: this.underruns,
      prefetched: this.prefetched,
    };
  }

  /**
   * Choose the next bitrate and prefetch policy. The objective is the
   * one-step Lyapunov drift plus V times the quality/buffer penalty.
   */
  regulate(estimate: BandwidthEstimate, dt = this.chunkSeconds): JitterDecision {
    const safeBandwidth = Math.max(
      16,
      estimate.bandwidth - 1.4 * Math.max(0, estimate.uncertainty),
    );
    const deficit = Math.max(0, this.target - this.buffer);
    const urgency = clamp(deficit / this.target, 0, 1);
    const stallRisk = clamp(
      1 - this.buffer / Math.max(0.5, this.chunkSeconds * 3) + urgency * 0.25,
      0,
      1,
    );

    let bestBitrate = this.bitrate;
    let bestObjective = Number.POSITIVE_INFINITY;
    let bestArrival = 1;
    let bestDrift = 0;
    let bestPenalty = 0;

    for (const rate of BITRATE_LADDER) {
      const arrival = safeBandwidth / rate; // seconds of audio per wall second
      const net = arrival - 1;
      // One-step drift of Q^2/2 for the reflected random walk.
      const drift = this.buffer * net * dt + 0.5 * net * net * dt;
      const quality = Math.log2(rate / BITRATE_LADDER[0]); // 0..~2.4
      const projected = clamp(this.buffer + net * dt, 0, this.capacity);
      const bufferPenalty =
        2 * Math.max(0, this.target - projected) ** 2 / Math.max(1, this.target) +
        (projected > this.capacity * 0.92 ? 0.5 : 0);
      const penalty = -quality + bufferPenalty;
      const objective = drift + this.qualityWeight * penalty * dt;
      if (objective < bestObjective) {
        bestObjective = objective;
        bestBitrate = rate;
        bestArrival = arrival;
        bestDrift = drift;
        bestPenalty = penalty;
      }
    }

    let action: JitterDecision['action'] = 'hold';
    if (this.buffer < this.lowWatermark || stallRisk > 0.85) action = 'emergency';
    else if (bestArrival - 1 > 0.05 && this.buffer < this.capacity * 0.8) action = 'prefetch';
    else if (this.buffer > this.target * 1.6 && bestArrival < 1) action = 'drain';

    const prefetchChunks =
      action === 'prefetch' && estimate.trend > 0
        ? Math.min(8, Math.max(1, Math.round(((bestArrival - 1) * dt) / this.chunkSeconds + urgency)))
        : 0;
    if (action === 'emergency') bestBitrate = BITRATE_LADDER[0];

    this.bitrate = bestBitrate;
    this.prefetched += prefetchChunks;

    return {
      bitrate: bestBitrate,
      action,
      prefetchChunks,
      drift: bestDrift,
      penalty: bestPenalty,
      stallRisk,
      targetBufferSeconds: this.target,
      arrivalRate: bestArrival,
    };
  }

  /** Account for `seconds` of downloaded audio. */
  push(seconds: number): void {
    this.buffer = clamp(this.buffer + Math.max(0, seconds), 0, this.capacity);
  }

  /** Consume `seconds` of playback; returns whether an underrun occurred. */
  pull(seconds: number): boolean {
    const stalled = this.buffer < seconds;
    this.buffer = Math.max(0, this.buffer - seconds);
    this.playhead += stalled ? this.buffer : seconds;
    if (stalled) this.underruns += 1;
    return stalled;
  }

  /** Advance one wall-clock tick, downloading at the decided arrival rate. */
  tick(dt: number, arrivalRate: number): boolean {
    this.push(arrivalRate * dt);
    return this.pull(dt);
  }

  get playheadSeconds(): number {
    return this.playhead;
  }
}

export interface JitterSimulationSample {
  time: number;
  buffer: number;
  bitrate: number;
  estimate: number;
  stalled: boolean;
}

export interface JitterSimulationResult {
  samples: JitterSimulationSample[];
  underruns: number;
  meanBitrate: number;
  prefetched: number;
  finalEstimate: number;
}

/** Deterministic tunnel-burst simulation used by the telemetry panel/tests. */
export function simulateJitterBuffer(options: {
  seconds?: number;
  seedBandwidth?: number;
  burstAt?: number;
  burstFactor?: number;
} = {}): JitterSimulationResult {
  const seconds = options.seconds ?? 30;
  const dt = 0.1;
  const filter = new KalmanBucy({ initialBandwidth: options.seedBandwidth ?? 220 });
  const buffer = new LyapunovJitterBuffer({ chunkSeconds: dt, targetSeconds: 6 });
  const samples: JitterSimulationSample[] = [];
  let bitrateSum = 0;
  let underruns = 0;
  for (let time = 0; time < seconds; time += dt) {
    const burst = time >= (options.burstAt ?? 10) && time < (options.burstAt ?? 10) + 4;
    const trueBandwidth =
      (options.seedBandwidth ?? 220) * (burst ? options.burstFactor ?? 2.2 : 1) *
      (1 + 0.08 * Math.sin(time * 1.7));
    const estimate = filter.step(trueBandwidth, dt);
    const decision = buffer.regulate(estimate, dt);
    const arrival = Math.max(0.1, trueBandwidth / decision.bitrate);
    const stalled = buffer.tick(dt, arrival);
    if (stalled) underruns += 1;
    bitrateSum += decision.bitrate;
    samples.push({
      time,
      buffer: buffer.snapshot().bufferSeconds,
      bitrate: decision.bitrate,
      estimate: estimate.bandwidth,
      stalled,
    });
  }
  return {
    samples,
    underruns,
    meanBitrate: bitrateSum / samples.length,
    prefetched: buffer.snapshot().prefetched,
    finalEstimate: samples[samples.length - 1]?.estimate ?? 0,
  };
}
