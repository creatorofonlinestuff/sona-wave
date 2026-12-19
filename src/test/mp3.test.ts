import { describe, expect, it } from 'vitest';
import { encodeMp3 } from '../lib/audio/mp3';

describe('MP3 encoding', () => {
  it('encodes a rendered stereo PCM buffer into an MP3 blob', async () => {
    const sampleRate = 44100;
    const length = Math.floor(sampleRate / 4);
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      left[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.4;
      right[i] = left[i] * 0.8;
    }

    const blob = await encodeMp3({ left, right, sampleRate }, 128);
    expect(blob.type).toBe('audio/mpeg');
    expect(blob.size).toBeGreaterThan(200);
  });
});
