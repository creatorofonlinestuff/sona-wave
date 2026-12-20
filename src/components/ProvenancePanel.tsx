import { useRef, useState } from 'react';
import { renderArrangementPcm } from '../lib/audio/offline';
import { utf8ToBytes } from '../lib/crypto/bytes';
import {
  ProvenanceManifest,
  createManifest,
  generateProvenanceKeys,
  verifyManifest,
} from '../lib/crypto/provenance';
import { openVault, sealVault } from '../lib/crypto/vault';
import {
  detectWatermark,
  embedWatermark,
  watermarkKeyFromPhrase,
} from '../lib/crypto/watermark';
import { downloadBlob, slugify } from '../lib/download';
import { Arrangement } from '../lib/producer';
import { SharedSession } from '../lib/share';
import { encodeWav } from '../lib/wav';
import { Icon } from './Icon';

export function ProvenancePanel({
  className,
  arrangement,
  session,
  onRestoreSession,
}: {
  className?: string;
  arrangement: Arrangement;
  session: SharedSession;
  onRestoreSession: (session: SharedSession) => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [manifest, setManifest] = useState<ProvenanceManifest | null>(null);
  const [verification, setVerification] = useState<{ ed25519: boolean; mlDsa65: boolean } | null>(
    null,
  );
  const [watermark, setWatermark] = useState<{
    tag: string;
    confidence: number;
    present: boolean;
  } | null>(null);
  const vaultInputRef = useRef<HTMLInputElement | null>(null);

  const sealProject = async () => {
    if (passphrase.length < 6) {
      setStatus('Use a passphrase of at least 6 characters.');
      return;
    }
    try {
      const envelope = await sealVault(utf8ToBytes(JSON.stringify(session)), passphrase);
      downloadBlob(
        new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' }),
        `sonawave-${slugify(session.vibe)}.sonavault.json`,
      );
      setStatus('Session vault sealed with Argon2id and a cascaded AEAD envelope.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not seal the vault.');
    }
  };

  const openProject = async (file: File) => {
    try {
      const envelope = JSON.parse(await file.text());
      const bytes = await openVault(envelope, passphrase);
      const restored = JSON.parse(new TextDecoder().decode(bytes)) as SharedSession;
      if (restored.v !== 1 || !Array.isArray(restored.progression)) {
        throw new Error('That vault does not contain a SonaWave session.');
      }
      onRestoreSession(restored);
      setStatus(`Vault opened · ${restored.progression.length} chords restored.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not open that vault.');
    }
  };

  const watermarkAndSign = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const pcm = await renderArrangementPcm(arrangement, 'master', 4);
      const key = watermarkKeyFromPhrase(passphrase || 'sonawave-open-session');
      const embedded = embedWatermark([pcm.left, pcm.right], pcm.sampleRate, key);
      const detection = detectWatermark(embedded.channels, pcm.sampleRate, key);
      setWatermark({
        tag: embedded.tag,
        confidence: detection.confidence,
        present: detection.present,
      });

      const wavBytes = new Uint8Array(encodeWav(embedded.channels, pcm.sampleRate));
      const keys = generateProvenanceKeys();
      const signed = createManifest(
        {
          name: `${slugify(arrangement.title)}-watermarked.wav`,
          bytes: wavBytes,
          sampleRate: pcm.sampleRate,
        },
        {
          algorithm: 'ChaCha20 + HMAC-SHA3-256 spread spectrum',
          tag: embedded.tag,
          confidence: detection.confidence,
        },
        keys,
        ['AI-assisted composition', 'SonaWave mastering chain', 'Spread-spectrum audio watermark'],
      );
      setManifest(signed);
      setVerification(verifyManifest(signed));

      downloadBlob(
        new Blob([wavBytes], { type: 'audio/wav' }),
        `${slugify(arrangement.title)}-provenance.wav`,
      );
      downloadBlob(
        new Blob([JSON.stringify(signed, null, 2)], { type: 'application/json' }),
        `${slugify(arrangement.title)}-provenance.json`,
      );
      setStatus('Watermarked WAV and dual-signed provenance manifest exported.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Provenance export failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="provenance-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Cryptographic integrity</span>
          <h2 className="card-title" id="provenance-title">
            Provenance &amp; Project Vault
          </h2>
          <p className="card-sub">
            Spread-spectrum watermarking, post-quantum manifests and passphrase-sealed vaults.
          </p>
        </div>
        <span className="tag tag--accent">local-first</span>
      </div>

      <label className="field">
        <span className="field-label">
          <span>Passphrase</span>
          <span className="val">Argon2id vault · HMAC watermark key</span>
        </span>
        <input
          className="text-input"
          type="password"
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
          placeholder="Long, unique passphrase…"
          autoComplete="new-password"
          aria-label="Vault and watermark passphrase"
        />
      </label>

      <div className="btn-row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void watermarkAndSign()}
          disabled={busy}
        >
          <Icon name="fileAudio" size={13} />
          {busy ? 'Watermarking…' : 'Watermark + sign bounce'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => void sealProject()}>
          <Icon name="download" size={13} />
          Seal session vault
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => vaultInputRef.current?.click()}
        >
          <Icon name="layers" size={13} />
          Open vault
        </button>
        <input
          ref={vaultInputRef}
          type="file"
          accept=".json,.sonavault"
          hidden
          aria-label="Choose a SonaWave vault file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void openProject(file);
            event.target.value = '';
          }}
        />
      </div>

      {status ? (
        <p className="hint" role="status" style={{ marginTop: 8 }}>
          {status}
        </p>
      ) : null}

      {watermark ? (
        <div className="tag-row" style={{ marginTop: 8 }}>
          <span className="tag tag--accent">tag {watermark.tag}</span>
          <span className="tag">detected {watermark.present ? 'yes' : 'no'}</span>
          <span className="tag">confidence {(watermark.confidence * 100).toFixed(0)}%</span>
        </div>
      ) : null}

      {manifest && verification ? (
        <div className="tag-row" style={{ marginTop: 6 }}>
          <span className={`tag${verification.ed25519 ? ' tag--accent' : ' tag--bad'}`}>
            Ed25519 {verification.ed25519 ? 'verified' : 'failed'}
          </span>
          <span className={`tag${verification.mlDsa65 ? ' tag--accent' : ' tag--bad'}`}>
            ML-DSA-65 {verification.mlDsa65 ? 'verified' : 'failed'}
          </span>
          <span className="tag">SHA-256 {manifest.asset.sha256.slice(0, 12)}…</span>
        </div>
      ) : null}

      <details className="math-details">
        <summary>How this is calculated</summary>
        <p className="math-formula">
          PN = ChaCha20(HMAC-SHA3-256(key)) · masked STFT bins · Argon2id → AES-256-GCM +
          ChaCha20-Poly1305
        </p>
        <p className="hint">
          The watermark is a keyed spread-spectrum mark placed in psychoacoustically masked FFT
          sub-bands. The manifest binds the SHA-256 of the watermarked file to Ed25519 and ML-DSA-65
          signatures. Vetted browser libraries do not yet ship AEGIS-256 or Serpent, so the vault
          cascades AES-256-GCM with ChaCha20-Poly1305 under Argon2id.
        </p>
      </details>
    </section>
  );
}
