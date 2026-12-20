import { useEffect, useState } from 'react';
import {
  CrossfadeCurve,
  DECK_PRESETS,
  DeckId,
  DeckParams,
  crossfadeGains,
  describeDeck,
} from '../lib/djMixer';
import { Badge, Slider, Tabs, TabsContent, TabsList, TabsTrigger, ToggleGroup, ToggleGroupItem } from './kit';
import { Play, RotateCcw, Sparkles, Square } from 'lucide-react';
import { Theme } from './ui';
import { Goniometer, LufsDisplay, Scope } from './Visualizers';

const TONE_PRESETS: Array<{ label: string; patch: Partial<DeckParams> }> = [
  { label: 'Flat', patch: { eqLow: 0, eqMid: 0, eqHigh: 0, drive: 0.1, reverb: 0.18, delay: 0.12 } },
  { label: 'Raga warm', patch: { eqLow: 2.4, eqMid: -1, eqHigh: -1.4, drive: 0.3, reverb: 0.46, delay: 0.2 } },
  { label: 'Tape bright', patch: { eqLow: -1.2, eqMid: 1.4, eqHigh: 3.6, drive: 0.58, reverb: 0.22, delay: 0.32 } },
  { label: 'Dub space', patch: { eqLow: 1.2, eqMid: -2, eqHigh: 0.8, drive: 0.26, reverb: 0.62, delay: 0.52 } },
];

function LimiterMeter({ getReduction }: { getReduction: () => number }) {
  const [reduction, setReduction] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setReduction(Math.abs(getReduction())), 220);
    return () => window.clearInterval(id);
  }, [getReduction]);
  const percent = Math.min(100, reduction * 8);
  return (
    <div className="meter-row">
      <span>Limiter GR</span>
      <div
        className="meter"
        role="meter"
        aria-label="Limiter gain reduction"
        aria-valuemin={0}
        aria-valuemax={12}
        aria-valuenow={Number(reduction.toFixed(1))}
      >
        <div className="meter-fill" style={{ width: `${percent}%` }} />
      </div>
      <span className="mono">{reduction.toFixed(1)} dB</span>
    </div>
  );
}

