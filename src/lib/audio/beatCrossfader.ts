/**
 * Beat-synchronous automatic crossfader.
 *
 * Both queue tracks get an onset-envelope beat grid (tempo + beat/downbeat
 * phase). The incoming track is optionally time-stretched to the outgoing
 * tempo (phase-locked vocoder), its downbeat is aligned to the outgoing grid,
 * and the transition uses an equal-power curve with a resonant state-variable
 * filter sweep on both sides (outgoing low-pass closing, incoming high-pass
 * opening). A 4/4 bar is the default alignment period.
 */

import { onsetEnvelope, tempoFromEnvelope } from '../dsp/pitchKeyDetector';
import { phaseLockedTimeStretch } from '../dsp/phaseLockedVocoder';
import { transitionWeight } from './spectralRadio';

export interface BeatGridOptions {
  frameSize?: number;
  hop?: number;
  minBpm?: number;
  maxBpm?: number;
  beatsPerBar?: number;
}

export interface BeatGrid {
  bpm: number;
  confidence: number;
  /** Seconds to the first beat. */
  beatOffset: number;
  /** Seconds to the first downbeat. */
  downbeatOffset: number;
  beatSeconds: number;
  beats: number[];
  downbeats: number[];
  beatsPerBar: number;
  durationSeconds: number;
}

function bestPeriodicPhase(
  envelope: ArrayLike<number>,
  periodFrames: number,
  weight: (beat: number) => number = () => 1,
): { phase: number; score: number } {
  const length = envelope.length;
  let bestPhase = 0;
  let bestScore = -Infinity;
  const step = 0.25;
  for (let phase = 0; phase < periodFrames; phase += step) {
    let score = 0;
    let count = 0;
    for (let beat = 0; ; beat++) {
      const position = phase + beat * periodFrames;
      if (position >= length - 1) break;
      const index = Math.round(position);
      const local =
        (envelope[index] ?? 0) +
        0.5 * (envelope[index - 1] ?? 0) +
        0.5 * (envelope[index + 1] ?? 0);
      score += local * weight(beat);
      count += 1;
    }
    if (count > 0 && score / count > bestScore) {
      bestScore = score / count;
      bestPhase = phase;
    }
  }
  return { phase: bestPhase, score: Number.isFinite(bestScore) ? bestScore : 0 };
}

/** Tempo + beat/downbeat phase from a spectral-flux onset envelope. */
export function detectBeatGrid(
  samples: Float32Array,
  sampleRate: number,
  options: BeatGridOptions = {},
): BeatGrid {
  const beatsPerBar = options.beatsPerBar ?? 4;
  const { envelope, frameRate } = onsetEnvelope(samples, sampleRate, options);
  const tempo = tempoFromEnvelope(envelope, frameRate, options);
  const bpm = tempo.bpm > 0 ? tempo.bpm : 120;
  const beatSeconds = 60 / bpm;
  const periodFrames = beatSeconds * frameRate;
  const durationSeconds = samples.length / sampleRate;
  if (envelope.length === 0) {
    return {
      bpm,
      confidence: 0,
      beatOffset: 0,
      downbeatOffset: 0,
      beatSeconds,
      beats: [],
      downbeats: [],
      beatsPerBar,
      durationSeconds,
    };
  }
  const beat = bestPeriodicPhase(envelope, periodFrames);
  let bestDownbeat = 0;
  let bestAccent = -Infinity;
  for (let bar = 0; bar < beatsPerBar; bar++) {
    const phase = beat.phase + bar * periodFrames;
    let score = 0;
    let count = 0;
    for (let position = phase; position < envelope.length - 1; position += periodFrames * beatsPerBar) {
      const index = Math.round(position);
      score +=
        (envelope[index] ?? 0) +
        0.5 * (envelope[index - 1] ?? 0) +
        0.5 * (envelope[index + 1] ?? 0);
      count += 1;
    }
    const accent = count > 0 ? score / count : 0;
    if (accent > bestAccent) {
      bestAccent = accent;
      bestDownbeat = bar;
    }
  }
  const beatOffset = beat.phase / frameRate;
  const downbeatOffset = (beat.phase + bestDownbeat * periodFrames) / frameRate;
  const beats: number[] = [];
  const downbeats: number[] = [];
  for (let time = beatOffset; time < durationSeconds; time += beatSeconds) {
    beats.push(time);
    if (Math.abs(((time - downbeatOffset) / beatSeconds) % beatsPerBar) < 1e-6) downbeats.push(time);
  }
  return {
    bpm,
    confidence: tempo.confidence,
    beatOffset,
    downbeatOffset,
    beatSeconds,
    beats,
    downbeats,
    beatsPerBar,
    durationSeconds,
  };
}

