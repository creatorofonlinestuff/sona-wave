import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from './bytes';

export interface AssetDigest {
  name: string;
  sha256: string;
  bytes: number;
  sampleRate?: number;
}

export interface WatermarkInfo {
  algorithm: string;
  tag: string;
  confidence?: number;
}

export interface SignatureSet {
  ed25519?: string;
  mlDsa65?: string;
}

export interface PublicKeySet {
  ed25519?: string;
  mlDsa65?: string;
}

export interface ProvenanceManifest {
  format: 'sonawave-c2pa-style/1';
  createdAt: string;
  asset: AssetDigest;
  watermark: WatermarkInfo;
  tool: { name: 'SonaWave'; version: string };
  claims: string[];
  publicKeys: PublicKeySet;
  signatures: SignatureSet;
}

export interface ProvenanceKeys {
  ed25519Secret: Uint8Array;
  ed25519Public: Uint8Array;
  mlDsaSecret: Uint8Array;
  mlDsaPublic: Uint8Array;
}

export function generateProvenanceKeys(seed?: Uint8Array): ProvenanceKeys {
  const entropy = seed ?? randomBytes(32);
  const ed25519Secret = ed25519.utils.randomSecretKey(entropy);
  const ed25519Public = ed25519.getPublicKey(ed25519Secret);
  const mlSeed = sha256(concatBytes(entropy, utf8ToBytes('sonawave-ml-dsa-65-v1')));
  const mlKeys = ml_dsa65.keygen(mlSeed);
  return {
    ed25519Secret,
    ed25519Public,
    mlDsaSecret: mlKeys.secretKey,
    mlDsaPublic: mlKeys.publicKey,
  };
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`;
}

export function manifestMessage(manifest: ProvenanceManifest): Uint8Array {
  const { signatures: _signatures, ...unsigned } = manifest;
  return utf8ToBytes(stableStringify(unsigned));
}

export function signManifest(manifest: ProvenanceManifest, keys: ProvenanceKeys): ProvenanceManifest {
  const withKeys: ProvenanceManifest = {
    ...manifest,
    publicKeys: {
      ed25519: bytesToHex(keys.ed25519Public),
      mlDsa65: bytesToHex(keys.mlDsaPublic),
    },
  };
  const message = manifestMessage(withKeys);
  return {
    ...withKeys,
    signatures: {
      ed25519: bytesToHex(ed25519.sign(message, keys.ed25519Secret)),
      mlDsa65: bytesToHex(ml_dsa65.sign(message, keys.mlDsaSecret)),
    },
  };
}

export function createManifest(
  asset: { name: string; bytes: Uint8Array; sampleRate?: number },
  watermark: WatermarkInfo,
  keys: ProvenanceKeys,
  claims: string[],
): ProvenanceManifest {
  const manifest: ProvenanceManifest = {
    format: 'sonawave-c2pa-style/1',
    createdAt: new Date().toISOString(),
    asset: {
      name: asset.name,
      sha256: bytesToHex(sha256(asset.bytes)),
      bytes: asset.bytes.length,
      sampleRate: asset.sampleRate,
    },
    watermark,
    tool: { name: 'SonaWave', version: '0.1' },
    claims,
    publicKeys: {},
    signatures: {},
  };
  return signManifest(manifest, keys);
}

export function verifyManifest(manifest: ProvenanceManifest): {
  ed25519: boolean;
  mlDsa65: boolean;
} {
  const message = manifestMessage(manifest);
  let ed = false;
  let ml = false;
  try {
    ed =
      Boolean(manifest.signatures.ed25519 && manifest.publicKeys.ed25519) &&
      ed25519.verify(
        hexToBytes(manifest.signatures.ed25519 ?? ''),
        message,
        hexToBytes(manifest.publicKeys.ed25519 ?? ''),
      );
  } catch {
    ed = false;
  }
  try {
    ml =
      Boolean(manifest.signatures.mlDsa65 && manifest.publicKeys.mlDsa65) &&
      ml_dsa65.verify(
        hexToBytes(manifest.signatures.mlDsa65 ?? ''),
        message,
        hexToBytes(manifest.publicKeys.mlDsa65 ?? ''),
      );
  } catch {
    ml = false;
  }
  return { ed25519: ed, mlDsa65: ml };
}
