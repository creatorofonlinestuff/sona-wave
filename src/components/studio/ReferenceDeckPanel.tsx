import { useRef } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '../kit';
import { REFERENCE_EXTENSIONS, type BalanceArc } from '../../lib/audio/referenceDeck';

export interface ReferenceDeckPanelProps {
  referenceName: string | null;
  durationSec: number;
  arc: BalanceArc | null;
  error: string | null;
  activeSource: 'arrangement' | 'reference';
  onFile: (file: File) => void;
  onUseArrangement: () => void;
  onRemove: () => void;
}

function BalanceArcView({ arc }: { arc: BalanceArc }) {
  return (
    <svg
      viewBox="0 0 240 74"
      role="img"
      aria-labelledby="balance-arc-title"
      className="balance-arc"
    >
      <title id="balance-arc-title">
        Balance and masking arc comparing your track with the studio sound
      </title>
      <line x1="8" y1="52" x2="232" y2="52" stroke="var(--border-strong)" strokeDasharray="2 4" />
      {arc.target.map((value, index) => (
        <rect
          key={`target-${index}`}
          x={9 + index * 9.4}
          y={52 - value * 38}
          width="6"
          height={Math.max(2, value * 38)}
          rx="2"
          fill="var(--text-tertiary)"
          opacity="0.28"
        />
      ))}
      {arc.reference.map((value, index) => (
        <rect
          key={`ref-${index}`}
          x={9 + index * 9.4}
          y={52 - value * 38}
          width="6"
          height={Math.max(2, value * 38)}
          rx="2"
          fill="var(--accent-cool)"
          opacity="0.7"
        />
      ))}
      {arc.overlap.map((value, index) => (
        <rect
          key={`overlap-${index}`}
          x={9 + index * 9.4}
          y={52 - value * 38}
          width="6"
          height={Math.max(1, value * 38)}
          rx="2"
          fill="var(--accent-warm)"
        />
      ))}
    </svg>
  );
}

export function ReferenceDeckPanel({
  referenceName,
  durationSec,
  arc,
  error,
  activeSource,
  onFile,
  onUseArrangement,
  onRemove,
}: ReferenceDeckPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const accept = REFERENCE_EXTENSIONS.map((extension) => `.${extension}`).join(',');

  return (
    <section className="card acoustic-panel" aria-labelledby="reference-deck-heading">
      <div className="card-head">
        <div>
          <span className="eyebrow">Reference listen</span>
          <h3 className="card-title" id="reference-deck-heading">
            Test your own song or mix
          </h3>
        </div>
        {referenceName ? <Badge variant="accent">Reference loaded</Badge> : null}
      </div>

      <label
        className="reference-drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const file = event.dataTransfer.files?.[0];
          if (file) onFile(file);
        }}
      >
        <input
          ref={inputRef}
          type="file"
          className="reference-input"
          accept={accept}
          aria-label="Choose a song file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            event.target.value = '';
          }}
        />
        <span className="reference-drop-title">
          <Upload size={14} /> Drop a song or mix to test how it translates
        </span>
        <span className="hint">WAV, MP3, FLAC, OGG or M4A · up to 50 MB · stays on this device</span>
      </label>

      {error ? (
        <p className="hint reference-error" role="alert">
          {error}
        </p>
      ) : null}

      {referenceName ? (
        <>
          <div className="badge-row">
            <Badge variant="accent">{referenceName}</Badge>
            <Badge variant="outline">{Math.round(durationSec)} seconds</Badge>
          </div>
          {arc ? <BalanceArcView arc={arc} /> : null}
          {arc ? <p className="hint">{arc.summary}</p> : null}
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={onUseArrangement}
              aria-pressed={activeSource === 'arrangement'}
            >
              Back to studio arrangement
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onRemove}>
              Remove reference
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}
