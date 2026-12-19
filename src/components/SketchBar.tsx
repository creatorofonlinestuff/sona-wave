import { VIBE_PRESETS } from '../lib/producer';
import { Icon } from './Icon';

export function SketchBar({
  vibe,
  onVibeChange,
  onGenerate,
  onPreset,
  activePresetId,
  scaleName,
  bpm,
}: {
  vibe: string;
  onVibeChange: (value: string) => void;
  onGenerate: () => void;
  onPreset: (vibe: string) => void;
  activePresetId: string;
  scaleName: string;
  bpm: number;
}) {
  return (
    <section className="card span-12" aria-labelledby="vibe-title">
      <div className="sketch-bar-head">
        <div>
          <span className="eyebrow">AI song co-producer</span>
          <h2 className="card-title" id="vibe-title">
            What are we making tonight?
          </h2>
        </div>
        <span className="tag tag--accent">
          {scaleName} · {bpm} BPM
        </span>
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
          placeholder="Describe a vibe or song idea… e.g. 1995 Biddu synth-pop hook in F# Dorian"
          aria-label="Describe a vibe or song idea"
        />
        <button type="submit" className="btn btn-primary">
          <Icon name="sparkles" size={14} />
          Generate arrangement
        </button>
      </form>

      <div className="tag-row" style={{ marginTop: 9 }}>
        {VIBE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`chip-btn${preset.id === activePresetId ? ' is-active' : ''}`}
            onClick={() => onPreset(preset.vibe)}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </section>
  );
}
