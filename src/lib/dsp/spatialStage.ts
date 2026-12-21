/**
 * Binaural HRTF spatial stage and Schroeder/Moorer algorithmic reverb.
 *
 * Two layers share one set of room presets:
 *
 * 1. Pure DSP (offline, deterministic, testable in jsdom): a Woodworth
 *    interaural time difference, a frequency-dependent interaural level
 *    difference with a one-pole head-shadow filter, a pinna reflection for
 *    elevation, a mid/side width matrix, and a classic Schroeder reverberator
 *    (4 parallel damped feedback combs + 2 series allpasses) with pre-delay.
 *
 * 2. A Web Audio graph (feature-detected): `PannerNode` with HRTF panning,
 *    the same mid/side matrix built from a splitter/merger, and a real-time
 *    comb/allpass network made of DelayNode, GainNode and BiquadFilterNode.
 *    Without Web Audio the factory returns null and callers keep their
 *    deterministic offline path.
 */

import { clamp } from '../random';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type RoomPresetId = 'intimate-studio' | 'concert-hall' | 'late-night-club' | 'dry-headphones';

export interface RoomPreset {
  id: RoomPresetId;
  label: string;
  /** RT60 in seconds. */
  rt60Seconds: number;
  preDelayMs: number;
  /** 0..1 one-pole low-pass amount inside each comb feedback path. */
  damping: number;
  /** Multiplier on the classic Freeverb comb tuning. */
  roomSize: number;
  /** Wet mix 0..1. */
  wet: number;
  /** Reverb stereo spread 0..1 (right-channel delay offset). */
  width: number;
}

export const ROOM_PRESETS: Record<RoomPresetId, RoomPreset> = {
  'intimate-studio': {
    id: 'intimate-studio',
    label: 'Intimate Studio',
    rt60Seconds: 0.55,
    preDelayMs: 8,
    damping: 0.52,
    roomSize: 0.72,
    wet: 0.24,
    width: 0.45,
  },
  'concert-hall': {
    id: 'concert-hall',
    label: 'Concert Hall',
    rt60Seconds: 2.9,
    preDelayMs: 34,
    damping: 0.34,
    roomSize: 1.35,
    wet: 0.4,
    width: 0.9,
  },
  'late-night-club': {
    id: 'late-night-club',
    label: 'Late-Night Club',
    rt60Seconds: 1.1,
    preDelayMs: 14,
    damping: 0.22,
    roomSize: 1.05,
    wet: 0.3,
    width: 0.7,
  },
  'dry-headphones': {
    id: 'dry-headphones',
    label: 'Dry Headphones',
    rt60Seconds: 0.18,
    preDelayMs: 2,
    damping: 0.86,
    roomSize: 0.5,
    wet: 0.05,
    width: 0.15,
  },
};

export const HEAD_RADIUS_M = 0.0875;
export const SPEED_OF_SOUND_MPS = 343;

/** Woodworth spherical-head ITD in seconds. Positive azimuth = source right. */
export function woodworthItd(azimuthRadians: number, headRadius = HEAD_RADIUS_M): number {
  const theta = clamp(azimuthRadians, -Math.PI / 2, Math.PI / 2);
  return (headRadius / SPEED_OF_SOUND_MPS) * (theta + Math.sin(theta));
}

/** Causal per-ear delay in seconds; the far ear waits by the ITD. */
export function earDelays(azimuthRadians: number): { left: number; right: number } {
  const itd = Math.abs(woodworthItd(azimuthRadians));
  return azimuthRadians >= 0 ? { left: itd, right: 0 } : { left: 0, right: itd };
}

/**
 * Interaural level difference in dB (positive = right ear louder). Head shadow
 * grows with frequency up to roughly 3 kHz, matching the diffraction limit.
 */
export function ildDb(azimuthRadians: number, frequencyHz = 1000): number {
  const theta = clamp(azimuthRadians, -Math.PI / 2, Math.PI / 2);
  const shadow = Math.min(1, Math.max(0.12, frequencyHz / 3000));
  return 7.5 * Math.sin(theta) * shadow;
}

