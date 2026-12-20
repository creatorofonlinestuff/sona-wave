import { chacha20 } from '@noble/ciphers/chacha.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { fft, ifft } from '../dsp/fft';
import { bytesToHex, utf8ToBytes } from './bytes';

const FRAME = 2048;
const HOP = 512;
const BIN_LOW = 64;
const BIN_HIGH = 192;
const CHIPS_PER_FRAME = 24;
const MASK_RADIUS = 8;
const EMBED_STRENGTH = 3;

function pnStream(key: Uint8Array, byteLength: number): Uint8Array {
  const seed = hmac(sha3_256, key, utf8ToBytes('sonawave-watermark-pn-v1'));
  const nonce = hmac(sha3_256, key, utf8ToBytes('sonawave-watermark-nonce-v1')).subarray(0, 12);
  return chacha20(seed, nonce, new Uint8Array(Math.max(64, byteLength)));
}

function chipParams(index: number, pn: Uint8Array): { bin: number; sign: number } {
  const binByte = pn[(index * 2) % pn.length];
  const signByte = pn[(index * 2 + 1) % pn.length];
  return {
    bin: BIN_LOW + (binByte % (BIN_HIGH - BIN_LOW)),
    sign: signByte & 1 ? 1 : -1,
  };
}

function hann(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1));
  return window;
}

function smoothMagnitude(magnitude: Float64Array, radius: number): Float64Array {
  const prefix = new Float64Array(magnitude.length + 1);
  for (let i = 0; i < magnitude.length; i++) prefix[i + 1] = prefix[i] + magnitude[i];
  const smooth = new Float64Array(magnitude.length);
  for (let i = 1; i < magnitude.length; i++) {
    const from = Math.max(1, i - radius);
    const to = Math.min(magnitude.length - 1, i + radius);
    const count = to - from + 1;
    smooth[i] =
      count > 1 ? (prefix[to + 1] - prefix[from] - magnitude[i]) / (count - 1) : 0;
  }
  return smooth;
}

function pnLength(length: number): number {
  const frames = Math.ceil(length / HOP) + 2;
  return Math.ceil((frames * CHIPS_PER_FRAME * 2 + 8) / 8) * 8;
}

export function watermarkTag(key: Uint8Array): string {
  return bytesToHex(hmac(sha3_256, key, utf8ToBytes('sonawave-watermark-tag-v1'))).slice(0, 16);
}

export interface WatermarkEmbedResult {
  channels: Float32Array[];
  tag: string;
}

export function embedWatermark(
  channels: Float32Array[],
  _sampleRate: number,
  key: Uint8Array,
): WatermarkEmbedResult {
  const length = channels[0]?.length ?? 0;
  const pn = pnStream(key, pnLength(length));
  const window = hann(FRAME);
  const output = channels.map((channel) => new Float32Array(channel.length));
  const normalization = new Float32Array(length);

  for (let start = 0; start + FRAME <= length; start += HOP) {
    const frameIndex = start / HOP;
    channels.forEach((channel, channelIndex) => {
      const re = new Float64Array(FRAME);
      const im = new Float64Array(FRAME);
      for (let i = 0; i < FRAME; i++) re[i] = channel[start + i] * window[i];
      fft(re, im);

      const magnitude = new Float64Array(FRAME / 2);
      for (let bin = 1; bin < FRAME / 2; bin++) magnitude[bin] = Math.hypot(re[bin], im[bin]);
      const smooth = smoothMagnitude(magnitude, MASK_RADIUS);

      for (let chip = 0; chip < CHIPS_PER_FRAME; chip++) {
        const { bin, sign } = chipParams(Math.floor(frameIndex / 4) * CHIPS_PER_FRAME + chip, pn);
        const energy = magnitude[bin];
        if (energy < 1e-8) continue;
        const mask = Math.max(smooth[bin] * 0.08, 1e-8);
        if (energy < mask * 0.15) continue;
        const delta = mask * sign * EMBED_STRENGTH;
        const scale = Math.max(0.5, Math.min(2, (energy + delta) / energy));
        re[bin] *= scale;
        im[bin] *= scale;
        re[FRAME - bin] *= scale;
        im[FRAME - bin] *= scale;
      }

      ifft(re, im);
      for (let i = 0; i < FRAME; i++) {
        output[channelIndex][start + i] += re[i] * window[i];
        normalization[start + i] += window[i] * window[i];
      }
    });
  }

  for (let channel = 0; channel < channels.length; channel++) {
    for (let i = 0; i < length; i++) {
      output[channel][i] =
        normalization[i] > 1e-8 ? output[channel][i] / normalization[i] : channels[channel][i];
    }
  }

  return { channels: output, tag: watermarkTag(key) };
}

export interface WatermarkDetection {
  present: boolean;
  confidence: number;
  correlation: number;
  tag: string;
}

export function detectWatermark(
  channels: Float32Array[],
  _sampleRate: number,
  key: Uint8Array,
): WatermarkDetection {
  const length = channels[0]?.length ?? 0;
  const pn = pnStream(key, pnLength(length));
  const window = hann(FRAME);
  const mono = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i] ?? 0;
    mono[i] = sum / Math.max(1, channels.length);
  }

  const nullShifts = [104729, 209759, 314159, 418211, 522313, 626393, 730417, 834527];
  const nullSignals = new Array<number>(nullShifts.length).fill(0);
  let signal = 0;
  let baseline = 0;

  for (let start = 0; start + FRAME <= length; start += HOP) {
    const frameIndex = start / HOP;
    const re = new Float64Array(FRAME);
    const im = new Float64Array(FRAME);
    for (let i = 0; i < FRAME; i++) re[i] = mono[start + i] * window[i];
    fft(re, im);

    const magnitude = new Float64Array(FRAME / 2);
    for (let bin = 1; bin < FRAME / 2; bin++) magnitude[bin] = Math.hypot(re[bin], im[bin]);
    const smooth = smoothMagnitude(magnitude, MASK_RADIUS);

    for (let chip = 0; chip < CHIPS_PER_FRAME; chip++) {
      const index = Math.floor(frameIndex / 4) * CHIPS_PER_FRAME + chip;
      const { bin, sign } = chipParams(index, pn);
      signal += sign * (magnitude[bin] - smooth[bin]);
      baseline += smooth[bin];

      nullShifts.forEach((shift, nullIndex) => {
        const params = chipParams(index + shift, pn);
        nullSignals[nullIndex] +=
          params.sign * (magnitude[params.bin] - smooth[params.bin]);
      });
    }
  }

  const correlation = baseline > 0 ? signal / baseline : 0;
  const nullCorrelations = nullSignals.map((value) => (baseline > 0 ? value / baseline : 0));
  const nullMean = nullCorrelations.reduce((sum, value) => sum + value, 0) / nullCorrelations.length;
  const nullVariance =
    nullCorrelations.reduce((sum, value) => sum + (value - nullMean) ** 2, 0) /
    nullCorrelations.length;
  const zScore = (correlation - nullMean) / (Math.sqrt(nullVariance) + 1e-9);
  const confidence = Math.max(0, Math.min(1, zScore / 6));
  return {
    present: zScore > 3 && correlation > 0.004,
    confidence,
    correlation,
    tag: watermarkTag(key),
  };
}

export function watermarkKeyFromPhrase(phrase: string): Uint8Array {
  return hmac(sha3_256, utf8ToBytes('sonawave-watermark-key-v1'), utf8ToBytes(phrase));
}



