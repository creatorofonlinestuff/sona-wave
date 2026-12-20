# SonaWave Cryptographic Provenance Specification

This document describes the audio watermark, provenance manifest and project vault shipped in `src/lib/crypto/`. It is deliberately explicit about what is implemented, what is approximated, and where browser support forced a substitution.

## Design principles

- **Local-first.** Keys and passphrases never leave the browser. There is no server, account or key escrow.
- **Vetted primitives only.** All cryptography comes from `@noble/hashes`, `@noble/ciphers`, `@noble/curves` and `@noble/post-quantum`. No cipher is hand-rolled.
- **Graceful, honest failure.** Verification returns `false` rather than throwing; vault decryption reports "wrong passphrase or tampered data" without leaking which check failed.
- **Deterministic given inputs.** Seeded key generation and fixed DSP framing make tests reproducible.

## 1. Spread-spectrum audio watermark

**Code:** `src/lib/crypto/watermark.ts`

### Key and pseudo-noise

```
keySeed = HMAC-SHA3-256(key, "sonawave-watermark-pn-v1")
nonce   = HMAC-SHA3-256(key, "sonawave-watermark-nonce-v1")[0..12]
PN      = ChaCha20(keySeed, nonce, zeroes)
tag     = hex(HMAC-SHA3-256(key, "sonawave-watermark-tag-v1"))[0..16]
```

Every chip uses two PN bytes: one selects an FFT bin in `[64, 192)` and one selects the sign. Bins are held for four consecutive STFT frames so overlapping Hann windows reinforce rather than cancel the mark.

### Embedding

- STFT: 2048-sample Hann window, 512-sample hop, weighted overlap-add normalized by `sum(w²)`.
- Mask estimate: for each bin, the mean magnitude of its ±8-bin neighbourhood **excluding the bin itself**.
- Gain: `delta = 0.08 * neighbourMean * sign * 3`, clamped to a scale factor in `[0.5, 2]`.
- Both the positive-frequency bin and its conjugate are scaled by the same real factor, preserving a real output signal.
- Weak bins (`magnitude < 0.15 * mask`) are skipped.

The result is a low-level, keyed mark concentrated under the local spectral envelope. It is applied to exported WAV/stem PCM.

### Detection

The detector repeats the framing and PN mapping on the mono mix. For each chip it accumulates:

```
signal   = Σ sign * (magnitude[bin] - neighbourMean[bin])
baseline = Σ neighbourMean[bin]
r        = signal / baseline
```

Eight independent PN shifts produce null correlations. Their mean and standard deviation give a z-score:

```
z = (r - mean(null)) / (std(null) + 1e-9)
present = z > 3 and r > 0.004
```

The mark is zero-bit: possession of the key identifies the embedder. The 16-hex tag is the public identifier placed in the manifest.

### Robustness

Verified on PCM in the unit suite. Lossy transcoding, aggressive limiting or heavy time-stretching may attenuate the mark; it is intended for WAV masters and stems, not as a forensic replacement for a full C2PA pipeline.

## 2. C2PA-style provenance manifest

**Code:** `src/lib/crypto/provenance.ts`

```json
{
  "format": "sonawave-c2pa-style/1",
  "createdAt": "...",
  "asset": { "name": "...", "sha256": "...", "bytes": 0, "sampleRate": 44100 },
  "watermark": { "algorithm": "...", "tag": "...", "confidence": 0.0 },
  "tool": { "name": "SonaWave", "version": "0.1" },
  "claims": ["..."],
  "publicKeys": { "ed25519": "...", "mlDsa65": "..." },
  "signatures": { "ed25519": "...", "mlDsa65": "..." }
}
```

- **Canonicalization:** recursive key-sorted JSON (`stableStringify`).
- **Signed message:** the manifest without `signatures`, including `publicKeys`.
- **Signatures:** Ed25519 (`@noble/curves`) and ML-DSA-65 (`@noble/post-quantum`, FIPS 204).
- **Verification:** both signatures are checked independently against the embedded public keys. A modified claim invalidates both.

This is *C2PA-style*, not a conformant C2PA implementation: it does not use X.509 certificate chains, a trust list or a signed claim generator. The manifest is a portable, self-describing provenance record.

## 3. Project vault

**Code:** `src/lib/crypto/vault.ts`

```
master = Argon2id(passphrase, salt, t=3, m=64 MiB, p=1, dkLen=64)
keyA   = master[0..32]
keyB   = master[32..64]

inner = ChaCha20-Poly1305(keyB, nonceB, AAD).encrypt(project)
outer = AES-256-GCM(keyA, nonceA, AAD).encrypt(inner)

AAD = "sonawave-vault/1"
```

The envelope stores the KDF parameters, salt, nonces and base64 ciphertexts. Opening reverses the cascade, checks that the outer plaintext equals the stored inner ciphertext, and authenticates both AEAD layers. Wrong passphrases and any ciphertext tampering fail closed.

### Substitution note

The requested **AEGIS-256-GCM + Serpent-256** cascade is not implemented because no vetted browser JavaScript implementation of AEGIS or Serpent is published: `@noble/ciphers` 2.5.0 ships AES-GCM and ChaCha20-Poly1305, and the npm registry has no reputable package for either requested cipher. The cascade keeps the same security goals: two independent 256-bit keys, two AEAD layers, Argon2id key derivation, and authenticated metadata. The envelope names the actual algorithms so nothing is misrepresented, and the substitution is revisited if a vetted implementation lands.

## 4. Threat model and limits

- Protects against casual inspection, accidental leakage and offline tampering of the vault or manifest.
- Does not protect against a compromised browser, a keylogger, or a weak passphrase; Argon2id slows guessing but cannot rescue a short passphrase.
- The watermark is detectable only with the key; it is not designed to survive deliberate removal attempts or heavy re-encoding.
- Manifest keys are generated per export and embedded in the manifest. There is no external identity claim or certificate authority.
- ML-DSA-65 signatures are large (~3.3 kB), so manifests are larger than typical JSON metadata.

## 5. Verification in the test suite

- Watermark: correct key detects the mark; wrong key and clean audio do not.
- Manifest: Ed25519 and ML-DSA-65 both verify; a tampered claim fails both.
- Vault: round-trip, wrong passphrase rejection, tampered ciphertext rejection.
- Canonical JSON: key ordering is stable.
