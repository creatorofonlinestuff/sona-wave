import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Mic, MicOff, Play, Square } from 'lucide-react';
import { detectPitchHybrid } from '../../lib/analysis';
import { analyseSamples } from '../../lib/musicMath/spectralAnalyzer';
import { getAudioContextConstructor } from '../../lib/audio/liveInput';
import {
  PitchTracker,
  SmoothedPitch,
  SpectralFrame,
  SpectralWorkletBridge,
  carnaticSwaraForPc,
  frameFromSpectralSummary,
  mockSpectralFrame,
  needleCents,
  rankRagasForFrame,
  readLiveSwara,
} from '../../lib/audio/spectralWorklet';
import { tetFrequency } from '../../lib/tuning';
import { Badge } from '../kit';

type RunningMode = 'mic' | 'demo' | null;

function rmsOf(samples: Float32Array): number {
  let total = 0;
  for (let i = 0; i < samples.length; i++) total += samples[i] * samples[i];
  return Math.sqrt(total / Math.max(1, samples.length));
}

/**
 * Live microphone / demo spectral lens.
 *
 * Preferred path: mic -> AudioWorkletNode (ring buffer, FFT and chroma on the
 * audio thread) -> compact frames. If the browser lacks worklets, the existing
 * main-thread STFT runs at a throttled rate and is labelled as a fallback.
 */
