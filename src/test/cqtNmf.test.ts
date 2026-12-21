import { describe, expect, it } from 'vitest';
import {
  cqt,
  componentMasks,
  decodeMaskHints,
  encodeMaskHints,
  isolateStems,
  nmfKl,
  phaseVocoderPitchShift,
  phaseVocoderTimeStretch,
  profileComponents,
  resampleLinear,
  type StemMasks,
} from '../lib/dsp/cqtNmf';

function sine(frequency: number, seconds: number, sampleRate: number, amplitude = 0.5): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sampleRate));
  for (let i = 0; i < out.length; i++) {
    out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return out;
}

function dominantFrequency(samples: Float32Array, sampleRate: number): number {
  const start = Math.floor(samples.length * 0.3);
  const length = Math.min(2048, samples.length - start - 400);
  let bestLag = 0;
  let best = -Infinity;
  for (let lag = 16; lag < 400; lag++) {
    let correlation = 0;
    for (let i = 0; i < length; i++) correlation += samples[start + i] * samples[start + i + lag];
    if (correlation > best) {
      best = correlation;
      bestLag = lag;
    }
  }
  return sampleRate / Math.max(1, bestLag);
}

describe('constant-Q transform', () => {
  it('places a 440 Hz tone in the matching log-frequency bin', () => {
    const result = cqt(sine(440, 1, 22050), 22050, { fmin: 110, fmax: 2200, maxBins: 48, hop: 256 });
    const average = new Float32Array(result.bins);
    for (let frame = 0; frame < result.frames; frame++) {
      for (let bin = 0; bin < result.bins; bin++) average[bin] += result.magnitudes[frame * result.bins + bin];
    }
    let bestBin = 0;
    for (let bin = 1; bin < result.bins; bin++) if (average[bin] > average[bestBin]) bestBin = bin;
    const ratio = result.frequencies[bestBin] / 440;
    expect(ratio).toBeGreaterThan(0.94);
    expect(ratio).toBeLessThan(1.06);
  });

  it('returns finite coefficients for silence', () => {
    const result = cqt(new Float32Array(2048), 44100, { maxBins: 24 });
    expect(result.frames).toBeGreaterThan(0);
    for (const value of result.magnitudes) expect(Number.isFinite(value)).toBe(true);
  });
});

describe('KL-divergence NMF', () => {
  it('factorises a nonnegative low-rank matrix', () => {
    const rows = 6;
    const cols = 8;
    const rank = 2;
    const Wtrue = [
      [1, 0.1],
      [0.8, 0.2],
      [0.5, 0.1],
      [0.1, 0.9],
      [0.2, 0.8],
      [0.1, 0.6],
    ];
    const Htrue = [
      [1, 0.7, 0.3, 0.9, 0.2, 0.6, 0.4, 0.8],
      [0.2, 0.5, 1, 0.3, 0.8, 0.4, 0.9, 0.1],
    ];
    const V = new Float32Array(rows * cols);
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        V[row * cols + col] = Wtrue[row][0] * Htrue[0][col] + Wtrue[row][1] * Htrue[1][col];
      }
    }
    const result = nmfKl(V, rows, cols, rank, { iterations: 140, seed: 3 });
    let error = 0;
    let energy = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        let model = 0;
        for (let component = 0; component < rank; component++) {
          model += result.W[row * rank + component] * result.H[component * cols + col];
        }
        error += (model - V[row * cols + col]) ** 2;
        energy += V[row * cols + col] ** 2;
      }
    }
    expect(Math.sqrt(error / energy)).toBeLessThan(0.1);
    for (const value of result.W) expect(value).toBeGreaterThanOrEqual(0);
    for (const value of result.H) expect(value).toBeGreaterThanOrEqual(0);
    expect(result.divergence).toBeGreaterThanOrEqual(0);
  });

  it('reduces divergence with more iterations', () => {
    const V = new Float32Array([1, 2, 0.5, 0.2, 3, 1.5, 0.8, 0.4, 2.2, 1.1, 0.3, 0.9]);
    const short = nmfKl(V, 3, 4, 2, { iterations: 2, seed: 5 });
    const long = nmfKl(V, 3, 4, 2, { iterations: 80, seed: 5 });
    expect(long.divergence).toBeLessThan(short.divergence);
  });

  it('assigns unique stem labels and normalised masks', () => {
    const V = new Float32Array(12);
    for (let i = 0; i < V.length; i++) V[i] = 0.2 + ((i * 7) % 5) / 5;
    const nmf = nmfKl(V, 4, 3, 3, { iterations: 40 });
    const frequencies = Float32Array.from([60, 250, 900, 3000]);
    const profiles = profileComponents(nmf, frequencies);
    expect(new Set(profiles.map((profile) => profile.label)).size).toBe(3);
    const masks = componentMasks(nmf, profiles);
    for (let cell = 0; cell < 12; cell++) {
      const sum = masks.vocal[cell] + masks.bass[cell] + masks.percussion[cell];
      expect(Math.abs(sum - 1)).toBeLessThan(0.05);
    }
  });
});

