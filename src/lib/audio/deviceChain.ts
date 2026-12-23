/**
 * Web Audio playback chain for the device preview.
 *
 * Each device profile becomes a cascade of biquad filters, an optional
 * soft-clipping wave shaper and an optional mono sum, inserted between the
 * studio master and the speakers. The plan is pure and testable; the node
 * graph only exists in a real browser.
 */

import {
  DeviceId,
  deviceProfile,
  type BiquadStage,
} from '../physics/devicePerception';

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

export interface DeviceChain {
  input: GainNode;
  output: GainNode;
  setDevice: (deviceId: DeviceId) => void;
  dispose: () => void;
}

/**
 * Build the chain inside a live AudioContext. `input` and `output` stay
 * stable so callers can rewire the device without touching the graph above.
 */
export function createDeviceChain(context: AudioContext, deviceId: DeviceId): DeviceChain {
  const input = context.createGain();
  const output = context.createGain();
  let nodes: AudioNode[] = [];

  const clear = () => {
    try {
      input.disconnect();
    } catch {
      /* already disconnected */
    }
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        /* already disconnected */
      }
    }
    nodes = [];
  };

  const setDevice = (id: DeviceId) => {
    clear();
    const plan = deviceChainPlan(id);
    let cursor: AudioNode = input;
    for (const stage of plan.stages) {
      const filter = context.createBiquadFilter();
      filter.type = stage.type;
      filter.frequency.value = stage.frequency;
      filter.Q.value = stage.q ?? 0.707;
      filter.gain.value = stage.gainDb ?? 0;
      cursor.connect(filter);
      cursor = filter;
      nodes.push(filter);
    }
    if (plan.saturation > 0) {
      const shaper = context.createWaveShaper();
      shaper.curve = saturationCurve(plan.saturation);
      shaper.oversample = '2x';
      cursor.connect(shaper);
      cursor = shaper;
      nodes.push(shaper);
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
      nodes.push(splitter, left, right, merger);
    }
    cursor.connect(output);
  };

  setDevice(deviceId);

  return {
    input,
    output,
    setDevice,
    dispose: () => {
      clear();
      try {
        output.disconnect();
      } catch {
        /* already disconnected */
      }
    },
  };
}
