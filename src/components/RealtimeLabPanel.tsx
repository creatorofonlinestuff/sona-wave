import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  Gauge,
  Lock,
  Radio,
  ScanLine,
  Scissors,
  Sparkles,
  Timer,
  Unlock,
  Waves,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ScrollArea,
  Slider,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Tooltip,
  TooltipProvider,
} from './kit';
import { computeLoudness, formatDb, formatLufs } from '../lib/lufs';
import { compressionRatio, compressWaveform, seekWaveform, decompressEnvelope } from '../lib/dsp/eliasWaveform';
import { simulateJitterBuffer } from '../lib/dsp/kalmanAbr';
import { cqt, isolateStems, phaseVocoderPitchShift } from '../lib/dsp/cqtNmf';
import { analyzePitchKey } from '../lib/dsp/pitchKeyDetector';
import { spectralPeakConcentration } from '../lib/dsp/phaseLockedVocoder';
import { fft } from '../lib/dsp/fft';
import {
  buildHarmonicRadioGraph,
  describeTransition,
  harmonicRadioQueue,
} from '../lib/audio/spectralRadio';
import { planBeatCrossfade } from '../lib/audio/beatCrossfader';
import { estimateClockOffset } from '../lib/sync/deltaCrdt';
import { StreamTelemetry } from '../lib/sync/sketches';
import { mulberry32 } from '../lib/random';

const DEMO_RATE = 22050;

/** Deterministic synth-groove used by the lab when no audio is playing. */
function demoGroove(seconds: number, sampleRate: number): Float32Array {
  const length = Math.floor(seconds * sampleRate);
  const out = new Float32Array(length);
  const random = mulberry32(7);
  const bpm = 96;
  const beat = 60 / bpm;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const beatPhase = (t % beat) / beat;
    if (beatPhase < 0.2) {
      const frequency = 58 - 26 * beatPhase;
      out[i] += Math.sin(2 * Math.PI * frequency * t) * Math.exp(-beatPhase * 18) * 0.72;
    }
    const bassDegree = [0, 3, 5, 7][Math.floor(t / beat) % 4];
    out[i] += Math.sin(2 * Math.PI * (98 + bassDegree * 6) * t) * 0.16;
    const note = [0, 4, 7, 11, 9][Math.floor(t / (beat / 2)) % 5];
    const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t);
    out[i] += Math.sin(2 * Math.PI * 330 * Math.pow(2, note / 12) * vibrato * t) * 0.07 *
      (0.55 + 0.45 * Math.sin(2 * Math.PI * 0.7 * t));
    if (Math.floor(t / (beat / 2)) % 2 === 0) {
      const hatPhase = (t % (beat / 2)) / (beat / 2);
      out[i] += (random() * 2 - 1) * 0.06 * Math.exp(-hatPhase * 26);
    }
  }
  return out;
}

const RADIO_ENTRIES = [
  { id: 'yaman', label: 'Yaman Dawn', camelot: '8B', bpm: 66, energy: 0.55 },
  { id: 'bhairav', label: 'Bhairav Lantern', camelot: '8A', bpm: 72, energy: 0.5 },
  { id: 'malkauns', label: 'Malkauns Tunnel', camelot: '7A', bpm: 84, energy: 0.72 },
  { id: 'dorian', label: 'Dorian Drift', camelot: '9A', bpm: 96, energy: 0.65 },
  { id: 'mixolydian', label: 'Mixolydian Wire', camelot: '9B', bpm: 108, energy: 0.78 },
  { id: 'lydian', label: 'Lydian Glass', camelot: '10B', bpm: 112, energy: 0.6 },
  { id: 'phrygian', label: 'Phrygian Kiln', camelot: '6A', bpm: 120, energy: 0.85 },
  { id: 'hirajoshi', label: 'Hirajoshi Bloom', camelot: '5A', bpm: 88, energy: 0.58 },
  { id: 'whole-tone', label: 'Whole-Tone Haze', camelot: '11B', bpm: 76, energy: 0.44 },
  { id: 'bebop', label: 'Bebop Brass', camelot: '10A', bpm: 132, energy: 0.8 },
];

