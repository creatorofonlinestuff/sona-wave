import { useEffect, useRef, useState } from 'react';
import { Circle, Disc, Drum, Play, Square, Triangle } from 'lucide-react';
import { DrumKind } from '../lib/audio/engine';
import { Slider, ToggleGroup, ToggleGroupItem } from './kit';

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

const PAD_SHAPE: Record<DrumKind, typeof Circle> = {
  kick: Circle,
  snare: Triangle,
  hat: Disc,
  tabla: Drum,
};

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
  const [padVelocity, setPadVelocity] = useState(0.85);
  const [hit, setHit] = useState<number | null>(null);
  const hitTimer = useRef<number | undefined>(undefined);

  const tala = TALAS.find((item) => item.id === talaId) ?? TALAS[0];

  useEffect(
    () => () => {
      window.clearTimeout(hitTimer.current);
    },
    [],
  );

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

  const strikePad = (index: number, kind: DrumKind, velocity: number) => {
    onTrigger(kind, Math.max(0.05, Math.min(1, velocity * padVelocity)));
    setHit(index);
    window.clearTimeout(hitTimer.current);
    hitTimer.current = window.setTimeout(() => setHit(null), 160);
  };

  return (
    <section className={`card instrument-card ${className ?? ''}`} aria-labelledby="percussion-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Membranes · tala</span>
          <h2 className="card-title" id="percussion-title">
            Drum &amp; Tala Pads
          </h2>
          <p className="card-sub">808 / 909-inspired hits plus tabla cycles.</p>
        </div>
        <span className="tag tag--accent">{tala.name.split(' · ')[0]}</span>
      </div>

      <div className="pad-grid">
        {PADS.map((pad, index) => {
          const Shape = PAD_SHAPE[pad.kind];
          return (
            <button
              key={index}
              type="button"
              className={`pad pad--${pad.kind}${hit === index ? ' is-hit' : ''}`}
              onClick={() => strikePad(index, pad.kind, pad.velocity)}
              aria-label={`Play ${pad.label}`}
            >
              <span className="pad-led" aria-hidden="true" />
              <Shape size={11} className="pad-glyph" aria-hidden="true" />
              <strong>{pad.label}</strong>
              <span>{pad.hint}</span>
            </button>
          );
        })}
      </div>

      <div className="pad-footer">
        <Slider
          label="Pad velocity"
          valueLabel={String(Math.round(padVelocity * 127))}
          value={[Math.round(padVelocity * 127)]}
          min={20}
          max={127}
          step={1}
          onValueChange={([value]) => setPadVelocity(value / 127)}
          aria-label="Pad velocity"
        />
      </div>

      <hr className="divider" />

      <div className="tala-head">
        <ToggleGroup
          type="single"
          value={talaId}
          onValueChange={(value) => {
            if (value) setTalaId(value);
          }}
          aria-label="Tala cycle"
          className="tala-switch"
        >
          {TALAS.map((item) => (
            <ToggleGroupItem key={item.id} value={item.id} className="tala-chip">
              {item.name.split(' · ')[0]}
              <small>{item.bols.length}</small>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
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
          {playing ? <Square size={11} fill="currentColor" /> : <Play size={11} fill="currentColor" />}
          {playing ? 'Stop' : 'Play'}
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
          valueLabel={`${bpm} BPM`}
          value={[bpm]}
          min={50}
          max={160}
          step={1}
          onValueChange={([value]) => setBpm(value)}
          aria-label="Tala tempo"
        />
      </div>
    </section>
  );
}
