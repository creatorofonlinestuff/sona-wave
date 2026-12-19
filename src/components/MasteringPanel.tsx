import { CSSProperties, useEffect, useRef } from 'react';
import { MasterParams } from '../lib/audio/engine';
import { ExportTarget, StudioExport } from '../lib/audio/offline';
import { Icon } from './Icon';
import { Readout, Theme } from './ui';
import { Goniometer, LevelMeter, LufsDisplay, RoughnessMeter, Waterfall } from './Visualizers';

const EXPORT_LABELS: Record<ExportTarget | 'midi', string> = {
  master: 'Master WAV',
  drums: 'Drums',
  bass: 'Bass',
  chords: 'Chords',
  melody: 'Melody',
  midi: 'MIDI',
};

function rangeStyle(value: number, min: number, max: number): CSSProperties {
  return { '--fill': `${((value - min) / (max - min)) * 100}%` } as CSSProperties;
}

function formatSigned(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
}

function GainReduction({ getValue }: { getValue: () => number }) {
  const fillRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    let raf = 0;
    let smoothed = 0;
    const tick = () => {
      const value = Math.abs(getValue());
      smoothed = Math.max(value, smoothed * 0.9);
      if (fillRef.current) fillRef.current.style.width = `${Math.min(100, smoothed * 8)}%`;
      if (valueRef.current) valueRef.current.textContent = `−${smoothed.toFixed(1)} dB`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getValue]);

  return (
    <>
      <div className="meter" role="meter" aria-label="Gain reduction" aria-valuemin={0} aria-valuemax={24} aria-valuenow={0}>
        <div className="meter-fill" ref={fillRef} />
      </div>
      <span className="val" ref={valueRef}>
        0.0 dB
      </span>
    </>
  );
}

export function MasteringPanel({
  className,
  master,
  onChange,
  analyser,
  left,
  right,
  sampleRate,
  theme,
  getGainReduction,
  onExport,
  exporting,
  roughFreqs,
}: {
  className?: string;
  master: MasterParams;
  onChange: (patch: Partial<MasterParams>) => void;
  analyser: AnalyserNode | null;
  left: AnalyserNode | null;
  right: AnalyserNode | null;
  sampleRate: number;
  theme: Theme;
  getGainReduction: () => number;
  onExport: (target: StudioExport) => void;
  exporting: StudioExport | null;
  roughFreqs: number[];
}) {
  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="mastering-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Engineer mode · loudness chain</span>
          <h2 className="card-title" id="mastering-title">
            Mastering Rack &amp; Metering
          </h2>
          <p className="card-sub">EQ, glue compression, Haas width, tape colour and a brickwall ceiling.</p>
        </div>
        <div className="head-actions">
          <label className="ab-toggle">
            <span>A/B bypass</span>
            <button
              type="button"
              className="switch"
              aria-pressed={master.bypass}
              aria-label="Toggle mastering bypass"
              onClick={() => onChange({ bypass: !master.bypass })}
            />
          </label>
        </div>
      </div>

      <LufsDisplay analyser={analyser} sampleRate={sampleRate} />

      <div className="mastering-layout">
        <div>
          <p className="section-label">
            <Icon name="sliders" size={12} />
            Signal chain
          </p>
          <div className="rack">
            {(
              [
                ['EQ · low', 'eqLow', -12, 12, 0.5, 'Low shelf gain'],
                ['EQ · mid', 'eqMid', -12, 12, 0.5, 'Mid bell gain'],
                ['EQ · high', 'eqHigh', -12, 12, 0.5, 'High shelf gain'],
                ['Glue thresh', 'compThreshold', -40, 0, 1, 'Compressor threshold'],
                ['Glue ratio', 'compRatio', 1, 12, 0.1, 'Compressor ratio'],
                ['Stereo width', 'width', 0, 1, 0.01, 'Haas stereo width'],
                ['Tape drive', 'drive', 0, 1, 0.01, 'Tape saturation drive'],
                ['Limiter ceil', 'limiterCeiling', -6, 0, 0.1, 'Limiter ceiling'],
              ] as const
            ).map(([label, key, min, max, step, aria]) => (
              <div className="rack-unit" key={key}>
                <span className="rack-name">{label}</span>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={master[key]}
                  aria-label={aria}
                  style={rangeStyle(master[key], min, max)}
                  onChange={(event) => onChange({ [key]: Number(event.target.value) })}
                />
                <span className="val">
                  {key === 'width' || key === 'drive'
                    ? `${Math.round(master[key] * 100)}%`
                    : `${formatSigned(master[key])}${key === 'compRatio' ? ':1' : key === 'compThreshold' || key === 'limiterCeiling' ? ' dB' : ' dB'}`}
                </span>
              </div>
            ))}
            <div className="rack-unit">
              <span className="rack-name">Gain red.</span>
              <GainReduction getValue={getGainReduction} />
            </div>
          </div>
        </div>

        <div className="control-stack">
          <div className="viz-pair">
            <Goniometer left={left} right={right} theme={theme} />
            <Waterfall analyser={analyser} theme={theme} />
          </div>
          <div className="control-stack" style={{ gap: 6 }}>
            <LevelMeter analyser={left} label="L" />
            <LevelMeter analyser={right} label="R" />
          </div>
          <RoughnessMeter freqs={roughFreqs} />
          <div className="readout-grid">
            <Readout label="Sample rate" value={(sampleRate / 1000).toFixed(1)} unit="kHz" />
            <Readout label="Harmony" value="TS" unit="fallback" />
            <Readout label="Bounce" value="Offline" unit="ctx" />
            <Readout label="Ceiling" value={master.limiterCeiling.toFixed(1)} unit="dBTP" />
          </div>
        </div>
      </div>

      <hr className="divider" />
      <div className="card-head" style={{ marginBottom: 8 }}>
        <div>
          <p className="section-label" style={{ margin: 0 }}>
            <Icon name="download" size={12} />
            Bounce · stems · MIDI
          </p>
          <p className="hint">Four bars, normalized 16-bit WAV at 44.1 kHz.</p>
        </div>
      </div>
      <div className="btn-row">
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onExport('master')}
          disabled={exporting !== null}
        >
          <Icon name="fileAudio" size={13} />
          {exporting === 'master' ? 'Rendering…' : 'Bounce master WAV'}
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => onExport('mp3')}
          disabled={exporting !== null}
          title="192 kbps MP3 via lamejs"
        >
          <Icon name="download" size={13} />
          {exporting === 'mp3' ? 'Encoding…' : 'MP3'}
        </button>
        {(['drums', 'bass', 'chords', 'melody'] as ExportTarget[]).map((target) => (
          <button
            key={target}
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => onExport(target)}
            disabled={exporting !== null}
          >
            {exporting === target ? '…' : `${EXPORT_LABELS[target]} .wav`}
          </button>
        ))}
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => onExport('midi')}
          disabled={exporting !== null}
        >
          <Icon name="fileMidi" size={13} />
          Multi-track MIDI
        </button>
      </div>
    </section>
  );
}
