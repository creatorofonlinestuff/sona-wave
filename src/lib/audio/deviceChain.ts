/**
 * Web Audio playback chain for the device preview.
 *
 * Each device profile becomes a cascade of biquad filters, an optional
 * soft-clipping wave shaper and an optional mono sum, inserted between the
 * studio master and the speakers. Upstream of the device sits an acoustic body
 * resonator stage: the modal resonances of a tanpura gourd, a guitar body or a
 * grand piano soundboard. The plan is pure and testable; the node graph only
 * exists in a real browser.
 */

import {
  DeviceId,
  deviceProfile,
  type BiquadStage,
} from '../physics/devicePerception';
import {
  ACOUSTIC_BODY_MODES,
  evaluateBodyFrequencyResponse,
  type AcousticBodyPreset,
  type ResonatorMode,
} from '../physics/gamakaResonatorField';
import type { AudienceMode } from '../studio/audienceProfiles';

export interface DeviceChainPlan {
  stages: BiquadStage[];
  mono: boolean;
  saturation: number;
}

/** Pure description of the chain, safe to compute in tests and on the server. */
export function deviceChainPlan(deviceId: DeviceId): DeviceChainPlan {
  const device = deviceProfile(deviceId);
  return {
    stages: device.stages.map((stage) => ({ ...stage })),
    mono: device.mono,
    saturation: device.saturation,
  };
}

