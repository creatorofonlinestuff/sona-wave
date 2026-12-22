import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Check, Download, Layers, Link2, Mic, Play, RefreshCw, Square, Trash2 } from 'lucide-react';
import { downloadBlob } from '../../lib/download';
import { getAudioContextConstructor } from '../../lib/audio/liveInput';
import {
  LoopTrack,
  LoopTrackId,
  MelodyVoice,
  buildLoopWavPack,
  clipFromEnvelope,
  createLoopStation,
  loopLengthSamples,
  loopPatternFromTracks,
  mixLoopTracks,
  renderMelodyLoop,
  renderSynthOverdubLoop,
  renderTalaLoop,
  renderTanpuraLoop,
  trimLoop,
} from '../../lib/loopStation';
import { tetFrequency } from '../../lib/tuning';
import type { SharedLoopPattern, SharedPatch } from '../../lib/share';
import type { WavBitDepth } from '../../lib/wav';
import { Badge } from '../kit';

const TRACK_KEYS: Record<LoopTrackId, string> = {
  tanpura: '1',
  tala: '2',
  melody: '3',
  overdub: '4',
};

/**
 * Four-track acoustic loop station.
 *
 * Clips are pure Float32Arrays at the exact BPM/tala loop length; playback is a
 * single looping AudioBufferSourceNode, the overdub lane records the mic with
 * MediaRecorder and decodes back to PCM, and export writes a 16/24-bit WAV
 * master plus aligned stems. Mute/solo/gain never touch the stored clips.
 */
