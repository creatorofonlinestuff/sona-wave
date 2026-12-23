/**
 * Local reference-track ingestion for Music Check.
 *
 * Files are validated and decoded in the browser only; nothing is uploaded.
 * Band balance is measured with a small Goertzel bank on the decoded audio so
 * the UI can draw a warm balance arc without raw level numbers.
 */

import { ERB_CENTER_FREQUENCIES_HZ } from '../physics/psychoacousticMastering';

export const MAX_REFERENCE_BYTES = 50 * 1024 * 1024;
export const REFERENCE_EXTENSIONS = ['wav', 'mp3', 'flac', 'ogg', 'm4a'] as const;

export interface ReferenceFileLike {
  name: string;
  size: number;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export interface ReferenceValidation {
  ok: boolean;
  reason?: string;
}

export interface DecodedReference {
  name: string;
  buffer: AudioBuffer;
  durationSec: number;
  bands: number[];
}

export interface BalanceArc {
  reference: number[];
  target: number[];
  overlap: number[];
  summary: string;
}

/** Validate name, size and decodability constraints before reading the file. */
export function validateReferenceFile(file: { name: string; size: number }): ReferenceValidation {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!(REFERENCE_EXTENSIONS as readonly string[]).includes(extension)) {
    return { ok: false, reason: 'Choose a song file: WAV, MP3, FLAC, OGG or M4A.' };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, reason: 'That file looks empty - try another take.' };
  }
  if (file.size > MAX_REFERENCE_BYTES) {
    return { ok: false, reason: 'That song is larger than 50 MB - try a shorter mix.' };
  }
  return { ok: true };
}

/**
 * 24-band energy from a Goertzel bank over a handful of windows. Returns
 * normalized 0..1 values, not raw levels.
 */
export function bandEnergies(
  channels: readonly Float32Array[],
  sampleRate: number,
  windowSize = 2048,
  windows = 6,
): number[] {
  const source = channels[0];
  if (!source || source.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return new Array<number>(ERB_CENTER_FREQUENCIES_HZ.length).fill(0);
  }

  const size = Math.max(256, Math.min(windowSize, source.length));
  const usableWindows = Math.max(1, Math.min(windows, Math.floor(source.length / size) || 1));
  const stride = Math.max(1, Math.floor((source.length - size) / usableWindows));
  const powers = new Array<number>(ERB_CENTER_FREQUENCIES_HZ.length).fill(0);

  for (let window = 0; window < usableWindows; window++) {
    const start = Math.min(source.length - size, window * stride);
    for (let band = 0; band < ERB_CENTER_FREQUENCIES_HZ.length; band++) {
      const frequency = ERB_CENTER_FREQUENCIES_HZ[band];
      if (frequency >= sampleRate / 2) continue;
      const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate);
      let s1 = 0;
      let s2 = 0;
      for (let index = 0; index < size; index++) {
        const sample = source[start + index] ?? 0;
        const s0 = sample + coefficient * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      powers[band] += s1 * s1 + s2 * s2 - coefficient * s1 * s2;
    }
  }

  const peak = Math.max(...powers, 1e-12);
  return powers.map((power) => {
    const relativeDb = 10 * Math.log10(Math.max(1e-12, power) / peak);
    return Number(Math.max(0, Math.min(1, (relativeDb + 60) / 60)).toFixed(4));
  });
}

/** Compare a reference's balance with the studio target. */
export function balanceArc(reference: readonly number[], target: readonly number[]): BalanceArc {
  const length = ERB_CENTER_FREQUENCIES_HZ.length;
  const ref = Array.from({ length }, (_, index) => reference[index] ?? 0);
  const tgt = Array.from({ length }, (_, index) => target[index] ?? 0);
  const overlap = ref.map((value, index) => Number(Math.min(value, tgt[index]).toFixed(4)));

  const lowOverlap = overlap.slice(0, 8).reduce((sum, value) => sum + value, 0) / 8;
  const highOverlap =
    overlap.slice(16).reduce((sum, value) => sum + value, 0) / Math.max(1, length - 16);
  const summary =
    lowOverlap > highOverlap + 0.15
      ? 'This track leans warm - lovely on headphones, watch the small speakers.'
      : highOverlap > lowOverlap + 0.15
        ? 'This track leans bright - clear on phones, give it a little body on big speakers.'
        : 'This track sits close to the studio balance - it should translate well.';

  return { reference: ref, target: tgt, overlap, summary };
}

/**
 * Decode a local file through the browser's audio decoder. A plain-language
 * Error is thrown for invalid or undecodable files; no stack reaches the UI.
 */
export async function decodeReferenceFile(
  context: BaseAudioContext,
  file: ReferenceFileLike,
): Promise<DecodedReference> {
  const validation = validateReferenceFile(file);
  if (!validation.ok) throw new Error(validation.reason);

  const data = await file.arrayBuffer();
  let buffer: AudioBuffer;
  try {
    buffer = await new Promise<AudioBuffer>((resolve, reject) => {
      const maybe = context.decodeAudioData(data, resolve, reject);
      if (maybe && typeof (maybe as Promise<AudioBuffer>).then === 'function') {
        (maybe as Promise<AudioBuffer>).then(resolve, reject);
      }
    });
  } catch {
    throw new Error('That song could not be read - try a WAV or MP3 file.');
  }

  const channels: Float32Array[] = [];
  for (let index = 0; index < Math.min(2, buffer.numberOfChannels); index++) {
    channels.push(buffer.getChannelData(index));
  }

  return {
    name: file.name,
    buffer,
    durationSec: buffer.duration,
    bands: bandEnergies(channels, buffer.sampleRate),
  };
}
