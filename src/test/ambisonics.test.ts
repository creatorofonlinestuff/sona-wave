import { describe, expect, it } from 'vitest';
import {
  AMBISONIC_CHANNELS,
  PartitionedConvolver,
  ambisonicIntensity,
  buildAmbisonicDecoderFilters,
  decodeAmbisonicToBinaural,
  encodeAmbisonic,
  fibonacciSphere,
  maxReWeights,
  sphericalHarmonics,
  synthesizeHrtf,
} from '../lib/dsp/ambisonics';

function sine(frequency: number, seconds: number, amplitude = 0.5, sampleRate = 16000): Float32Array {
  const length = Math.floor(seconds * sampleRate);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  return out;
}

function rms(values: Float32Array): number {
  let sum = 0;
  for (const value of values) sum += value * value;
  return Math.sqrt(sum / Math.max(1, values.length));
}

function centroid(values: Float32Array): number {
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < values.length; i++) {
    weighted += i * Math.abs(values[i]);
    total += Math.abs(values[i]);
  }
  return total > 0 ? weighted / total : 0;
}

function directConvolution(input: Float32Array, impulse: Float32Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let n = 0; n < input.length; n++) {
    let sum = 0;
    for (let k = 0; k < impulse.length && k <= n; k++) sum += input[n - k] * impulse[k];
    out[n] = sum;
  }
  return out;
}

describe('real spherical harmonics', () => {
  it('has the AmbiX identity and axis values', () => {
    const front = sphericalHarmonics(0, 0);
    expect(front.length).toBe(AMBISONIC_CHANNELS);
    expect(front[0]).toBe(1);
    expect(front[1]).toBeCloseTo(1, 9); // y = front
    expect(front[2]).toBeCloseTo(0, 9); // z = up
    expect(front[3]).toBeCloseTo(0, 9); // x = right

    const right = sphericalHarmonics(Math.PI / 2, 0);
    expect(right[1]).toBeCloseTo(0, 9);
    expect(right[3]).toBeCloseTo(1, 9);

    const up = sphericalHarmonics(0, Math.PI / 2);
    expect(up[2]).toBeCloseTo(1, 9);
  });

  it('sums to unit mean-square per degree over the sphere (SN3D)', () => {
    const directions = fibonacciSphere(4096);
    const degrees = [0, 1, 2, 3];
    const moments = [0, 0, 0, 0];
    for (const direction of directions) {
      const harmonics = sphericalHarmonics(direction.azimuth, direction.elevation);
      for (const degree of degrees) {
        let sum = 0;
        for (let channel = degree * degree; channel < (degree + 1) ** 2; channel++) sum += harmonics[channel] ** 2;
        moments[degree] += sum / directions.length;
      }
    }
    for (const degree of degrees) expect(moments[degree]).toBeCloseTo(1, 1);
  });

  it('encodes a plane wave channel by channel', () => {
    const source = Float32Array.from([1, -0.5, 0.25]);
    const encoded = encodeAmbisonic(source, 0.3, 0.2, 3);
    const harmonics = sphericalHarmonics(0.3, 0.2, 3);
    expect(encoded.length).toBe(16);
    for (let channel = 0; channel < 16; channel++) {
      for (let i = 0; i < source.length; i++) {
        expect(encoded[channel][i]).toBeCloseTo(source[i] * harmonics[channel], 6);
      }
    }
  });
});

describe('max-rE weights', () => {
  it('are Legendre values at rE and decrease with degree', () => {
    const weights = maxReWeights(3);
    expect(weights.length).toBe(4);
    expect(weights[0]).toBe(1);
    expect(weights[1]).toBeCloseTo(0.824, 2);
    expect(weights[2]).toBeCloseTo(0.519, 2);
    expect(weights[3]).toBeCloseTo(0.163, 2);
    for (let i = 1; i < weights.length; i++) expect(weights[i]).toBeLessThan(weights[i - 1]);
  });
});

