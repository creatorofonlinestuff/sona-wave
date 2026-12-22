/**
 * Main-thread bridge for the SonaWave spectral AudioWorklet.
 *
 * The audio thread owns the ring buffer, window, FFT and chroma accumulation;
 * this module only decodes compact frames, derives swara/raga readings and
 * recycles frame buffers. Everything is feature-detected: without
 * `audioWorklet` / `AudioWorkletNode` (jsdom, older browsers) `create()` returns
 * null and callers keep their main-thread fallback.
 */

import {
  SHRUTI_22_DEGREES,
  hzToMidi,
  mod,
  nearestShrutiDegree,
} from '../musicMath/pitchAlgebra';
import { rankRagasByChord } from '../musicMath/ragaHarmonyGraph';
import workletSource from './worklets/spectral-processor.js?raw';

export const SPECTRAL_PROTOCOL_VERSION = 1;
export const SPECTRAL_FFT_SIZE = 4096;
export const SPECTRAL_HOP_SIZE = 1024;
export const SPECTRAL_PC_BINS = 12;
export const SPECTRAL_SHRUTI_BINS = 22;
export const SPECTRAL_BANDS = 64;
/** version + index + rms + pitch + clarity + centroid + flux + hnr + chroma + spectrum */
export const SPECTRAL_FRAME_LENGTH =
  8 + SPECTRAL_PC_BINS + SPECTRAL_SHRUTI_BINS + SPECTRAL_BANDS; // 106

export const SPECTRAL_PROCESSOR_NAME = 'sona-spectral';
export { workletSource as SPECTRAL_WORKLET_SOURCE };

/** Carnatic swara names for the twelve equal-tempered pitch classes. */
export const CARNATIC_SWARA_NAMES = [
  'Sa',
  'Re1',
  'Re2',
  'Ga2',
  'Ga3',
  'Ma1',
  'Ma2',
  'Pa',
  'Dha1',
  'Dha2',
  'Ni2',
  'Ni3',
] as const;

export function carnaticSwaraForPc(pc: number): string {
  return CARNATIC_SWARA_NAMES[mod(Math.round(pc))];
}

