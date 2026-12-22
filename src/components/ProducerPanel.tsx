import { Arrangement, CriticSuggestion, DrumPattern } from '../lib/producer';
import { Icon } from './Icon';

function drumActive(drums: DrumPattern, step: number): boolean {
  return (
    drums.kick[step] > 0 ||
    drums.snare[step] > 0 ||
    drums.hat[step] > 0 ||
    drums.tabla[step] > 0
  );
}

export function ProducerPanel({
  className,
  vibe,
  onVibeChange,
  onGenerate,
  arrangement,
  suggestions,
  onApplySuggestion,
  onExportWav,
  onExportMidi,
  onExportMusicXml,
  exporting,
  onReharmonize,
  onCounterMelody,
  onHumanize,
}: {
  className?: string;
  vibe: string;
  onVibeChange: (value: string) => void;
  onGenerate: () => void;
  arrangement: Arrangement;
  suggestions: CriticSuggestion[];
  onApplySuggestion: (suggestion: CriticSuggestion) => void;
  onExportWav: () => void;
  onExportMidi: () => void;
  onExportMusicXml?: () => void;
  exporting: boolean;
  onReharmonize?: () => void;
  onCounterMelody?: () => void;
  onHumanize?: () => void;
}) {
  const rows: { label: string; active: (step: number) => boolean; warm?: boolean }[] = [
    { label: 'Chords', active: (step) => arrangement.chords.some((note) => note.step === step) },
    { label: 'Bass', active: (step) => arrangement.bass.some((note) => note.step === step), warm: true },
    { label: 'Lead', active: (step) => arrangement.melody.some((note) => note.step === step) },
    { label: 'Drums', active: (step) => drumActive(arrangement.drums, step), warm: true },
  ];

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="producer-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Mood → arrangement</span>
          <h2 className="card-title" id="producer-title">
            AI Song Co-Producer
          </h2>
          <p className="card-sub">Describe a feeling. The theory engine returns a four-part sketch.</p>
        </div>
        <span className="tag tag--accent">local engine</span>
      </div>

      <form
        className="vibe-form"
        onSubmit={(event) => {
          event.preventDefault();
          onGenerate();
        }}
      >
        <input
          className="text-input"
          value={vibe}
          onChange={(event) => onVibeChange(event.target.value)}
          placeholder="e.g. 1995 Biddu synth-pop hook in F# Dorian"
          aria-label="Describe the vibe"
        />
        <button type="submit" className="btn btn-primary" aria-label="Generate arrangement">
          <Icon name="sparkles" size={14} />
          Generate
        </button>
      </form>

      <div className="tag-row" style={{ marginTop: 8 }}>
        <span className="tag tag--accent">{arrangement.title}</span>
        <span className="tag">{arrangement.bpm} BPM</span>
        <span className="tag">{Math.round(arrangement.swing * 100)}% swing</span>
        {arrangement.tags.slice(0, 3).map((tag) => (
          <span className="tag" key={tag}>
            {tag}
          </span>
        ))}
      </div>

      <div className="arrangement-list" aria-label="Generated arrangement">
        {rows.map((row) => {
          const count = Array.from({ length: 16 }, (_, step) => row.active(step)).filter(Boolean).length;
          return (
            <div className="arrangement-row" key={row.label}>
              <span className="track-name">{row.label}</span>
              <div className="mini-blocks" aria-hidden="true">
                {Array.from({ length: 16 }, (_, step) => (
                  <span
                    key={step}
                    className={`mini-block${row.active(step) ? (row.warm ? ' is-on--warm' : ' is-on') : ''}`}
                  />
                ))}
              </div>
              <span className="mono">{count}</span>
            </div>
          );
        })}
      </div>

      <div className="btn-row" style={{ marginTop: 8 }}>
        {onReharmonize ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onReharmonize}>
            <Icon name="refresh" size={12} />
            Reharmonize
          </button>
        ) : null}
        {onCounterMelody ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCounterMelody}>
            <Icon name="layers" size={12} />
            Counter-melody
          </button>
        ) : null}
        {onHumanize ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onHumanize}>
            <Icon name="activity" size={12} />
            Humanize
          </button>
        ) : null}
      </div>

      <hr className="divider divider--dashed" />

      <p className="section-label">
        <Icon name="activity" size={12} />
        Fix my progression
      </p>
      <div className="critic-list">
        {suggestions.map((suggestion, index) => (
          <button
            key={`${suggestion.title}-${index}`}
            type="button"
            className="critic-item"
            onClick={() => onApplySuggestion(suggestion)}
          >
            <span className="critic-icon">
              <Icon name="sparkles" size={13} />
            </span>
            <span>
              <strong>{suggestion.title}</strong>
              <span>{suggestion.detail}</span>
            </span>
          </button>
        ))}
        {suggestions.length === 0 ? <p className="hint">Generate a progression to unlock harmonic upgrades.</p> : null}
      </div>

      <div className="btn-row" style={{ marginTop: 14 }}>
        <button type="button" className="btn btn-primary" onClick={onExportWav} disabled={exporting}>
          <Icon name="fileAudio" size={13} />
          {exporting ? 'Rendering…' : 'Bounce WAV'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onExportMidi}>
          <Icon name="fileMidi" size={13} />
          Export MIDI
        </button>
        {onExportMusicXml ? (
          <button type="button" className="btn btn-ghost" onClick={onExportMusicXml}>
            <Icon name="fileAudio" size={13} />
            Export MusicXML
          </button>
        ) : null}
      </div>
      <p className="hint" style={{ marginTop: 6 }}>
        16-bit WAV loop, standard multi-track MIDI and a MusicXML score with microtonal alters -
        ready for FL Studio, Ableton, Logic or MuseScore.
      </p>
    </section>
  );
}