describe('ambisonic intensity', () => {
  it('recovers a frontal plane wave', () => {
    const encoded = encodeAmbisonic(sine(440, 0.1), 0, 0);
    const intensity = ambisonicIntensity(encoded);
    expect(Math.abs(intensity.azimuth)).toBeLessThan(1e-6);
    expect(Math.abs(intensity.elevation)).toBeLessThan(1e-6);
    expect(intensity.directivity).toBeCloseTo(1, 3);
  });

  it('recovers a right-side plane wave', () => {
    const intensity = ambisonicIntensity(encodeAmbisonic(sine(330, 0.1), Math.PI / 2, 0));
    expect(intensity.azimuth).toBeCloseTo(Math.PI / 2, 4);
    expect(intensity.directivity).toBeCloseTo(1, 3);
  });

  it('reports no energy for empty channels', () => {
    expect(ambisonicIntensity([])).toEqual({ azimuth: 0, elevation: 0, directivity: 0, energy: 0 });
  });
});

describe('synthetic HRTF', () => {
  it('delays and shadows the far ear for a right source', () => {
    const hrir = synthesizeHrtf(Math.PI / 2, 0, 48000, 128);
    expect(centroid(hrir.left)).toBeGreaterThan(centroid(hrir.right));
    expect(rms(hrir.right)).toBeGreaterThan(rms(hrir.left));
  });

  it('is symmetric for a centred source', () => {
    const hrir = synthesizeHrtf(0, 0, 48000, 128);
    expect(centroid(hrir.left)).toBeCloseTo(centroid(hrir.right), 6);
    expect(rms(hrir.left)).toBeCloseTo(rms(hrir.right), 6);
  });
});

describe('partitioned FFT convolution', () => {
  const input = Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i * 0.07) * 0.6 + Math.cos(i * 0.013) * 0.2);
  const impulse = Float32Array.from({ length: 300 }, (_, i) => Math.exp(-i / 60) * Math.sin(i * 0.4) * 0.5);

  it('matches direct convolution', () => {
    const expected = directConvolution(input, impulse);
    const actual = new PartitionedConvolver(impulse, 128).process(input);
    for (let i = 0; i < input.length; i++) expect(actual[i]).toBeCloseTo(expected[i], 5);
  });

  it('is sample-exact across block-aligned streaming chunks', () => {
    const oneShot = new PartitionedConvolver(impulse, 128).process(input);
    const streaming = new PartitionedConvolver(impulse, 128);
    const first = streaming.process(input.subarray(0, 512));
    const second = streaming.process(input.subarray(512));
    for (let i = 0; i < 512; i++) expect(first[i]).toBeCloseTo(oneShot[i], 5);
    for (let i = 0; i < input.length - 512; i++) expect(second[i]).toBeCloseTo(oneShot[512 + i], 5);
  });
});

describe('ambisonic binaural decoder', () => {
  it('builds 16 channel filters of the requested HRIR length', () => {
    const filters = buildAmbisonicDecoderFilters({ order: 3, sampleRate: 16000, hrirLength: 128 });
    expect(filters.order).toBe(3);
    expect(filters.channels).toBe(16);
    expect(filters.left).toHaveLength(16);
    expect(filters.right).toHaveLength(16);
    expect(filters.left[0]).toHaveLength(128);
  });

  it('decodes a third-order scene with a calibrated stereo level', () => {
    const source = sine(330, 0.25, 0.4, 16000);
    const encoded = encodeAmbisonic(source, 0.4, 0.1, 3);
    const decoded = decodeAmbisonicToBinaural(encoded, {
      order: 3,
      sampleRate: 16000,
      speakerCount: 24,
      hrirLength: 128,
      blockSize: 256,
    });
    expect(decoded.order).toBe(3);
    expect(decoded.channels).toBe(16);
    expect(decoded.hrirTaps).toBe(128);
    expect(decoded.left.length).toBe(source.length);
    expect(decoded.right.length).toBe(source.length);
    expect(decoded.direction.azimuth).toBeCloseTo(0.4, 3);
    expect(decoded.decoderGain).toBeGreaterThanOrEqual(0.01);
    expect(decoded.decoderGain).toBeLessThanOrEqual(100);
    const stereoRms = Math.sqrt((rms(decoded.left) ** 2 + rms(decoded.right) ** 2) / 2);
    expect(stereoRms).toBeCloseTo(rms(source), 1);
  });

  it('handles empty ambisonic input', () => {
    const decoded = decodeAmbisonicToBinaural([], { order: 3 });
    expect(decoded.left.length).toBe(0);
    expect(decoded.right.length).toBe(0);
  });
});
