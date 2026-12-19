import { useMemo, useState } from 'react';
import { Arrangement } from '../lib/producer';
import {
  MATH_MODELS,
  MathModel,
  generateMathArrangement,
} from '../lib/mathMusic';
import { Icon } from './Icon';
import { Slider } from './ui';

export function MathLab({
  className,
  onApply,
}: {
  className?: string;
  onApply: (arrangement: Arrangement) => void;
}) {
  const [model, setModel] = useState<MathModel>('markov');
  const [seed, setSeed] = useState(7);
  const [density, setDensity] = useState(0.55);
  const [chaos, setChaos] = useState(0.5);

  const result = useMemo(
    () => generateMathArrangement({ model, seed, density, chaos }),
    [model, seed, density, chaos],
  );

  const info = MATH_MODELS.find((item) => item.id === model);
  const rows = [
    {
      label: 'Melody',
      active: (step: number) => result.arrangement.melody.some((note) => note.step === step),
      warm: false,
    },
    {
      label: 'Bass',
      active: (step: number) => result.arrangement.bass.some((note) => note.step === step),
      warm: true,
    },
    {
      label: 'Drums',
      active: (step: number) =>
        Object.values(result.arrangement.drums).some((row) => row[step] > 0),
      warm: true,
    },
  ];

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="math-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Procedural composition</span>
          <h2 className="card-title" id="math-title">
            Math Music Maker
          </h2>
          <p className="card-sub">Five mathematical engines turn equations into playable motifs.</p>
        </div>
        <span className="tag tag--accent">{info?.label ?? model}</span>
      </div>

      <div className="tag-row" role="group" aria-label="Mathematical model">
        {MATH_MODELS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`chip-btn${item.id === model ? ' is-active' : ''}`}
            aria-pressed={item.id === model}
            title={item.blurb}
            onClick={() => setModel(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="control-grid" style={{ marginTop: 12 }}>
        <Slider label="Seed" value={seed} min={1} max={64} step={1} onChange={setSeed} />
        <Slider
          label="Density"
          value={density}
          min={0}
          max={1}
          step={0.01}
          onChange={setDensity}
          format={(value) => `${Math.round(value * 100)}%`}
        />
        <Slider
          label="Chaos"
          value={chaos}
          min={0}
          max={1}
          step={0.01}
          onChange={setChaos}
          format={(value) => value.toFixed(2)}
        />
      </div>

      <div className="tag-row" style={{ marginTop: 10 }}>
        <span className="tag tag--accent">{result.title}</span>
        <span className="tag">{result.arrangement.bpm} BPM</span>
        <span className="tag">{info?.blurb}</span>
      </div>

      <div className="arrangement-list" aria-label="Mathematical motif preview">
        {rows.map((row) => (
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
            <span className="mono">
              {Array.from({ length: 16 }, (_, step) => row.active(step)).filter(Boolean).length}
            </span>
          </div>
        ))}
      </div>

      <div className="btn-row" style={{ marginTop: 12 }}>
        <button type="button" className="btn btn-primary" onClick={() => onApply(result.arrangement)}>
          <Icon name="sparkles" size={13} />
          Generate into sequencer
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => setSeed((value) => (value % 64) + 1)}
        >
          <Icon name="refresh" size={13} />
          Next seed
        </button>
      </div>

      <details className="math-details">
        <summary>How this is calculated</summary>
        <p className="math-formula">{result.formula}</p>
        <p className="hint">{result.summary}</p>
      </details>
    </section>
  );
}
