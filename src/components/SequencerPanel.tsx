import type { CSSProperties } from 'react';
import { Arrangement, DrumPattern, VIBE_PRESETS } from '../lib/producer';
import { Icon } from './Icon';
import { Slider } from './ui';

const DRUM_ROWS: { key: keyof DrumPattern; label: string }[] = [
  { key: 'kick', label: 'Kick' },
  { key: 'snare', label: 'Snare' },
  { key: 'hat', label: 'Hat' },
  { key: 'tabla', label: 'Tabla' },
];

const NOTE_ROWS = [
  { key: 'chords', label: 'Chords', color: 'accent' },
  { key: 'bass', label: 'Bass', color: 'warm' },
  { key: 'melody', label: 'Melody', color: 'cool' },
] as const;

export function SequencerPanel({
  className,
  arrangement,
  currentStep,
  playing,
  onPlay,
  onStop,
  onToggleDrum,
  onToggleNote,
  bpm,
  onBpmChange,
  swing,
  onSwingChange,
  onPreset,
  activePresetId,
}: {
  className?: string;
  arrangement: Arrangement;
  currentStep: number;
  playing: boolean;
  onPlay: () => void;
  onStop: () => void;
  onToggleDrum: (row: keyof DrumPattern, step: number) => void;
  onToggleNote: (track: 'chords' | 'bass' | 'melody', step: number) => void;
  bpm: number;
  onBpmChange: (value: number) => void;
  swing: number;
  onSwingChange: (value: number) => void;
  onPreset: (vibe: string) => void;
  activePresetId: string;
}) {
  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="sequencer-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Groove · 16 steps</span>
          <h2 className="card-title" id="sequencer-title">
            Multi-Track Sequencer
          </h2>
          <p className="card-sub">{arrangement.title} · click drum cells to edit the groove.</p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn btn-soft btn-sm"
            onClick={playing ? onStop : onPlay}
            aria-label={playing ? 'Stop sequencer' : 'Play sequencer'}
          >
            <Icon name={playing ? 'stop' : 'play'} size={12} />
            {playing ? 'Stop' : 'Play'}
          </button>
        </div>
      </div>

      <div className="btn-row" style={{ marginBottom: 12 }}>
        {VIBE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`btn btn-sm ${preset.id === activePresetId ? 'btn-soft' : 'btn-ghost'}`}
            onClick={() => onPreset(preset.vibe)}
            title={preset.title}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="seq">
        {DRUM_ROWS.map((row) => (
          <div className="seq-row" key={row.key}>
            <span className="seq-label">{row.label}</span>
            <div className="steps">
              {arrangement.drums[row.key].map((velocity, step) => (
                <button
                  key={step}
                  type="button"
                  className={`step${step % 4 === 0 ? ' is-downbeat' : ''}${velocity > 0 ? ' is-active' : ''}${playing && currentStep === step ? ' is-current' : ''}`}
                  style={{ '--vel': velocity } as CSSProperties}
                  aria-label={`Toggle ${row.label} step ${step + 1}`}
                  aria-pressed={velocity > 0}
                  onClick={() => onToggleDrum(row.key, step)}
                />
              ))}
            </div>
          </div>
        ))}

        {NOTE_ROWS.map((row) => {
          const notes = arrangement[row.key];
          return (
            <div className="seq-row" key={row.key}>
              <span className="seq-label">{row.label}</span>
              <div className="steps">
                {Array.from({ length: 16 }, (_, step) => {
                  const atStep = notes.filter((note) => note.step === step);
                  const active = atStep.length > 0;
                  const velocity = active
                    ? Math.min(1, Math.max(...atStep.map((note) => note.velocity)) / 127)
                    : 0;
                  const colorClass =
                    row.key === 'bass' ? ' note-step--warm' : row.key === 'melody' ? ' note-step--cool' : '';
                  return (
                    <button
                      key={step}
                      type="button"
                      className={`step${step % 4 === 0 ? ' is-downbeat' : ''}${active ? ' is-active' : ''}${colorClass}${playing && currentStep === step ? ' is-current' : ''}`}
                      style={{ '--vel': velocity } as CSSProperties}
                      aria-label={`Toggle ${row.label} step ${step + 1}`}
                      aria-pressed={active}
                      title={atStep.map((note) => `MIDI ${note.midi}`).join(' · ') || `Add ${row.label}`}
                      onClick={() => onToggleNote(row.key, step)}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="step-legend" aria-hidden="true">
        <span>1 · bar</span>
        <span>4 · beat</span>
        <span>8 · mid</span>
        <span>12 · beat</span>
        <span>16</span>
      </div>

      <div className="divider" />
      <div className="control-grid">
        <Slider
          label="Tempo"
          value={bpm}
          min={50}
          max={180}
          step={1}
          onChange={onBpmChange}
          format={(value) => `${value} BPM`}
        />
        <Slider
          label="Swing"
          value={swing}
          min={0}
          max={0.3}
          step={0.01}
          onChange={onSwingChange}
          format={(value) => `${Math.round(value * 100)}%`}
        />
      </div>
    </section>
  );
}
