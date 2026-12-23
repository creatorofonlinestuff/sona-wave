import { FilterKind, SynthParams, WaveName } from '../lib/audio/engine';
import { Icon } from './Icon';
import { Keyboard } from './Keyboard';
import { Segmented, Slider, Theme } from './ui';
import { Scope } from './Visualizers';

const WAVE_OPTIONS: { value: WaveName; label: string }[] = [
  { value: 'sine', label: 'Sine' },
  { value: 'triangle', label: 'Tri' },
  { value: 'sawtooth', label: 'Saw' },
  { value: 'square', label: 'Sqr' },
  { value: 'custom', label: 'Draw' },
];

function harmonicLabel(index: number): string {
  const names = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];
  return names[index] ?? `${index + 1}th`;
}

export function SynthPanel({
  className,
  params,
  onChange,
  analyser,
  theme,
  activeNotes,
  chordTones,
  swaraLabels,
  centsDeviations,
  showSwara,
  degreeLabels,
  toneRoles,
  idleRatio,
  tempo,
  onNoteOn,
  onNoteOff,
  onPanic,
  compact,
  keyboardEnabled,
  sustain,
  onToggleSustain,
  recording,
  onToggleRecording,
}: {
  className?: string;
  params: SynthParams;
  onChange: (patch: Partial<SynthParams>) => void;
  analyser: AnalyserNode | null;
  theme: Theme;
  activeNotes: Set<number>;
  chordTones?: Set<number>;
  swaraLabels?: Map<number, string>;
  centsDeviations?: Map<number, number>;
  showSwara?: boolean;
  degreeLabels?: Map<number, string>;
  toneRoles?: Map<number, 'vadi' | 'samvadi'>;
  idleRatio?: number;
  tempo?: number;
  onNoteOn: (midi: number, velocity?: number) => void;
  onNoteOff: (midi: number) => void;
  onPanic: () => void;
  compact?: boolean;
  keyboardEnabled?: boolean;
  sustain?: boolean;
  onToggleSustain?: () => void;
  recording?: boolean;
  onToggleRecording?: () => void;
}) {
  const usesCustomWave = params.waveA === 'custom' || params.waveB === 'custom';

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="synth-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Polyphonic voice</span>
          <h2 className="card-title" id="synth-title">
            Dual-Oscillator Synth
          </h2>
          <p className="card-sub">Two oscillators, resonant filter, chorus &amp; algorithmic room.</p>
        </div>
        <div className="head-actions">
          <button type="button" className="icon-btn" onClick={onPanic} aria-label="Stop all voices" title="Panic · stop all voices">
            <Icon name="stop" />
          </button>
        </div>
      </div>

      <div className="scope-pair">
        <Scope
          analyser={analyser}
          theme={theme}
          kind="wave"
          label="Oscilloscope"
          ratio={idleRatio}
          tempo={tempo}
        />
        <Scope analyser={analyser} theme={theme} kind="spectrum" label="FFT spectrum" />
      </div>

      <div className="divider" />

      <div className="control-stack">
        <div className="inline-fields">
          <div className="field" style={{ flex: 1 }}>
            <span className="field-label">Osc A</span>
            <Segmented
              ariaLabel="Oscillator A waveform"
              value={params.waveA}
              onChange={(value) => onChange({ waveA: value as WaveName })}
              options={WAVE_OPTIONS}
            />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <span className="field-label">Osc B</span>
            <Segmented
              ariaLabel="Oscillator B waveform"
              value={params.waveB}
              onChange={(value) => onChange({ waveB: value as WaveName })}
              options={WAVE_OPTIONS}
            />
          </div>
        </div>

        {usesCustomWave ? (
          <div>
            <p className="section-label">Fourier harmonic drawbars · 1–16</p>
            <div className="harmonic-drawbars">
              {params.harmonics.map((value, index) => (
                <div className="drawbar" key={index}>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={value}
                    aria-label={`Harmonic ${index + 1} amplitude`}
                    title={`${harmonicLabel(index)} harmonic · ${Math.round(value * 100)}%`}
                    onChange={(event) => {
                      const next = [...params.harmonics];
                      next[index] = Number(event.target.value);
                      onChange({ harmonics: next });
                    }}
                  />
                  <span>{index + 1}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="control-grid">
          <Slider label="Attack" value={params.attack} min={0.001} max={1.5} step={0.001} onChange={(value) => onChange({ attack: value })} format={(value) => (value < 0.05 ? 'snap' : value < 0.3 ? 'quick' : value < 0.8 ? 'rounded' : 'slow')} />
          <Slider label="Decay" value={params.decay} min={0.01} max={1.5} step={0.01} onChange={(value) => onChange({ decay: value })} format={(value) => (value < 0.05 ? 'snap' : value < 0.3 ? 'quick' : value < 0.8 ? 'rounded' : 'slow')} />
          <Slider label="Sustain" value={params.sustain} min={0.02} max={1} step={0.01} onChange={(value) => onChange({ sustain: value })} format={(value) => `${Math.round(value * 100)}%`} />
          <Slider label="Release" value={params.release} min={0.02} max={2.5} step={0.01} onChange={(value) => onChange({ release: value })} format={(value) => (value < 0.05 ? 'snap' : value < 0.3 ? 'quick' : value < 0.8 ? 'rounded' : 'slow')} />
        </div>

        {!compact ? (
          <>
            <div className="inline-fields">
              <div className="field">
                <span className="field-label">Filter</span>
                <Segmented
                  ariaLabel="Filter type"
                  value={params.filterType}
                  onChange={(value) => onChange({ filterType: value as FilterKind })}
                  options={[
                    { value: 'lowpass', label: 'Low-pass' },
                    { value: 'highpass', label: 'High-pass' },
                  ]}
                />
              </div>
            </div>
            <div className="control-grid">
              <Slider label="Cutoff" value={params.cutoff} min={80} max={12000} step={10} onChange={(value) => onChange({ cutoff: value })} format={(value) => (value < 500 ? 'warmth' : value < 1500 ? 'body' : value < 4000 ? 'presence' : 'air')} />
              <Slider label="Resonance" value={params.resonance} min={0.1} max={18} step={0.1} onChange={(value) => onChange({ resonance: value })} format={(value) => `Q ${value.toFixed(1)}`} />
              <Slider label="Detune" value={params.detune} min={-24} max={24} step={1} onChange={(value) => onChange({ detune: value })} format={(value) => `${value} ct`} />
              <Slider label="Osc mix" value={params.mix} min={0} max={1} step={0.01} onChange={(value) => onChange({ mix: value })} format={(value) => `${Math.round(value * 100)}%`} />
              <Slider label="Chorus" value={params.chorus} min={0} max={1} step={0.01} onChange={(value) => onChange({ chorus: value })} format={(value) => `${Math.round(value * 100)}%`} />
              <Slider label="Reverb" value={params.reverb} min={0} max={1} step={0.01} onChange={(value) => onChange({ reverb: value })} format={(value) => `${Math.round(value * 100)}%`} />
            </div>
          </>
        ) : null}
      </div>

      <div className="divider" />
      <Keyboard
        activeNotes={activeNotes}
        chordTones={chordTones}
        swaraLabels={swaraLabels}
        centsDeviations={centsDeviations}
        showSwara={showSwara}
        degreeLabels={degreeLabels}
        toneRoles={toneRoles}
        onNoteOn={onNoteOn}
        onNoteOff={onNoteOff}
        enabled={keyboardEnabled ?? true}
      />

      {onToggleSustain || onToggleRecording ? (
        <div className="btn-row" style={{ marginTop: 10 }}>
          {onToggleSustain ? (
            <button
              type="button"
              className={`btn btn-sm ${sustain ? 'btn-soft' : 'btn-ghost'}`}
              aria-pressed={sustain}
              onClick={onToggleSustain}
            >
              <Icon name="waves" size={12} />
              Sustain
              <kbd>Space</kbd>
            </button>
          ) : null}
          {onToggleRecording ? (
            <button
              type="button"
              className={`btn btn-sm ${recording ? 'btn-primary' : 'btn-ghost'}`}
              aria-pressed={recording}
              onClick={onToggleRecording}
            >
              <span className={`rec-dot${recording ? ' is-on' : ''}`} />
              {recording ? 'Recording to sequencer' : 'Record to sequencer'}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
