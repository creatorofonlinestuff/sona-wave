import { useMemo, useRef, useState } from 'react';
import { AudioWaveform, Gauge, Radio, Sparkles, Timer, Waves } from 'lucide-react';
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
  Slider,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
} from './kit';
import {
  ROOM_PRESETS,
  applyMidSideWidth,
  earDelays,
  ildDb,
  renderBinaural,
  renderReverbImpulse,
  reverbDecayDb,
  type RoomPresetId,
} from '../lib/dsp/spatialStage';
import {
  DEFAULT_MASTERING_BANDS,
  frequencyResponseCurve,
  masterChannels,
} from '../lib/dsp/masteringChain';
import { DriftLockedClock, encodeListenPacket } from '../lib/sync/listenAlong';

const CURVE_WIDTH = 640;
const CURVE_HEIGHT = 128;
const EQ_RANGE_DB = 18;

function curvePath(points: Array<{ frequency: number; db: number }>): string {
  return points
    .map((point, index) => {
      const x = (index / Math.max(1, points.length - 1)) * CURVE_WIDTH;
      const y = CURVE_HEIGHT / 2 - (Math.max(-EQ_RANGE_DB, Math.min(EQ_RANGE_DB, point.db)) / EQ_RANGE_DB) * (CURVE_HEIGHT / 2 - 6);
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/**
 * Spatial room, mastering EQ and listen-along controls for the real-time lab.
 * All DSP shown here runs through the same pure modules the headless tests use;
 * Web Audio is optional, so jsdom simply renders the deterministic numbers.
 */
export function SpatialMasteringLab({
  samples,
  sampleRate,
}: {
  samples: Float32Array;
  sampleRate: number;
}) {
  const [room, setRoom] = useState<RoomPresetId>('intimate-studio');
  const [azimuthDegrees, setAzimuthDegrees] = useState(35);
  const [width, setWidth] = useState(1.2);
  const [hrtf, setHrtf] = useState(true);
  const [gains, setGains] = useState<number[]>(() => DEFAULT_MASTERING_BANDS.map((band) => band.gainDb));
  const [ceilingDb, setCeilingDb] = useState(-1);
  const [bypass, setBypass] = useState(false);
  const [lastPacket, setLastPacket] = useState<{ label: string; bytes: number }>({ label: 'queue add', bytes: 16 });
  const lamport = useRef(1);

  const azimuth = (azimuthDegrees * Math.PI) / 180;
  const probe = useMemo(() => samples.subarray(0, Math.min(4096, samples.length)), [samples]);

  const spatial = useMemo(() => {
    const binaural = renderBinaural(probe, hrtf ? azimuth : 0, 0, sampleRate);
    const widened = applyMidSideWidth(binaural.left, binaural.right, width);
    let side = 0;
    let mid = 0;
    for (let i = 0; i < widened.left.length; i++) {
      mid += Math.abs(widened.left[i] + widened.right[i]);
      side += Math.abs(widened.left[i] - widened.right[i]);
    }
    return { ...widened, sideRatio: side / Math.max(1e-9, mid + side) };
  }, [probe, azimuth, hrtf, width, sampleRate]);

  const delays = earDelays(azimuth);
  const itdMicroseconds = Math.max(delays.left, delays.right) * 1e6;
  const levelDifference = ildDb(azimuth, 1500);

  const roomTail = useMemo(() => {
    const impulse = renderReverbImpulse(room, sampleRate, 1.5);
    return { decayDb: reverbDecayDb(impulse), length: impulse.left.length };
  }, [room, sampleRate]);

  const bands = useMemo(
    () => DEFAULT_MASTERING_BANDS.map((band, index) => ({ ...band, gainDb: gains[index] })),
    [gains],
  );
  const flatBands = useMemo(() => DEFAULT_MASTERING_BANDS.map((band) => ({ ...band, gainDb: 0 })), []);
  const activeBands = bypass ? flatBands : bands;

  const curve = useMemo(() => frequencyResponseCurve(activeBands, sampleRate, 96), [activeBands, sampleRate]);
  const path = useMemo(() => curvePath(curve), [curve]);

  const master = useMemo(
    () =>
      masterChannels([probe.subarray(0, Math.min(2048, probe.length))], {
        bands: activeBands,
        sampleRate,
        ceilingDb: bypass ? 0 : ceilingDb,
      }),
    [probe, activeBands, sampleRate, ceilingDb, bypass],
  );

  const clock = useMemo(() => {
    const instance = new DriftLockedClock();
    const offset = 12;
    for (let i = 0; i < 9; i++) {
      const t0 = i * 100;
      const up = 20 + (i % 3);
      const down = 20 - (i % 3);
      const t1 = t0 + up + offset;
      const t2 = t1 + 2;
      const t3 = t2 + down - offset;
      instance.addSample({ t0, t1, t2, t3 });
    }
    return instance;
  }, []);

  const clockState = clock.state;

  const sendReaction = (emoji: number): void => {
    const frame = encodeListenPacket({
      kind: 'reaction',
      actor: 1,
      lamport: lamport.current++,
      trackId: 1,
      emoji,
    });
    setLastPacket({ label: `reaction ${['❤️', '🔥', '🎧', '👏'][emoji % 4]}`, bytes: frame.length });
  };

  return (
    <div className="lab-spatial">
      <Tabs defaultValue="spatial">
        <TabsList aria-label="Spatial, mastering and listen-along views">
          <TabsTrigger value="spatial">
            <Waves size={12} /> Spatial
          </TabsTrigger>
          <TabsTrigger value="mastering">
            <Gauge size={12} /> Mastering
          </TabsTrigger>
          <TabsTrigger value="listen">
            <Radio size={12} /> Listen-along
          </TabsTrigger>
        </TabsList>

        <TabsContent value="spatial">
          <div className="lab-stem-grid">
            <Card>
              <CardHeader>
                <CardTitle>Binaural Soundstage</CardTitle>
                <CardDescription>
                  HRTF panner · ITD {itdMicroseconds.toFixed(0)} µs · ILD {levelDifference.toFixed(1)} dB
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="lab-scope-toggle">
                  <Switch checked={hrtf} onCheckedChange={setHrtf} label="HRTF binaural rendering" />
                  <span>{hrtf ? 'HRTF on' : 'mono reference'}</span>
                  <Badge variant={hrtf ? 'ok' : 'outline'}>{hrtf ? '3D panner' : 'bypass'}</Badge>
                </div>
                <Slider
                  aria-label="Source azimuth"
                  min={-90}
                  max={90}
                  step={1}
                  value={[azimuthDegrees]}
                  onValueChange={([value]) => setAzimuthDegrees(value)}
                  label="Azimuth"
                  valueLabel={`${azimuthDegrees}° ${azimuthDegrees >= 0 ? 'right' : 'left'}`}
                />
                <Slider
                  aria-label="Mid-side width"
                  min={0}
                  max={2}
                  step={0.05}
                  value={[width]}
                  onValueChange={([value]) => setWidth(value)}
                  label="Mid/side width"
                  valueLabel={`×${width.toFixed(2)} · side ${(spatial.sideRatio * 100).toFixed(0)}%`}
                />
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Schroeder Room</CardTitle>
                <CardDescription>
                  {roomTail.decayDb.toFixed(1)} dB tail decay · RT60 {ROOM_PRESETS[room].rt60Seconds.toFixed(2)} s
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ToggleGroup
                  type="single"
                  value={room}
                  onValueChange={(value) => {
                    if (value) setRoom(value as RoomPresetId);
                  }}
                  className="lab-room-toggle"
                  aria-label="Reverb room preset"
                >
                  {(Object.keys(ROOM_PRESETS) as RoomPresetId[]).map((id) => (
                    <ToggleGroupItem key={id} value={id} aria-label={ROOM_PRESETS[id].label}>
                      {ROOM_PRESETS[id].label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <div className="badge-row" style={{ marginTop: 10 }}>
                  <Badge variant="accent">wet {(ROOM_PRESETS[room].wet * 100).toFixed(0)}%</Badge>
                  <Badge variant="cool">pre-delay {ROOM_PRESETS[room].preDelayMs} ms</Badge>
                  <Badge variant="outline">{roomTail.length} IR samples</Badge>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="mastering">
          <Card>
            <CardHeader>
              <CardTitle>6-Band Parametric Mastering EQ</CardTitle>
              <CardDescription>
                RBJ biquads · |H(e<sup>jω</sup>)| evaluated live · 4× true-peak limiter at {bypass ? '0.0' : ceilingDb.toFixed(1)} dBTP
              </CardDescription>
            </CardHeader>
            <CardContent>
              <svg
                className="lab-eq-curve"
                viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
                role="img"
                aria-label="Biquad magnitude response"
                preserveAspectRatio="none"
              >
                {[100, 1000, 10000].map((frequency) => {
                  const x = (Math.log(frequency / 20) / Math.log(20000 / 20)) * CURVE_WIDTH;
                  return (
                    <line
                      key={frequency}
                      x1={x}
                      x2={x}
                      y1={0}
                      y2={CURVE_HEIGHT}
                      className="lab-eq-curve-grid"
                    />
                  );
                })}
                <line x1={0} x2={CURVE_WIDTH} y1={CURVE_HEIGHT / 2} y2={CURVE_HEIGHT / 2} className="lab-eq-curve-grid" />
                <path d={`${path} L${CURVE_WIDTH},${CURVE_HEIGHT} L0,${CURVE_HEIGHT} Z`} className="lab-eq-curve-fill" />
                <path d={path} className="lab-eq-curve-line" />
              </svg>
              <div className="lab-scope-toggle" style={{ marginBottom: 8 }}>
                <Switch checked={bypass} onCheckedChange={setBypass} label="Bypass mastering chain" />
                <span>{bypass ? 'bypass' : 'engaged'}</span>
                <Badge variant={master.truePeakDbtp <= ceilingDb + 0.1 || bypass ? 'ok' : 'warn'}>
                  {master.truePeakDbtp.toFixed(1)} dBTP
                </Badge>
              </div>
              {DEFAULT_MASTERING_BANDS.map((band, index) => (
                <Slider
                  key={`${band.type}-${band.frequency}`}
                  aria-label={`${band.frequency} Hz band gain`}
                  min={-12}
                  max={12}
                  step={0.5}
                  value={[gains[index]]}
                  onValueChange={([value]) =>
                    setGains((previous) => previous.map((gain, at) => (at === index ? value : gain)))
                  }
                  label={`${band.type} · ${band.frequency >= 1000 ? `${(band.frequency / 1000).toFixed(1)} kHz` : `${band.frequency} Hz`}`}
                  valueLabel={`${gains[index] > 0 ? '+' : ''}${gains[index].toFixed(1)} dB`}
                />
              ))}
              <Slider
                aria-label="True peak ceiling"
                min={-6}
                max={0}
                step={0.1}
                value={[ceilingDb]}
                onValueChange={([value]) => setCeilingDb(value)}
                label="True-peak ceiling"
                valueLabel={`${ceilingDb.toFixed(1)} dBTP`}
              />
              <div className="badge-row" style={{ marginTop: 8 }}>
                <Badge variant="accent">{master.integratedLufs.toFixed(1)} LUFS</Badge>
                <Badge variant="warm">−{master.maxReductionDb.toFixed(1)} dB GR</Badge>
                <Badge variant="cool">{master.bandCount} bands</Badge>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="listen">
          <Card>
            <CardHeader>
              <CardTitle>Listen-Along Room</CardTitle>
              <CardDescription>
                NTP offset {clockState.offsetMs.toFixed(1)} ms · RTT {clockState.delayMs.toFixed(1)} ms · rate{' '}
                {(clockState.rate * 100).toFixed(1)}%
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="lab-scope-toggle">
                <Badge variant={clockState.locked ? 'ok' : 'warn'}>
                  <Radio size={10} /> {clockState.locked ? 'clock locked' : 'probing'}
                </Badge>
                <Badge variant="cool">
                  <Timer size={10} /> jitter {clockState.jitterMs.toFixed(1)} ms
                </Badge>
                <Badge variant="outline">{clockState.samples} NTP samples</Badge>
              </div>
              <div className="btn-row" style={{ marginTop: 10 }}>
                {['❤️', '🔥', '🎧', '👏'].map((emoji, index) => (
                  <Button key={emoji} size="sm" variant="soft" onClick={() => sendReaction(index)}>
                    {emoji} react
                  </Button>
                ))}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button size="sm" variant="outline">
                      <Sparkles size={11} /> Delta packet
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end">
                    <p className="sw-popover-title">Delta-CRDT frame</p>
                    <div className="badge-row">
                      <Badge variant="accent">{lastPacket.label}</Badge>
                      <Badge variant="ok">{lastPacket.bytes} B</Badge>
                      <Badge variant="outline">&lt; 400 B budget</Badge>
                    </div>
                    <p className="hint">
                      Fixed 16-byte little-endian frames: magic, version/kind, actor, Lamport clock,
                      track, index, quantised position, opcode and payload. Idempotent and commutative.
                    </p>
                  </PopoverContent>
                </Popover>
              </div>
              <p className="hint">
                <AudioWaveform size={11} /> Drift-locked playback: RTT-compensated offset plus a bounded
                ±2% PI rate trim keeps listeners inside the 15 ms sync budget.
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
