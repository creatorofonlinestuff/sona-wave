import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Triangle,
  Calculator,
  CircleCheck,
  Info,
  MonitorCog,
  AudioLines,
  RefreshCw,
  Wrench,
  Zap,
} from 'lucide-react';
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
import { Badge, Popover, PopoverContent, PopoverTrigger, Tabs, TabsContent, TabsList, TabsTrigger } from './kit';
import { Readout } from './ui';

type Tab = 'music' | 'studio';

const SEVERITY_META: Record<
  string,
  { label: string; variant: 'ok' | 'warn' | 'danger' | 'cool'; icon: typeof CircleCheck }
> = {
  ok: { label: 'Pass', variant: 'ok', icon: CircleCheck },
  info: { label: 'Note', variant: 'cool', icon: Info },
  warn: { label: 'Watch', variant: 'warn', icon: Triangle },
  fix: { label: 'Fix', variant: 'danger', icon: Wrench },
};

const STATUS_META: Record<string, { label: string; variant: 'ok' | 'warn' | 'danger' | 'cool' }> = {
  ok: { label: 'Pass', variant: 'ok' },
  info: { label: 'Note', variant: 'cool' },
  warn: { label: 'Watch', variant: 'warn' },
  fail: { label: 'Fix', variant: 'danger' },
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

  const issueSummary = useMemo(() => {
    const counts = { pass: 0, note: 0, watch: 0, fix: 0 };
    for (const issue of issues) {
      if (issue.severity === 'ok') counts.pass += 1;
      else if (issue.severity === 'info') counts.note += 1;
      else if (issue.severity === 'warn') counts.watch += 1;
      else counts.fix += 1;
    }
    return counts;
  }, [issues]);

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
    <section className={`card check-card ${className ?? ''}`} aria-labelledby="check-title">
      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)} className="sw-tabs">
        <div className="card-head">
          <div>
            <span className="eyebrow">Audit · diagnostics</span>
            <h2 className="card-title" id="check-title">
              Music Check &amp; Studio IT
            </h2>
            <p className="card-sub">
              Plain-language advice with the math tucked behind a popover.
            </p>
          </div>
          <div className="head-actions">
            <TabsList aria-label="Check mode">
              <TabsTrigger value="music">
                <AudioLines /> Music
              </TabsTrigger>
              <TabsTrigger value="studio">
                <MonitorCog /> Studio IT
              </TabsTrigger>
            </TabsList>
          </div>
        </div>

        <TabsContent value="music">
          <div className="diag-summary" aria-label="Diagnostic summary">
            <Badge variant="ok">
              <CircleCheck /> {issueSummary.pass} pass
            </Badge>
            <Badge variant="cool">
              <Info /> {issueSummary.note} note
            </Badge>
            <Badge variant="warn">
              <Triangle /> {issueSummary.watch} watch
            </Badge>
            <Badge variant="danger">
              <Wrench /> {issueSummary.fix} fix
            </Badge>
            <span className="diag-summary-note mono">
              {getScale(scaleId).name} · Sa {rootMidi}
            </span>
          </div>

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

          <div className="diag-list">
            {issues.map((issue, index) => {
              const meta = SEVERITY_META[issue.severity] ?? SEVERITY_META.info;
              const SeverityIcon = meta.icon;
              return (
                <article
                  className={`diag-card diag-card--${issue.severity}`}
                  key={`${issue.id}-${index}`}
                >
                  <span className="diag-icon" aria-hidden="true">
                    <SeverityIcon size={13} />
                  </span>
                  <div className="diag-main">
                    <div className="diag-head">
                      <strong>{issue.title}</strong>
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                    </div>
                    <p>{issue.detail}</p>
                    {issue.how ? (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button type="button" className="diag-how">
                            <Calculator size={11} />
                            How this is calculated
                          </button>
                        </PopoverTrigger>
                        <PopoverContent align="start">
                          <p className="sw-popover-title">How this is calculated</p>
                          <p>{issue.how}</p>
                        </PopoverContent>
                      </Popover>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        </TabsContent>

        <TabsContent value="studio">
          <div className="btn-row" style={{ marginBottom: 10 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                runChecks();
                onChecked?.();
              }}
            >
              <RefreshCw size={12} /> Run check
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void checkApis()}
              disabled={apiChecking}
            >
              <Activity size={12} /> {apiChecking ? 'Checking…' : 'Check APIs'}
            </button>
            <button type="button" className="btn btn-soft btn-sm" onClick={onRepair}>
              <Zap size={12} /> Repair studio
            </button>
          </div>

          <div className="diag-list">
            {checks.map((check) => {
              const meta = STATUS_META[check.status] ?? STATUS_META.info;
              return (
                <article className={`diag-card diag-card--${check.status}`} key={check.id}>
                  <span className="diag-icon" aria-hidden="true">
                    {check.status === 'ok' ? (
                      <CircleCheck size={13} />
                    ) : check.status === 'fail' ? (
                      <Wrench size={13} />
                    ) : check.status === 'warn' ? (
                      <Triangle size={13} />
                    ) : (
                      <Info size={13} />
                    )}
                  </span>
                  <div className="diag-main">
                    <div className="diag-head">
                      <strong>{check.label}</strong>
                      <Badge variant={meta.variant}>{meta.label}</Badge>
                    </div>
                    <p>{check.detail}</p>
                    {check.fix ? <p className="check-fix">{check.fix}</p> : null}
                  </div>
                </article>
              );
            })}
          </div>
          <p className="hint" style={{ marginTop: 8 }}>
            Checks cover the Web Audio clock, MIDI, network, storage and the lookahead transport.
          </p>
        </TabsContent>
      </Tabs>
    </section>
  );
}
