import { useEffect, useRef, useState } from 'react';
import { Activity, Download, Gauge, Music, Radio, Sparkles, Timer, Waves } from 'lucide-react';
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
  ToggleGroup,
  ToggleGroupItem,
} from './kit';
import { createSong, describeSong, type CreatorMood, type CreatorSong } from '../lib/songCreator';
import { downloadBlob } from '../lib/download';

const MOODS: Array<{ id: CreatorMood; label: string }> = [
  { id: 'warm', label: 'Warm' },
  { id: 'driving', label: 'Driving' },
  { id: 'dreamy', label: 'Dreamy' },
  { id: 'tense', label: 'Tense' },
];

function trackActive(steps: number[], step: number): boolean {
  return steps.some((value) => value % 16 === step);
}

/**
 * One-click mathematical composer. The heavy DSP runs synchronously after a
 * paint tick; the resulting WAV is played through an object URL and can be
 * downloaded. Nothing touches Web Audio, so the panel works in jsdom.
 */
export function SongCreatorPanel({ className }: { className?: string }) {
  const [prompt, setPrompt] = useState('Monsoon nocturne with tabla and warm keys');
  const [seed, setSeed] = useState(7);
  const [bars, setBars] = useState(4);
  const [density, setDensity] = useState(0.6);
  const [mood, setMood] = useState<CreatorMood>('warm');
  const [song, setSong] = useState<CreatorSong | null>(null);
  const [busy, setBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const compose = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    try {
      const next = createSong({ prompt, seed, bars, density, mood });
      setSong(next);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(new Blob([next.wav], { type: 'audio/wav' }));
      urlRef.current = url;
      setAudioUrl(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not compose the song');
    } finally {
      setBusy(false);
    }
  };

  const rows = song
    ? [
        { label: 'Chords', notes: song.tracks.chords.map((note) => note.step), warm: false },
        { label: 'Bass', notes: song.tracks.bass.map((note) => note.step), warm: true },
        { label: 'Lead', notes: song.tracks.melody.map((note) => note.step), warm: false },
        { label: 'Counter', notes: song.tracks.counter.map((note) => note.step), warm: true },
      ]
    : [];

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="song-creator-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Mathematical composer · full stack</span>
          <h2 className="card-title" id="song-creator-title">
            Song Creator
          </h2>
          <p className="card-sub">
            Rich harmony, memorable melody, layered parts, a room of its own, a balanced master and a fingerprint of its own mix.
          </p>
        </div>
        <Badge variant="accent">
          <Sparkles size={10} /> {song ? song.analysis.key.camelot : 'ready'}
        </Badge>
      </div>

      <form
        className="vibe-form"
        onSubmit={(event) => {
          event.preventDefault();
          void compose();
        }}
      >
        <input
          className="text-input"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          aria-label="Describe the song"
          placeholder="e.g. monsoon nocturne with tabla and warm keys"
        />
        <Button type="submit" disabled={busy} aria-label="Compose song">
          <Music size={14} /> {busy ? 'Composing…' : 'Compose'}
        </Button>
      </form>

      <div className="lab-stem-grid" style={{ marginTop: 10 }}>
        <Slider
          aria-label="Bars"
          min={2}
          max={8}
          step={1}
          value={[bars]}
          onValueChange={([value]) => setBars(value)}
          label="Length"
          valueLabel={`${bars} bars · ${((bars * 4 * 60) / 96).toFixed(1)} s at 96 BPM`}
        />
        <Slider
          aria-label="Density"
          min={0}
          max={1}
          step={0.05}
          value={[density]}
          onValueChange={([value]) => setDensity(value)}
          label="Density"
          valueLabel={`${Math.round(density * 100)} %`}
        />
      </div>

      <div className="lab-scope-toggle creator-controls" style={{ marginTop: 8 }}>
        <span className="sw-slider-label">Mood</span>
        <ToggleGroup
          type="single"
          value={mood}
          onValueChange={(value) => {
            if (value) setMood(value as CreatorMood);
          }}
          aria-label="Song mood"
        >
          {MOODS.map((item) => (
            <ToggleGroupItem key={item.id} value={item.id}>
              {item.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <label className="sw-slider-label" htmlFor="song-seed">
          Seed
        </label>
        <input
          id="song-seed"
          className="text-input mono"
          style={{ width: 74 }}
          type="number"
          min={1}
          value={seed}
          onChange={(event) => setSeed(Math.max(1, Math.round(Number(event.target.value) || 1)))}
          aria-label="Song seed"
        />
      </div>

      {error ? (
        <p className="hint" role="alert">
          {error}
        </p>
      ) : null}

      {song ? (
        <div className="song-creator-result">
          <div className="badge-row">
            <Badge variant="accent">{song.title}</Badge>
            <Badge variant="ok">{describeSong(song)}</Badge>
            <Badge variant="cool">
              <Gauge size={10} /> Loudness {song.analysis.lufs.toFixed(1)}
            </Badge>
            <Badge variant="warm">{song.analysis.truePeakDbtp.toFixed(1)} peak</Badge>
            <Badge variant="cool">{song.analysis.loudnessRangeLu.toFixed(1)} LU LRA</Badge>
            <Badge variant="outline">
              <Waves size={10} /> {song.analysis.waveformBytes} B waveform
            </Badge>
            <Badge variant="outline">{song.analysis.fingerprintId}</Badge>
          </div>

          <div className="song-creator-transport">
            {audioUrl ? <audio className="song-audio" controls src={audioUrl} aria-label="Composed song preview" /> : null}
            <Button
              size="sm"
              variant="soft"
              onClick={() =>
                downloadBlob(new Blob([song.wav], { type: 'audio/wav' }), `sonawave-${song.seed}-${mood}.wav`)
              }
            >
              <Download size={12} /> WAV
            </Button>
          </div>

          <div className="tag-row" style={{ marginTop: 6 }}>
            {song.progression.map((chord, index) => (
              <span className="tag tag--accent" key={`${chord.name}-${index}`}>
                {chord.name} · {chord.roman}
              </span>
            ))}
          </div>

          <div className="song-sections" aria-label="Song sections">
            {song.sections.map((section) => (
              <span
                key={`${section.name}-${section.startBar}`}
                className="song-section"
                style={{ flexGrow: section.bars, opacity: 0.45 + section.energy * 0.55 }}
                title={`${section.name} · ${section.bars} bars · energy ${Math.round(section.energy * 100)}%`}
              >
                {section.name}
              </span>
            ))}
          </div>

          <div className="arrangement-list" aria-label="Composed tracks">
            {rows.map((row) => (
              <div className="arrangement-row" key={row.label}>
                <span className="track-name">{row.label}</span>
                <div className="mini-blocks" aria-hidden="true">
                  {Array.from({ length: 16 }, (_, step) => (
                    <span
                      key={step}
                      className={`mini-block${trackActive(row.notes, step) ? (row.warm ? ' is-on--warm' : ' is-on') : ''}`}
                    />
                  ))}
                </div>
                <span className="mono">{row.notes.length}</span>
              </div>
            ))}
            <div className="arrangement-row">
              <span className="track-name">Drums</span>
              <div className="mini-blocks" aria-hidden="true">
                {Array.from({ length: 16 }, (_, step) => {
                  const on =
                    song.tracks.drums.kick[step] ||
                    song.tracks.drums.snare[step] ||
                    song.tracks.drums.hat[step] ||
                    song.tracks.drums.tabla[step];
                  return <span key={step} className={`mini-block${on ? ' is-on--warm' : ''}`} />;
                })}
              </div>
              <span className="mono">
                {song.tracks.drums.kick.filter(Boolean).length +
                  song.tracks.drums.snare.filter(Boolean).length +
                  song.tracks.drums.hat.filter(Boolean).length +
                  song.tracks.drums.tabla.filter(Boolean).length}
              </span>
            </div>
          </div>

          <div className="lab-telemetry-grid" style={{ marginTop: 10 }}>
            <Card>
              <CardHeader>
                <CardTitle>
                  <Waves size={13} /> Harmony
                </CardTitle>
                <CardDescription>
                  PPR {song.analysis.pprIterations} pushes · residual {song.analysis.pprResidual.toExponential(1)}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant="accent">
                    roughness {song.analysis.roughnessBefore.toFixed(3)} → {song.analysis.roughnessAfter.toFixed(3)}
                  </Badge>
                  <Badge variant="cool">{song.progression.length}-chord loop</Badge>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <Music size={13} /> Perception
                </CardTitle>
                <CardDescription>
                  pYIN voiced {(song.analysis.pitchVoicedRatio * 100).toFixed(0)}% · median{' '}
                  {song.analysis.pitchMedianHz.toFixed(0)} pitch
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant="accent">
                    {song.analysis.key.tonic} {song.analysis.key.mode} · {song.analysis.key.camelot}
                  </Badge>
                  <Badge variant="outline">{song.analysis.chordSegments.length} chord segments</Badge>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <Activity size={13} /> Mix &amp; Master
                </CardTitle>
                <CardDescription>
                  NMF divergence {song.analysis.nmfDivergence.toFixed(1)} · limiter −
                  {song.analysis.limiterReductionDb.toFixed(1)} easing
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant="outline">Recent {song.analysis.shortTermLufs.toFixed(1)}</Badge>
                  <Badge variant="outline">LRA {song.analysis.loudnessRangeLu.toFixed(1)} LU</Badge>
                  <Badge variant="accent">
                    SH-{song.analysis.ambisonic.order} · {song.analysis.ambisonic.channels} ch ·{' '}
                    {song.analysis.ambisonic.hrirTaps} tap HRIR
                  </Badge>
                  <Badge variant="cool">
                    az {((song.analysis.ambisonic.azimuth * 180) / Math.PI).toFixed(0)}° · dir{' '}
                    {(song.analysis.ambisonic.directivity * 100).toFixed(0)}%
                  </Badge>
                  {Object.entries(song.analysis.stemGains).map(([label, gain]) => (
                    <Badge key={label} variant="cool">
                      {label} ×{gain.toFixed(2)}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>
                  <Radio size={13} /> Delivery &amp; Sync
                </CardTitle>
                <CardDescription>
                  Kalman {Math.round(song.delivery.bandwidthKbps)} kbps → {song.delivery.bitrate} kbps ·{' '}
                  {song.delivery.action}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant="ok">
                    <Timer size={10} /> clock {song.analysis.clockOffsetMs.toFixed(1)}
                  </Badge>
                  <Badge variant="outline">{song.analysis.roomPacketBytes} B room deltas</Badge>
                  <Badge variant="warm">buffer {song.delivery.bufferSeconds.toFixed(1)} s</Badge>
                </div>
              </CardContent>
            </Card>
          </div>

          <div className="badge-row" style={{ marginTop: 10 }}>
            <Popover>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline">
                  <Sparkles size={11} /> {song.modelUsage.length} models used
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="lab-radio-popover">
                <p className="sw-popover-title">Model stack</p>
                <ScrollArea className="lab-radio-scroll">
                  {song.modelUsage.map((model) => (
                    <div key={model.id} className="lab-radio-item" style={{ cursor: 'default' }}>
                      <span>
                        <strong>{model.label}</strong>
                        <small>{model.role}</small>
                      </span>
                      <Badge variant="outline">{model.id}</Badge>
                    </div>
                  ))}
                </ScrollArea>
              </PopoverContent>
            </Popover>
            <Badge variant="outline">{song.analysis.fingerprintBytes} B fingerprint</Badge>
            <Badge variant="outline">{(song.analysis.waveformRatio * 100).toFixed(1)}% waveform saved</Badge>
            <Badge variant="cool">{song.mix.room}</Badge>
          </div>
        </div>
      ) : (
        <p className="hint">
          Press Compose. The engine will pick a PPR harmonic loop, voice it for low roughness, write
          melody and rhythm from the math models, render it through the HRTF room, master it and then
          fingerprint its own mix.
        </p>
      )}
    </section>
  );
}
