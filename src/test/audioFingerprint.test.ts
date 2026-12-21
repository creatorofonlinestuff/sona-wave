import { describe, expect, it } from 'vitest';
import {
  buildFingerprintIndex,
  decodeFingerprint,
  encodeFingerprint,
  fingerprint,
  identifyClip,
  matchFingerprint,
} from '../lib/dsp/audioFingerprint';

const RATE = 22050;

function song(seconds: number, seed: number): Float32Array {
  const length = Math.floor(seconds * RATE);
  const out = new Float32Array(length);
  const scale = [0, 2, 4, 7, 9, 12, 7, 4];
  for (let i = 0; i < length; i++) {
    const t = i / RATE;
    const noteIndex = Math.floor(t / 0.3);
    const frequency = 220 * Math.pow(2, (scale[(noteIndex + seed) % scale.length] + seed) / 12);
    const local = (t % 0.3) / 0.3;
    const envelope = Math.exp(-local * 3.2);
    out[i] =
      Math.sin(2 * Math.PI * frequency * t) * envelope * 0.5 +
      Math.sin(2 * Math.PI * frequency * 2 * t) * envelope * 0.18 +
      Math.sin(2 * Math.PI * frequency * 3 * t) * envelope * 0.08;
    if (Math.floor(t / 0.15) % 2 === 0 && local < 0.12) {
      out[i] += (Math.sin(i * 12.9898 + seed) * 43758.5453 % 1) * 0.12 * Math.exp(-local * 24);
    }
  }
  return out;
}

function embed(host: Float32Array, clip: Float32Array, atSample: number): Float32Array {
  const out = host.slice();
  for (let i = 0; i < clip.length && atSample + i < out.length; i++) {
    out[atSample + i] = Math.max(-1, Math.min(1, out[atSample + i] * 0.7 + clip[i] * 0.6));
  }
  return out;
}

describe('constellation fingerprinting', () => {
  const reference = song(8, 3);
  const decoy = song(8, 11);
  const referencePrint = fingerprint(reference, RATE);
  const decoyPrint = fingerprint(decoy, RATE);
  const index = buildFingerprintIndex([
    { trackId: 'reference', fingerprint: referencePrint },
    { trackId: 'decoy', fingerprint: decoyPrint },
  ]);

  it('produces hashes and a packed query under 800 bytes', () => {
    expect(referencePrint.hashes.length).toBeGreaterThan(50);
    const clip = reference.subarray(RATE * 2, RATE * 5);
    const query = fingerprint(clip, RATE, { maxHashes: 180 });
    const encoded = encodeFingerprint(query);
    expect(encoded.length).toBeLessThan(800);
    const decoded = decodeFingerprint(encoded);
    expect(Array.from(decoded.hashes)).toEqual(Array.from(query.hashes));
    expect(decoded.sampleRate).toBe(RATE);
    expect(decoded.hop).toBe(256);
  });

  it('identifies a 3 second clip and recovers its offset', () => {
    const clip = reference.subarray(RATE * 2, RATE * 5);
    const query = fingerprint(clip, RATE, { maxHashes: 180 });
    const match = identifyClip(query, index);
    expect(match).not.toBeNull();
    expect(match!.trackId).toBe('reference');
    expect(match!.lineage).toBe('identical');
    expect(match!.confidence).toBeGreaterThan(0.3);
    // Two seconds in, within half a second of the true offset.
    expect(Math.abs(match!.offsetSeconds - 2)).toBeLessThan(0.5);
  });

  it('detects sample lineage when a clip is reused inside another track', () => {
    const clip = reference.subarray(RATE * 2, RATE * 5);
    const host = embed(song(9, 21), clip, RATE * 4);
    const hostPrint = fingerprint(host, RATE);
    const hostIndex = buildFingerprintIndex([{ trackId: 'host', fingerprint: hostPrint }]);
    const query = fingerprint(clip, RATE, { maxHashes: 180 });
    const matches = matchFingerprint(query, hostIndex);
    expect(matches.length).toBeGreaterThan(0);
    expect(matches[0].trackId).toBe('host');
    expect(Math.abs(matches[0].offsetSeconds - 4)).toBeLessThan(0.6);
    expect(['sample', 'remix', 'identical']).toContain(matches[0].lineage);
  });

  it('does not confuse an unrelated clip with the reference', () => {
    const clip = decoy.subarray(RATE * 2, RATE * 5);
    const query = fingerprint(clip, RATE, { maxHashes: 180 });
    const match = identifyClip(query, index);
    expect(match?.trackId).not.toBe('reference');
  });

  it('handles empty audio and malformed wire payloads', () => {
    const empty = fingerprint(new Float32Array(0), RATE);
    expect(empty.hashes.length).toBe(0);
    expect(empty.frames).toBe(0);
    const decoded = decodeFingerprint(new Uint8Array([1, 2, 3]));
    expect(decoded.hashes.length).toBe(0);
  });
});
