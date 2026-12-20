import { describe, expect, it } from 'vitest';
import { detectWatermark, embedWatermark, watermarkKeyFromPhrase } from '../lib/crypto/watermark';
import { mulberry32 } from '../lib/random';

function noise(seconds: number, sampleRate = 22050): Float32Array {
  const rng = mulberry32(123);
  const data = new Float32Array(Math.floor(seconds * sampleRate));
  for (let i = 0; i < data.length; i++) data[i] = (rng() * 2 - 1) * 0.25;
  return data;
}

describe('spread-spectrum watermark', () => {
  it('embeds a subtle keyed mark and detects it', () => {
    const source = noise(2);
    const key = watermarkKeyFromPhrase('studio-secret');
    const embedded = embedWatermark([source], 22050, key);
    expect(embedded.channels[0]).toHaveLength(source.length);
    expect(embedded.tag).toHaveLength(16);

    const correct = detectWatermark(embedded.channels, 22050, key);
    const wrong = detectWatermark(embedded.channels, 22050, watermarkKeyFromPhrase('other-secret'));
    const clean = detectWatermark([source], 22050, key);

    expect(correct.present).toBe(true);
    expect(correct.correlation).toBeGreaterThan(wrong.correlation + 0.01);
    expect(correct.correlation).toBeGreaterThan(clean.correlation + 0.01);
  });
});