const RADIO = buildHarmonicRadioGraph(RADIO_ENTRIES);

const DEMO_SAMPLES = demoGroove(1, DEMO_RATE);
const DEMO_MIX = demoGroove(0.5, DEMO_RATE);

function WaveformPath({ envelope, buckets, width = 640, height = 96 }: {
  envelope: Float32Array;
  buckets: number;
  width?: number;
  height?: number;
}) {
  const path = useMemo(() => {
    if (buckets === 0) return '';
    const mid = height / 2;
    const scale = height / 2 - 2;
    const top: string[] = [];
    const bottom: string[] = [];
    for (let bucket = 0; bucket < buckets; bucket++) {
      const x = (bucket / Math.max(1, buckets - 1)) * width;
      const min = envelope[bucket * 2] ?? 0;
      const max = envelope[bucket * 2 + 1] ?? 0;
      top.push(`${bucket === 0 ? 'M' : 'L'}${x.toFixed(1)},${(mid - max * scale).toFixed(1)}`);
      bottom.push(`L${x.toFixed(1)},${(mid - min * scale).toFixed(1)}`);
    }
    return `${top.join(' ')} ${bottom.reverse().join(' ')} Z`;
  }, [envelope, buckets, width, height]);
  return (
    <svg
      className="lab-waveform"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label="High definition waveform envelope"
    >
      <line x1={0} y1={height / 2} x2={width} y2={height / 2} className="lab-waveform-axis" />
      <path d={path} className="lab-waveform-fill" />
    </svg>
  );
}

function magnitudeSpectrum(samples: Float32Array, frameSize = 4096): Float64Array {
  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);
  for (let i = 0; i < frameSize; i++) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / frameSize);
    re[i] = (samples[i] ?? 0) * window;
  }
  fft(re, im);
  return Float64Array.from({ length: frameSize / 2 }, (_, bin) => Math.hypot(re[bin], im[bin]));
}