/** Odd-symmetric soft clipping curve, bounded to [-1, 1]. */
export function saturationCurve(drive: number, samples = 1024): Float32Array {
  const amount = Math.max(0, Math.min(1, drive));
  const size = Math.max(8, Math.round(samples));
  const curve = new Float32Array(size);
  const k = 1 + amount * 12;
  const norm = Math.tanh(k) || 1;
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

/**
 * Natural instrument body for each audience profile.
 * Classical listens through the tanpura gourd, songwriters through a guitar
 * body, and production/teaching work references a concert grand.
 */
export function defaultBodyForAudience(mode: AudienceMode): AcousticBodyPreset {
  switch (mode) {
    case 'indian_classical':
      return 'tanpura_gourd';
    case 'songwriter':
      return 'acoustic_guitar';
    case 'producer':
    case 'student':
    default:
      return 'grand_piano';
  }
}

/**
 * Complex modal response of a body preset at probe frequencies. Thin wrapper
 * around the physics module so UI meters and tests share one implementation.
 */
export function bodyResponseSummary(
  preset: AcousticBodyPreset,
  sampleRate: number,
  probeHz: readonly number[],
): ReturnType<typeof evaluateBodyFrequencyResponse> {
  return evaluateBodyFrequencyResponse(
    ACOUSTIC_BODY_MODES[preset] ?? ACOUSTIC_BODY_MODES.grand_piano,
    Math.max(8_000, sampleRate),
    probeHz,
  );
}

function modeGainDb(mode: ResonatorMode): number {
  const raw = 20 * Math.log10(Math.max(0.1, mode.linearGain));
  return Math.max(-9, Math.min(9, raw));
}

export interface DeviceChain {
  input: GainNode;
  output: GainNode;
  setDevice: (deviceId: DeviceId) => void;
  /** Morph the acoustic body without rebuilding the graph. */
  setBody: (preset: AcousticBodyPreset, rampTimeSec?: number) => void;
  getBody: () => AcousticBodyPreset;
  dispose: () => void;
}

const BODY_BANDS = 4;

/**
 * Build the chain inside a live AudioContext. `input` and `output` stay
 * stable so callers can rewire the device or body without touching the graph
 * above them.
 */
export function createDeviceChain(
  context: AudioContext,
  deviceId: DeviceId,
  initialBody: AcousticBodyPreset = 'grand_piano',
): DeviceChain {
  const input = context.createGain();
  const output = context.createGain();
  const bodyOutput = context.createGain();
  const bodyFilters: BiquadFilterNode[] = [];
  let deviceNodes: AudioNode[] = [];
  let bodyPreset: AcousticBodyPreset = initialBody;

  // Headroom trim before the modal peaks keeps the body from clipping.
  input.gain.value = 0.84;

  let bodyCursor: AudioNode = input;
  for (let index = 0; index < BODY_BANDS; index++) {
    const filter = context.createBiquadFilter();
    filter.type = 'peaking';
    bodyCursor.connect(filter);
    bodyCursor = filter;
    bodyFilters.push(filter);
  }
  bodyCursor.connect(bodyOutput);

  const applyBody = (preset: AcousticBodyPreset, rampTimeSec: number) => {
    bodyPreset = preset;
    const modes = ACOUSTIC_BODY_MODES[preset] ?? ACOUSTIC_BODY_MODES.grand_piano;
    const now = context.currentTime;
    const nyquistSafe = context.sampleRate * 0.45;
    for (let index = 0; index < bodyFilters.length; index++) {
      const filter = bodyFilters[index];
      const mode = modes[index];
      if (!mode) {
        filter.gain.setTargetAtTime(0, now, 0.02);
        continue;
      }
      const frequency = Math.max(25, Math.min(nyquistSafe, mode.centerHz));
      const q = Math.max(0.5, Math.min(24, mode.qFactor));
      const gainDb = modeGainDb(mode);
      if (rampTimeSec <= 0) {
        filter.frequency.setValueAtTime(frequency, now);
        filter.Q.setValueAtTime(q, now);
        filter.gain.setValueAtTime(gainDb, now);
      } else {
        const timeConstant = Math.max(0.005, rampTimeSec * 0.35);
        filter.frequency.setTargetAtTime(frequency, now, timeConstant);
        filter.Q.setTargetAtTime(q, now, timeConstant);
        filter.gain.setTargetAtTime(gainDb, now, timeConstant);
      }
    }
  };

  const clearDevice = () => {
    try {
      bodyOutput.disconnect();
    } catch {
      /* already disconnected */
    }
    for (const node of deviceNodes) {
      try {
        node.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    deviceNodes = [];
  };

  const setDevice = (id: DeviceId) => {
    clearDevice();
    const plan = deviceChainPlan(id);
    let cursor: AudioNode = bodyOutput;
    for (const stage of plan.stages) {
      const filter = context.createBiquadFilter();
      filter.type = stage.type;
      filter.frequency.value = stage.frequency;
      filter.Q.value = stage.q ?? 0.707;
      filter.gain.value = stage.gainDb ?? 0;
      cursor.connect(filter);
      cursor = filter;
      deviceNodes.push(filter);
    }
    if (plan.saturation > 0) {
      const shaper = context.createWaveShaper();
      shaper.curve = saturationCurve(plan.saturation);
      shaper.oversample = '2x';
      cursor.connect(shaper);
      cursor = shaper;
      deviceNodes.push(shaper);
    }
    if (plan.mono) {
      const splitter = context.createChannelSplitter(2);
      const left = context.createGain();
      const right = context.createGain();
      left.gain.value = 0.5;
      right.gain.value = 0.5;
      const merger = context.createChannelMerger(1);
      cursor.connect(splitter);
      splitter.connect(left, 0, 0);
      splitter.connect(right, 1, 0);
      left.connect(merger, 0, 0);
      right.connect(merger, 0, 0);
      cursor = merger;
      deviceNodes.push(splitter, left, right, merger);
    }
    cursor.connect(output);
  };

  applyBody(initialBody, 0);
  setDevice(deviceId);

  return {
    input,
    output,
    setDevice,
    setBody: (preset, rampTimeSec = 0.045) => applyBody(preset, rampTimeSec),
    getBody: () => bodyPreset,
    dispose: () => {
      clearDevice();
      try {
        input.disconnect();
      } catch {
        /* already disconnected */
      }
      for (const filter of bodyFilters) {
        try {
          filter.disconnect();
        } catch {
          /* already disconnected */
        }
      }
      try {
        bodyOutput.disconnect();
        output.disconnect();
      } catch {
        /* already disconnected */
      }
    },
  };
}
