import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { averageSpectrum } from '../lib/analysis';
import { Arrangement } from '../lib/producer';
import { getScale } from '../lib/harmony';
import { computeLoudness, formatDb, formatLufs } from '../lib/lufs';
import {
  MixStats,
  checkHarmony,
  checkMelody,
  checkMix,
  emptyMixStats,
  spectralBands,
} from '../lib/musicCheck';
import { StudioCheck, runStudioChecks } from '../lib/itCheck';
import { Icon } from './Icon';
import { Readout } from './ui';

type Tab = 'music' | 'studio';

const SEVERITY_LABEL: Record<string, string> = {
  ok: 'Pass',
  info: 'Note',
  warn: 'Watch',
  fix: 'Fix',
};

export function MusicCheckPanel({
  className,
  arrangement,
  scaleId,
  rootMidi,
  analyser,
  left,
  right,
  sampleRate,
  audioState,
  baseLatency,
  playing,
  paletteCount,
  onRepair,
  onChecked,
}: {
  className?: string;
  arrangement: Arrangement;
  scaleId: string;
  rootMidi: number;
  analyser: AnalyserNode | null;
  left: AnalyserNode | null;
  right: AnalyserNode | null;
  sampleRate: number;
  audioState: string;
  baseLatency: number;
  playing: boolean;
  paletteCount: number;
  onRepair: () => void;
  onChecked?: () => void;
}) {
  const [tab, setTab] = useState<Tab>('music');
  const [mix, setMix] = useState<MixStats>(() => emptyMixStats());
  const [checks, setChecks] = useState<StudioCheck[]>([]);
  const [apiReachable, setApiReachable] = useState<boolean | null>(null);
  const [apiChecking, setApiChecking] = useState(false);
  const lufsHistory = useRef<number[]>([]);

  useEffect(() => {
    if (!analyser) return;
    const mono = new Float32Array(analyser.fftSize);
    const leftData = left ? new Uint8Array(left.fftSize) : null;
    const rightData = right ? new Uint8Array(right.fftSize) : null;

    const id = window.setInterval(() => {
      analyser.getFloatTimeDomainData(mono);
      const loudness = computeLoudness([mono], sampleRate);
      if (!Number.isFinite(loudness.integratedLufs)) return;
      lufsHistory.current.push(loudness.integratedLufs);
      if (lufsHistory.current.length > 24) lufsHistory.current.shift();
      const energies = lufsHistory.current.map((value) =>
        Math.pow(10, (value + 0.691) / 10),
      );
      const integrated =
        -0.691 + 10 * Math.log10(energies.reduce((a, b) => a + b, 0) / energies.length + 1e-20);
      const recent = lufsHistory.current.slice(-5);
      const recentEnergies = recent.map((value) => Math.pow(10, (value + 0.691) / 10));
      const shortTerm =
        -0.691 +
        10 * Math.log10(recentEnergies.reduce((a, b) => a + b, 0) / recentEnergies.length + 1e-20);

      let correlation = 0;
      if (left && right && leftData && rightData) {
        left.getByteTimeDomainData(leftData);
        right.getByteTimeDomainData(rightData);
        let lr = 0;
        let ll = 0;
        let rr = 0;
        for (let i = 0; i < leftData.length; i++) {
          const l = (leftData[i] - 128) / 128;
          const r = (rightData[i] - 128) / 128;
          lr += l * r;
          ll += l * l;
          rr += r * r;
        }
        correlation = lr / (Math.sqrt(ll * rr) + 1e-9);
      }

      setMix({
        momentaryLufs: loudness.integratedLufs,
        shortTermLufs: shortTerm,
        integratedLufs: integrated,
        truePeakDbtp: loudness.truePeakDbtp,
        correlation,
        crestFactor: Math.max(0, loudness.truePeakDbtp - integrated),
        bands: spectralBands(averageSpectrum(mono, sampleRate, 48)),
      });
    }, 500);

    return () => window.clearInterval(id);
  }, [analyser, left, right, sampleRate]);

  const issues = useMemo(
    () => [
      ...checkHarmony(arrangement.progression, {
        scale: getScale(scaleId),
        tonicMidi: rootMidi,
      }),
      ...checkMelody(arrangement.melody),
      ...checkMix(mix),
    ],
    [arrangement, scaleId, rootMidi, mix],
  );

  const runChecks = useCallback(() => {
    const midiSupported =
      typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator;
    setChecks(
      runStudioChecks({
        audioState,
        sampleRate,
        baseLatency,
        midiSupported,
        online: typeof navigator === 'undefined' ? true : navigator.onLine,
        storage: typeof window === 'undefined' ? null : window.localStorage,
        playing,
        apiReachable,
        paletteCount,
      }),
    );
  }, [audioState, sampleRate, baseLatency, playing, apiReachable, paletteCount]);

  useEffect(() => {
    if (tab === 'studio') runChecks();
  }, [tab, runChecks]);

  const checkApis = async () => {
    setApiChecking(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    try {
      const response = await fetch(
        'https://musicbrainz.org/ws/2/artist?query=raga&fmt=json&limit=1',
        { signal: controller.signal },
      );
      setApiReachable(response.ok);
    } catch {
      setApiReachable(false);
    } finally {
      window.clearTimeout(timer);
      setApiChecking(false);
    }
  };

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="check-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Audit · diagnostics</span>
          <h2 className="card-title" id="check-title">
            Music Check &amp; Studio IT
          </h2>
          <p className="card-sub">Plain-language advice with the math tucked behind a disclosure.</p>
        </div>
        <div className="head-actions">
          <div className="segmented" role="group" aria-label="Check mode">
            <button type="button" aria-pressed={tab === 'music'} onClick={() => setTab('music')}>
              Music
            </button>
            <button type="button" aria-pressed={tab === 'studio'} onClick={() => setTab('studio')}>
              Studio IT
            </button>
          </div>
        </div>
      </div>

      {tab === 'music' ? (
        <>
          <div className="readout-grid">
            <Readout label="Integrated" value={formatLufs(mix.integratedLufs)} unit="LUFS" />
            <Readout label="Short term" value={formatLufs(mix.shortTermLufs)} unit="LUFS" />
            <Readout label="True peak" value={formatDb(mix.truePeakDbtp)} unit="dBTP" />
            <Readout
              label="Phase"
              value={mix.correlation.toFixed(2)}
              unit={mix.correlation < 0 ? 'mono risk' : 'corr'}
            />
            <Readout label="Crest" value={mix.crestFactor.toFixed(1)} unit="dB" />
            <Readout label="Low bands" value={Math.round((mix.bands.sub + mix.bands.low) * 100)} unit="%" />
          </div>

          <div className="check-list" style={{ marginTop: 12 }}>
            {issues.map((issue, index) => (
              <div className={`check-item check-item--${issue.severity}`} key={`${issue.id}-${index}`}>
                <span className="check-dot" aria-hidden="true" />
                <div>
                  <div className="check-head">
                    <strong>{issue.title}</strong>
                    <span>{SEVERITY_LABEL[issue.severity]}</span>
                  </div>
                  <p>{issue.detail}</p>
                  {issue.how ? (
                    <details className="math-details">
                      <summary>How this is calculated</summary>
                      <p className="hint">{issue.how}</p>
                    </details>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="btn-row" style={{ marginBottom: 10 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                runChecks();
                onChecked?.();
              }}
            >
              <Icon name="refresh" size={12} /> Run check
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void checkApis()}
              disabled={apiChecking}
            >
              <Icon name="activity" size={12} /> {apiChecking ? 'Checking…' : 'Check APIs'}
            </button>
            <button type="button" className="btn btn-soft btn-sm" onClick={onRepair}>
              <Icon name="zap" size={12} /> Repair studio
            </button>
          </div>

          <div className="check-list">
            {checks.map((check) => (
              <div className={`check-item check-item--${check.status}`} key={check.id}>
                <span className="check-dot" aria-hidden="true" />
                <div>
                  <div className="check-head">
                    <strong>{check.label}</strong>
                    <span>{check.status}</span>
                  </div>
                  <p>{check.detail}</p>
                  {check.fix ? <p className="check-fix">{check.fix}</p> : null}
                </div>
              </div>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 8 }}>
            Checks cover the Web Audio clock, MIDI, network, storage and the lookahead transport.
          </p>
        </>
      )}
    </section>
  );
}