export interface SpectralFrame {
  protocol: number;
  index: number;
  rms: number;
  pitchHz: number;
  clarity: number;
  centroidHz: number;
  flux: number;
  hnrDb: number;
  pitchClassEnergy: Float32Array;
  shrutiEnergy: Float32Array;
  spectrum: Float32Array;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Validate and copy a worklet frame. Arrays are copied because the caller
 * transfers the source buffer straight back to the audio thread.
 */
export function decodeSpectralFrame(raw: ArrayLike<number> | null | undefined): SpectralFrame | null {
  if (!raw || raw.length < SPECTRAL_FRAME_LENGTH) return null;
  for (let i = 0; i < SPECTRAL_FRAME_LENGTH; i++) {
    if (!Number.isFinite(raw[i])) return null;
  }
  if (Math.round(raw[0]) !== SPECTRAL_PROTOCOL_VERSION) return null;
  const pitchClassEnergy = new Float32Array(SPECTRAL_PC_BINS);
  const shrutiEnergy = new Float32Array(SPECTRAL_SHRUTI_BINS);
  const spectrum = new Float32Array(SPECTRAL_BANDS);
  for (let i = 0; i < SPECTRAL_PC_BINS; i++) {
    pitchClassEnergy[i] = clamp(raw[8 + i], 0, 1);
  }
  for (let i = 0; i < SPECTRAL_SHRUTI_BINS; i++) {
    shrutiEnergy[i] = clamp(raw[8 + SPECTRAL_PC_BINS + i], 0, 1);
  }
  for (let i = 0; i < SPECTRAL_BANDS; i++) {
    spectrum[i] = clamp(raw[8 + SPECTRAL_PC_BINS + SPECTRAL_SHRUTI_BINS + i], 0, 1);
  }
  return {
    protocol: SPECTRAL_PROTOCOL_VERSION,
    index: Math.max(0, Math.round(raw[1])),
    rms: clamp(raw[2], 0, 1),
    pitchHz: clamp(raw[3], 0, 20_000),
    clarity: clamp(raw[4], 0, 1),
    centroidHz: clamp(raw[5], 0, 24_000),
    flux: clamp(raw[6], 0, 1e6),
    hnrDb: clamp(raw[7], -60, 120),
    pitchClassEnergy,
    shrutiEnergy,
    spectrum,
  };
}

export interface LiveSwaraReading {
  /** Carnatic label, e.g. Sa, Re1, Ga2, Ma1, Pa. */
  swara: string;
  /** 22-shruti degree index and just ratio label. */
  shrutiIndex: number;
  shrutiLabel: string;
  /** Cents above Sa, folded into one octave (0..1200). */
  centsFromSa: number;
  /** Signed distance to the nearest shruti, in cents. */
  deviationCents: number;
  /** Equal-tempered pitch class relative to Sa. */
  pitchClass: number;
}

/** Map a detected frequency onto Sa-relative cents, 22 shrutis and a swara. */
export function readLiveSwara(pitchHz: number, saHz: number): LiveSwaraReading | null {
  if (!Number.isFinite(pitchHz) || pitchHz <= 0) return null;
  if (!Number.isFinite(saHz) || saHz <= 0) return null;
  const relative = 1200 * Math.log2(pitchHz / saHz);
  const centsFromSa = mod(relative, 1200);
  const { degree, deviationCents } = nearestShrutiDegree(centsFromSa);
  return {
    swara: carnaticSwaraForPc(Math.round(centsFromSa / 100)),
    shrutiIndex: degree.index,
    shrutiLabel: degree.label,
    centsFromSa,
    deviationCents,
    pitchClass: mod(Math.round(centsFromSa / 100)),
  };
}

export interface PitchGateOptions {
  /** RMS needed to open the gate from silence. */
  openRms?: number;
  /** Lower RMS that keeps an open gate from chattering closed. */
  closeRms?: number;
  /** Minimum harmonic clarity for a valid pitch. */
  minClarity?: number;
  /** Median window, in frames. */
  history?: number;
  /** EMA factor applied after the median filter (0..1). */
  smoothing?: number;
  /** Frames to hold the last pitch after the signal disappears. */
  holdFrames?: number;
}

export interface SmoothedPitch {
  pitchHz: number;
  centsFromSa: number;
  active: boolean;
  confidence: number;
}

/**
 * Noise-gate + median/EMA pitch tracker.
 *
 * RMS hysteresis prevents a quiet room from flickering the swara on and off:
 * the gate opens only above `openRms` and closes below the lower `closeRms`.
 * A short median window rejects single-frame octave jumps, then an EMA removes
 * the remaining cents jitter. The last pitch is held briefly so the needle
 * settles instead of snapping to zero.
 */
export class PitchTracker {
  private open = false;
  private history: number[] = [];
  private silentFrames = 0;
  private last: SmoothedPitch = { pitchHz: 0, centsFromSa: 0, active: false, confidence: 0 };
  private saHz: number;
  private readonly options: Required<PitchGateOptions>;

  constructor(saHz: number, options: PitchGateOptions = {}) {
    this.saHz = saHz;
    this.options = {
      openRms: options.openRms ?? 0.012,
      closeRms: options.closeRms ?? 0.005,
      minClarity: options.minClarity ?? 0.45,
      history: Math.max(1, options.history ?? 5),
      smoothing: Math.max(0.01, Math.min(1, options.smoothing ?? 0.35)),
      holdFrames: Math.max(0, options.holdFrames ?? 6),
    };
  }

  setSa(saHz: number): void {
    if (!(saHz > 0)) return;
    // A new tonic invalidates the cents history, so start the lock fresh.
    if (Math.abs(1200 * Math.log2(saHz / this.saHz)) > 1) this.reset();
    this.saHz = saHz;
  }

  get isOpen(): boolean {
    return this.open;
  }

  reset(): void {
    this.open = false;
    this.history = [];
    this.silentFrames = 0;
    this.last = { pitchHz: 0, centsFromSa: 0, active: false, confidence: 0 };
  }

