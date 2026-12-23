/**
 * Shared studio audition bus.
 *
 * One Web Audio graph serves Song Studio playback and Music Check balancing:
 * source -> 24-band shaping EQ -> acoustic body + device chain -> master gain
 * -> speakers. The graph is created lazily and owned here, so both panels can
 * attach without racing for the same AudioContext.
 *
 * Every method is a safe no-op when Web Audio is unavailable (jsdom, SSR).
 */

import type { DeviceId } from '../physics/devicePerception';
import {
  ERB_CENTER_FREQUENCIES_HZ,
  computeIso226LoudnessDelta,
} from '../physics/psychoacousticMastering';
import type { AcousticBodyPreset } from '../physics/gamakaResonatorField';
import { createDeviceChain, type DeviceChain } from './deviceChain';
import { loudnessMatchGainForCurve } from './perceptualLoudness';
import { playStudioVoice } from './studioVoices';
import type { StudioVoice } from '../songStudio';

export interface AuditionBusState {
  deviceId: DeviceId;
  bodyPreset: AcousticBodyPreset;
  eqGainsDb: readonly number[];
  beforeAfter: 'before' | 'after';
  listeningPhon: 55 | 85;
  looping: boolean;
}

export interface LoopNote {
  step: number;
  midi: number;
  length: number;
  /** 0..1 */
  velocity: number;
  voice: StudioVoice;
}

type Listener = (state: AuditionBusState) => void;
type ContextFactory = () => AudioContext | null;

const EQ_MIN_DB = -9;
const EQ_MAX_DB = 9;
const RAMP_TIME_CONSTANT = 0.015;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * BS.1770-measured makeup gain for a shaping curve. Short curves are spread
 * evenly across the full band set before measurement.
 */
export function loudnessMatchGain(curveDb: readonly number[]): number {
  if (curveDb.length === 0) return 1;
  const bands = ERB_CENTER_FREQUENCIES_HZ.length;
  if (curveDb.length === bands) return loudnessMatchGainForCurve(curveDb);
  const expanded = ERB_CENTER_FREQUENCIES_HZ.map(
    (_, index) =>
      curveDb[Math.round((index / Math.max(1, bands - 1)) * (curveDb.length - 1))] ?? 0,
  );
  return loudnessMatchGainForCurve(expanded);
}

/**
 * Mean per-band adjustment across all stems, used to drive one shared EQ.
 */
export function aggregateStemEq(
  adjustmentsByStem: Record<string, readonly number[]>,
  bandCount = ERB_CENTER_FREQUENCIES_HZ.length,
): number[] {
  const stems = Object.values(adjustmentsByStem);
  const curve = new Array<number>(bandCount).fill(0);
  if (stems.length === 0) return curve;

  for (const stem of stems) {
    for (let band = 0; band < bandCount; band++) {
      const value = stem[band];
      curve[band] += Number.isFinite(value) ? value : 0;
    }
  }
  return curve.map((value) => Number((value / stems.length).toFixed(3)));
}

/** Adds the equal-loudness contour of a quieter listening level to a curve. */
export function listeningAdjustedCurve(
  curveDb: readonly number[],
  phon: 55 | 85,
): number[] {
  const contour = computeIso226LoudnessDelta(phon);
  return curveDb.map((db, index) => Number((db + (contour[index] ?? 0)).toFixed(3)));
}

export class StudioAudioBus {
  private readonly contextFactory?: ContextFactory;
  private context: AudioContext | null = null;
  private input: GainNode | null = null;
  private master: GainNode | null = null;
  private chain: DeviceChain | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private listeners = new Set<Listener>();
  private visibilityBound = false;
  private loop: {
    grouped: Map<number, LoopNote[]>;
    stepSeconds: number;
    stepsPerCycle: number;
    startTime: number;
    nextStep: number;
    timer: number;
  } | null = null;
  private state: AuditionBusState = {
    deviceId: 'studio',
    bodyPreset: 'grand_piano',
    eqGainsDb: new Array<number>(ERB_CENTER_FREQUENCIES_HZ.length).fill(0),
    beforeAfter: 'after',
    listeningPhon: 85,
    looping: false,
  };

