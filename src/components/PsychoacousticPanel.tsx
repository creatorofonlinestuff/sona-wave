import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Gauge, Headphones, Speaker, Timer, Volume2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Slider,
  Tooltip,
  TooltipProvider,
} from './kit';
import {
  LISTENING_SCENARIOS,
  compensationFor,
  createEqualLoudnessNode,
  iso226Contour,
  type EqualLoudnessHandle,
  type ListeningScenario,
} from '../lib/dsp/equalLoudness';
import { simulateSchedulingGuard } from '../lib/audio/workletGuard';

const SCENARIO_ORDER: ListeningScenario[] = [
  'late-night-headphones',
  'living-room-speakers',
  'car',
  'studio',
];

const CONTOUR_FREQUENCIES = [63, 1000, 3150, 10000];

function responsePath(points: Array<{ frequency: number; db: number }>): string {
  const width = 320;
  const height = 72;
  const span = Math.log10(20000 / 20);
  return points
    .map((point, index) => {
      const x = (Math.log10(Math.max(20, point.frequency) / 20) / span) * width;
      const y = height / 2 - (Math.max(-12, Math.min(12, point.db)) / 12) * (height / 2 - 4);
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/**
 * Mastering-mode listening room: ISO 226:2023 equal-loudness shelves that
 * follow the playback gain slider, plus the deterministic zero-dropout guard
 * metrics for the Studio HUD.
 */
export function PsychoacousticPanel({ className }: { className?: string }) {
  const [gainDb, setGainDb] = useState(-18);
  const [referencePhon, setReferencePhon] = useState(80);
  const [scenario, setScenario] = useState<ListeningScenario>('late-night-headphones');
  const [previewing, setPreviewing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const previewRef = useRef<{ context: AudioContext; osc: OscillatorNode; handle: EqualLoudnessHandle } | null>(null);

  const compensation = useMemo(
    () => compensationFor({ referencePhon, playbackGainDb: gainDb, scenario }),
    [gainDb, referencePhon, scenario],
  );
  const guard = useMemo(() => simulateSchedulingGuard(7), []);
  const referenceContour = useMemo(
    () => iso226Contour(compensation.referencePhon, CONTOUR_FREQUENCIES),
    [compensation.referencePhon],
  );
  const playbackContour = useMemo(
    () => iso226Contour(compensation.playbackPhon, CONTOUR_FREQUENCIES),
    [compensation.playbackPhon],
  );
  const preset = LISTENING_SCENARIOS[scenario];

  const stopPreview = useCallback(() => {
    const current = previewRef.current;
    if (!current) return;
    previewRef.current = null;
    try {
      current.osc.stop();
    } catch {
      /* already stopped */
    }
    current.handle.dispose();
    void current.context.close();
    setPreviewing(false);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  useEffect(() => {
    previewRef.current?.handle.setPlaybackGainDb(gainDb);
  }, [gainDb]);

  useEffect(() => {
    previewRef.current?.handle.setScenario(scenario);
  }, [scenario]);

  useEffect(() => {
    // The reference loudness is fixed when the chain is built; restart the
    // preview rather than leaving it tuned to a stale reference.
    stopPreview();
  }, [referencePhon, stopPreview]);

  const togglePreview = (): void => {
    if (previewRef.current) {
      stopPreview();
      setStatus(null);
      return;
    }
    if (typeof window === 'undefined') return;
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      setStatus('Web Audio unavailable · the compensation readout still updates');
      return;
    }
    try {
      const context = new Ctor();
      const handle = createEqualLoudnessNode(context, { playbackGainDb: gainDb, scenario });
      if (!handle) {
        void context.close();
        setStatus('Could not build the compensation chain');
        return;
      }
      const osc = context.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 110;
      const level = context.createGain();
      level.gain.value = 0.05;
      osc.connect(level).connect(handle.input);
      handle.output.connect(context.destination);
      osc.start();
      previewRef.current = { context, osc, handle };
      setPreviewing(true);
      setStatus('Previewing a 110 Hz tone through the live shelves · move the slider to retune');
    } catch {
      setStatus('Could not start the preview');
    }
  };

  return (
    <TooltipProvider>
      <section className={`card ${className ?? ''}`} aria-labelledby="psychoacoustic-title">
        <div className="card-head">
          <div>
            <span className="eyebrow">ISO 226:2023 · equal-loudness mastering</span>
            <h2 className="card-title" id="psychoacoustic-title">
              Psychoacoustic Listening Room
            </h2>
            <p className="card-sub">
              The same mix should keep its tonal balance from late-night headphones to a living-room
              speaker. The low shelf and presence bell follow the playback gain using the ISO 226
              loudness contours, and the guard HUD tracks scheduling margin.
            </p>
          </div>
          <div className="badge-row">
            <Badge variant={compensation.lowShelfDb >= 0 ? 'accent' : 'outline'}>
              <Headphones size={10} /> low {compensation.lowShelfDb.toFixed(1)} dB
            </Badge>
            <Badge variant={compensation.presenceDb >= 0 ? 'ok' : 'outline'}>
              <Volume2 size={10} /> presence {compensation.presenceDb.toFixed(1)} dB
            </Badge>
            <Badge variant={guard.health === 'locked' ? 'ok' : guard.health === 'drifting' ? 'warn' : 'outline'}>
              <Gauge size={10} /> guard {guard.health}
            </Badge>
          </div>
        </div>

        <div className="lab-stem-grid">
          <Slider
            aria-label="Playback gain"
            min={-40}
            max={6}
            step={1}
            value={[gainDb]}
            onValueChange={([value]) => setGainDb(value)}
            label="Playback gain"
            valueLabel={`${gainDb > 0 ? '+' : ''}${gainDb} dB · ${Math.round(compensation.playbackPhon)} phon`}
          />
          <Slider
            aria-label="Reference loudness"
            min={60}
            max={90}
            step={1}
            value={[referencePhon]}
            onValueChange={([value]) => setReferencePhon(value)}
            label="Mastering reference"
            valueLabel={`${Math.round(compensation.referencePhon)} phon`}
          />
        </div>

        <div className="btn-row" role="group" aria-label="Listening scenario" style={{ marginTop: 8 }}>
          {SCENARIO_ORDER.map((id) => (
            <Button
              key={id}
              size="sm"
              variant={scenario === id ? 'default' : 'soft'}
              aria-pressed={scenario === id}
              onClick={() => setScenario(id)}
            >
              {id === 'late-night-headphones' ? <Headphones size={11} /> : <Speaker size={11} />}
              {LISTENING_SCENARIOS[id].label}
            </Button>
          ))}
          <Tooltip label={previewing ? 'Stop the compensation preview' : 'Hear the shelves on a 110 Hz tone'}>
            <Button size="sm" variant="outline" onClick={togglePreview}>
              {previewing ? 'Stop preview' : 'Preview EQ'}
            </Button>
          </Tooltip>
        </div>
        <p className="hint">
          {preset.description} Reference {Math.round(compensation.referencePhon)} phon, listening at{' '}
          {Math.round(compensation.playbackPhon)} phon.{status ? ` ${status}.` : ''}
        </p>

        <div className="mastering-layout" style={{ marginTop: 10 }}>
          <Card>
            <CardHeader>
              <CardTitle>
                <Activity size={13} /> Compensation response
              </CardTitle>
              <CardDescription>
                105 Hz low shelf · 3.2 kHz presence · zero at 1 kHz by definition
              </CardDescription>
            </CardHeader>
            <CardContent>
              <svg
                className="lab-spark"
                viewBox="0 0 320 72"
                preserveAspectRatio="none"
                role="img"
                aria-label="Equal-loudness compensation response"
              >
                <line x1={0} y1={36} x2={320} y2={36} className="lab-waveform-axis" />
                <path d={responsePath(compensation.curve)} />
              </svg>
              <div className="badge-row">
                <Badge variant="accent">low shelf {compensation.lowShelfDb.toFixed(2)} dB</Badge>
                <Badge variant="cool">presence {compensation.presenceDb.toFixed(2)} dB</Badge>
                <Badge variant="outline">105 Hz / 3.2 kHz</Badge>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                <Gauge size={13} /> Zero-dropout guard
              </CardTitle>
              <CardDescription>
                Look-ahead scheduling margins from the render-quantum deadline model
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="badge-row">
                <Badge variant={guard.underruns === 0 ? 'ok' : 'warn'}>
                  {guard.underruns} underruns
                </Badge>
                <Badge variant="accent">p95 {guard.p95JitterMs.toFixed(1)} ms</Badge>
                <Badge variant="cool">max {guard.maxJitterMs.toFixed(1)} ms</Badge>
                <Badge variant="outline">
                  <Timer size={10} /> {guard.recommendedLookaheadMs} ms lookahead
                </Badge>
                <Badge variant={guard.lateTicks === 0 ? 'ok' : 'warn'}>{guard.lateTicks} late</Badge>
              </div>
              <p className="hint">
                {guard.ticks} scheduled blocks · mean |jitter| {guard.meanJitterMs.toFixed(1)} ms ·
                drift {guard.driftMs >= 0 ? '+' : ''}
                {guard.driftMs.toFixed(1)} ms · the AudioWorklet bridge is optional and falls back to
                the main-thread look-ahead queue.
              </p>
            </CardContent>
          </Card>
        </div>

        <div className="badge-row" style={{ marginTop: 10 }}>
          {referenceContour.map((point, index) => (
            <Badge key={point.frequency} variant="outline">
              {point.frequency} Hz · {point.spl.toFixed(1)} → {playbackContour[index].spl.toFixed(1)} dB
            </Badge>
          ))}
        </div>
      </section>
    </TooltipProvider>
  );
}