  update(frame: SpectralFrame): SmoothedPitch {
    const { openRms, closeRms, minClarity, history, smoothing, holdFrames } = this.options;
    const threshold = this.open ? closeRms : openRms;
    const hasSignal =
      frame.rms >= threshold && frame.pitchHz > 0 && frame.clarity >= minClarity;
    if (!hasSignal) {
      this.open = false;
      this.silentFrames += 1;
      if (this.silentFrames > holdFrames) {
        this.history = [];
        this.last = { pitchHz: 0, centsFromSa: 0, active: false, confidence: 0 };
      } else {
        this.last = { ...this.last, active: false, confidence: 0 };
      }
      return { ...this.last };
    }

    this.open = true;
    this.silentFrames = 0;
    const cents = mod(1200 * Math.log2(frame.pitchHz / this.saHz), 1200);
    if (this.last.active) {
      let jump = cents - this.last.centsFromSa;
      if (jump > 600) jump -= 1200;
      if (jump < -600) jump += 1200;
      // A large leap is a new note, not jitter: restart the median window.
      if (Math.abs(jump) > 350) this.history = [];
    }
    this.history.push(cents);
    if (this.history.length > history) this.history.shift();

    const sorted = [...this.history].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    let sum = 0;
    for (const value of this.history) {
      let delta = value - median;
      if (delta > 600) delta -= 1200;
      if (delta < -600) delta += 1200;
      sum += median + delta;
    }
    const filtered = mod(sum / this.history.length, 1200);
    const previous = this.last.active ? this.last.centsFromSa : filtered;
    let delta = filtered - previous;
    if (delta > 600) delta -= 1200;
    if (delta < -600) delta += 1200;
    const centsFromSa = mod(previous + smoothing * delta, 1200);
    this.last = {
      pitchHz: this.saHz * Math.pow(2, centsFromSa / 12),
      centsFromSa,
      active: true,
      confidence: Math.max(0, Math.min(1, frame.clarity * Math.min(1, frame.rms / openRms))),
    };
    return { ...this.last };
  }
}

/** Clamp a shruti deviation to the ±50¢ needle range. */
export function needleCents(deviationCents: number): number {
  return Number.isFinite(deviationCents) ? clamp(deviationCents, -50, 50) : 0;
}

export interface LiveRagaMatch {
  id: string;
  name: string;
  score: number;
}

/** Rank ragas from the strongest pitch classes of a frame. */
export function rankRagasForFrame(frame: SpectralFrame, limit = 3): LiveRagaMatch[] {
  const strongest = Array.from(frame.pitchClassEnergy)
    .map((energy, pc) => ({ energy, pc }))
    .filter((entry) => entry.energy >= 0.12)
    .sort((a, b) => b.energy - a.energy)
    .slice(0, 6)
    .map((entry) => entry.pc);
  if (strongest.length === 0) return [];
  return rankRagasByChord(strongest, limit).map((entry) => ({
    id: entry.raga.id,
    name: entry.raga.name,
    score: entry.compatibility.score,
  }));
}

function normalise(values: Float32Array): void {
  let max = 0;
  for (let i = 0; i < values.length; i++) max = Math.max(max, values[i]);
  if (max <= 1e-18) return;
  for (let i = 0; i < values.length; i++) values[i] /= max;
}

function bandForFrequency(frequency: number): number {
  const band = Math.floor(
    (SPECTRAL_BANDS * Math.log(frequency / 40)) / Math.log(12000 / 40),
  );
  return clamp(band, 0, SPECTRAL_BANDS - 1);
}

/**
 * Deterministic frame for the demo/test signal path. It synthesises a harmonic
 * series in the exact wire layout, so UI and unit tests exercise the same
 * decoder as the real AudioWorklet.
 */
export function mockSpectralFrame({
  pitchHz,
  saHz,
  frameIndex = 0,
  harmonics = 7,
}: {
  pitchHz: number;
  saHz: number;
  frameIndex?: number;
  harmonics?: number;
}): SpectralFrame {
  const pcEnergy = new Float32Array(SPECTRAL_PC_BINS);
  const shrutiEnergy = new Float32Array(SPECTRAL_SHRUTI_BINS);
  const spectrum = new Float32Array(SPECTRAL_BANDS);
  for (let harmonic = 1; harmonic <= harmonics; harmonic++) {
    const frequency = pitchHz * harmonic;
    if (frequency > 5000) break;
    const weight = 1 / harmonic;
    pcEnergy[mod(Math.round(hzToMidi(frequency)))] += weight;
    shrutiEnergy[nearestShrutiDegree(mod(1200 * Math.log2(frequency / saHz), 1200)).degree.index] +=
      weight;
    spectrum[bandForFrequency(frequency)] += weight;
  }
  normalise(pcEnergy);
  normalise(shrutiEnergy);
  normalise(spectrum);
  return {
    protocol: SPECTRAL_PROTOCOL_VERSION,
    index: frameIndex,
    rms: 0.12,
    pitchHz,
    clarity: 0.92,
    centroidHz: Math.min(24_000, pitchHz * 2.4),
    flux: 0.08,
    hnrDb: 18,
    pitchClassEnergy: pcEnergy,
    shrutiEnergy,
    spectrum,
  };
}

/** Encode a frame in the wire layout (used by tests and the demo generator). */
export function encodeSpectralFrame(frame: SpectralFrame): Float32Array {
  const buffer = new Float32Array(SPECTRAL_FRAME_LENGTH);
  buffer[0] = frame.protocol;
  buffer[1] = frame.index;
  buffer[2] = frame.rms;
  buffer[3] = frame.pitchHz;
  buffer[4] = frame.clarity;
  buffer[5] = frame.centroidHz;
  buffer[6] = frame.flux;
  buffer[7] = frame.hnrDb;
  for (let i = 0; i < SPECTRAL_PC_BINS; i++) buffer[8 + i] = frame.pitchClassEnergy[i] ?? 0;
  for (let i = 0; i < SPECTRAL_SHRUTI_BINS; i++) {
    buffer[8 + SPECTRAL_PC_BINS + i] = frame.shrutiEnergy[i] ?? 0;
  }
  for (let i = 0; i < SPECTRAL_BANDS; i++) {
    buffer[8 + SPECTRAL_PC_BINS + SPECTRAL_SHRUTI_BINS + i] = frame.spectrum[i] ?? 0;
  }
  return buffer;
}

/** Main-thread fallback frame built from the existing STFT summary. */
export function frameFromSpectralSummary(
  summary: {
    centroidHz: number;
    flux: number;
    hnrDb: number;
    pitchHz: number;
    chroma12: number[];
    chroma22: number[];
  },
  options: { index?: number; rms?: number } = {},
): SpectralFrame {
  const spectrum = new Float32Array(SPECTRAL_BANDS);
  for (let band = 0; band < SPECTRAL_BANDS; band++) {
    const frequency = 40 * Math.pow(12000 / 40, (band + 0.5) / SPECTRAL_BANDS);
    spectrum[band] = summary.chroma12[mod(Math.round(hzToMidi(frequency)))] ?? 0;
  }
  normalise(spectrum);
  const pitchClassEnergy = Float32Array.from(
    summary.chroma12.length === SPECTRAL_PC_BINS ? summary.chroma12 : new Array(SPECTRAL_PC_BINS).fill(0),
  );
  normalise(pitchClassEnergy);
  const shrutiEnergy = Float32Array.from(
    summary.chroma22.length === SPECTRAL_SHRUTI_BINS
      ? summary.chroma22
      : new Array(SPECTRAL_SHRUTI_BINS).fill(0),
  );
  normalise(shrutiEnergy);
  return {
    protocol: SPECTRAL_PROTOCOL_VERSION,
    index: options.index ?? 0,
    rms: clamp(options.rms ?? 0.05, 0, 1),
    pitchHz: Math.max(0, summary.pitchHz),
    clarity: clamp((summary.hnrDb + 10) / 40, 0, 1),
    centroidHz: Math.max(0, summary.centroidHz),
    flux: Math.max(0, summary.flux),
    hnrDb: summary.hnrDb,
    pitchClassEnergy,
    shrutiEnergy,
    spectrum,
  };
}

/**
 * Decode one worklet message. Returns the source frame when it should be
 * recycled back to the audio thread, or null for an unknown/invalid message.
 */
export function handleSpectralMessage(
  data: unknown,
  onFrame: (frame: SpectralFrame) => void,
): Float32Array | null {
  if (typeof data !== 'object' || data === null) return null;
  const message = data as { type?: unknown; frame?: unknown };
  if (message.type !== 'frame' || !(message.frame instanceof Float32Array)) return null;
  const parsed = decodeSpectralFrame(message.frame);
  if (parsed) onFrame(parsed);
  return message.frame;
}

/** Disconnect a worklet graph exactly once. Safe on partially built graphs. */
export function disconnectSpectralGraph(graph: {
  source?: AudioNode | null;
  node?: AudioWorkletNode | null;
  sink?: AudioNode | null;
}): void {
  const { source, node, sink } = graph;
  if (node) {
    try {
      node.port.onmessage = null;
      node.port.close();
    } catch {
      /* port already closed */
    }
  }
  if (source && node) {
    try {
      source.disconnect(node);
    } catch {
      /* not connected */
    }
  }
  try {
    node?.disconnect();
  } catch {
    /* already disconnected */
  }
  try {
    sink?.disconnect();
  } catch {
    /* already disconnected */
  }
}

export interface SpectralWorkletOptions {
  context: AudioContext;
  source: AudioNode;
  saHz: number;
  onFrame: (frame: SpectralFrame) => void;
  onError?: (error: Error) => void;
  workletUrl?: string;
}

/**
 * Owns one AudioWorkletNode plus its silent sink. `dispose()` is idempotent and
 * severs every edge, so unmounting cannot leak the node or the graph.
 */
export class SpectralWorkletBridge {
  private disposed = false;

