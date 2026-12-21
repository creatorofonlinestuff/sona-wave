/**
 * Zero-dropout guard for the look-ahead transport.
 *
 * The audio callback runs on a hard deadline: if a step is scheduled later
 * than its block boundary, the render quantum is already gone and the result
 * is a click or a dropped step. This module keeps a bounded window of
 * (expected, actual) scheduling timestamps and derives deterministic latency
 * metrics from them:
 *
 *   lateness_i = actual_i - expected_i
 *   underrun   = lateness_i > block duration
 *   p95        = 95th percentile of |lateness|
 *   lookahead  = clamp(ceil(p95 + 2 sigma + block), 20 ms, 500 ms)
 *
 * The same numbers drive the Studio HUD and the recommendation for how far
 * ahead the scheduler should queue work. The AudioWorklet bridge is a
 * pass-through meter that reports block counts; it is optional and degrades
 * to null when the browser (or jsdom) has no worklet support.
 */

import { clamp, mulberry32 } from '../random';

export interface GuardRecordOptions {
  /** Render quantum or scheduling block, in seconds. */
  blockDuration?: number;
  /** Lateness below this is treated as normal timer noise. */
  toleranceMs?: number;
}

export type GuardHealth = 'locked' | 'drifting' | 'starved';

export interface GuardMetrics {
  ticks: number;
  lateTicks: number;
  underruns: number;
  meanJitterMs: number;
  p95JitterMs: number;
  maxJitterMs: number;
  driftMs: number;
  health: GuardHealth;
  recommendedLookaheadMs: number;
}

interface Sample {
  latenessMs: number;
  blockMs: number;
}

/**
 * Ring buffer of scheduling lateness samples. All times are in seconds at the
 * call site and exposed in milliseconds in the metrics.
 */
export class SchedulingGuard {
  private samples: Sample[] = [];
  private readonly capacity: number;
  private readonly toleranceMs: number;

  constructor(options: { capacity?: number; toleranceMs?: number } = {}) {
    this.capacity = clamp(Math.round(options.capacity ?? 120), 8, 2048);
    this.toleranceMs = Math.max(0, options.toleranceMs ?? 3);
  }

  record(expectedTime: number, actualTime: number, options: GuardRecordOptions = {}): void {
    if (!Number.isFinite(expectedTime) || !Number.isFinite(actualTime)) return;
    const blockMs = Math.max(1, (options.blockDuration ?? 0.0116) * 1000);
    this.samples.push({ latenessMs: (actualTime - expectedTime) * 1000, blockMs });
    if (this.samples.length > this.capacity) this.samples.shift();
  }

  reset(): void {
    this.samples = [];
  }

  get size(): number {
    return this.samples.length;
  }

  metrics(): GuardMetrics {
    if (this.samples.length === 0) {
      return {
        ticks: 0,
        lateTicks: 0,
        underruns: 0,
        meanJitterMs: 0,
        p95JitterMs: 0,
        maxJitterMs: 0,
        driftMs: 0,
        health: 'locked',
        recommendedLookaheadMs: 20,
      };
    }
    const absolute = this.samples.map((sample) => Math.abs(sample.latenessMs)).sort((a, b) => a - b);
    const signed = this.samples.map((sample) => sample.latenessMs);
    const mean = signed.reduce((sum, value) => sum + value, 0) / signed.length;
    const meanAbsolute =
      absolute.reduce((sum, value) => sum + value, 0) / Math.max(1, absolute.length);
    const variance =
      absolute.reduce((sum, value) => sum + (value - meanAbsolute) ** 2, 0) /
      Math.max(1, absolute.length);
    const sigma = Math.sqrt(variance);
    const p95 = absolute[Math.min(absolute.length - 1, Math.floor(absolute.length * 0.95))];
    const max = absolute[absolute.length - 1];
    const blockMs = this.samples[this.samples.length - 1].blockMs;
    const lateTicks = this.samples.filter((sample) => sample.latenessMs > this.toleranceMs).length;
    const underruns = this.samples.filter((sample) => sample.latenessMs > sample.blockMs).length;
    const driftMs = mean;
    const recommendedLookaheadMs = clamp(
      Math.ceil(p95 + 2 * sigma + blockMs),
      20,
      500,
    );
    const health: GuardHealth =
      underruns > 0 || max > blockMs
        ? 'starved'
        : p95 > this.toleranceMs * 2 || Math.abs(driftMs) > this.toleranceMs
          ? 'drifting'
          : 'locked';
    return {
      ticks: this.samples.length,
      lateTicks,
      underruns,
      meanJitterMs: meanAbsolute,
      p95JitterMs: p95,
      maxJitterMs: max,
      driftMs,
      health,
      recommendedLookaheadMs,
    };
  }
}

/**
 * Deterministic demo trace for the HUD: timer noise plus periodic spikes,
 * always bounded below one block so the default trace is dropout-free.
 */
export function simulateSchedulingGuard(
  seed = 7,
  ticks = 96,
  options: { blockMs?: number; baseJitterMs?: number } = {},
): GuardMetrics {
  const blockMs = Math.max(2, options.blockMs ?? 11.6);
  const baseJitterMs = Math.max(0.1, options.baseJitterMs ?? 1.6);
  const rng = mulberry32(seed);
  const guard = new SchedulingGuard({ capacity: Math.max(16, ticks) });
  for (let tick = 0; tick < ticks; tick++) {
    const expected = (tick * blockMs) / 1000;
    const noise = (rng() - 0.5) * 2 * baseJitterMs;
    const spike = tick > 0 && tick % 23 === 0 ? blockMs * 0.72 : 0;
    const latenessMs = clamp(noise + spike, -blockMs * 0.5, blockMs * 0.92);
    guard.record(expected, expected + latenessMs / 1000, { blockDuration: blockMs / 1000 });
  }
  return guard.metrics();
}

/**
 * Pass-through AudioWorkletProcessor. It copies input to output and posts a
 * latency report every 128 blocks; the main thread can use the block counter
 * to detect a stalled render thread.
 */
export function createWorkletGuardProcessorSource(): string {
  return `
class SonaGuardProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.blocks = 0;
    this.frames = 0;
    this.reportEvery = (options && options.processorOptions && options.processorOptions.reportEvery) || 128;
  }
  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    for (let channel = 0; channel < output.length; channel++) {
      const source = input[channel];
      const target = output[channel];
      if (source) target.set(source);
      else target.fill(0);
    }
    this.blocks += 1;
    this.frames += output.length > 0 ? output[0].length : 128;
    if (this.blocks % this.reportEvery === 0) {
      this.port.postMessage({ blocks: this.blocks, frames: this.frames, currentTime });
    }
    return true;
  }
}
registerProcessor('sona-guard', SonaGuardProcessor);
`;
}

/**
 * Load the guard worklet into a context. Returns null without
 * `audioWorklet`, `AudioWorkletNode`, Blob or URL support, and swallows module
 * load failures so a missing worklet never breaks the studio.
 */
export async function createWorkletGuard(
  context: AudioContext | null,
): Promise<AudioWorkletNode | null> {
  if (
    !context ||
    !context.audioWorklet ||
    typeof AudioWorkletNode !== 'function' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }
  let url: string | null = null;
  try {
    url = URL.createObjectURL(
      new Blob([createWorkletGuardProcessorSource()], { type: 'application/javascript' }),
    );
    await context.audioWorklet.addModule(url);
    return new AudioWorkletNode(context, 'sona-guard');
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}
