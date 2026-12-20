import { mulberry32 } from '../random';

export interface KarplusOptions {
  frequency: number;
  sampleRate: number;
  duration?: number;
  damping?: number;
  brightness?: number;
  pickPosition?: number;
  seed?: number;
  amplitude?: number;
}

export function karplusStrong({
  frequency,
  sampleRate,
  duration = 2.4,
  damping = 0.996,
  brightness = 0.5,
  pickPosition = 0.18,
  seed = 1,
  amplitude = 0.8,
}: KarplusOptions): Float32Array {
  const length = Math.max(1, Math.floor(duration * sampleRate));
  const output = new Float32Array(length);
  const delay = Math.max(2, sampleRate / Math.max(20, frequency));
  const size = Math.max(2, Math.floor(delay));
  const fraction = delay - size;
  const line = new Float32Array(size + 2);
  const rng = mulberry32(seed);

  const pickDelay = Math.max(1, Math.round(delay * Math.max(0.02, Math.min(0.5, pickPosition))));
  const history = new Float32Array(pickDelay);
  for (let i = 0; i < line.length; i++) {
    const noise = rng() * 2 - 1;
    const delayed = history[i % pickDelay];
    history[i % pickDelay] = noise;
    line[i] = noise - delayed;
  }

  let mean = 0;
  for (let i = 0; i < line.length; i++) mean += line[i];
  mean /= line.length;
  for (let i = 0; i < line.length; i++) line[i] -= mean;

  let index = 0;
  let previous = 0;
  let peak = 1e-9;

  for (let n = 0; n < length; n++) {
    const current = line[index];
    const next = line[(index + 1) % line.length];
    const read = current * (1 - fraction) + next * fraction;
    output[n] = read;
    peak = Math.max(peak, Math.abs(read));
    const filtered = brightness * read + (1 - brightness) * previous;
    previous = filtered;
    line[index] = filtered * damping;
    index = (index + 1) % line.length;
  }

  const scale = amplitude / peak;
  for (let n = 0; n < length; n++) output[n] *= scale;
  return output;
}