export interface BeatAlignment {
  beatSeconds: number;
  barSeconds: number;
  /** Additional wait before starting the incoming track (always >= 0). */
  delaySeconds: number;
  /** Shortest signed correction: negative means advance the incoming track. */
  signedDelaySeconds: number;
  /** Signed phase error between the downbeat grids, in beats. */
  phaseErrorBeats: number;
  /** Time-stretch factor that makes the incoming track match the outgoing tempo. */
  stretchFactor: number;
  /** Downbeat-aligned read position inside the incoming track. */
  incomingStartSeconds: number;
  alignedBpm: number;
}

/** Align the incoming downbeat grid to the outgoing one over a bar. */
export function alignDownbeats(
  outgoing: BeatGrid,
  incoming: BeatGrid,
  beatsPerBar = outgoing.beatsPerBar,
): BeatAlignment {
  const beatSeconds = 60 / (outgoing.bpm || 120);
  const barSeconds = beatSeconds * beatsPerBar;
  const raw = outgoing.downbeatOffset - incoming.downbeatOffset;
  const delaySeconds = ((raw % barSeconds) + barSeconds) % barSeconds;
  const signedDelaySeconds = delaySeconds > barSeconds / 2 ? delaySeconds - barSeconds : delaySeconds;
  const stretchFactor =
    incoming.bpm > 0 && outgoing.bpm > 0 ? incoming.bpm / outgoing.bpm : 1;
  return {
    beatSeconds,
    barSeconds,
    delaySeconds,
    signedDelaySeconds,
    phaseErrorBeats: signedDelaySeconds / beatSeconds,
    stretchFactor,
    incomingStartSeconds: incoming.downbeatOffset,
    alignedBpm: outgoing.bpm,
  };
}

export function equalPowerGains(progress: number): { outgoing: number; incoming: number } {
  const t = Math.max(0, Math.min(1, progress));
  return {
    outgoing: Math.cos((t * Math.PI) / 2),
    incoming: Math.sin((t * Math.PI) / 2),
  };
}

/** Topology-preserving state-variable filter (Zavalishin TPT form). */
export class StateVariableFilter {
  private ic1eq = 0;
  private ic2eq = 0;

  constructor(private readonly sampleRate: number) {}

  reset(): void {
    this.ic1eq = 0;
    this.ic2eq = 0;
  }

  process(
    input: number,
    cutoffHz: number,
    resonance = 0.707,
    mode: 'lowpass' | 'highpass' | 'bandpass' = 'lowpass',
  ): number {
    const cutoff = Math.max(10, Math.min(this.sampleRate * 0.45, cutoffHz));
    const g = Math.tan((Math.PI * cutoff) / this.sampleRate);
    const k = 1 / Math.max(0.35, resonance);
    const a1 = 1 / (1 + g * (g + k));
    const a2 = g * a1;
    const a3 = g * a2;
    const v3 = input - this.ic2eq;
    const v1 = a1 * this.ic1eq + a2 * v3;
    const v2 = this.ic2eq + a2 * this.ic1eq + a3 * v3;
    this.ic1eq = 2 * v1 - this.ic1eq;
    this.ic2eq = 2 * v2 - this.ic2eq;
    if (mode === 'highpass') return input - k * v1 - v2;
    if (mode === 'bandpass') return v1;
    return v2;
  }
}

export interface CrossfadePlan {
  bpm: number;
  beats: number;
  durationSeconds: number;
  startSeconds: number;
  fadeStartDownbeat: number;
  alignment: BeatAlignment;
  stretchFactor: number;
  incomingStartSeconds: number;
  /** Camelot + tempo compatibility in [0, 1]; 0 when no keys were supplied. */
  harmonicScore: number;
  outgoing: BeatGrid;
  incoming: BeatGrid;
}

export interface CrossfadeOptions extends BeatGridOptions {
  beats?: number;
  startSeconds?: number;
  alignTempo?: boolean;
  outgoingGrid?: BeatGrid;
  incomingGrid?: BeatGrid;
  outgoingCamelot?: string;
  incomingCamelot?: string;
}

function nextDownbeat(offset: number, barSeconds: number, after: number): number {
  if (barSeconds <= 0) return Math.max(0, after);
  const relative = after - offset;
  const bars = Math.ceil(relative / barSeconds - 1e-9);
  return offset + bars * barSeconds;
}

