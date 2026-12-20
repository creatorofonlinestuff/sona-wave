import { useEffect, useState } from 'react';
import { DrumKind } from '../lib/audio/engine';
import { Icon } from './Icon';
import { Slider } from './ui';

const PADS: Array<{ label: string; kind: DrumKind; velocity: number; hint: string }> = [
  { label: 'Kick', kind: 'kick', velocity: 0.95, hint: 'low sine thump' },
  { label: 'Snare', kind: 'snare', velocity: 0.8, hint: 'noise + body' },
  { label: 'Hat', kind: 'hat', velocity: 0.55, hint: 'closed high-pass' },
  { label: 'Tabla', kind: 'tabla', velocity: 0.8, hint: 'membrane ring' },
  { label: 'Kick soft', kind: 'kick', velocity: 0.5, hint: 'feather' },
  { label: 'Snare tap', kind: 'snare', velocity: 0.45, hint: 'ghost note' },
  { label: 'Hat bright', kind: 'hat', velocity: 0.9, hint: 'accent' },
  { label: 'Tabla na', kind: 'tabla', velocity: 0.5, hint: 'rim' },
  { label: 'Kick deep', kind: 'kick', velocity: 0.75, hint: '808' },
  { label: 'Snare crack', kind: 'snare', velocity: 1, hint: '909' },
  { label: 'Hat air', kind: 'hat', velocity: 0.35, hint: 'shaker' },
  { label: 'Tabla dhin', kind: 'tabla', velocity: 1, hint: 'resonant' },
];

const TALAS = [
  {
    id: 'teental',
    name: 'Teental · 16',
    bols: ['Dha', 'Dhin', 'Dhin', 'Dha', 'Dha', 'Dhin', 'Dhin', 'Dha', 'Dha', 'Tin', 'Tin', 'Ta', 'Ta', 'Dhin', 'Dhin', 'Dha'],
  },
  {
    id: 'jhaptal',
    name: 'Jhaptal · 10',
    bols: ['Dhi', 'Na', 'Dhi', 'Dhi', 'Na', 'Ti', 'Na', 'Dhi', 'Dhi', 'Na'],
  },
  { id: 'rupak', name: 'Rupak · 7', bols: ['Tin', 'Tin', 'Na', 'Dhi', 'Na', 'Dhi', 'Na'] },
  { id: 'keherwa', name: 'Keherwa · 8', bols: ['Dha', 'Ge', 'Na', 'Ti', 'Na', 'Ka', 'Dhi', 'Na'] },
];

export function PercussionPanel({
  className,
  onTrigger,
}: {
  className?: string;
  onTrigger: (kind: DrumKind, velocity: number) => void;
}) {
  const [talaId, setTalaId] = useState('teental');
  const [playing, setPlaying] = useState(false);
  const [beat, setBeat] = useState(-1);
  const [bpm, setBpm] = useState(90);

  const tala = TALAS.find((item) => item.id === talaId) ?? TALAS[0];

  useEffect(() => {
    if (!playing) return;
    let index = 0;
    let timer = 0;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      setBeat(index);
      const bol = tala.bols[index];
      onTrigger('tabla', index === 0 ? 1 : 0.6);
      if (index === 0) onTrigger('kick', 0.85);
      else if (bol.startsWith('Ka')) onTrigger('snare', 0.5);
      else if (bol.startsWith('Ti') || bol.startsWith('Ta')) onTrigger('hat', 0.4);
      index = (index + 1) % tala.bols.length;
      timer = window.setTimeout(tick, (60 / bpm) * 1000);
    };

    tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [playing, talaId, bpm, onTrigger, tala]);

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="percussion-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Membranes · tala</span>
          <h2 className="card-title" id="percussion-title">
            Drum &amp; Tala Pads
          </h2>
          <p className="card-sub">808 / 909-inspired hits plus tabla cycles.</p>
        </div>
      </div>

      <div className="pad-grid">
        {PADS.map((pad, index) => (
          <button
            key={index}
            type="button"
            className="pad"
            onClick={() => onTrigger(pad.kind, pad.velocity)}
            aria-label={`Play ${pad.label}`}
          >
            <strong>{pad.label}</strong>
            <span>{pad.hint}</span>
          </button>
        ))}
      </div>

      <hr className="divider" />

      <div className="inline-fields">
        <label className="field" style={{ flex: 2 }}>
          <span className="field-label">Tala cycle</span>
          <select value={talaId} onChange={(event) => setTalaId(event.target.value)} aria-label="Tala cycle">
            {TALAS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={`btn btn-sm ${playing ? 'btn-soft' : 'btn-primary'}`}
          onClick={() => {
            setPlaying((value) => {
              if (value) setBeat(-1);
              return !value;
            });
          }}
          aria-pressed={playing}
        >
          <Icon name={playing ? 'stop' : 'play'} size={12} />
          {playing ? 'Stop tala' : 'Play tala'}
        </button>
      </div>

      <div className="tala-row" aria-label={`${tala.name} bols`}>
        {tala.bols.map((bol, index) => (
          <span
            key={`${bol}-${index}`}
            className={`tala-bol${index === beat ? ' is-current' : ''}${index === 0 ? ' is-sam' : ''}`}
          >
            {bol}
          </span>
        ))}
      </div>

      <div style={{ marginTop: 10 }}>
        <Slider
          label="Tala tempo"
          value={bpm}
          min={50}
          max={160}
          step={1}
          onChange={setBpm}
          format={(value) => `${value} BPM`}
        />
      </div>
    </section>
  );
}