function onePoleCoefficient(cutoffHz: number, sampleRate: number): number {
  const safeCutoff = clamp(cutoffHz, 20, sampleRate * 0.45);
  return Math.exp((-2 * Math.PI * safeCutoff) / sampleRate);
}

function onePoleLowpass(input: Float32Array, cutoffHz: number, sampleRate: number): Float32Array {
  const alpha = onePoleCoefficient(cutoffHz, sampleRate);
  const output = new Float32Array(input.length);
  let state = 0;
  for (let i = 0; i < input.length; i++) {
    state = (1 - alpha) * input[i] + alpha * state;
    output[i] = state;
  }
  return output;
}

/** Fractional delay by linear interpolation; delay is in samples and causal. */
export function fractionalDelay(input: Float32Array, delaySamples: number): Float32Array {
  if (delaySamples <= 0) return input.slice();
  const output = new Float32Array(input.length);
  const whole = Math.floor(delaySamples);
  const fraction = delaySamples - whole;
  for (let i = 0; i < input.length; i++) {
    const a = i - whole >= 0 ? input[i - whole] : 0;
    const b = i - whole - 1 >= 0 ? input[i - whole - 1] : 0;
    output[i] = a * (1 - fraction) + b * fraction;
  }
  return output;
}

export interface BinauralResult {
  left: Float32Array;
  right: Float32Array;
}

/**
 * ITD + ILD + head shadow + pinna reflection. The source is a mono signal;
 * azimuth is radians (positive right) and elevation is radians (positive up).
 */
export function renderBinaural(
  source: Float32Array,
  azimuthRadians: number,
  elevationRadians: number,
  sampleRate: number,
): BinauralResult {
  if (source.length === 0 || sampleRate <= 0) {
    return { left: new Float32Array(0), right: new Float32Array(0) };
  }
  const delays = earDelays(azimuthRadians);
  const ild = ildDb(azimuthRadians, 1500);
  const leftGain = Math.pow(10, -ild / 40);
  const rightGain = Math.pow(10, ild / 40);

  const leftDelayed = fractionalDelay(source, delays.left * sampleRate);
  const rightDelayed = fractionalDelay(source, delays.right * sampleRate);

  // Far ear is shadowed more: cutoff falls as the source moves to the other side.
  const leftCutoff = 2400 + 2600 * clamp((azimuthRadians + Math.PI / 2) / Math.PI, 0, 1);
  const rightCutoff = 2400 + 2600 * clamp((Math.PI / 2 - azimuthRadians) / Math.PI, 0, 1);
  const leftShadow = onePoleLowpass(leftDelayed, leftCutoff, sampleRate);
  const rightShadow = onePoleLowpass(rightDelayed, rightCutoff, sampleRate);

  // Pinna reflection: a short delayed, elevation-dependent copy.
  const pinnaSamples = (0.00028 + 0.00012 * (1 - Math.sin(elevationRadians))) * sampleRate;
  const pinnaGain = 0.12 + 0.08 * clamp(elevationRadians / (Math.PI / 2), -1, 1);
  const pinnaLeft = fractionalDelay(leftShadow, pinnaSamples);
  const pinnaRight = fractionalDelay(rightShadow, pinnaSamples);

  const left = new Float32Array(source.length);
  const right = new Float32Array(source.length);
  for (let i = 0; i < source.length; i++) {
    left[i] = leftShadow[i] * leftGain + pinnaLeft[i] * pinnaGain;
    right[i] = rightShadow[i] * rightGain + pinnaRight[i] * pinnaGain;
  }
  return { left, right };
}

/** Mid/side stereo width: 0 collapses to mono, 1 is unchanged, 2 doubles the side. */
export function applyMidSideWidth(left: Float32Array, right: Float32Array, width: number): BinauralResult {
  const length = Math.min(left.length, right.length);
  const outLeft = new Float32Array(length);
  const outRight = new Float32Array(length);
  const side = clamp(width, 0, 4);
  for (let i = 0; i < length; i++) {
    const mid = (left[i] + right[i]) / 2;
    const diff = (left[i] - right[i]) / 2;
    outLeft[i] = mid + side * diff;
    outRight[i] = mid - side * diff;
  }
  return { left: outLeft, right: outRight };
}