function parseHexColor(value: string, fallback: [number, number, number]): [number, number, number] {
  const match = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return fallback;
  const int = Number.parseInt(match[1], 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

interface SpectrogramData {
  magnitudes: Float32Array;
  frames: number;
  bins: number;
}

/**
 * 60 fps canvas scope: a pre-rendered CQ-mel spectrogram image scrolled by a
 * playhead plus a Lissajous mid/side goniometer. The rAF loop only blits one
 * image and strokes ~640 points per frame; no per-frame allocation.
 */
function ScopeVisualizer({
  spectrogram,
  stereo,
}: {
  spectrogram: SpectrogramData;
  stereo: { left: Float32Array; right: Float32Array };
}) {
  const spectrogramRef = useRef<HTMLCanvasElement | null>(null);
  const goniometerRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const spectrogramCanvas = spectrogramRef.current;
    const goniometerCanvas = goniometerRef.current;
    if (!spectrogramCanvas || !goniometerCanvas) return;
    const spectrogramContext = spectrogramCanvas.getContext('2d');
    const goniometerContext = goniometerCanvas.getContext('2d');
    if (!spectrogramContext || !goniometerContext) return; // jsdom has no 2D context

    const { frames, bins, magnitudes } = spectrogram;
    if (frames === 0 || bins === 0) return;
    const computed = getComputedStyle(spectrogramCanvas);
    const accent = parseHexColor(computed.getPropertyValue('--accent-primary'), [107, 29, 47]);
    const base = parseHexColor(computed.getPropertyValue('--bg-inset'), [236, 230, 221]);
    const cool = parseHexColor(computed.getPropertyValue('--accent-cool'), [15, 118, 110]);
    const border = parseHexColor(computed.getPropertyValue('--border-strong'), [211, 202, 189]);

    let maximum = 0;
    for (const value of magnitudes) if (value > maximum) maximum = value;
    const offscreen = document.createElement('canvas');
    offscreen.width = frames;
    offscreen.height = bins;
    const offscreenContext = offscreen.getContext('2d');
    if (!offscreenContext) return;
    const image = offscreenContext.createImageData(frames, bins);
    const scale = Math.log1p(maximum * 12) || 1;
    for (let frame = 0; frame < frames; frame++) {
      for (let bin = 0; bin < bins; bin++) {
        const intensity = Math.log1p(magnitudes[frame * bins + bin] * 12) / scale;
        const at = ((bins - 1 - bin) * frames + frame) * 4;
        image.data[at] = base[0] + (accent[0] - base[0]) * intensity;
        image.data[at + 1] = base[1] + (accent[1] - base[1]) * intensity;
        image.data[at + 2] = base[2] + (accent[2] - base[2]) * intensity;
        image.data[at + 3] = 255;
      }
    }
    offscreenContext.putImageData(image, 0, 0);

    let raf = 0;
    let playhead = 0;
    let offset = 0;
    const points = 640;
    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const spectrogramBox = spectrogramCanvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(spectrogramBox.width * dpr));
      const height = Math.max(1, Math.round(spectrogramBox.height * dpr));
      if (spectrogramCanvas.width !== width) spectrogramCanvas.width = width;
      if (spectrogramCanvas.height !== height) spectrogramCanvas.height = height;
      spectrogramContext.clearRect(0, 0, width, height);
      spectrogramContext.imageSmoothingEnabled = false;
      spectrogramContext.drawImage(offscreen, 0, 0, width, height);
      playhead = (playhead + 0.0022) % 1;
      spectrogramContext.fillStyle = `rgb(${cool[0]},${cool[1]},${cool[2]})`;
      spectrogramContext.fillRect(playhead * width, 0, Math.max(1, 1.5 * dpr), height);

      const goniometerBox = goniometerCanvas.getBoundingClientRect();
      const gWidth = Math.max(1, Math.round(goniometerBox.width * dpr));
      const gHeight = Math.max(1, Math.round(goniometerBox.height * dpr));
      if (goniometerCanvas.width !== gWidth) goniometerCanvas.width = gWidth;
      if (goniometerCanvas.height !== gHeight) goniometerCanvas.height = gHeight;
      goniometerContext.clearRect(0, 0, gWidth, gHeight);
      goniometerContext.strokeStyle = `rgba(${border[0]},${border[1]},${border[2]},0.55)`;
      goniometerContext.lineWidth = Math.max(1, dpr * 0.75);
      goniometerContext.beginPath();
      goniometerContext.moveTo(gWidth / 2 - 10 * dpr, gHeight / 2);
      goniometerContext.lineTo(gWidth / 2 + 10 * dpr, gHeight / 2);
      goniometerContext.moveTo(gWidth / 2, gHeight / 2 - 10 * dpr);
      goniometerContext.lineTo(gWidth / 2, gHeight / 2 + 10 * dpr);
      goniometerContext.stroke();

      const radius = Math.min(gWidth, gHeight) / 2 - 8 * dpr;
      const length = Math.min(stereo.left.length, stereo.right.length);
      goniometerContext.beginPath();
      for (let i = 0; i < points && length > 0; i++) {
        const index = (offset + i) % length;
        const mid = (stereo.left[index] + stereo.right[index]) / Math.SQRT2;
        const side = (stereo.left[index] - stereo.right[index]) / Math.SQRT2;
        const x = gWidth / 2 + side * radius;
        const y = gHeight / 2 - mid * radius;
        if (i === 0) goniometerContext.moveTo(x, y);
        else goniometerContext.lineTo(x, y);
      }
      goniometerContext.strokeStyle = `rgb(${cool[0]},${cool[1]},${cool[2]})`;
      goniometerContext.globalAlpha = 0.85;
      goniometerContext.stroke();
      goniometerContext.globalAlpha = 1;
      offset = (offset + 4) % Math.max(1, length);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [spectrogram, stereo]);

  return (
    <div className="lab-scope-grid">
      <figure className="lab-scope-figure">
        <figcaption>
          <span>Constant-Q mel spectrogram</span>
          <Badge variant="cool">{spectrogram.bins} bands</Badge>
        </figcaption>
        <canvas ref={spectrogramRef} className="lab-scope-canvas" aria-label="Constant-Q mel spectrogram" />
      </figure>
      <figure className="lab-scope-figure">
        <figcaption>
          <span>Lissajous stereo goniometer</span>
          <Badge variant="accent">mid / side</Badge>
        </figcaption>
        <canvas ref={goniometerRef} className="lab-scope-canvas" aria-label="Lissajous stereo phase goniometer" />
      </figure>
    </div>
  );
}

