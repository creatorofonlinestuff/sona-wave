import { NOTE_NAMES } from './harmony';

export interface PitchReading {
  name: string;
  octave: number;
  cents: number;
  midi: number;
}

export function detectPitch(buffer: Float32Array, sampleRate: number): number | null {
  if (buffer.length < 256 || sampleRate <= 0) return null;

  let rms = 0;
  for (let i = 0; i < buffer.length; i++) rms += buffer[i] * buffer[i];
  rms = Math.sqrt(rms / buffer.length);
  if (rms < 0.008) return null;

  const minLag = Math.max(2, Math.floor(sampleRate / 1600));
  const maxLag = Math.min(Math.floor(buffer.length / 2), Math.ceil(sampleRate / 45));
  if (maxLag <= minLag + 2) return null;

  const difference = new Float32Array(maxLag + 2);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = buffer.length - lag;
    for (let i = 0; i < limit; i++) {
      const delta = buffer[i] - buffer[i + lag];
      sum += delta * delta;
    }
    difference[lag] = sum;
  }

  const cmnd = new Float32Array(maxLag + 2);
  cmnd[0] = 1;
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += difference[lag];
    cmnd[lag] = running > 0 ? (difference[lag] * lag) / running : 1;
  }

  let bestLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (cmnd[lag] < 0.22) {
      while (lag + 1 <= maxLag && cmnd[lag + 1] < cmnd[lag]) lag++;
      bestLag = lag;
      break;
    }
  }

  if (bestLag < 0) {
    let minimum = Number.POSITIVE_INFINITY;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (cmnd[lag] < minimum) {
        minimum = cmnd[lag];
        bestLag = lag;
      }
    }
    if (bestLag < 0 || minimum > 0.5) return null;
  }

  const left = cmnd[bestLag - 1] ?? cmnd[bestLag];
  const center = cmnd[bestLag];
  const right = cmnd[bestLag + 1] ?? center;
  const denominator = left - 2 * center + right;
  const shift = Math.abs(denominator) > 1e-9 ? (0.5 * (left - right)) / denominator : 0;
  const refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, shift));
  return sampleRate / refinedLag;
}

export function freqToNote(freq: number | null): PitchReading | null {
  if (freq === null || !Number.isFinite(freq) || freq <= 0) return null;
  const midiFloat = 69 + 12 * Math.log2(freq / 440);
  const midi = Math.round(midiFloat);
  const cents = (midiFloat - midi) * 100;
  return {
    name: NOTE_NAMES[((midi % 12) + 12) % 12],
    octave: Math.floor(midi / 12) - 1,
    cents,
    midi,
  };
}
