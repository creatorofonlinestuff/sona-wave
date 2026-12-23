import { useState } from 'react';
import { BookOpen, Play, Upload } from 'lucide-react';
import {
  CorpusMatch,
  CorpusRecord,
  FEATURE_KEYS,
} from '../../lib/corpus/openMusicCorpus';
import { Badge, Button } from '../kit';

const FEATURE_LABELS: Record<string, string> = {
  harmonicTension: 'Harmony',
  melodicContour: 'Melody',
  rhythmicDensity: 'Groove',
  registerBalance: 'Balance',
  energyArc: 'Arc',
  hookRepetition: 'Hook',
};

function featureBars(record: CorpusRecord) {
  return FEATURE_KEYS.filter((key) => key !== 'bpm').map((key) => {
    const value = record.features[key];
    return (
      <span className="reference-bar" key={key} title={`${FEATURE_LABELS[key]} ${Math.round(value * 100)}%`}>
        <span className="reference-bar-name">{FEATURE_LABELS[key]}</span>
        <span className="reference-bar-track">
          <span className="reference-bar-fill" style={{ width: `${Math.round(value * 100)}%` }} />
        </span>
      </span>
    );
  });
}

/**
 * Collapsible reference drawer: inspect open records, audition them through
 * the built-in voices, and paste or upload any open music JSON to compare.
 */
export function ReferenceLibrary({
  records,
  matches,
  insights,
  onAudition,
  onImport,
  importIssues,
  playingId,
}: {
  records: CorpusRecord[];
  matches: CorpusMatch[];
  insights: string[];
  onAudition: (record: CorpusRecord) => void;
  onImport: (text: string) => void;
  importIssues: string[];
  playingId?: string | null;
}) {
  const [text, setText] = useState('');
  const bestId = matches[0]?.record.id;

  return (
    <details className="reference-library" id="reference-library">
      <summary>
        <BookOpen size={13} />
        <span>Reference Library</span>
        <span className="hint">
          {records.length} open recordings · compare your take
        </span>
      </summary>
      <div className="reference-library-body">
        {insights.length > 0 ? (
          <ul className="reference-insights" aria-live="polite">
            {insights.map((insight) => (
              <li key={insight}>{insight}</li>
            ))}
          </ul>
        ) : (
          <p className="hint">
            Write a take first, then the closest open references will line up here.
          </p>
        )}

        <div className="reference-list">
          {records.map((record) => (
            <article className="reference-item" key={record.id}>
              <header className="reference-item-head">
                <strong>{record.title}</strong>
                <span className="reference-badges">
                  {record.id === bestId ? <Badge variant="accent">Closest match</Badge> : null}
                  <Badge variant="outline">{record.tradition}</Badge>
                </span>
              </header>
              <p className="hint">
                {record.artist ?? 'Open reference'} · {record.tala ?? 'free rhythm'} ·{' '}
                {record.features.bpm} BPM · {record.source === 'compmusic'
                  ? 'raga archive'
                  : record.source === 'hooktheory'
                    ? 'progression archive'
                    : record.source === 'acousticbrainz'
                      ? 'recording archive'
                      : 'your import'}
              </p>
              <div className="reference-bars">{featureBars(record)}</div>
              <div className="reference-actions">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => onAudition(record)}
                  aria-label={
                    playingId === record.id ? `Stop ${record.title}` : `Play ${record.title}`
                  }
                >
                  <Play size={11} /> {playingId === record.id ? 'Stop' : 'Play'}
                </Button>
                {record.tags.slice(0, 3).map((tag) => (
                  <span className="tag" key={tag}>
                    {tag}
                  </span>
                ))}
              </div>
            </article>
          ))}
        </div>

        <div className="reference-import">
          <label className="field-label" htmlFor="reference-json-input">
            Paste an open music record
          </label>
          <textarea
            id="reference-json-input"
            className="text-input reference-json"
            rows={3}
            value={text}
            spellCheck={false}
            placeholder='{"title": "Monsoon sketch", "features": {"harmonicTension": 0.4}}'
            onChange={(event) => setText(event.target.value)}
          />
          <div className="btn-row">
            <Button
              size="sm"
              variant="soft"
              onClick={() => onImport(text)}
              disabled={text.trim().length === 0}
            >
              <Upload size={12} /> Compare this record
            </Button>
            <label className="btn btn-ghost btn-sm reference-file">
              <Upload size={12} /> Choose a file
              <input
                type="file"
                accept="application/json,.json"
                aria-label="Upload an open music file"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (!file) return;
                  void file.text().then((content) => {
                    setText(content);
                    onImport(content);
                  });
                }}
              />
            </label>
          </div>
          {importIssues.length > 0 ? (
            <ul className="reference-issues" role="alert">
              {importIssues.slice(0, 3).map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    </details>
  );
}
