/**
 * Voice safety for dense polyphony: click-free edge ramps, a DC blocker, a
 * static peak limiter and a deterministic voice allocator that steals the
 * oldest note instead of growing the graph without bound.
 */

export interface LimitedBuffer {
  samples: Float32Array;
  gainReductionDb: number;
  peak: number;
}

/** Cosine fade in/out that removes the onset/offset discontinuity of a buffer. */
export function fadeEdges(
  samples: Float32Array,
  sampleRate: number,
  attackMs = 2,
  releaseMs = 8,
): Float32Array {
  const output = Float32Array.from(samples);
  const attack = Math.min(output.length, Math.max(1, Math.round((sampleRate * attackMs) / 1000)));
  const release = Math.min(output.length, Math.max(1, Math.round((sampleRate * releaseMs) / 1000)));
  for (let i = 0; i < attack; i++) {
    output[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / attack);
  }
  for (let i = 0; i < release; i++) {
    output[output.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / release);
  }
  return output;
}

/** One-pole DC blocker: y[n] = x[n] - x[n-1] + R·y[n-1], R = exp(-2π fc / fs). */
export function dcBlocker(samples: Float32Array, sampleRate: number, cutoffHz = 18): Float32Array {
  const output = new Float32Array(samples.length);
  if (samples.length === 0 || sampleRate <= 0) return output;
  const r = Math.exp((-2 * Math.PI * Math.max(1, cutoffHz)) / sampleRate);
  let x1 = 0;
  let y1 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = x - x1 + r * y1;
    x1 = x;
    y1 = y;
    output[i] = y;
  }
  return output;
}

/** Static gain limiter (click-free because the gain is constant per buffer). */
export function peakLimit(samples: Float32Array, ceiling = 0.98): LimitedBuffer {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak <= ceiling || peak === 0) {
    return { samples: Float32Array.from(samples), gainReductionDb: 0, peak };
  }
  const gain = ceiling / peak;
  const output = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) output[i] = samples[i] * gain;
  return {
    samples: output,
    gainReductionDb: -20 * Math.log10(gain),
    peak: ceiling,
  };
}

/** Attack / release envelope with a cosine shape and a unity sustain. */
export function clickFreeEnvelope(
  length: number,
  attackSamples: number,
  releaseSamples: number,
): Float32Array {
  const output = new Float32Array(Math.max(0, length));
  if (output.length === 0) return output;
  const attack = Math.max(1, Math.min(output.length, Math.round(attackSamples)));
  const release = Math.max(1, Math.min(output.length, Math.round(releaseSamples)));
  for (let i = 0; i < output.length; i++) {
    const attackGain = i < attack ? 0.5 - 0.5 * Math.cos((Math.PI * i) / attack) : 1;
    const fromEnd = output.length - 1 - i;
    const releaseGain = fromEnd < release ? 0.5 - 0.5 * Math.cos((Math.PI * fromEnd) / release) : 1;
    output[i] = Math.min(attackGain, releaseGain);
  }
  return output;
}

/** Largest sample-to-sample jump - a cheap click detector. */
export function maxSampleDelta(samples: Float32Array): number {
  let maximum = 0;
  for (let i = 1; i < samples.length; i++) {
    maximum = Math.max(maximum, Math.abs(samples[i] - samples[i - 1]));
  }
  return maximum;
}

export interface Allocation {
  stolen: number | null;
  active: number[];
}

/** Fixed-size voice allocator with oldest-note stealing. */
export class VoiceAllocator {
  private active: number[] = [];
  readonly maxVoices: number;

  constructor(maxVoices = 16) {
    this.maxVoices = Math.max(1, Math.round(maxVoices));
  }

  allocate(midi: number): Allocation {
    const existing = this.active.indexOf(midi);
    if (existing >= 0) this.active.splice(existing, 1);
    let stolen: number | null = null;
    if (this.active.length >= this.maxVoices) stolen = this.active.shift() ?? null;
    this.active.push(midi);
    return { stolen, active: [...this.active] };
  }

  release(midi: number): void {
    const index = this.active.indexOf(midi);
    if (index >= 0) this.active.splice(index, 1);
  }

  releaseAll(): void {
    this.active = [];
  }

  get voices(): number[] {
    return [...this.active];
  }
}