export function LiveSwaraLens({
  className,
  rootMidi,
  onRatio,
}: {
  className?: string;
  rootMidi: number;
  onRatio?: (ratio: number | null) => void;
}) {
  const saHz = tetFrequency(rootMidi);
  const [running, setRunning] = useState<RunningMode>(null);
  const [fallback, setFallback] = useState(false);
  const [frame, setFrame] = useState<SpectralFrame | null>(null);
  const [smoothed, setSmoothed] = useState<SmoothedPitch | null>(null);
  const [error, setError] = useState<string | null>(null);

  const trackerRef = useRef<PitchTracker>(new PitchTracker(saHz));
  const handleFrame = useCallback((next: SpectralFrame) => {
    setFrame(next);
    setSmoothed(trackerRef.current.update(next));
  }, []);

  const streamRef = useRef<MediaStream | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const bridgeRef = useRef<SpectralWorkletBridge | null>(null);
  const rafRef = useRef(0);
  const timerRef = useRef(0);
  const onRatioRef = useRef(onRatio);
  onRatioRef.current = onRatio;

  const stop = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = 0;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    bridgeRef.current?.dispose();
    bridgeRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const context = contextRef.current;
    contextRef.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    trackerRef.current.reset();
    setRunning(null);
    setFallback(false);
    setFrame(null);
    setSmoothed(null);
    onRatioRef.current?.(null);
  }, []);

  useEffect(() => stop, [stop]);

  useEffect(() => {
    trackerRef.current.setSa(saHz);
  }, [saHz]);

  useEffect(() => {
    const pitch = smoothed && smoothed.pitchHz > 0 ? smoothed.pitchHz : frame?.pitchHz;
    onRatioRef.current?.(pitch && pitch > 0 ? pitch / saHz : null);
  }, [smoothed, frame, saHz]);

  const startMic = async () => {
    stop();
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError('Microphone input is not available in this browser.');
      return;
    }
    const Ctor = getAudioContextConstructor();
    if (!Ctor) {
      setError('Web Audio is not available in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      streamRef.current = stream;
      const context = new Ctor();
      contextRef.current = context;
      await context.resume();
      const source = context.createMediaStreamSource(stream);
      const bridge = await SpectralWorkletBridge.create({
        context,
        source,
        saHz,
        onFrame: handleFrame,
        onError: (workletError) => setError(workletError.message),
      });
      if (bridge) {
        bridgeRef.current = bridge;
        setFallback(false);
      } else {
        // Feature-detected fallback: throttled main-thread STFT, clearly labelled.
        const analyser = context.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0.7;
        source.connect(analyser);
        const buffer = new Float32Array(analyser.fftSize);
        let tick = 0;
        const loop = () => {
          analyser.getFloatTimeDomainData(buffer);
          tick += 1;
          if (tick % 8 === 0) {
            const summary = analyseSamples(buffer, context.sampleRate, {
              fftSize: 4096,
              hopSize: 1024,
              maxFrames: 1,
            });
            const detected = summary.pitchHz > 0 ? null : detectPitchHybrid(buffer, context.sampleRate);
            handleFrame(
              frameFromSpectralSummary(
                { ...summary, pitchHz: summary.pitchHz > 0 ? summary.pitchHz : detected?.frequency ?? 0 },
                { rms: rmsOf(buffer) },
              ),
            );
          }
          rafRef.current = requestAnimationFrame(loop);
        };
        loop();
        setFallback(true);
      }
      setRunning('mic');
    } catch (micError) {
      setError(micError instanceof Error ? micError.message : 'Microphone permission was denied.');
      stop();
    }
  };

  const startDemo = () => {
    stop();
    setError(null);
    setRunning('demo');
    let index = 0;
    timerRef.current = window.setInterval(() => {
      const seconds = index / 25;
      const semitone = 7 + 4.2 * Math.sin(seconds * 0.9) + 0.3 * Math.sin(seconds * 8);
      const pitchHz = saHz * Math.pow(2, semitone / 12);
      handleFrame(mockSpectralFrame({ pitchHz, saHz, frameIndex: index }));
      index += 1;
    }, 40);
  };

  const reading =
    smoothed && smoothed.pitchHz > 0
      ? readLiveSwara(smoothed.pitchHz, saHz)
      : frame
        ? readLiveSwara(frame.pitchHz, saHz)
        : null;
  const needle = needleCents(reading?.deviationCents ?? 0);
  const pitchLocked = Boolean(smoothed?.active);
  const ragas = useMemo(() => (frame ? rankRagasForFrame(frame, 3) : []), [frame]);
  const strongestPc = useMemo(() => {
    if (!frame) return -1;
    let best = -1;
    let bestEnergy = 0;
    frame.pitchClassEnergy.forEach((energy, pc) => {
      if (energy > bestEnergy) {
        bestEnergy = energy;
        best = pc;
      }
    });
    return best;
  }, [frame]);

  return (
    <div className={`theory-spectral-block ${className ?? ''}`} data-testid="live-swara-lens">
      <div className="theory-live-head">
        <p className="section-label">
          <AudioLines size={12} /> Live spectral · swara · raga
        </p>
        <div className="btn-row">
          {running ? (
            <button type="button" className="btn btn-soft btn-sm" onClick={stop}>
              <Square size={11} /> Stop
            </button>
          ) : null}
          <button
            type="button"
            className={`btn btn-sm ${running === 'mic' ? 'btn-soft' : 'btn-ghost'}`}
            aria-pressed={running === 'mic'}
            onClick={() => (running === 'mic' ? stop() : void startMic())}
          >
            {running === 'mic' ? <MicOff size={11} /> : <Mic size={11} />}
            {running === 'mic' ? 'Stop mic' : 'Enable mic'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${running === 'demo' ? 'btn-soft' : 'btn-ghost'}`}
            aria-pressed={running === 'demo'}
            onClick={() => (running === 'demo' ? stop() : startDemo())}
          >
            <Play size={11} /> Demo signal
          </button>
        </div>
      </div>

      <div className="live-swara-status">
        <Badge variant={running === 'mic' && !fallback ? 'ok' : running ? 'cool' : 'outline'}>
          {running === 'mic' && !fallback
            ? 'AudioWorklet · audio thread'
            : running === 'mic'
              ? 'main-thread fallback'
              : running === 'demo'
                ? 'deterministic demo'
                : 'idle'}
        </Badge>
        <Badge variant={pitchLocked ? 'ok' : 'outline'}>
          {pitchLocked ? 'pitch locked' : 'tracking'}
        </Badge>
        <span className="hint mono">Sa {saHz < 200 ? 'low' : saHz < 400 ? 'middle' : 'high'} tuning</span>
        {frame ? (
          <span className="hint mono">
            {(smoothed?.pitchHz ?? frame.pitchHz) > 0
              ? 'pitch locked'
              : 'no pitch'}{' '}
            · clarity {(frame.clarity * 100).toFixed(0)}%
          </span>
        ) : null}
      </div>

      <div className="live-swara-readout" data-testid="live-swara-readout">
        <div>
          <span>Swara</span>
          <strong>{reading?.swara ?? '–'}</strong>
        </div>
        <div>
          <span>Cents from Sa</span>
          <strong>
            {reading ? `${reading.centsFromSa.toFixed(0)}¢` : '–'}
          </strong>
        </div>
        <div>
          <span>Shruti deviation</span>
          <strong className={reading && Math.abs(reading.deviationCents) > 10 ? 'is-warn' : ''}>
            {reading
              ? `${reading.deviationCents > 0 ? '+' : ''}${reading.deviationCents.toFixed(0)}¢`
              : '–'}
          </strong>
        </div>
        <div>
          <span>22-Shruti</span>
          <strong>{reading ? `${reading.shrutiIndex + 1} · ${reading.shrutiLabel}` : '–'}</strong>
        </div>
        <div>
          <span>Brightness</span>
          <strong>
            {frame
              ? frame.centroidHz < 1500
                ? 'warm'
                : frame.centroidHz < 4000
                  ? 'clear'
                  : 'bright'
              : '-'}
          </strong>
        </div>
        <div>
          <span>Strongest</span>
          <strong>{strongestPc >= 0 ? carnaticSwaraForPc(strongestPc) : '–'}</strong>
        </div>
      </div>

      <div className="live-tuning">
        <div className="tuner-scale" aria-hidden="true">
          <span className="tuner-needle" style={{ left: `${50 + needle}%` }} />
        </div>
        <div className="tuner-labels" aria-hidden="true">
          <span>−50¢</span>
          <span>0</span>
          <span>+50¢</span>
        </div>
        <span className="hint mono" data-testid="tuning-needle">
          {needle > 0 ? '+' : ''}
          {needle.toFixed(0)}¢ from shruti
        </span>
      </div>

      <div className="live-pc-bars" aria-hidden="true">
        {Array.from({ length: 12 }, (_, pc) => (
          <span key={pc}>
            <i
              style={{
                height: `${Math.round((frame?.pitchClassEnergy[pc] ?? 0) * 100)}%`,
              }}
            />
            <b>{carnaticSwaraForPc(pc).slice(0, 2)}</b>
          </span>
        ))}
      </div>

      <div className="live-raga-list">
        <span className="section-label">Top matching ragas</span>
        {ragas.length > 0 ? (
          ragas.map((raga) => (
            <span className="tag" key={raga.id}>
              {raga.name} · {Math.round(raga.score * 100)}%
            </span>
          ))
        ) : (
          <span className="hint">Play or sing a sustained note to rank Melakarta / Hindustani ragas.</span>
        )}
      </div>

      {error ? (
        <p className="hint" style={{ color: 'var(--meter-hot)' }}>
          {error}
        </p>
      ) : (
        <p className="hint">
          The worklet keeps the 4096-sample ring buffer, FFT and 12/22-bin chroma on the audio
          thread; the main thread only decodes 106-float frames.
        </p>
      )}
    </div>
  );
}