export function RealtimeLabPanel({ className }: { className?: string }) {
  const [tab, setTab] = useState('player');
  const [position, setPosition] = useState(0.32);
  const [playing, setPlaying] = useState(false);
  const [anchor, setAnchor] = useState('yaman');
  const [levels, setLevels] = useState({ vocal: 0.8, bass: 0.8, percussion: 0.8 });
  const [mutes, setMutes] = useState({ vocal: false, bass: false, percussion: false });
  const [phaseLock, setPhaseLock] = useState(true);
  const [xfadeBeats, setXfadeBeats] = useState(8);

  const packed = useMemo(
    () =>
      compressWaveform(DEMO_SAMPLES, {
        markers: [
          { bucket: 42, kind: 1 },
          { bucket: 126, kind: 1 },
          { bucket: 150, kind: 0 },
        ],
      }),
    [],
  );
  const decoded = useMemo(() => decompressEnvelope(packed), [packed]);
  const ratio = useMemo(() => compressionRatio(packed), [packed]);

  const bucket = Math.min(packed.buckets - 1, Math.max(0, Math.round(position * (packed.buckets - 1))));
  const seek = useMemo(() => seekWaveform(packed, bucket), [packed, bucket]);

  const scopeSpectrogram = useMemo<SpectrogramData>(() => {
    const analysis = cqt(DEMO_SAMPLES, DEMO_RATE, { hop: 128, maxBins: 36, fmax: 5000 });
    return { magnitudes: analysis.magnitudes, frames: analysis.frames, bins: analysis.bins };
  }, []);

  const scopeStereo = useMemo(() => {
    const left = DEMO_SAMPLES.subarray(0, Math.min(DEMO_SAMPLES.length, 11025));
    const right = new Float32Array(left.length);
    for (let i = 0; i < left.length; i++) {
      right[i] = (left[i] * 0.72 + left[Math.max(0, i - 37)] * 0.4) * 0.9;
    }
    return { left, right };
  }, []);

  const phaseShifted = useMemo(
    () => phaseVocoderPitchShift(DEMO_SAMPLES.subarray(0, 4096), 12, { phaseLock }),
    [phaseLock],
  );
  const mainLobe = useMemo(
    () => spectralPeakConcentration(magnitudeSpectrum(phaseShifted)),
    [phaseShifted],
  );

  const detection = useMemo(() => analyzePitchKey(DEMO_SAMPLES, DEMO_RATE), []);

  const crossfadePlan = useMemo(
    () => planBeatCrossfade(DEMO_SAMPLES, DEMO_MIX, DEMO_RATE, { beats: xfadeBeats }),
    [xfadeBeats],
  );

  const stems = useMemo(
    () => isolateStems(DEMO_SAMPLES.subarray(0, 4096), DEMO_RATE, { maxBins: 36, iterations: 55 }),
    [],
  );

  const pivot = useMemo(() => harmonicRadioQueue(RADIO, anchor, 6), [anchor]);

  const loudness = useMemo(() => computeLoudness([DEMO_MIX], DEMO_RATE), []);

  const jitter = useMemo(
    () => simulateJitterBuffer({ seconds: 24, burstAt: 8, burstFactor: 2.4 }),
    [],
  );
  const jitterSnapshot = jitter.samples[jitter.samples.length - 1];

  const clockSync = useMemo(() => {
    const offset = 12;
    const samples = Array.from({ length: 9 }, (_, i) => {
      const t0 = i * 100;
      const up = 18 + ((i * 7) % 13);
      const down = 17 + ((i * 5) % 11);
      const t1 = t0 + up + offset;
      const t2 = t1 + 2;
      const t3 = t2 + down - offset;
      return { t0, t1, t2, t3 };
    });
    return estimateClockOffset(samples);
  }, []);

  const telemetry = useMemo(() => {
    const stream = new StreamTelemetry(10, 256, 4);
    for (let i = 0; i < 640; i++) {
      const listener = `listener-${i % 120}`;
      stream.record(listener, [64, 128, 192, 256][i % 4], 1024);
    }
    return stream.snapshot();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setPosition((value) => (value + 0.006) % 1);
    }, 90);
    return () => window.clearInterval(id);
  }, [playing]);

  const abrPath = useMemo(() => {
    const samples = jitter.samples;
    if (samples.length === 0) return '';
    const max = Math.max(...samples.map((sample) => Math.max(sample.estimate, sample.bitrate)));
    const height = 52;
    const width = 320;
    return samples
      .map((sample, index) => {
        const x = (index / Math.max(1, samples.length - 1)) * width;
        const y = height - (sample.estimate / Math.max(1, max)) * height;
        return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [jitter]);

  return (
    <TooltipProvider>
    <section className={`card realtime-lab ${className ?? ''}`} aria-labelledby="realtime-lab-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Real-time DSP · streaming engine</span>
          <h2 className="card-title" id="realtime-lab-title">
            Low-Bandwidth Audio Lab
          </h2>
          <p className="card-sub">
            Kalman-Bucy ABR, Elias-Fano waveform, NMF stems, harmonic radio and Delta-CRDT telemetry.
          </p>
        </div>
        <div className="badge-row">
          <Badge variant="accent">
            <AudioWaveform /> {packed.bytes.length} B waveform
          </Badge>
          <Badge variant="ok">{(ratio * 100).toFixed(1)}% smaller</Badge>
          <Badge variant="cool">
            <Timer /> {pivot.elapsedMs.toFixed(2)} ms pivot
          </Badge>
          <Badge variant={jitter.underruns === 0 ? 'ok' : 'warn'}>
            {jitter.underruns} underruns
          </Badge>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="DSP lab views">
          <TabsTrigger value="player">
            <AudioWaveform size={12} /> Player
          </TabsTrigger>
          <TabsTrigger value="scope">
            <ScanLine size={12} /> Scope
          </TabsTrigger>
          <TabsTrigger value="stems">
            <Scissors size={12} /> Stems
          </TabsTrigger>
          <TabsTrigger value="radio">
            <Radio size={12} /> Harmonic radio
          </TabsTrigger>
          <TabsTrigger value="telemetry">
            <Activity size={12} /> Telemetry
          </TabsTrigger>
        </TabsList>

        <TabsContent value="player">
          <div className="lab-player">
            <div className="lab-player-head">
              <div className="btn-row">
                <Tooltip label={playing ? 'Pause the demo transport' : 'Run the demo transport'}>
                  <Button size="sm" onClick={() => setPlaying((value) => !value)}>
                    {playing ? 'Pause' : 'Play'}
                  </Button>
                </Tooltip>
                <Button
                  size="sm"
                  variant="soft"
                  onClick={() => {
                    setPlaying(false);
                    setPosition(0);
                  }}
                >
                  Rewind
                </Button>
              </div>
              <div className="badge-row">
                <Badge variant="outline">
                  seek {seek.min.toFixed(2)}…{seek.max.toFixed(2)}
                </Badge>
                <Badge variant="warm">{decoded.markers.length} markers</Badge>
                <Badge variant="cool">{packed.buckets} buckets</Badge>
              </div>
            </div>
            <WaveformPath envelope={decoded.envelope} buckets={packed.buckets} />
            <Slider
              aria-label="Waveform scrubber"
              min={0}
              max={1000}
              step={1}
              value={[Math.round(position * 1000)]}
              onValueChange={([value]) => setPosition(value / 1000)}
              label="Elias-Fano HD scrubber"
              valueLabel={`bucket ${bucket}`}
            />
            <p className="hint">
              Delta-ZigZag + Elias-Fano: {packed.bytes.length} bytes from {DEMO_SAMPLES.length * 4} raw
              float bytes, random access decodes one {packed.blockSize}-value block.
            </p>
          </div>
        </TabsContent>

        <TabsContent value="scope">
          <div className="lab-scope">
            <div className="lab-scope-controls">
              <div className="lab-scope-toggle">
                <Switch
                  checked={phaseLock}
                  onCheckedChange={setPhaseLock}
                  label="Phase-lock identity locking"
                />
                <span>
                  {phaseLock ? <Lock size={11} /> : <Unlock size={11} />} Laroche-Dolson
                </span>
                <Badge variant={phaseLock ? 'ok' : 'warn'}>
                  main lobe {(mainLobe * 100).toFixed(1)}%
                </Badge>
              </div>
              <Badge variant="accent">
                {detection.key.camelot} · {detection.key.mode} · {Math.round(detection.tempo.bpm)} BPM
              </Badge>
              <div className="lab-scope-xfade">
                <Slider
                  aria-label="Auto-crossfade beats"
                  min={1}
                  max={16}
                  step={1}
                  value={[xfadeBeats]}
                  onValueChange={([value]) => setXfadeBeats(value)}
                  label="Auto-crossfade"
                  valueLabel={`${xfadeBeats} beats · ${crossfadePlan.durationSeconds.toFixed(2)} s`}
                />
              </div>
            </div>
            <ScopeVisualizer spectrogram={scopeSpectrogram} stereo={scopeStereo} />
            <p className="hint">
              pYIN f0 · Krumhansl-Schmuckler key · beat grids {Math.round(crossfadePlan.outgoing.bpm)} →{' '}
              {Math.round(crossfadePlan.incoming.bpm)} BPM · stretch ×
              {crossfadePlan.stretchFactor.toFixed(2)} · phase error{' '}
              {crossfadePlan.alignment.phaseErrorBeats.toFixed(2)} beats.
            </p>
          </div>
        </TabsContent>

        <TabsContent value="stems">
          <div className="lab-stem-grid">
            {(['vocal', 'bass', 'percussion'] as const).map((label) => {
              const profile = stems.profiles.find((item) => item.label === label);
              return (
                <Card key={label}>
                  <CardHeader>
                    <CardTitle>{label[0].toUpperCase() + label.slice(1)}</CardTitle>
                    <CardDescription>
                      {profile ? `${Math.round(profile.centroidHz)} Hz centroid · flux ${profile.flux.toFixed(2)}` : 'unassigned component'}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="stem-row">
                      <Switch
                        checked={!mutes[label]}
                        onCheckedChange={(checked) => setMutes((previous) => ({ ...previous, [label]: !checked }))}
                        label={`${label} mute`}
                      />
                      <Slider
                        aria-label={`${label} level`}
                        min={0}
                        max={100}
                        step={1}
                        value={[Math.round(levels[label] * 100)]}
                        onValueChange={([value]) => setLevels((previous) => ({ ...previous, [label]: value / 100 }))}
                      />
                      <Badge variant={mutes[label] ? 'outline' : 'ok'}>{mutes[label] ? 'muted' : `${Math.round(levels[label] * 100)}%`}</Badge>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <div className="badge-row" style={{ marginTop: 10 }}>
            <Badge variant="accent">mask hints {stems.hints.length} B &lt; 1.5 KB</Badge>
            <Badge variant="cool">KL divergence {stems.divergence.toFixed(1)}</Badge>
            <Badge variant="warm">{stems.profiles.length} NMF components</Badge>
          </div>
        </TabsContent>

        <TabsContent value="radio">
          <div className="lab-radio">
            <div className="lab-radio-head">
              <div>
                <strong>{RADIO.nodes.find((node) => node.id === anchor)?.label ?? anchor}</strong>
                <p className="hint">
                  Andersen-Chung-Lang local push · α 0.15 · ε 1e-4 · {pivot.iterations} iterations
                </p>
              </div>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="soft" size="sm">
                    <Radio size={12} /> Open radio drawer
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="lab-radio-popover">
                  <p className="sw-popover-title">Vibe queue</p>
                  <ScrollArea className="lab-radio-scroll">
                    {pivot.queue.map((entry) => (
                      <button
                        key={entry.node.id}
                        type="button"
                        className="lab-radio-item"
                        onClick={() => setAnchor(entry.node.id)}
                      >
                        <span>
                          <strong>{entry.node.label}</strong>
                          <small>{entry.node.meta}</small>
                        </span>
                        <Badge variant="cool">{entry.node.camelot}</Badge>
                        <Badge variant="outline">{Math.round(entry.score * 100)}</Badge>
                      </button>
                    ))}
                  </ScrollArea>
                </PopoverContent>
              </Popover>
            </div>
            <div className="lab-radio-list">
              {pivot.queue.map((entry) => (
                <button
                  key={entry.node.id}
                  type="button"
                  className="lab-radio-item"
                  onClick={() => setAnchor(entry.node.id)}
                >
                  <span>
                    <strong>{entry.node.label}</strong>
                    <small>{describeTransition(entry)}</small>
                  </span>
                  <Badge variant="accent">{entry.node.camelot}</Badge>
                  <Badge variant="outline">{entry.node.bpm} BPM</Badge>
                </button>
              ))}
            </div>
            <p className="hint">
              Every edge is a Camelot-wheel and tempo compatibility weight stored in CSR typed arrays.
            </p>
          </div>
        </TabsContent>

        <TabsContent value="telemetry">
          <div className="lab-telemetry-grid">
            <Card>
              <CardHeader>
                <CardTitle>
                  <Gauge size={13} /> Loudness
                </CardTitle>
                <CardDescription>ITU-R BS.1770-4 gated integrated + 4× true peak</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant="accent">{formatLufs(loudness.integratedLufs)} LUFS</Badge>
                  <Badge variant="warm">{formatDb(loudness.truePeakDbtp)} dBTP</Badge>
                  <Badge variant="cool">{loudness.rangeDb.toFixed(1)} dB range</Badge>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <Waves size={13} /> Kalman-Bucy ABR
                </CardTitle>
                <CardDescription>
                  bandwidth {Math.round(jitter.finalEstimate)} kbps · buffer {jitterSnapshot?.buffer.toFixed(1)} s
                </CardDescription>
              </CardHeader>
              <CardContent>
                <svg className="lab-spark" viewBox="0 0 320 52" preserveAspectRatio="none" role="img" aria-label="Kalman bandwidth estimate">
                  <path d={abrPath} />
                </svg>
                <div className="badge-row">
                  <Badge variant="ok">{Math.round(jitter.meanBitrate)} kbps mean</Badge>
                  <Badge variant="cool">{jitter.prefetched} prefetch bursts</Badge>
                  <Badge variant={jitter.underruns === 0 ? 'ok' : 'warn'}>{jitter.underruns} stalls</Badge>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <Timer size={13} /> Clock sync
                </CardTitle>
                <CardDescription>NTP four-timestamp offset · best-sample filter</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant={Math.abs(clockSync.offsetMs - 12) < 15 ? 'ok' : 'warn'}>
                    {clockSync.offsetMs.toFixed(1)} ms offset
                  </Badge>
                  <Badge variant="outline">{clockSync.delayMs.toFixed(1)} ms RTT</Badge>
                  <Badge variant="cool">jitter {clockSync.jitterMs.toFixed(1)} ms</Badge>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <Sparkles size={13} /> Sketches
                </CardTitle>
                <CardDescription>HyperLogLog + Count-Min, 640 events</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant="accent">≈{telemetry.uniqueListeners}/120 listeners</Badge>
                  <Badge variant="outline">{telemetry.totalEvents} events</Badge>
                  <Badge variant="cool">top {telemetry.topBitrate?.bitrate ?? '-'} kbps</Badge>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </section>
    </TooltipProvider>
  );
}
