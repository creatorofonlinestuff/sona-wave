import { useState } from 'react';
import { SongSection, formatDuration, songDurationSeconds } from '../lib/song';
import { Icon } from './Icon';

export function TimelinePanel({
  className,
  sections,
  onSectionsChange,
  onCapture,
  onExport,
  exporting,
  onShare,
}: {
  className?: string;
  sections: SongSection[];
  onSectionsChange: (sections: SongSection[]) => void;
  onCapture: () => void;
  onExport: (format: 'wav' | 'mp3' | 'midi') => void;
  exporting: 'wav' | 'mp3' | 'midi' | null;
  onShare: () => Promise<string>;
}) {
  const [shareUrl, setShareUrl] = useState('');

  const update = (id: string, patch: Partial<SongSection>) => {
    onSectionsChange(sections.map((section) => (section.id === id ? { ...section, ...patch } : section)));
  };

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= sections.length) return;
    const next = [...sections];
    [next[index], next[target]] = [next[target], next[index]];
    onSectionsChange(next);
  };

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="timeline-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Song form · sections</span>
          <h2 className="card-title" id="timeline-title">
            Arrangement Timeline
          </h2>
          <p className="card-sub">
            Chain patterns into Alap, Gat, Jhala and Outro, then bounce the whole song.
          </p>
        </div>
        <span className="tag tag--accent">{formatDuration(songDurationSeconds(sections))}</span>
      </div>

      <div className="btn-row" style={{ marginBottom: 10 }}>
        <button type="button" className="btn btn-soft btn-sm" onClick={onCapture}>
          <Icon name="layers" size={12} />
          Capture current pattern
        </button>
        {sections.length > 0 ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onSectionsChange([])}>
            <Icon name="x" size={12} />
            Clear timeline
          </button>
        ) : null}
      </div>

      {sections.length === 0 ? (
        <div className="timeline-empty">
          <Icon name="layers" size={18} />
          <div>
            <strong>No sections yet</strong>
            <span>Capture the current pattern to start a song arrangement.</span>
          </div>
        </div>
      ) : (
        <div className="timeline-list">
          {sections.map((section, index) => (
            <div className="section-row" key={section.id}>
              <span className="section-index mono">{String(index + 1).padStart(2, '0')}</span>
              <input
                className="text-input section-name"
                value={section.name}
                onChange={(event) => update(section.id, { name: event.target.value })}
                aria-label={`Section ${index + 1} name`}
              />
              <span className="tag section-title" title={section.arrangement.title}>
                {section.arrangement.title}
              </span>
              <div className="section-repeats">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Fewer repeats for section ${index + 1}`}
                  onClick={() => update(section.id, { repeats: Math.max(1, section.repeats - 1) })}
                >
                  −
                </button>
                <span className="mono">×{section.repeats}</span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`More repeats for section ${index + 1}`}
                  onClick={() => update(section.id, { repeats: Math.min(8, section.repeats + 1) })}
                >
                  +
                </button>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move section ${index + 1} up`}
                onClick={() => move(index, -1)}
              >
                <Icon name="chevronDown" className="rotate-180" size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Move section ${index + 1} down`}
                onClick={() => move(index, 1)}
              >
                <Icon name="chevronDown" size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove section ${index + 1}`}
                onClick={() => onSectionsChange(sections.filter((item) => item.id !== section.id))}
              >
                <Icon name="x" size={13} />
              </button>
            </div>
          ))}
        </div>
      )}

      <hr className="divider" />

      <div className="btn-row">
        {(
          [
            ['wav', 'Song WAV', 'fileAudio'],
            ['mp3', 'Song MP3', 'download'],
            ['midi', 'Song MIDI', 'fileMidi'],
          ] as const
        ).map(([format, label, icon]) => (
          <button
            key={format}
            type="button"
            className={`btn ${format === 'wav' ? 'btn-primary' : 'btn-ghost'} btn-sm`}
            onClick={() => onExport(format)}
            disabled={exporting !== null}
          >
            <Icon name={icon} size={12} />
            {exporting === format ? 'Rendering…' : label}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={async () => setShareUrl(await onShare())}
        >
          <Icon name="arrowUpRight" size={12} />
          Share session
        </button>
      </div>

      {shareUrl ? (
        <div className="share-row">
          <input
            className="text-input share-input"
            readOnly
            value={shareUrl}
            aria-label="Shareable session URL"
            onFocus={(event) => event.currentTarget.select()}
          />
          <span className="tag">URL snapshot</span>
        </div>
      ) : null}
    </section>
  );
}