export function DJMixerPanel({
  className,
  theme,
  crossfader,
  onCrossfader,
  curve,
  onCurve,
  deckParams,
  onDeckChange,
  playing,
  onToggleDeck,
  deckLabels,
  onSwap,
  onRegenerateDeck,
  limiterCeiling,
  onLimiterCeiling,
  analyser,
  left,
  right,
  sampleRate,
  getGainReduction,
  bpm,
}: {
  className?: string;
  theme: Theme;
  crossfader: number;
  onCrossfader: (value: number) => void;
  curve: CrossfadeCurve;
  onCurve: (curve: CrossfadeCurve) => void;
  deckParams: Record<DeckId, DeckParams>;
  onDeckChange: (deck: DeckId, patch: Partial<DeckParams>) => void;
  playing: Record<DeckId, boolean>;
  onToggleDeck: (deck: DeckId) => void;
  deckLabels: Record<DeckId, string>;
  onSwap: () => void;
  onRegenerateDeck: (deck: DeckId) => void;
  limiterCeiling: number;
  onLimiterCeiling: (value: number) => void;
  analyser: AnalyserNode | null;
  left: AnalyserNode | null;
  right: AnalyserNode | null;
  sampleRate: number;
  getGainReduction: () => number;
  bpm: number;
}) {
  const gains = crossfadeGains(crossfader, curve);

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="dj-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Live · dual deck performance</span>
          <h2 className="card-title" id="dj-title">
            Raga Fusion Mixer
          </h2>
          <p className="card-sub">
            Blend three stems in real time with resonant EQ, tape, shimmer hall and ping-pong delay.
          </p>
        </div>
        <div className="badge-row">
          <Badge variant="accent">A {Math.round(gains.a * 100)}%</Badge>
          <Badge variant="warm">B {Math.round(gains.b * 100)}%</Badge>
          <Badge variant="cool">C 100%</Badge>
          <Badge variant="outline">{curve === 'equal-power' ? 'Equal power' : 'Linear'}</Badge>
        </div>
      </div>

      <div className="crossfader-block">
        <div className="crossfader-labels">
          <span>Deck A</span>
          <span>{Math.round((1 - crossfader) * 100)} / {Math.round(crossfader * 100)}</span>
          <span>Deck B</span>
        </div>
        <input
          type="range"
          className="crossfader"
          min={0}
          max={1}
          step={0.01}
          value={crossfader}
          aria-label="Crossfader"
          onChange={(event) => onCrossfader(Number(event.target.value))}
        />
        <div className="btn-row" style={{ marginTop: 8 }}>
          <ToggleGroup
            type="single"
            value={curve}
            onValueChange={(value) => {
              if (value) onCurve(value as CrossfadeCurve);
            }}
            aria-label="Crossfade curve"
          >
            <ToggleGroupItem value="equal-power">Equal power</ToggleGroupItem>
            <ToggleGroupItem value="linear">Linear</ToggleGroupItem>
          </ToggleGroup>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onSwap}>
            <RotateCcw size={12} /> Swap decks
          </button>
        </div>
      </div>

      <Tabs defaultValue="A">
        <TabsList aria-label="Deck channel strip">
          <TabsTrigger value="A">A · {deckLabels.A}</TabsTrigger>
          <TabsTrigger value="B">B · {deckLabels.B}</TabsTrigger>
          <TabsTrigger value="C">C · {deckLabels.C}</TabsTrigger>
        </TabsList>
        {(['A', 'B', 'C'] as const).map((deck) => {
          const params = deckParams[deck];
          return (
            <TabsContent key={deck} value={deck}>
              <div className="deck-head">
                <Badge variant={deck === 'A' ? 'accent' : deck === 'B' ? 'warm' : 'cool'}>{deck}</Badge>
                <span className="hint">{describeDeck(params)}</span>
                <span className="spacer" />
                {deck !== 'A' ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onRegenerateDeck(deck)}
                  >
                    <Sparkles size={12} /> Variation
                  </button>
                ) : null}
                <button
                  type="button"
                  className={`btn btn-sm ${playing[deck] ? 'btn-soft' : 'btn-primary'}`}
                  aria-pressed={playing[deck]}
                  onClick={() => onToggleDeck(deck)}
                >
                  {playing[deck] ? <Square size={12} /> : <Play size={12} />}
                  {playing[deck] ? 'Playing' : 'Audition'}
                </button>
              </div>

              <div className="control-grid">
                <Slider
                  label="Channel level"
                  valueLabel={`${Math.round(params.level * 100)}%`}
                  value={[params.level]}
                  min={0}
                  max={1}
                  step={0.01}
                  onValueChange={([value]) => onDeckChange(deck, { level: value })}
                />
                <Slider
                  label="EQ low · 140 Hz"
                  valueLabel={`${params.eqLow.toFixed(1)} dB`}
                  value={[params.eqLow]}
                  min={-12}
                  max={12}
                  step={0.5}
                  onValueChange={([value]) => onDeckChange(deck, { eqLow: value })}
                />
                <Slider
                  label="EQ mid · 900 Hz"
                  valueLabel={`${params.eqMid.toFixed(1)} dB`}
                  value={[params.eqMid]}
                  min={-12}
                  max={12}
                  step={0.5}
                  onValueChange={([value]) => onDeckChange(deck, { eqMid: value })}
                />
                <Slider
                  label="EQ high · 5.6 kHz"
                  valueLabel={`${params.eqHigh.toFixed(1)} dB`}
                  value={[params.eqHigh]}
                  min={-12}
                  max={12}
                  step={0.5}
                  onValueChange={([value]) => onDeckChange(deck, { eqHigh: value })}
                />
                <Slider
                  label="Tape saturation"
                  valueLabel={`${Math.round(params.drive * 100)}%`}
                  value={[params.drive]}
                  min={0}
                  max={1}
                  step={0.01}
                  onValueChange={([value]) => onDeckChange(deck, { drive: value })}
                />
                <Slider
                  label="Shimmer / hall"
                  valueLabel={`${Math.round(params.reverb * 100)}%`}
                  value={[params.reverb]}
                  min={0}
                  max={1}
                  step={0.01}
                  onValueChange={([value]) => onDeckChange(deck, { reverb: value })}
                />
                <Slider
                  label="Ping-pong delay"
                  valueLabel={`${Math.round(params.delay * 100)}%`}
                  value={[params.delay]}
                  min={0}
                  max={1}
                  step={0.01}
                  onValueChange={([value]) => onDeckChange(deck, { delay: value })}
                />
              </div>

              <div className="btn-row" style={{ marginTop: 10 }}>
                {TONE_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onDeckChange(deck, preset.patch)}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => onDeckChange(deck, DECK_PRESETS[deck])}
                >
                  Studio {deck}
                </button>
              </div>
            </TabsContent>
          );
        })}
      </Tabs>

      <div className="dj-master">
        <div className="dj-master-controls">
          <Slider
            label="Master brickwall limiter"
            valueLabel={`${limiterCeiling.toFixed(1)} dB`}
            value={[limiterCeiling]}
            min={-6}
            max={0}
            step={0.1}
            onValueChange={([value]) => onLimiterCeiling(value)}
          />
          <LimiterMeter getReduction={getGainReduction} />
          <LufsDisplay analyser={analyser} sampleRate={sampleRate} />
        </div>
        <div className="dj-scopes">
          <Scope
            analyser={analyser}
            theme={theme}
            kind="spectrum"
            label="Master spectrum"
            tempo={bpm}
          />
          <Goniometer left={left} right={right} theme={theme} />
        </div>
      </div>
    </section>
  );
}
