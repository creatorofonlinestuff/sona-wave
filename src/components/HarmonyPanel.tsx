import { useState } from 'react';
import {
  Chord,
  NOTE_NAMES,
  RAGAS,
  TuningSystem,
  WESTERN_MODES,
  getScale,
  noteName,
  suggestHarmonicUpgrades,
} from '../lib/harmony';
import {
  intervalVector,
  matchThaat,
  melakartaNumber,
  pitchClassMask,
  shrutiTelemetry,
} from '../lib/tuning';
import { Icon } from './Icon';
import { Segmented } from './ui';
import { TensionArc } from './Visualizers';

export function HarmonyPanel({
  className,
  rootMidi,
  onRootChange,
  scaleId,
  onScaleChange,
  tuning,
  onTuningChange,
  saFrequency,
  progression,
  onRegenerate,
  onAuditionChord,
  onAuditionProgression,
  onApplyUpgrade,
  loopPlaying,
  selectedIndex,
  onSelectChord,
  detailed,
}: {
  className?: string;
  rootMidi: number;
  onRootChange: (midi: number) => void;
  scaleId: string;
  onScaleChange: (id: string) => void;
  tuning: TuningSystem;
  onTuningChange: (tuning: TuningSystem) => void;
  saFrequency: number;
  progression: Chord[];
  onRegenerate: () => void;
  onAuditionChord: (chord: Chord) => void;
  onAuditionProgression: () => void;
  onApplyUpgrade: (chord: Chord) => void;
  loopPlaying: boolean;
  selectedIndex: number;
  onSelectChord: (index: number) => void;
  detailed: boolean;
}) {
  const scale = getScale(scaleId);
  const selected = progression[selectedIndex] ?? progression[0];
  const telemetry = shrutiTelemetry(scale, tuning);
  const scaleMask = pitchClassMask(scale.intervals);
  const thaat = matchThaat(scaleMask)[0];
  const melakarta = melakartaNumber(scaleMask);
  const intervalClasses = intervalVector(scaleMask);
  const [showUpgrades, setShowUpgrades] = useState(false);
  const upgrades = showUpgrades ? suggestHarmonicUpgrades(progression, scale, rootMidi) : [];

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="harmony-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Harmony · Raga · Modes</span>
          <h2 className="card-title" id="harmony-title">
            Scale &amp; Progression Studio
          </h2>
          <p className="card-sub">{scale.mood}. Voice-led chords with tension mapping.</p>
        </div>
        <div className="head-actions">
          <button type="button" className="icon-btn" onClick={onRegenerate} aria-label="Regenerate progression" title="Regenerate progression">
            <Icon name="refresh" />
          </button>
          <button type="button" className="btn btn-soft btn-sm" onClick={onAuditionProgression}>
            <Icon name={loopPlaying ? 'stop' : 'play'} size={12} />
            {loopPlaying ? 'Stop' : 'Loop'}
          </button>
        </div>
      </div>

      <div className="inline-fields">
        <label className="field">
          <span className="field-label">Tonic</span>
          <select value={rootMidi} onChange={(event) => onRootChange(Number(event.target.value))} aria-label="Tonic note">
            {Array.from({ length: 36 }, (_, index) => 48 + index).map((midi) => (
              <option key={midi} value={midi}>
                {NOTE_NAMES[midi % 12]}
                {Math.floor(midi / 12) - 1} · Sa
              </option>
            ))}
          </select>
        </label>
        <label className="field" style={{ flex: 2 }}>
          <span className="field-label">Scale / Raga</span>
          <select value={scaleId} onChange={(event) => onScaleChange(event.target.value)} aria-label="Scale or raga">
            <optgroup label="Western modes">
              {WESTERN_MODES.map((mode) => (
                <option key={mode.id} value={mode.id}>
                  {mode.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Indian ragas">
              {RAGAS.map((raga) => (
                <option key={raga.id} value={raga.id}>
                  {raga.name}
                </option>
              ))}
            </optgroup>
          </select>
        </label>
        <div className="field">
          <span className="field-label">Tuning</span>
          <Segmented
            ariaLabel="Tuning system"
            value={tuning}
            onChange={(value) => onTuningChange(value as TuningSystem)}
            options={[
              { value: '12-TET', label: '12-TET' },
              { value: 'just', label: '22-Shruti JI' },
            ]}
          />
        </div>
      </div>

      <div className="divider" />

      <div className="chord-strip" role="group" aria-label="Chord progression">
        {progression.map((chord, index) => (
          <button
            key={`${chord.name}-${index}`}
            type="button"
            className={`chord-chip${index === selectedIndex ? ' is-selected' : ''}`}
            aria-pressed={index === selectedIndex}
            onClick={() => onSelectChord(index)}
            onDoubleClick={() => onAuditionChord(chord)}
            title={`${chord.notes.map(noteName).join(' · ')} · tension ${(chord.tension * 100).toFixed(0)}%`}
          >
            <strong>{chord.name}</strong>
            <span>
              {chord.roman}
              {scale.tradition === 'indian' || tuning === 'just' ? ` · ${chord.swara}` : ''}
            </span>
          </button>
        ))}
      </div>

      {selected ? (
        <div className="btn-row" style={{ marginTop: 10 }}>
          <span className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
            {selected.notes.map(noteName).join(' · ')}
            {scale.tradition === 'indian' || tuning === 'just' ? ` · ${selected.swara}` : ''}
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAuditionChord(selected)}>
            <Icon name="volume" size={12} />
            Audition
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={showUpgrades}
            onClick={() => setShowUpgrades((value) => !value)}
          >
            <Icon name="sparkles" size={12} />
            Upgrade
          </button>
        </div>
      ) : null}

      {showUpgrades ? (
        <div className="critic-list critic-list--scroll">
          {upgrades.map((upgrade, index) => (
            <div className="critic-item critic-item--static" key={`${upgrade.title}-${index}`}>
              <span className="critic-icon">
                <Icon name="sparkles" size={13} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <strong>{upgrade.title}</strong>
                <span>{upgrade.detail}</span>
                {upgrade.chord ? (
                  <div className="btn-row" style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn btn-soft btn-sm"
                      onClick={() => upgrade.chord && onApplyUpgrade(upgrade.chord)}
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        if (!upgrade.chord) return;
                        onAuditionChord(selected);
                        window.setTimeout(() => upgrade.chord && onAuditionChord(upgrade.chord), 950);
                      }}
                    >
                      A/B
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div style={{ marginTop: 12 }}>
        <TensionArc chords={progression} tension={progression.map((chord) => chord.tension)} />
      </div>

      {detailed ? (
        <>
          <hr className="divider divider--dashed" />
          <p className="section-label">
            <Icon name="layers" size={12} />
            Shruti / interval telemetry · {tuning}
          </p>
          <div className="tag-row">
            <span className="tag tag--accent">
              Sa {saFrequency < 200 ? 'low' : saFrequency < 400 ? 'middle' : 'high'} register
            </span>
            {telemetry.map((reading) => (
              <span
                className="tag"
                key={reading.degree}
                title={`${reading.semitones} semitones${reading.shruti ? ` · ${reading.shruti}` : ''}`}
              >
                {reading.degree} {reading.ratio} · {reading.cents}¢
              </span>
            ))}
          </div>
          <div className="tag-row" style={{ marginTop: 6 }}>
            <span className="tag">{thaat.name} Thaat</span>
            {melakarta ? (
              <span className="tag">
                Melakarta {melakarta.number}
                {melakarta.name.startsWith('Melakarta') ? '' : ` · ${melakarta.name}`}
              </span>
            ) : null}
            <span className="tag">ICV [{intervalClasses.join('')}]</span>
          </div>
        </>
      ) : null}
    </section>
  );
}