/** Compute the transition plan without rendering audio. */
export function planBeatCrossfade(
  outgoing: Float32Array,
  incoming: Float32Array,
  sampleRate: number,
  options: CrossfadeOptions = {},
): CrossfadePlan {
  const outgoingGrid = options.outgoingGrid ?? detectBeatGrid(outgoing, sampleRate, options);
  const incomingGrid = options.incomingGrid ?? detectBeatGrid(incoming, sampleRate, options);
  const bpm = outgoingGrid.bpm || 120;
  const beats = Math.max(1, Math.round(options.beats ?? 8));
  const durationSeconds = (beats * 60) / bpm;
  const alignment = alignDownbeats(outgoingGrid, incomingGrid);
  const nominalStart = options.startSeconds ?? Math.max(0, outgoing.length / sampleRate - durationSeconds);
  const startSeconds = nextDownbeat(outgoingGrid.downbeatOffset, alignment.barSeconds, nominalStart);
  const stretchFactor = options.alignTempo === false ? 1 : alignment.stretchFactor;
  const harmonicScore =
    options.outgoingCamelot && options.incomingCamelot
      ? transitionWeight(
          { camelot: options.outgoingCamelot, bpm: outgoingGrid.bpm },
          { camelot: options.incomingCamelot, bpm: incomingGrid.bpm },
        ).combined
      : 0;
  return {
    bpm,
    beats,
    durationSeconds,
    startSeconds,
    fadeStartDownbeat: startSeconds,
    alignment,
    stretchFactor,
    incomingStartSeconds: incomingGrid.downbeatOffset,
    harmonicScore,
    outgoing: outgoingGrid,
    incoming: incomingGrid,
  };
}

export interface CrossfadeRender {
  output: Float32Array;
  plan: CrossfadePlan;
}

/**
 * Offline render of the transition: tempo-align, downbeat-align, equal-power
 * mix with a resonant filter sweep.
 */
export function renderBeatCrossfade(
  outgoing: Float32Array,
  incoming: Float32Array,
  sampleRate: number,
  options: CrossfadeOptions = {},
): CrossfadeRender {
  const plan = planBeatCrossfade(outgoing, incoming, sampleRate, options);
  const stretched =
    Math.abs(plan.stretchFactor - 1) > 1e-3
      ? phaseLockedTimeStretch(incoming, plan.stretchFactor)
      : incoming.slice();
  const startSample = Math.min(outgoing.length, Math.max(0, Math.round(plan.startSeconds * sampleRate)));
  const fadeSamples = Math.max(1, Math.round(plan.durationSeconds * sampleRate));
  const incomingStart = Math.max(
    0,
    Math.min(stretched.length - 1, Math.round(plan.incomingStartSeconds * plan.stretchFactor * sampleRate)),
  );
  const outputLength = Math.max(
    outgoing.length,
    startSample + Math.max(fadeSamples, stretched.length - incomingStart),
  );
  const output = new Float32Array(outputLength);
  const outgoingFilter = new StateVariableFilter(sampleRate);
  const incomingFilter = new StateVariableFilter(sampleRate);
  const logLow = Math.log(320);
  const logHigh = Math.log(Math.min(18000, sampleRate * 0.42));

  for (let i = 0; i < outputLength; i++) {
    const progress = Math.max(0, Math.min(1, (i - startSample) / fadeSamples));
    const gains = equalPowerGains(progress);
    const cutoffOutgoing = Math.exp(logHigh + (logLow - logHigh) * progress);
    const cutoffIncoming = Math.exp(logLow + (logHigh - logLow) * progress);
    const outgoingSample = i < outgoing.length ? outgoing[i] : 0;
    const incomingIndex = i - startSample + incomingStart;
    const incomingSample =
      incomingIndex >= 0 && incomingIndex < stretched.length ? stretched[incomingIndex] : 0;

    if (i < startSample) {
      output[i] = outgoingSample;
      continue;
    }
    if (i >= startSample + fadeSamples) {
      output[i] = incomingSample;
      continue;
    }
    const filteredOutgoing = outgoingFilter.process(outgoingSample, cutoffOutgoing, 1.2, 'lowpass');
    const filteredIncoming = incomingFilter.process(incomingSample, cutoffIncoming, 1.2, 'highpass');
    output[i] = filteredOutgoing * gains.outgoing + filteredIncoming * gains.incoming;
  }

  return { output, plan };
}