const COMB_TUNING = [1116, 1188, 1277, 1356];
const ALLPASS_TUNING = [556, 441];
const STEREO_SPREAD = 23;
const TUNING_RATE = 44100;

/**
 * Schroeder/Moorer reverberator: four parallel feedback combs with a one-pole
 * damping filter in each loop, followed by two series allpass diffusers.
 * State persists across `process` calls so it can run on streaming blocks.
 */
export class SchroederReverb {
  private readonly preset: RoomPreset;
  private readonly combBuffers: Float32Array[] = [];
  private readonly combIndices: number[] = [];
  private readonly combGains: number[] = [];
  private readonly combDamping: number[] = [];
  private readonly combState: Float32Array;
  private readonly allpassBuffers: Float32Array[] = [];
  private readonly allpassIndices: number[] = [];
  private readonly allpassGain = 0.5;
  private readonly preDelayBuffers: Float32Array[] = [];
  private readonly preDelayLength: number;
  private preDelayIndex = 0;
  private readonly damp: number;

  constructor(preset: RoomPresetId | RoomPreset, sampleRate: number) {
    if (sampleRate <= 0) throw new Error('SchroederReverb requires a positive sample rate');
    this.preset = typeof preset === 'string' ? ROOM_PRESETS[preset] : preset;
    const scale = sampleRate / TUNING_RATE;
    const spread = Math.round(STEREO_SPREAD * scale);
    this.damp = clamp(this.preset.damping, 0, 0.95);

    for (let channel = 0; channel < 2; channel++) {
      for (const tuning of COMB_TUNING) {
        const length = Math.max(8, Math.round(tuning * scale * this.preset.roomSize) + channel * spread);
        this.combBuffers.push(new Float32Array(length));
        this.combIndices.push(0);
        const delaySeconds = length / sampleRate;
        this.combGains.push(Math.pow(10, (-3 * delaySeconds) / this.preset.rt60Seconds));
        this.combDamping.push(0);
      }
      for (const tuning of ALLPASS_TUNING) {
        const length = Math.max(4, Math.round(tuning * scale) + channel * spread);
        this.allpassBuffers.push(new Float32Array(length));
        this.allpassIndices.push(0);
      }
    }
    this.combState = new Float32Array(this.combBuffers.length);
    this.preDelayLength = Math.max(1, Math.round((this.preset.preDelayMs / 1000) * sampleRate));
    this.preDelayBuffers = [new Float32Array(this.preDelayLength), new Float32Array(this.preDelayLength)];
  }

  get room(): RoomPreset {
    return this.preset;
  }

  process(left: Float32Array, right: Float32Array): BinauralResult {
    const length = Math.min(left.length, right.length);
    const outLeft = new Float32Array(length);
    const outRight = new Float32Array(length);
    const wet = this.preset.wet;
    const dry = 1 - wet * 0.5;

    for (let i = 0; i < length; i++) {
      // Pre-delay (stereo circular buffer).
      const delayedLeft = this.preDelayBuffers[0][this.preDelayIndex];
      const delayedRight = this.preDelayBuffers[1][this.preDelayIndex];
      this.preDelayBuffers[0][this.preDelayIndex] = left[i];
      this.preDelayBuffers[1][this.preDelayIndex] = right[i];
      this.preDelayIndex = (this.preDelayIndex + 1) % this.preDelayLength;
      const input = [(delayedLeft + delayedRight) * 0.5, (delayedLeft + delayedRight) * 0.5];

      for (let channel = 0; channel < 2; channel++) {
        let combSum = 0;
        for (let comb = 0; comb < COMB_TUNING.length; comb++) {
          const slot = channel * COMB_TUNING.length + comb;
          const buffer = this.combBuffers[slot];
          const index = this.combIndices[slot];
          const output = buffer[index];
          this.combState[slot] = output * (1 - this.damp) + this.combState[slot] * this.damp;
          buffer[index] = input[channel] + this.combState[slot] * this.combGains[slot];
          this.combIndices[slot] = (index + 1) % buffer.length;
          combSum += output;
        }
        let signal = combSum * 0.25;
        for (let stage = 0; stage < ALLPASS_TUNING.length; stage++) {
          const slot = channel * ALLPASS_TUNING.length + stage;
          const buffer = this.allpassBuffers[slot];
          const index = this.allpassIndices[slot];
          const buffered = buffer[index];
          const output = -signal + buffered;
          buffer[index] = signal + buffered * this.allpassGain;
          this.allpassIndices[slot] = (index + 1) % buffer.length;
          signal = output;
        }
        if (channel === 0) outLeft[i] = left[i] * dry + signal * wet;
        else outRight[i] = right[i] * dry + signal * wet;
      }
    }
    return { left: outLeft, right: outRight };
  }
}

