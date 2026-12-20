import { gcm } from '@noble/ciphers/aes.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { argon2idAsync } from '@noble/hashes/argon2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  equalBytes,
  hexToBytes,
  utf8ToBytes,
} from './bytes';

export interface VaultKdf {
  name: 'argon2id';
  salt: string;
  t: number;
  m: number;
  p: number;
  dkLen: number;
}

export interface VaultLayer {
  cipher: 'aes-256-gcm' | 'chacha20-poly1305';
  nonce: string;
  ciphertext: string;
}

export interface VaultEnvelope {
  format: 'sonawave-vault/1';
  createdAt: string;
  kdf: VaultKdf;
  aad: string;
  cascade: VaultLayer[];
}

export interface VaultOptions {
  t?: number;
  m?: number;
  p?: number;
}

const DEFAULT_COST = { t: 3, m: 65536, p: 1, dkLen: 64 };
const DOMAIN = 'sonawave-vault/1';

async function deriveKeys(
  passphrase: string,
  kdf: VaultKdf,
): Promise<{ keyA: Uint8Array; keyB: Uint8Array }> {
  const master = await argon2idAsync(utf8ToBytes(passphrase), hexToBytes(kdf.salt), {
    t: kdf.t,
    m: kdf.m,
    p: kdf.p,
    dkLen: kdf.dkLen,
  });
  return { keyA: master.slice(0, 32), keyB: master.slice(32, 64) };
}

export async function sealVault(
  plaintext: Uint8Array,
  passphrase: string,
  options: VaultOptions = {},
): Promise<VaultEnvelope> {
  const salt = randomBytes(16);
  const kdf: VaultKdf = {
    name: 'argon2id',
    salt: bytesToHex(salt),
    t: options.t ?? DEFAULT_COST.t,
    m: options.m ?? DEFAULT_COST.m,
    p: options.p ?? DEFAULT_COST.p,
    dkLen: DEFAULT_COST.dkLen,
  };
  const { keyA, keyB } = await deriveKeys(passphrase, kdf);
  const aad = utf8ToBytes(DOMAIN);

  const nonceB = randomBytes(12);
  const inner = chacha20poly1305(keyB, nonceB, aad).encrypt(plaintext);
  const nonceA = randomBytes(12);
  const outer = gcm(keyA, nonceA, aad).encrypt(inner);

  return {
    format: 'sonawave-vault/1',
    createdAt: new Date().toISOString(),
    kdf,
    aad: bytesToBase64(aad),
    cascade: [
      { cipher: 'chacha20-poly1305', nonce: bytesToBase64(nonceB), ciphertext: bytesToBase64(inner) },
      { cipher: 'aes-256-gcm', nonce: bytesToBase64(nonceA), ciphertext: bytesToBase64(outer) },
    ],
  };
}

export async function openVault(envelope: VaultEnvelope, passphrase: string): Promise<Uint8Array> {
  if (envelope.format !== 'sonawave-vault/1') throw new Error('Unsupported vault format');
  const { keyA, keyB } = await deriveKeys(passphrase, envelope.kdf);
  const aad = base64ToBytes(envelope.aad);

  try {
    const outer = envelope.cascade.find((layer) => layer.cipher === 'aes-256-gcm');
    const inner = envelope.cascade.find((layer) => layer.cipher === 'chacha20-poly1305');
    if (!outer || !inner) throw new Error('Missing cascade layer');
    const innerBytes = gcm(keyA, base64ToBytes(outer.nonce), aad).decrypt(
      base64ToBytes(outer.ciphertext),
    );
    if (!equalBytes(innerBytes, base64ToBytes(inner.ciphertext))) {
      throw new Error('Inner layer mismatch');
    }
    return chacha20poly1305(keyB, base64ToBytes(inner.nonce), aad).decrypt(innerBytes);
  } catch {
    throw new Error('Vault could not be opened: wrong passphrase or tampered data.');
  }
}
