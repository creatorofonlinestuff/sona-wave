export interface LoudnessStats {
  integratedLufs: number;
  truePeakDbtp: number;
  rangeDb: number;
}

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function highpass(f0: number, q: number, sampleRate: number): Biquad {
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function highShelf(f0: number, gainDb: number, sampleRate: number): Biquad {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = (sin / 2) * Math.sqrt((A + 1 / A) * (1 / 1 - 1) + 2);
  const sqrtA = Math.sqrt(A);
  const a0 = A + 1 - (A - 1) * cos + 2 * sqrtA * alpha;
  return {
    b0: (A * (A + 1 + (A - 1) * cos + 2 * sqrtA * alpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
    b2: (A * (A + 1 + (A - 1) * cos - 2 * sqrtA * alpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cos)) / a0,
    a2: (A + 1 - (A - 1) * cos - 2 * sqrtA * alpha) / a0,
  };
}

function applyBiquad(input: Float32Array, coeff: Biquad): Float32Array {
  const output = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = coeff.b0 * x0 + coeff.b1 * x1 + coeff.b2 * x2 - coeff.a1 * y1 - coeff.a2 * y2;
    output[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return output;
}

function kWeight(samples: Float32Array, sampleRate: number): Float32Array {
  const shelved = applyBiquad(samples, highShelf(1681, 4, sampleRate));
  return applyBiquad(shelved, highpass(38, 0.5, sampleRate));
}

function blockLoudness(channels: Float32Array[], start: number, size: number): number {
  let energy = 0;
  for (const channel of channels) {
    let sum = 0;
    const end = Math.min(start + size, channel.length);
    for (let i = start; i < end; i++) sum += channel[i] * channel[i];
    energy += sum / size;
  }
  return -0.691 + 10 * Math.log10(energy + 1e-20);
}

export function computeLoudness(channels: Float32Array[], sampleRate: number): LoudnessStats {
  const usable = channels.filter((channel) => channel.length > 0);
  if (usable.length === 0 || sampleRate <= 0) {
    return { integratedLufs: -Infinity, truePeakDbtp: -Infinity, rangeDb: 0 };
  }

  const weighted = usable.map((channel) => kWeight(channel, sampleRate));
  const blockSize = Math.max(1, Math.round(0.4 * sampleRate));
  const step = Math.max(1, Math.round(0.1 * sampleRate));
  const totalLength = Math.max(...weighted.map((channel) => channel.length));

  const blockLoudnesses: number[] = [];
  const blockEnergies: number[] = [];
  for (let start = 0; start + blockSize <= totalLength; start += step) {
    const loudness = blockLoudness(weighted, start, blockSize);
    blockLoudnesses.push(loudness);
    blockEnergies.push(Math.pow(10, (loudness + 0.691) / 10));
  }

  if (blockLoudnesses.length === 0) {
    blockLoudnesses.push(blockLoudness(weighted, 0, totalLength));
    blockEnergies.push(Math.pow(10, (blockLoudnesses[0] + 0.691) / 10));
  }

  const absolute = blockLoudnesses
    .map((value, i) => ({ value, energy: blockEnergies[i] }))
    .filter((block) => block.value > -70);

  let integrated = -Infinity;
  if (absolute.length > 0) {
    const meanEnergy = absolute.reduce((sum, block) => sum + block.energy, 0) / absolute.length;
    const relativeThreshold = -0.691 + 10 * Math.log10(meanEnergy + 1e-20) - 10;
    const gated = absolute.filter((block) => block.value > relativeThreshold);
    const finalEnergy =
      (gated.length > 0 ? gated : absolute).reduce((sum, block) => sum + block.energy, 0) /
      (gated.length > 0 ? gated.length : absolute.length);
    integrated = -0.691 + 10 * Math.log10(finalEnergy + 1e-20);
  }

  let peak = 0;
  for (const channel of usable) {
    for (let i = 0; i < channel.length; i++) {
      const value = Math.abs(channel[i]);
      if (value > peak) peak = value;
    }
  }
  const truePeak = peak > 0 ? 20 * Math.log10(peak) : -Infinity;
  const rangeDb = Number.isFinite(integrated) && Number.isFinite(truePeak)
    ? Math.max(0, Math.min(40, truePeak - integrated))
    : 0;

  return { integratedLufs: integrated, truePeakDbtp: truePeak, rangeDb };
}

export function formatLufs(value: number): string {
  return Number.isFinite(value) ? value.toFixed(1) : '−∞';
}

export function formatDb(value: number): string {
  return Number.isFinite(value) ? `${value > 0 ? '+' : ''}${value.toFixed(1)}` : '−∞';
}