export function LoopStationPanel({
  className,
  bpm,
  rootMidi,
  scalePcs,
  talaPattern,
  sampleRate = 44100,
  sharedSession,
  onShareSession,
}: {
  className?: string;
  bpm: number;
  rootMidi: number;
  scalePcs: number[];
  talaPattern: number[];
  sampleRate?: number;
  sharedSession?: { loop?: SharedLoopPattern; patch?: SharedPatch } | null;
  onShareSession?: (
    loop: SharedLoopPattern,
    patch: SharedPatch,
  ) => Promise<string | void> | string | void;
}) {
  const [state, setState] = useState(() => createLoopStation({ bpm, sampleRate }));
  const [bitDepth, setBitDepth] = useState<WavBitDepth>(24);
  const [melodyVoice, setMelodyVoice] = useState<MelodyVoice>('piano');
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [selected, setSelected] = useState<LoopTrackId>('tanpura');
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [rendering, setRendering] = useState(false);
  const renderTimerRef = useRef(0);

  const audioRef = useRef<{ context: AudioContext; source: AudioBufferSourceNode } | null>(null);
  const recordRef = useRef<{
    recorder: MediaRecorder;
    stream: MediaStream;
    timer: number;
  } | null>(null);

  const length = loopLengthSamples(state.bpm, state.bars, state.sampleRate, state.beatsPerBar);
  const seconds = length / state.sampleRate;
  const saHz = tetFrequency(rootMidi);
  const pattern = useMemo(() => {
    const clean = talaPattern.filter((value) => Number.isFinite(value)).slice(0, 32);
    return clean.length >= 4 ? clean : [1, 0, 0, 0.5, 0, 0, 1, 0, 0, 0.5, 0, 0, 1, 0, 0.5, 0];
  }, [talaPattern]);

  useEffect(() => {
    setState((previous) => ({ ...previous, bpm, sampleRate }));
  }, [bpm, sampleRate]);

  useEffect(() => {
    setState((previous) => ({
      ...previous,
      tracks: previous.tracks.map((track) => ({
        ...track,
        clip: trimLoop(track.clip, length),
      })),
    }));
  }, [length]);

  useEffect(() => {
    if (!sharedSession) return;
    if (sharedSession.patch?.melodyVoice) setMelodyVoice(sharedSession.patch.melodyVoice);
    const loop = sharedSession.loop;
    if (!loop) return;
    setState((previous) => {
      const sharedLength = loopLengthSamples(
        loop.bpm,
        loop.bars,
        loop.sampleRate,
        previous.beatsPerBar,
      );
      return {
        ...previous,
        bpm: loop.bpm,
        bars: loop.bars,
        sampleRate: loop.sampleRate,
        tracks: previous.tracks.map((track) => {
          const shared = loop.tracks.find((item) => item.id === track.id);
          if (!shared) {
            return { ...track, clip: null, muted: false, soloed: false, gainDb: 0 };
          }
          return {
            ...track,
            muted: shared.muted,
            soloed: shared.soloed,
            gainDb: shared.gainDb,
            clip: clipFromEnvelope(
              track.id,
              shared.envelope,
              sharedLength,
              loop.sampleRate,
            ),
          };
        }),
      };
    });
  }, [sharedSession]);

  const stopPlayback = useCallback(() => {
    const audio = audioRef.current;
    audioRef.current = null;
    if (audio) {
      try {
        audio.source.stop();
        audio.source.disconnect();
      } catch {
        /* already stopped */
      }
      void audio.context.close().catch(() => undefined);
    }
    setPlaying(false);
  }, []);

  const stopRecording = useCallback(() => {
    const active = recordRef.current;
    if (!active) return;
    recordRef.current = null;
    window.clearTimeout(active.timer);
    try {
      active.recorder.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(renderTimerRef.current);
      stopPlayback();
      stopRecording();
    },
    [stopPlayback, stopRecording],
  );

  const togglePlayback = () => {
    if (playing) {
      stopPlayback();
      return;
    }
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      setError('Web Audio is not available in this browser.');
      return;
    }
    const mix = mixLoopTracks(state.tracks, length);
    if (mix.every((value) => value === 0)) {
      setError('Fill a track or record an overdub before playing the loop.');
      return;
    }
    const context = new Ctor();
    const buffer = context.createBuffer(1, length, state.sampleRate);
    buffer.copyToChannel(mix, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.connect(context.destination);
    source.start();
    void context.resume();
    audioRef.current = { context, source };
    setPlaying(true);
    setError(null);
  };

  const recordOverdub = async () => {
    if (recording) {
      stopRecording();
      return;
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('Microphone recording is not available in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        setRecording(false);
        try {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const encoded = await blob.arrayBuffer();
          const Ctor = getAudioContextConstructor();
          if (!Ctor) throw new Error('Web Audio is not available to decode the recording.');
          const context = new Ctor();
          const decoded = await context.decodeAudioData(encoded);
          void context.close().catch(() => undefined);
          const mono = new Float32Array(decoded.length);
          for (let channel = 0; channel < decoded.numberOfChannels; channel++) {
            const data = decoded.getChannelData(channel);
            for (let i = 0; i < mono.length; i++) mono[i] += data[i] / decoded.numberOfChannels;
          }
          setState((previous) => ({
            ...previous,
            tracks: previous.tracks.map((track) =>
              track.id === 'overdub' ? { ...track, clip: trimLoop(mono, length) } : track,
            ),
          }));
          setError(null);
        } catch (decodeError) {
          setError(
            decodeError instanceof Error ? decodeError.message : 'Could not decode that recording.',
          );
        }
      };
      recorder.start();
      const timer = window.setTimeout(() => stopRecording(), Math.max(1000, seconds * 1000));
      recordRef.current = { recorder, stream, timer };
      setRecording(true);
      setError(null);
    } catch (micError) {
      setError(micError instanceof Error ? micError.message : 'Microphone permission was denied.');
    }
  };

  const renderClipFor = (
    id: LoopTrackId,
    snapshot: { bpm: number; bars: number; sampleRate: number },
  ): Float32Array =>
    id === 'tanpura'
      ? renderTanpuraLoop(saHz, snapshot.bpm, snapshot.bars, snapshot.sampleRate)
      : id === 'tala'
        ? renderTalaLoop(pattern, snapshot.bpm, snapshot.bars, snapshot.sampleRate)
        : id === 'melody'
          ? renderMelodyLoop(
              scalePcs,
              rootMidi,
              snapshot.bpm,
              snapshot.bars,
              snapshot.sampleRate,
              melodyVoice,
            )
          : renderSynthOverdubLoop(rootMidi, snapshot.bpm, snapshot.bars, snapshot.sampleRate);

  const fillTrack = (id: LoopTrackId) => {
    setState((previous) => ({
      ...previous,
      tracks: previous.tracks.map((track) =>
        track.id === id ? { ...track, clip: renderClipFor(id, previous) } : track,
      ),
    }));
  };

  /**
   * Render one track per tick. A full Sitar bank is expensive on slow machines,
   * so yielding between tracks keeps the click responsive instead of freezing
   * the main thread for several seconds.
   */
  const fillAll = () => {
    stopPlayback();
    setError(null);
    window.clearTimeout(renderTimerRef.current);
    setRendering(true);
    const ids: LoopTrackId[] = ['tanpura', 'tala', 'melody', 'overdub'];
    let index = 0;
    const renderNext = () => {
      if (index >= ids.length) {
        setRendering(false);
        return;
      }
      const id = ids[index++];
      setState((previous) => ({
        ...previous,
        tracks: previous.tracks.map((track) =>
          track.id === id ? { ...track, clip: renderClipFor(id, previous) } : track,
        ),
      }));
      renderTimerRef.current = window.setTimeout(renderNext, 16);
    };
    renderTimerRef.current = window.setTimeout(renderNext, 16);
  };

  const updateTrack = (id: LoopTrackId, patch: Partial<LoopTrack>) => {
    setState((previous) => ({
      ...previous,
      tracks: previous.tracks.map((track) => (track.id === id ? { ...track, ...patch } : track)),
    }));
  };

  const exportPack = () => {
    const pack = buildLoopWavPack({
      state,
      bitDepth,
      title: `SonaWave Loop · ${state.bpm} BPM`,
    });
    downloadBlob(new Blob([pack], { type: 'application/zip' }), 'sonawave-loop-pack.zip');
    setError(null);
  };

  const copySessionLink = async () => {
    if (!onShareSession) return;
    const loop = loopPatternFromTracks(
      state.tracks,
      state.bpm,
      state.bars,
      state.sampleRate,
    );
    const result = await onShareSession(loop, {
      instrument: 'loop-station',
      melodyVoice,
    });
    if (result !== undefined) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(target.tagName)) return;
    if (event.code === 'Space') {
      event.preventDefault();
      togglePlayback();
    } else if (event.key.toLowerCase() === 'r') {
      event.preventDefault();
      void recordOverdub();
    } else if (['1', '2', '3', '4'].includes(event.key)) {
      const track = state.tracks[Number(event.key) - 1];
      if (track) setSelected(track.id);
    }
  };

  const captured = state.tracks.filter((track) => track.clip).length;

  return (
    <section
      className={`card loop-station ${className ?? ''}`}
      aria-labelledby="loop-station-title"
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-testid="loop-station"
    >
      <div className="card-head">
        <div>
          <span className="eyebrow">Performance · 4-track loop recorder</span>
          <h2 className="card-title" id="loop-station-title">
            Acoustic Loop Station
          </h2>
          <p className="card-sub">
            Tanpura, tala, melody and mic overdub locked to one sample-accurate loop -
            then export 16/24-bit WAV stems for Ableton, Logic or Reaper.
          </p>
        </div>
        <div className="head-actions">
          <Badge variant="accent">{state.bpm} BPM</Badge>
          <Badge variant="outline">{state.bars} bars · {seconds.toFixed(2)} s</Badge>
          <Badge variant="cool">{captured}/4 tracks</Badge>
        </div>
      </div>

      <div className="btn-row loop-station-controls">
        <button type="button" className="btn btn-primary btn-sm" onClick={togglePlayback}>
          {playing ? <Square size={12} /> : <Play size={12} />}
          {playing ? 'Stop loop' : 'Play loop'}
        </button>
        <button
          type="button"
          className={`btn btn-sm ${recording ? 'btn-soft' : 'btn-ghost'}`}
          aria-pressed={recording}
          onClick={() => void recordOverdub()}
        >
          <Mic size={12} /> {recording ? 'Stop recording' : 'Record overdub'}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={rendering}
          onClick={fillAll}
        >
          <RefreshCw size={12} className={rendering ? 'spin' : undefined} />
          {rendering ? 'Rendering…' : 'Fill demo tracks'}
        </button>
        <div className="segmented" role="group" aria-label="Melody voice">
          {(['piano', 'bansuri', 'sitar'] as MelodyVoice[]).map((voice) => (
            <button
              key={voice}
              type="button"
              aria-pressed={melodyVoice === voice}
              onClick={() => setMelodyVoice(voice)}
            >
              {voice === 'piano' ? 'Piano' : voice === 'bansuri' ? 'Bansuri' : 'Sitar'}
            </button>
          ))}
        </div>
        <div className="segmented" role="group" aria-label="WAV bit depth">
          {[16, 24].map((depth) => (
            <button
              key={depth}
              type="button"
              aria-pressed={bitDepth === depth}
              onClick={() => setBitDepth(depth as WavBitDepth)}
            >
              {depth}-bit
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-soft btn-sm" onClick={exportPack}>
          <Download size={12} /> WAV pack (.zip)
        </button>
        {onShareSession ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copySessionLink()}>
            {copied ? <Check size={12} /> : <Link2 size={12} />}
            {copied ? 'Session link copied' : 'Copy session link'}
          </button>
        ) : null}
      </div>

      <div className="loop-track-list">
        {state.tracks.map((track, index) => (
          <article
            className={`loop-track${selected === track.id ? ' is-selected' : ''}`}
            key={track.id}
            onClick={() => setSelected(track.id)}
          >
            <span className="loop-track-key mono" aria-hidden="true">
              {TRACK_KEYS[track.id]}
            </span>
            <div className="loop-track-main">
              <div className="loop-track-head">
                <strong>{track.name}</strong>
                <span className="hint">{track.role}</span>
                <Badge variant={track.clip ? 'ok' : 'outline'}>
                  {track.clip ? `${(track.clip.length / state.sampleRate).toFixed(1)} s` : 'empty'}
                </Badge>
              </div>
              <div className="loop-track-wave" aria-hidden="true">
                {Array.from({ length: 32 }, (_, cell) => {
                  const start = Math.floor((cell / 32) * (track.clip?.length ?? 1));
                  let peak = 0;
                  if (track.clip) {
                    for (let i = start; i < start + Math.ceil((track.clip.length || 1) / 32); i++) {
                      peak = Math.max(peak, Math.abs(track.clip[i] ?? 0));
                    }
                  }
                  return <i key={cell} style={{ height: `${Math.max(3, Math.round(peak * 100))}%` }} />;
                })}
              </div>
              <div className="loop-track-mixer">
                <button
                  type="button"
                  className={`chip-btn${track.muted ? ' is-on' : ''}`}
                  aria-pressed={track.muted}
                  onClick={(event) => {
                    event.stopPropagation();
                    updateTrack(track.id, { muted: !track.muted });
                  }}
                >
                  Mute
                </button>
                <button
                  type="button"
                  className={`chip-btn${track.soloed ? ' is-on' : ''}`}
                  aria-pressed={track.soloed}
                  onClick={(event) => {
                    event.stopPropagation();
                    updateTrack(track.id, { soloed: !track.soloed });
                  }}
                >
                  Solo
                </button>
                <label className="loop-gain">
                  <span className="mono">{track.gainDb > 0 ? '+' : ''}{track.gainDb.toFixed(0)} dB</span>
                  <input
                    type="range"
                    min={-24}
                    max={6}
                    step={1}
                    value={track.gainDb}
                    aria-label={`${track.name} gain`}
                    onChange={(event) => updateTrack(track.id, { gainDb: Number(event.target.value) })}
                  />
                </label>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Capture ${track.name} track`}
                  title={`Capture ${track.name} track`}
                  onClick={(event) => {
                    event.stopPropagation();
                    fillTrack(track.id);
                  }}
                >
                  <Layers size={12} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Clear ${track.name} track`}
                  title={`Clear ${track.name} track`}
                  disabled={!track.clip}
                  onClick={(event) => {
                    event.stopPropagation();
                    updateTrack(track.id, { clip: null });
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            </div>
            <span className="loop-track-index mono" aria-hidden="true">
              {String(index + 1).padStart(2, '0')}
            </span>
          </article>
        ))}
      </div>

      <div className="loop-station-footer">
        <span className="hint">
          Focus this panel: <kbd>Space</kbd> play/stop · <kbd>R</kbd> record · <kbd>1-4</kbd> select track
        </span>
        <span className="hint mono">
          loop {length} samples · grid {Math.round((60000 / state.bpm / 4 / 1000) * state.sampleRate) / 1000} ms
        </span>
      </div>

      {error ? (
        <p className="hint" style={{ color: 'var(--meter-hot)' }}>
          {error}
        </p>
      ) : (
        <p className="hint">
          Overdubs wrap sample-accurately into the loop. Exported stems share the master's exact
          length, sample rate and bit depth.
        </p>
      )}
    </section>
  );
}