  private constructor(
    private readonly source: AudioNode,
    private readonly node: AudioWorkletNode,
    private readonly sink: GainNode,
    private readonly onFrame: (frame: SpectralFrame) => void,
  ) {
    this.node.port.onmessage = (event: MessageEvent) => {
      const frame = handleSpectralMessage(event.data, this.onFrame);
      if (frame && frame.buffer.byteLength > 0) {
        try {
          this.node.port.postMessage({ type: 'recycle', buffer: frame.buffer }, [frame.buffer]);
        } catch {
          /* buffer already detached */
        }
      }
    };
  }

  static async create(options: SpectralWorkletOptions): Promise<SpectralWorkletBridge | null> {
    const { context, source, saHz, onFrame, onError } = options;
    if (
      !context ||
      !context.audioWorklet ||
      typeof AudioWorkletNode !== 'function' ||
      typeof context.createGain !== 'function'
    ) {
      return null;
    }
    let moduleUrl = options.workletUrl ?? null;
    let objectUrl: string | null = null;
    let node: AudioWorkletNode | null = null;
    let sink: GainNode | null = null;
    try {
      if (!moduleUrl) {
        if (
          typeof Blob === 'undefined' ||
          typeof URL === 'undefined' ||
          typeof URL.createObjectURL !== 'function'
        ) {
          return null;
        }
        objectUrl = URL.createObjectURL(
          new Blob([workletSource], { type: 'application/javascript' }),
        );
        moduleUrl = objectUrl;
      }
      await context.audioWorklet.addModule(moduleUrl);
      node = new AudioWorkletNode(context, SPECTRAL_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: {
          saHz,
          shrutiCents: SHRUTI_22_DEGREES.map((degree) => degree.cents),
        },
      });
      sink = context.createGain();
      sink.gain.value = 0;
      const bridge = new SpectralWorkletBridge(source, node, sink, onFrame);
      source.connect(node);
      node.connect(sink);
      sink.connect(context.destination);
      return bridge;
    } catch (error) {
      try {
        node?.disconnect();
        sink?.disconnect();
      } catch {
        /* partially connected graph */
      }
      onError?.(error instanceof Error ? error : new Error('Could not start the spectral worklet'));
      return null;
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  updateSa(saHz: number): void {
    if (this.disposed || !(saHz > 0)) return;
    this.node.port.postMessage({
      type: 'config',
      saHz,
      shrutiCents: SHRUTI_22_DEGREES.map((degree) => degree.cents),
    });
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    disconnectSpectralGraph({ source: this.source, node: this.node, sink: this.sink });
  }
}