/** Impulse response of a fresh Schroeder reverb, useful for convolution or tests. */
export function renderReverbImpulse(
  preset: RoomPresetId | RoomPreset,
  sampleRate: number,
  seconds?: number,
): BinauralResult {
  const room = typeof preset === 'string' ? ROOM_PRESETS[preset] : preset;
  const length = Math.max(1, Math.round((seconds ?? Math.min(4, room.rt60Seconds * 1.2)) * sampleRate));
  const impulse = new Float32Array(length);
  impulse[0] = 1;
  const reverb = new SchroederReverb(room, sampleRate);
  return reverb.process(impulse, impulse);
}

/** Energy decay in dB over the second half of an impulse response. */
export function reverbDecayDb(impulse: BinauralResult): number {
  const energy = (samples: Float32Array, from: number, to: number): number => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += samples[i] * samples[i];
    return sum;
  };
  const length = Math.min(impulse.left.length, impulse.right.length);
  if (length < 4) return -Infinity;
  const head = energy(impulse.left, 0, Math.floor(length / 4)) + energy(impulse.right, 0, Math.floor(length / 4));
  const tailStart = Math.floor(length * 0.6);
  const tail = energy(impulse.left, tailStart, length) + energy(impulse.right, tailStart, length);
  if (head <= 0 || tail <= 0) return tail <= 0 ? -Infinity : 0;
  return 10 * Math.log10(tail / head);
}

export interface SpatialStageOptions {
  room?: RoomPresetId;
  width?: number;
  position?: Vec3;
}

export interface SpatialStageHandle {
  readonly input: GainNode;
  readonly output: GainNode;
  readonly panner: PannerNode;
  setPosition(position: Vec3): void;
  setRoom(room: RoomPresetId): void;
  setWidth(width: number): void;
  dispose(): void;
}

function setPannerPosition(panner: PannerNode, position: Vec3): void {
  if (typeof panner.positionX !== 'undefined') {
    panner.positionX.value = position.x;
    panner.positionY.value = position.y;
    panner.positionZ.value = position.z;
  } else if (typeof panner.setPosition === 'function') {
    panner.setPosition(position.x, position.y, position.z);
  }
}

/**
 * HRTF 3D panner + mid/side width + real-time Schroeder reverb. Returns null
 * when Web Audio is unavailable (jsdom, unsupported browsers), never throws.
 */
