import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, utf8ToBytes } from '../lib/crypto/bytes';
import {
  createManifest,
  generateProvenanceKeys,
  stableStringify,
  verifyManifest,
} from '../lib/crypto/provenance';
import { openVault, sealVault } from '../lib/crypto/vault';

describe('provenance manifest', () => {
  const keys = generateProvenanceKeys(new Uint8Array(32).fill(9));
  const manifest = createManifest(
    { name: 'sonawave.wav', bytes: new Uint8Array([1, 2, 3, 4, 5]), sampleRate: 44100 },
    { algorithm: 'chacha20-hmac-sha3-spread-spectrum', tag: 'deadbeefcafebabe', confidence: 0.9 },
    keys,
    ['Composed in SonaWave'],
  );

  it('signs with Ed25519 and ML-DSA-65', () => {
    expect(manifest.signatures.ed25519).toBeTruthy();
    expect(manifest.signatures.mlDsa65).toBeTruthy();
    expect(manifest.asset.sha256).toHaveLength(64);
    expect(verifyManifest(manifest)).toEqual({ ed25519: true, mlDsa65: true });
  });

  it('rejects tampering', () => {
    const tampered = { ...manifest, claims: [...manifest.claims, 'tampered'] };
    expect(verifyManifest(tampered)).toEqual({ ed25519: false, mlDsa65: false });
  });

  it('canonicalizes keys for stable signing', () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: [3, 4] } })).toBe(
      '{"a":{"c":[3,4],"d":2},"b":1}',
    );
  });
});

describe('cascaded project vault', () => {
  it('seals and opens with Argon2id plus two AEAD layers', async () => {
    const secret = utf8ToBytes('project snapshot with 22-shruti tuning');
    const vault = await sealVault(secret, 'correct horse battery staple', { t: 1, m: 64, p: 1 });
    expect(vault.format).toBe('sonawave-vault/1');
    expect(vault.cascade.map((layer) => layer.cipher)).toEqual([
      'chacha20-poly1305',
      'aes-256-gcm',
    ]);
    expect(Array.from(await openVault(vault, 'correct horse battery staple'))).toEqual(
      Array.from(secret),
    );
  });

  it('fails on a wrong passphrase', async () => {
    const vault = await sealVault(utf8ToBytes('hidden'), 'right', { t: 1, m: 64, p: 1 });
    await expect(openVault(vault, 'wrong')).rejects.toThrow(/could not be opened/i);
  });

  it('fails on tampered ciphertext', async () => {
    const vault = await sealVault(utf8ToBytes('hidden'), 'right', { t: 1, m: 64, p: 1 });
    const tampered = {
      ...vault,
      cascade: vault.cascade.map((layer, index) => {
        if (index !== 0) return layer;
        const bytes = base64ToBytes(layer.ciphertext);
        bytes[0] ^= 0xff;
        return { ...layer, ciphertext: bytesToBase64(bytes) };
      }),
    };
    await expect(openVault(tampered, 'right')).rejects.toThrow(/could not be opened/i);
  });
});