describe('spectral mask hints', () => {
  it('packs three stems under 1.5 KB and decodes them back', () => {
    const bins = 32;
    const frames = 48;
    const masks: StemMasks = {
      bins,
      frames,
      vocal: new Float32Array(bins * frames),
      bass: new Float32Array(bins * frames),
      percussion: new Float32Array(bins * frames),
    };
    for (let bin = 0; bin < bins; bin++) {
      for (let frame = 0; frame < frames; frame++) {
        const at = bin * frames + frame;
        const low = 1 - bin / bins;
        masks.bass[at] = 0.1 + low * 0.6;
        masks.percussion[at] = 0.1 + (bin / bins) * 0.5;
        masks.vocal[at] = Math.max(0, 1 - masks.bass[at] - masks.percussion[at]);
      }
    }
    const bytes = encodeMaskHints(masks);
    expect(bytes.length).toBeLessThan(1536);
    const decoded = decodeMaskHints(bytes);
    expect(decoded.bins).toBe(bins);
    expect(decoded.frames).toBe(frames);
    for (const stem of [decoded.vocal, decoded.bass, decoded.percussion]) {
      expect(stem.length).toBe(bins * frames);
      for (const value of stem) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
    for (let bin = 0; bin < bins; bin += 4) {
      for (let frame = 0; frame < frames; frame += 4) {
        const at = bin * frames + frame;
        expect(Math.abs(decoded.bass[at] - masks.bass[at])).toBeLessThan(0.15);
      }
    }
  });

  it('rejects malformed hint payloads', () => {
    const decoded = decodeMaskHints(new Uint8Array([1, 2]));
    expect(decoded.bins).toBe(0);
    expect(decoded.vocal.length).toBe(0);
  });
});

describe('stem isolation', () => {
  it('separates a mix into finite stems with a compact hint payload', () => {
    const sampleRate = 22050;
    const mix = new Float32Array(4096);
    for (let i = 0; i < mix.length; i++) {
      const t = i / sampleRate;
      mix[i] =
        0.45 * Math.sin(2 * Math.PI * 82 * t) +
        0.28 * Math.sin(2 * Math.PI * 440 * t) +
        (i % 1024 < 80 ? 0.3 * Math.sin(2 * Math.PI * 3200 * t) : 0);
    }
    const result = isolateStems(mix, sampleRate, { maxBins: 32, iterations: 50 });
    expect(result.hints.length).toBeLessThan(1536);
    expect(result.profiles.length).toBe(3);
    let stemEnergy = 0;
    let mixEnergy = 0;
    for (let i = 0; i < mix.length; i++) {
      mixEnergy += mix[i] * mix[i];
      for (const label of ['vocal', 'bass', 'percussion'] as const) {
        const value = result.stems[label][i];
        expect(Number.isFinite(value)).toBe(true);
        stemEnergy += value * value;
      }
    }
    expect(mixEnergy).toBeGreaterThan(0);
    expect(stemEnergy).toBeGreaterThan(mixEnergy * 0.2);
    expect(stemEnergy).toBeLessThan(mixEnergy * 3);
  });
});

describe('phase vocoder', () => {
  const sampleRate = 22050;
  const tone = sine(440, 1, sampleRate);

  it('time-stretches without moving the pitch', () => {
    const stretched = phaseVocoderTimeStretch(tone, 1.8);
    expect(stretched.length).toBeGreaterThan(tone.length * 1.5);
    expect(stretched.length).toBeLessThan(tone.length * 2.2);
    expect(Math.abs(dominantFrequency(stretched, sampleRate) - 440)).toBeLessThan(30);
  });

  it('pitch-shifts by an octave', () => {
    const shifted = phaseVocoderPitchShift(tone, 12);
    expect(shifted.length).toBe(tone.length);
    const bandEnergy = (signal: Float32Array, low: number, high: number) => {
      const frame = 2048;
      const start = Math.floor(signal.length * 0.4);
      const windowed = new Float64Array(frame);
      for (let i = 0; i < frame; i++) {
        windowed[i] = (signal[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frame));
      }
      let energy = 0;
      for (let frequency = low; frequency <= high; frequency += 10) {
        let re = 0;
        let im = 0;
        for (let i = 0; i < frame; i++) {
          re += windowed[i] * Math.cos((2 * Math.PI * frequency * i) / sampleRate);
          im += windowed[i] * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
        }
        energy += Math.hypot(re, im);
      }
      return energy;
    };
    // Energy moves from the 440 Hz band into the 880 Hz octave.
    expect(bandEnergy(shifted, 760, 1000)).toBeGreaterThan(bandEnergy(shifted, 350, 550) * 3);
    expect(bandEnergy(tone, 350, 550)).toBeGreaterThan(bandEnergy(tone, 760, 1000) * 3);
  });

  it('is an identity for zero shift and handles empty input', () => {
    const same = phaseVocoderPitchShift(tone, 0);
    expect(same.length).toBe(tone.length);
    expect(same[100]).toBeCloseTo(tone[100], 5);
    expect(phaseVocoderTimeStretch(new Float32Array(0), 2).length).toBe(0);
  });

  it('resamples with interpolation', () => {
    const input = Float32Array.from([0, 1, 0, -1]);
    const doubled = resampleLinear(input, 8);
    expect(doubled.length).toBe(8);
    expect(doubled[0]).toBeCloseTo(0, 5);
    expect(doubled[7]).toBeCloseTo(-1, 5);
    expect(resampleLinear(new Float32Array(0), 4).length).toBe(4);
  });
});