  constructor(contextFactory?: ContextFactory) {
    this.contextFactory = contextFactory;
  }

  getState(): AuditionBusState {
    return this.state;
  }

  /** The node a caller should connect its source into, or null without Web Audio. */
  get inputNode(): GainNode | null {
    this.ensureContext();
    return this.input;
  }

  get audioContext(): AudioContext | null {
    return this.ensureContext();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.state);
  }

  /** Contour-only curve (before) and contour plus balance (after). */
  private curvesForState(): { before: number[]; after: number[] } {
    const after = listeningAdjustedCurve(this.state.eqGainsDb, this.state.listeningPhon);
    const before = after.map((value, index) => value - (this.state.eqGainsDb[index] ?? 0));
    return { before, after };
  }

  private applyEqCurve(): void {
    const context = this.context;
    if (!context) return;
    const { before, after } = this.curvesForState();
    const active = this.state.beforeAfter === 'after' ? after : before;

    this.eqFilters.forEach((filter, index) => {
      const gain = clamp(active[index] ?? 0, EQ_MIN_DB, EQ_MAX_DB);
      filter.gain.setTargetAtTime(gain, context.currentTime, RAMP_TIME_CONSTANT);
    });

    if (this.master) {
      // Match the shaped side to the bypass side so A/B compares tone, not volume.
      const gain =
        this.state.beforeAfter === 'after'
          ? loudnessMatchGain(after) / Math.max(0.2, loudnessMatchGain(before))
          : 1;
      this.master.gain.setTargetAtTime(gain, context.currentTime, RAMP_TIME_CONSTANT);
    }
  }

  private bindVisibility(): void {
    if (this.visibilityBound || typeof document === 'undefined') return;
    this.visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      const context = this.context;
      if (!context) return;
      if (document.visibilityState === 'hidden') {
        void context.suspend?.().catch(() => undefined);
      } else if (context.state === 'suspended') {
        void context.resume?.().catch(() => undefined);
      }
    });
  }

  /** Create the graph on first use; returns null when Web Audio is absent. */
  ensureContext(): AudioContext | null {
    if (this.context) return this.context;
    if (typeof window === 'undefined') return null;

    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor && !this.contextFactory) return null;

    let context: AudioContext | null = null;
    try {
      context = this.contextFactory ? this.contextFactory() : new Ctor!();
    } catch {
      return null;
    }
    if (!context) return null;

    this.context = context;
    const input = context.createGain();
    const master = context.createGain();
    master.gain.value = 1;

    const eqFilters: BiquadFilterNode[] = [];
    for (const centerHz of ERB_CENTER_FREQUENCIES_HZ) {
      const filter = context.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = Math.min(context.sampleRate * 0.45, centerHz);
      filter.Q.value = 2.2;
      filter.gain.value = 0;
      eqFilters.push(filter);
    }

    const chain = createDeviceChain(context, this.state.deviceId, this.state.bodyPreset);

    let cursor: AudioNode = input;
    for (const filter of eqFilters) {
      cursor.connect(filter);
      cursor = filter;
    }
    cursor.connect(chain.input);
    chain.output.connect(master);
    master.connect(context.destination);

    this.input = input;
    this.master = master;
    this.eqFilters = eqFilters;
    this.chain = chain;
    this.bindVisibility();
    this.applyEqCurve();
    return context;
  }

  setDevice(deviceId: DeviceId): void {
    this.state = { ...this.state, deviceId };
    this.chain?.setDevice(deviceId);
    this.emit();
  }

  setBody(preset: AcousticBodyPreset): void {
    this.state = { ...this.state, bodyPreset: preset };
    this.chain?.setBody(preset);
    this.emit();
  }

  setEqCurve(curveDb: readonly number[]): void {
    this.state = {
      ...this.state,
      eqGainsDb: curveDb.map((db) => clamp(Number.isFinite(db) ? db : 0, EQ_MIN_DB, EQ_MAX_DB)),
    };
    this.applyEqCurve();
    this.emit();
  }

  setBeforeAfter(mode: 'before' | 'after'): void {
    this.state = { ...this.state, beforeAfter: mode };
    this.applyEqCurve();
    this.emit();
  }

  setListeningPhon(phon: 55 | 85): void {
    this.state = { ...this.state, listeningPhon: phon };
    this.applyEqCurve();
    this.emit();
  }

  /** Short audition pulse through the current chain. Silent without Web Audio. */
  previewChord(midiNotes: readonly number[], durationSec = 0.6): void {
    const context = this.ensureContext();
    const input = this.input;
    if (!context || !input) return;
    const start = context.currentTime + 0.01;
    const duration = clamp(durationSec, 0.1, 3);

    for (const midi of midiNotes.slice(0, 8)) {
      if (!Number.isFinite(midi)) continue;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.08 / Math.max(1, midiNotes.length), start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain).connect(input);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.02);
    }
  }

  /** Start a seamless loop of studio voices through the shared chain. */
  startLoop(events: readonly LoopNote[], bpm: number, stepsPerCycle: number): boolean {
    const context = this.ensureContext();
    const input = this.input;
    if (!context || !input || events.length === 0) return false;

    this.stopLoop();
    const cycle = Math.max(1, Math.min(256, Math.round(stepsPerCycle)));
    const grouped = new Map<number, LoopNote[]>();
    for (const event of events) {
      if (!Number.isFinite(event.midi)) continue;
      const step = ((Math.round(event.step) % cycle) + cycle) % cycle;
      const bucket = grouped.get(step) ?? [];
      bucket.push(event);
      grouped.set(step, bucket);
    }
    if (grouped.size === 0) return false;

    const loop = {
      grouped,
      stepSeconds: 60 / Math.max(30, Math.min(300, bpm)) / 4,
      stepsPerCycle: cycle,
      startTime: context.currentTime + 0.08,
      nextStep: 0,
      timer: 0,
    };
    this.loop = loop;
    loop.timer = window.setInterval(() => this.tickLoop(), 60);
    this.tickLoop();
    this.state = { ...this.state, looping: true };
    this.emit();
    return true;
  }

  private tickLoop(): void {
    const loop = this.loop;
    const context = this.context;
    const input = this.input;
    if (!loop || !context || !input) return;

    const horizon = context.currentTime + 0.2;
    while (loop.startTime + loop.nextStep * loop.stepSeconds < horizon) {
      const step = loop.nextStep % loop.stepsPerCycle;
      const when = loop.startTime + loop.nextStep * loop.stepSeconds;
      for (const event of loop.grouped.get(step) ?? []) {
        playStudioVoice(
          context,
          input,
          event.voice,
          event.midi,
          when,
          Math.max(0.08, event.length * loop.stepSeconds * 0.9),
          Math.max(0.05, Math.min(1, event.velocity)),
        );
      }
      loop.nextStep++;
      // Rebase every 64 cycles so float error never accumulates.
      if (loop.nextStep >= loop.stepsPerCycle * 64) {
        loop.startTime += loop.nextStep * loop.stepSeconds;
        loop.nextStep = 0;
      }
    }
  }

  stopLoop(): void {
    if (!this.loop) return;
    window.clearInterval(this.loop.timer);
    this.loop = null;
    this.state = { ...this.state, looping: false };
    this.emit();
  }

  get isLooping(): boolean {
    return this.loop !== null;
  }

  dispose(): void {
    this.stopLoop();
    for (const filter of this.eqFilters) {
      try {
        filter.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    this.eqFilters = [];
    this.chain?.dispose();
    this.chain = null;
    try {
      this.input?.disconnect();
      this.master?.disconnect();
    } catch {
      /* already disconnected */
    }
    this.input = null;
    this.master = null;
    this.context = null;
    this.listeners.clear();
  }
}

/** App-wide singleton used by Song Studio and Music Check. */
export const studioAudioBus = new StudioAudioBus();
