/**
 * Offline studio export.
 *
 * The arrangement is rendered with the existing OfflineAudioContext engine,
 * then polished in the same order as the live audition chain: spectral EQ,
 * acoustic body, device character and listening contour. Fades and a peak
 * ceiling keep the file clean on every speaker.
 */

import { arrangementToMidiTracks, type Arrangement } from '../producer';
import { encodeMidi } from '../midi';
import { encodeWav } from '../wav';
import { deviceChainPlan } from './deviceChain';
import { renderArrangementPcm, type RenderedPcm } from './offline';
import {
  peakingCoefficients,
  processBiquad,
  type BiquadCoefficients,
} from './perceptualLoudness';
import { ACOUSTIC_BODY_MODES, type AcousticBodyPreset } from '../physics/gamakaResonatorField';
import type { DeviceId } from '../physics/devicePerception';
import {
  computeIso226LoudnessDelta,
  ERB_CENTER_FREQUENCIES_HZ,
} from '../physics/psychoacousticMastering';

export interface ExportPolishOptions {
  eqCurveDb?: readonly number[];
  bodyPreset?: AcousticBodyPreset;
  deviceId?: DeviceId;
  listeningPhon?: 55 | 85;
  fadeSeconds?: number;
  ceilingDbfs?: number;
}

const DEFAULT_CEILING = -1;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** RBJ coefficients for the device stage types used by the audition chain. */
export function stageCoefficients(
  type: BiquadFilterType,
  frequency: number,
  q: number,
  gainDb: number,
  sampleRate: number,
): BiquadCoefficients {
  const w0 = (2 * Math.PI * clamp(frequency, 10, sampleRate * 0.45)) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * Math.max(0.1, q));
  const a = Math.pow(10, gainDb / 40);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (type) {
    case 'lowshelf': {
      const sqrtA = Math.sqrt(a);
      b0 = a * (a + 1 - (a - 1) * cos + 2 * sqrtA * alpha);
      b1 = 2 * a * (a - 1 - (a + 1) * cos);
      b2 = a * (a + 1 - (a - 1) * cos - 2 * sqrtA * alpha);
      a0 = a + 1 + (a - 1) * cos + 2 * sqrtA * alpha;
      a1 = -2 * (a - 1 + (a + 1) * cos);
      a2 = a + 1 + (a - 1) * cos - 2 * sqrtA * alpha;
      break;
    }
    case 'highshelf': {
      const sqrtA = Math.sqrt(a);
      b0 = a * (a + 1 + (a - 1) * cos + 2 * sqrtA * alpha);
      b1 = -2 * a * (a - 1 + (a + 1) * cos);
      b2 = a * (a + 1 + (a - 1) * cos - 2 * sqrtA * alpha);
      a0 = a + 1 - (a - 1) * cos + 2 * sqrtA * alpha;
      a1 = 2 * (a - 1 - (a + 1) * cos);
      a2 = a + 1 - (a - 1) * cos - 2 * sqrtA * alpha;
      break;
    }
    case 'highpass':
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = (1 + cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'lowpass':
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = (1 - cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'peaking':
    default:
      return peakingCoefficients(frequency, q, gainDb, sampleRate);
  }

  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

function applyStages(
  channel: Float32Array,
  stages: ReadonlyArray<{ type: BiquadFilterType; frequency: number; q: number; gainDb: number }>,
  sampleRate: number,
): Float32Array {
  let output = channel;
  for (const stage of stages) {
    output = processBiquad(
      output,
      stageCoefficients(stage.type, stage.frequency, stage.q, stage.gainDb, sampleRate),
    );
  }
  return output;
}

/** Apply the live audition chain's tone shaping to rendered channels. */
export function polishChannels(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  options: ExportPolishOptions = {},
): [Float32Array, Float32Array] {
  const contour =
    options.listeningPhon === 55 ? computeIso226LoudnessDelta(55) : new Array<number>(24).fill(0);

  const eqStages = ERB_CENTER_FREQUENCIES_HZ.map((frequency, index) => ({
    type: 'peaking' as BiquadFilterType,
    frequency,
    q: 2.2,
    gainDb: clamp((options.eqCurveDb?.[index] ?? 0) + (contour[index] ?? 0), -9, 9),
  })).filter((stage) => Math.abs(stage.gainDb) > 1e-4);

  const bodyStages = (ACOUSTIC_BODY_MODES[options.bodyPreset ?? 'grand_piano'] ?? []).map(
    (mode) => ({
      type: 'peaking' as BiquadFilterType,
      frequency: mode.centerHz,
      q: mode.qFactor,
      gainDb: clamp(20 * Math.log10(Math.max(0.1, mode.linearGain)), -9, 9),
    }),
  );

  const deviceStages = deviceChainPlan(options.deviceId ?? 'studio').stages.map((stage) => ({
    type: stage.type,
    frequency: stage.frequency,
    q: stage.q ?? 0.707,
    gainDb: stage.gainDb ?? 0,
  }));

  const stages = [...eqStages, ...bodyStages, ...deviceStages];
  return [applyStages(left, stages, sampleRate), applyStages(right, stages, sampleRate)];
}

/** Symmetric fade-in/out plus a hard ceiling, applied in place. */
export function applyFadesAndCeiling(
  channels: Array<Float32Array>,
  sampleRate: number,
  fadeSeconds = 0.02,
  ceilingDbfs = DEFAULT_CEILING,
): void {
  if (channels.length === 0) return;
  const length = channels[0].length;
  const fade = Math.min(Math.floor(sampleRate * fadeSeconds), Math.floor(length / 2));
  const ceiling = Math.pow(10, Math.min(0, ceilingDbfs) / 20);

  let peak = 0;
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]));
  }
  const scale = peak > ceiling ? ceiling / peak : 1;

  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      let gain = scale;
      if (fade > 0) {
        if (i < fade) gain *= i / fade;
        else if (i >= length - fade) gain *= (length - 1 - i) / fade;
      }
      channel[i] *= gain;
    }
  }
}

/** Encode polished PCM as a 16-bit stereo WAV blob. */
export function pcmToWavBlob(pcm: RenderedPcm, options: ExportPolishOptions = {}): Blob {
  const [left, right] = polishChannels(pcm.left, pcm.right, pcm.sampleRate, options);
  applyFadesAndCeiling(
    [left, right],
    pcm.sampleRate,
    options.fadeSeconds ?? 0.02,
    options.ceilingDbfs ?? DEFAULT_CEILING,
  );
  return new Blob([encodeWav([left, right], pcm.sampleRate)], { type: 'audio/wav' });
}

/** Render and export the polished arrangement audio. */
export async function exportArrangementAudio(
  arrangement: Arrangement,
  bars = 4,
  options: ExportPolishOptions = {},
): Promise<Blob> {
  const pcm = await renderArrangementPcm(arrangement, 'master', bars);
  return pcmToWavBlob(pcm, options);
}

/** Standard-format MIDI draft of the current arrangement. */
export function exportArrangementMidi(arrangement: Arrangement): Uint8Array {
  const tracks = arrangementToMidiTracks(arrangement, 480);
  return encodeMidi(tracks, arrangement.bpm, 480);
}

export function midiBlob(bytes: Uint8Array): Blob {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: 'audio/midi' });
}