export function createSpatialStage(
  context: AudioContext | null,
  options: SpatialStageOptions = {},
): SpatialStageHandle | null {
  if (!context || typeof context.createPanner !== 'function') return null;
  try {
    const input = context.createGain();
    const output = context.createGain();
    const splitter = context.createChannelSplitter(2);
    const merger = context.createChannelMerger(2);

    const matrix = {
      ll: context.createGain(),
      lr: context.createGain(),
      rl: context.createGain(),
      rr: context.createGain(),
    };

    const applyWidth = (width: number): void => {
      const w = clamp(width, 0, 2);
      matrix.ll.gain.value = (1 + w) / 2;
      matrix.lr.gain.value = (1 - w) / 2;
      matrix.rl.gain.value = (1 - w) / 2;
      matrix.rr.gain.value = (1 + w) / 2;
    };
    applyWidth(options.width ?? 1);

    input.connect(splitter);
    splitter.connect(matrix.ll, 0);
    splitter.connect(matrix.rl, 0);
    splitter.connect(matrix.lr, 1);
    splitter.connect(matrix.rr, 1);
    matrix.ll.connect(merger, 0, 0);
    matrix.lr.connect(merger, 0, 0);
    matrix.rl.connect(merger, 0, 1);
    matrix.rr.connect(merger, 0, 1);

    const panner = context.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.maxDistance = 40;
    panner.rolloffFactor = 1;
    merger.connect(panner);
    setPannerPosition(panner, options.position ?? { x: 0, y: 0, z: -1 });

    const dry = context.createGain();
    dry.gain.value = 1;
    panner.connect(dry).connect(output);

    const room = ROOM_PRESETS[options.room ?? 'intimate-studio'];
    const preDelay = context.createDelay(0.25);
    preDelay.delayTime.value = room.preDelayMs / 1000;
    panner.connect(preDelay);

    const combSum = context.createGain();
    combSum.gain.value = 0.25;
    const combDelays: DelayNode[] = [];
    const combFeedback: GainNode[] = [];
    const combDamping: BiquadFilterNode[] = [];
    const scale = context.sampleRate / TUNING_RATE;
    for (let comb = 0; comb < COMB_TUNING.length; comb++) {
      const delay = context.createDelay(1);
      delay.delayTime.value = (COMB_TUNING[comb] * scale * room.roomSize) / context.sampleRate;
      const feedback = context.createGain();
      feedback.gain.value = Math.pow(10, (-3 * delay.delayTime.value) / room.rt60Seconds);
      const damping = context.createBiquadFilter();
      damping.type = 'lowpass';
      damping.frequency.value = 12000 - room.damping * 9000;
      preDelay.connect(delay);
      delay.connect(damping);
      damping.connect(feedback);
      feedback.connect(delay);
      delay.connect(combSum);
      combDelays.push(delay);
      combFeedback.push(feedback);
      combDamping.push(damping);
    }

    let chain: AudioNode = combSum;
    const allpassDelays: DelayNode[] = [];
    const allpassFeedback: GainNode[] = [];
    for (const tuning of ALLPASS_TUNING) {
      const delay = context.createDelay(1);
      delay.delayTime.value = (tuning * scale) / context.sampleRate;
      const feedback = context.createGain();
      feedback.gain.value = 0.5;
      const direct = context.createGain();
      direct.gain.value = -0.5;
      const sum = context.createGain();
      chain.connect(delay);
      chain.connect(direct);
      direct.connect(sum);
      delay.connect(sum);
      delay.connect(feedback);
      feedback.connect(delay);
      chain = sum;
      allpassDelays.push(delay);
      allpassFeedback.push(feedback);
    }

    const wet = context.createGain();
    wet.gain.value = room.wet;
    chain.connect(wet).connect(output);

    const handle: SpatialStageHandle = {
      input,
      output,
      panner,
      setPosition(position: Vec3) {
        setPannerPosition(panner, position);
      },
      setRoom(id: RoomPresetId) {
        const next = ROOM_PRESETS[id];
        preDelay.delayTime.value = next.preDelayMs / 1000;
        wet.gain.value = next.wet;
        for (let comb = 0; comb < combDelays.length; comb++) {
          const delay = combDelays[comb];
          delay.delayTime.value = (COMB_TUNING[comb] * scale * next.roomSize) / context.sampleRate;
          combFeedback[comb].gain.value = Math.pow(10, (-3 * delay.delayTime.value) / next.rt60Seconds);
          combDamping[comb].frequency.value = 12000 - next.damping * 9000;
        }
      },
      setWidth(width: number) {
        applyWidth(width);
      },
      dispose() {
        for (const node of [
          input,
          output,
          splitter,
          merger,
          matrix.ll,
          matrix.lr,
          matrix.rl,
          matrix.rr,
          panner,
          dry,
          preDelay,
          combSum,
          ...combDelays,
          ...combFeedback,
          ...combDamping,
          ...allpassDelays,
          ...allpassFeedback,
          wet,
        ]) {
          try {
            node.disconnect();
          } catch {
            /* already disconnected */
          }
        }
      },
    };
    return handle;
  } catch {
    return null;
  }
}
