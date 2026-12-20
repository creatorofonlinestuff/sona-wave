import { useEffect, useRef, useState } from 'react';
import { AudioFileAnalysis, analyzeAudioBuffer, detectPitchHybrid } from '../lib/analysis';
import { formatDb, formatLufs } from '../lib/lufs';
import { PitchReading, freqToNote } from '../lib/pitch';
import { TuningConfig, frequencyForMidi, swaraReading } from '../lib/tuning';
import { Icon } from './Icon';
import { Theme } from './ui';
import { Waterfall } from './Visualizers';

type MicReading = PitchReading & {
  freq: number;
  method: string;
  shruti: string;
  shrutiDeviation: number;
};

export function MicPanel({
  className,
  theme,
  rootMidi,
  tuningConfig,
  onCapture,
}: {
  className?: string;
  theme: Theme;
  rootMidi: number;
  tuningConfig: TuningConfig;
  onCapture?: (midi: number) => void;
}) {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState<MicReading | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [fileAnalysis, setFileAnalysis] = useState<(AudioFileAnalysis & { name: string }) | null>(null);
  const [dragging, setDragging] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const rafRef = useRef(0);
  const rootRef = useRef(rootMidi);
  rootRef.current = rootMidi;
  const tuningRef = useRef(tuningConfig);
  tuningRef.current = tuningConfig;
  const captureRef = useRef(capturing);
  captureRef.current = capturing;
  const onCaptureRef = useRef(onCapture);
  onCaptureRef.current = onCapture;
  const lastCaptureRef = useRef<number | null>(null);

  const stop = () => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (ctxRef.current) {
      void ctxRef.current.close();
      ctxRef.current = null;
    }
    setAnalyser(null);
    setListening(false);
    setReading(null);
  };

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (ctxRef.current) void ctxRef.current.close();
    };
  }, []);

  const start = async () => {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Microphone input is not available in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      streamRef.current = stream;
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio is not available in this browser.');
      const ctx = new Ctor();
      ctxRef.current = ctx;
      await ctx.resume();
      const source = ctx.createMediaStreamSource(stream);
      const node = ctx.createAnalyser();
      node.fftSize = 4096;
      node.smoothingTimeConstant = 0.72;
      source.connect(node);
      setAnalyser(node);
      setListening(true);

      const buffer = new Float32Array(node.fftSize);
      let frame = 0;
      const tick = () => {
        node.getFloatTimeDomainData(buffer);
        frame += 1;
        if (frame % 8 === 0) {
          const detected = detectPitchHybrid(buffer, ctx.sampleRate);
          const note = detected ? freqToNote(detected.frequency) : null;
          if (detected && note) {
            const swara = swaraReading(
              detected.frequency,
              frequencyForMidi(rootRef.current, tuningRef.current),
            );
            setReading({
              ...note,
              freq: detected.frequency,
              method: detected.method,
              shruti: swara ? `${swara.swara} ${swara.variant}` : '–',
              shrutiDeviation: swara?.deviationCents ?? 0,
            });
            const last = lastCaptureRef.current;
            if (captureRef.current && onCaptureRef.current && last !== note.midi) {
              lastCaptureRef.current = note.midi;
              onCaptureRef.current(note.midi);
            }
          } else {
            setReading(null);
            lastCaptureRef.current = null;
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Microphone permission was denied.');
      stop();
    }
  };

  const analyzeFile = async (file: File) => {
    setError(null);
    setAnalyzing(true);
    try {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio is not available in this browser.');
      const ctx = new Ctor();
      try {
        const bytes = await file.arrayBuffer();
        const buffer = await ctx.decodeAudioData(bytes);
        setFileAnalysis({ ...analyzeAudioBuffer(buffer), name: file.name });
      } finally {
        void ctx.close();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not decode that audio file.');
    } finally {
      setAnalyzing(false);
    }
  };

  const cents = Math.max(-50, Math.min(50, reading?.cents ?? 0));
  const needle = 50 + cents;
  const target = reading ? 440 * Math.pow(2, (reading.midi - 69) / 12) : null;
  const inTune = reading !== null && Math.abs(reading.cents) < 5;

  return (
    <section id="mic-lab" className={`card ${className ?? ''}`} aria-labelledby="mic-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Live input lab</span>
          <h2 className="card-title" id="mic-title">
            Mic Tuner &amp; Spectrogram
          </h2>
          <p className="card-sub">
            Hum, sing or play — YIN + harmonic product spectrum pitch, Swara degree and cents.
          </p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className={`btn btn-sm ${capturing ? 'btn-soft' : 'btn-ghost'}`}
            aria-pressed={capturing}
            disabled={!listening}
            onClick={() => setCapturing((value) => !value)}
          >
            <Icon name="activity" size={13} />
            {capturing ? 'Capturing' : 'Capture notes'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${listening ? 'btn-soft' : 'btn-primary'}`}
            onClick={listening ? stop : () => void start()}
            aria-pressed={listening}
          >
            <Icon name={listening ? 'micOff' : 'mic'} size={13} />
            {listening ? 'Stop input' : 'Enable mic'}
          </button>
        </div>
      </div>

      <div className="tuner">
        <div className="tuner-note" aria-live="polite">
          <strong>{reading ? `${reading.name}${reading.octave}` : '–'}</strong>
          <span>{reading ? (inTune ? 'in tune' : reading.cents > 0 ? 'sharp' : 'flat') : listening ? 'listening…' : 'idle'}</span>
        </div>
        <div className="tuner-scale" aria-hidden="true">
          <span className="tuner-needle" style={{ left: `${needle}%` }} />
        </div>
        <div className="tuner-labels" aria-hidden="true">
          <span>−50¢</span>
          <span>0</span>
          <span>+50¢</span>
        </div>
        <div className="tuner-readout">
          <span>{reading ? `${reading.freq.toFixed(1)} Hz` : '– Hz'}</span>
          <span>{reading?.shruti ?? '– swara'}</span>
          <span>
            {reading
              ? `${reading.shrutiDeviation > 0 ? '+' : ''}${reading.shrutiDeviation.toFixed(0)}¢ shruti`
              : '–¢'}
          </span>
        </div>
        <div className="tuner-readout">
          <span>
            {reading ? `${reading.cents > 0 ? '+' : ''}${reading.cents.toFixed(0)}¢ 12-TET` : '–¢'}
          </span>
          <span>{target ? `target ${target.toFixed(1)} Hz` : 'target –'}</span>
          <span>{reading?.method ?? 'yin + hps'}</span>
        </div>
      </div>

      <div style={{ marginTop: 10 }}>
        <Waterfall analyser={analyser} theme={theme} />
      </div>

      <div
        className={`drop-zone${dragging ? ' is-dragging' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files?.[0];
          if (file) void analyzeFile(file);
        }}
      >
        <Icon name="fileAudio" size={17} />
        <div>
          <strong>{analyzing ? 'Analyzing track…' : 'Drop an MP3 / WAV to inspect it'}</strong>
          <span>Key, tempo, loudness and spectrum, right in the browser.</span>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileInputRef.current?.click()}>
          Browse
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          hidden
          aria-label="Choose an audio file"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void analyzeFile(file);
            event.target.value = '';
          }}
        />
      </div>

      {fileAnalysis ? (
        <div>
          <div className="file-meta">
            <span className="tag tag--accent">{fileAnalysis.name}</span>
            <span className="tag">{Math.round(fileAnalysis.duration)}s</span>
          </div>
          <div className="readout-grid" style={{ marginTop: 8 }}>
            <div className="readout">
              <span>Key</span>
              <strong>
                {fileAnalysis.key
                  ? `${fileAnalysis.key.tonic} ${fileAnalysis.key.mode}${
                      Math.abs(fileAnalysis.key.centsOffset) >= 1
                        ? ` ${fileAnalysis.key.centsOffset > 0 ? '+' : ''}${fileAnalysis.key.centsOffset.toFixed(0)}¢`
                        : ''
                    }`
                  : '–'}
              </strong>
            </div>
            <div className="readout">
              <span>Tempo</span>
              <strong>
                {fileAnalysis.bpm || '–'}
                <small> BPM</small>
              </strong>
            </div>
            <div className="readout">
              <span>Integrated</span>
              <strong>
                {formatLufs(fileAnalysis.loudness.integratedLufs)}
                <small> LUFS</small>
              </strong>
            </div>
            <div className="readout">
              <span>True peak</span>
              <strong>
                {formatDb(fileAnalysis.loudness.truePeakDbtp)}
                <small> dBTP</small>
              </strong>
            </div>
          </div>
          <div className="file-spectrum" aria-hidden="true">
            {fileAnalysis.spectrum.map((value, index) => (
              <span key={index} style={{ height: `${Math.max(3, value * 100)}%` }} />
            ))}
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="hint" style={{ marginTop: 8, color: 'var(--meter-hot)' }}>
          {error}
        </p>
      ) : (
        <p className="hint" style={{ marginTop: 8 }}>
          Audio never leaves your device. Autocorrelation pitch detection runs locally on the audio graph.
        </p>
      )}
    </section>
  );
}
