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
import { AudienceMode, audienceProfile, praharForHour } from '../lib/studio/audienceProfiles';
import { AudienceSwitcher } from './studio/AudienceSwitcher';
import { MultiDeviceBalancePanel, type ListeningVolumeMode } from './studio/MultiDeviceBalancePanel';
import { ReferenceDeckPanel } from './studio/ReferenceDeckPanel';
import { stemProfilesFromArrangement } from '../lib/studio/acousticTools';
import {
  solveMinimaxDeviceMastering,
  type PlaybackDeviceId,
} from '../lib/physics/psychoacousticMastering';
import {
  aggregateStemEq,
  listeningAdjustedCurve,
  studioAudioBus,
  type LoopNote,
} from '../lib/audio/studioAudioBus';
import { balanceArc, decodeReferenceFile, type BalanceArc } from '../lib/audio/referenceDeck';
import { renderArrangementPcm } from '../lib/audio/offline';
import {
  exportArrangementAudio,
  exportArrangementMidi,
  midiBlob,
} from '../lib/audio/offlineExporter';
import { InvertibleCommandRingBuffer } from '../lib/studio/commandRingBuffer';
import { downloadBlob, slugify } from '../lib/download';

/** Flatten the current arrangement into loopable studio voices. */
function arrangementLoopNotes(arrangement: Arrangement): LoopNote[] {
  const events: LoopNote[] = [];
  const clampVelocity = (value: number): number =>
    Math.max(0.05, Math.min(1, value > 1 ? value / 127 : value));

  const addTrack = (notes: Arrangement['melody'], voice: LoopNote['voice']): void => {
    for (const note of notes) {
      events.push({
        step: note.step,
        midi: note.midi,
        length: note.length,
        velocity: clampVelocity(note.velocity),
        voice,
      });
    }
  };

  addTrack(arrangement.melody, 'bansuri');
  addTrack(arrangement.chords, 'piano');
  addTrack(arrangement.bass, 'bass');

  const drumVoices: Array<[keyof Arrangement['drums'], number, number]> = [
    ['kick', 36, 0.9],
    ['snare', 38, 0.75],
    ['hat', 42, 0.5],
    ['tabla', 45, 0.8],
  ];
  for (const [voice, midi, velocity] of drumVoices) {
    for (const step of arrangement.drums[voice]) {
      events.push({ step, midi, length: 1, velocity, voice: 'percussion' });
    }
  }

  if (events.length === 0) {
    for (let step = 0; step < 16; step += 4) {
      for (const midi of [60, 64, 67]) {
        events.push({ step, midi, length: 3, velocity: 0.55, voice: 'piano' });
      }
    }
    for (let step = 0; step < 16; step += 2) {
      events.push({ step, midi: 36, length: 1, velocity: 0.8, voice: 'percussion' });
    }
  }

  return events;
}
import { corpusInsights, matchCorpus, songFeatures } from '../lib/corpus/openMusicCorpus';
import type { StudioSong, StudioTrack } from '../lib/songStudio';

type Tab = 'music' | 'studio';

interface BalanceSnapshot {
  device: PlaybackDeviceId;
  listening: ListeningVolumeMode;
  beforeAfter: 'before' | 'after';
  applied: boolean;
}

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
  audience,
  onAudienceChange,
  localHour,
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
  audience: AudienceMode;
  onAudienceChange: (mode: AudienceMode) => void;
  localHour?: number;
}) {
  const [tab, setTab] = useState<Tab>('music');
  const [mix, setMix] = useState<MixStats>(() => emptyMixStats());
  const [checks, setChecks] = useState<StudioCheck[]>([]);
  const [apiReachable, setApiReachable] = useState<boolean | null>(null);
  const [apiChecking, setApiChecking] = useState(false);
  const [activeDevice, setActiveDevice] = useState<PlaybackDeviceId>('studio');
  const [listeningMode, setListeningMode] = useState<ListeningVolumeMode>('studio_reference');
  const [balancedApplied, setBalancedApplied] = useState(false);
  const [beforeAfter, setBeforeAfter] = useState<'before' | 'after'>('after');
  const [looping, setLooping] = useState(false);
  const deviceMastering = useMemo(
    () => solveMinimaxDeviceMastering(stemProfilesFromArrangement(arrangement), 16),
    [arrangement],
  );
  const balanceCurve = useMemo(
    () => aggregateStemEq(deviceMastering.stemEqAdjustmentsDb),
    [deviceMastering],
  );
  const audibleCurve = useMemo(
    () =>
      listeningAdjustedCurve(
        balanceCurve,
        listeningMode === 'quiet_night' ? 55 : 85,
      ),
    [balanceCurve, listeningMode],
  );

  const [reference, setReference] = useState<{
    name: string;
    durationSec: number;
    buffer: AudioBuffer;
    bands: number[];
  } | null>(null);
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const [auditionSource, setAuditionSource] = useState<'arrangement' | 'reference'>(
    'arrangement',
  );
  const [exporting, setExporting] = useState<'audio' | 'midi' | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const historyRef = useRef<InvertibleCommandRingBuffer<BalanceSnapshot> | null>(null);
  if (!historyRef.current) {
    historyRef.current = new InvertibleCommandRingBuffer<BalanceSnapshot>(
      {
        device: 'studio',
        listening: 'studio_reference',
        beforeAfter: 'after',
        applied: false,
      },
      32,
    );
  }
  const [historyState, setHistoryState] = useState(() => historyRef.current!.snapshot());

  const restoreBalance = useCallback(
    (snapshot: BalanceSnapshot) => {
      setActiveDevice(snapshot.device);
      setListeningMode(snapshot.listening);
      setBeforeAfter(snapshot.beforeAfter);
      setBalancedApplied(snapshot.applied);
      studioAudioBus.setDevice(snapshot.device);
      studioAudioBus.setListeningPhon(snapshot.listening === 'quiet_night' ? 55 : 85);
      studioAudioBus.setBeforeAfter(snapshot.beforeAfter);
      if (snapshot.applied) {
        studioAudioBus.setEqCurve(
          listeningAdjustedCurve(
            balanceCurve,
            snapshot.listening === 'quiet_night' ? 55 : 85,
          ),
        );
      }
    },
    [balanceCurve],
  );

  const commitBalance = useCallback(
    (label: string, next: Partial<BalanceSnapshot>) => {
      const history = historyRef.current;
      if (!history) return;
      const previous = history.state;
      const nextState = { ...previous, ...next };
      history.execute({
        id: `balance_${Date.now()}`,
        label,
        timestampMs: Date.now(),
        apply: () => nextState,
        invert: () => previous,
      });
      restoreBalance(history.state);
      setHistoryState(history.snapshot());
    },
    [restoreBalance],
  );

  const stepHistory = useCallback(
    (direction: 'undo' | 'redo') => {
      const history = historyRef.current;
      if (!history) return;
      if (direction === 'undo') history.undo();
      else history.redo();
      restoreBalance(history.state);
      setHistoryState(history.snapshot());
    },
    [restoreBalance],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      event.preventDefault();
      stepHistory(event.shiftKey ? 'redo' : 'undo');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepHistory]);

  const targetBands = useMemo(() => {
    const stems = stemProfilesFromArrangement(arrangement);
    const average = new Array<number>(24).fill(0);
    for (const stem of stems) {
      for (let band = 0; band < average.length; band++) {
        average[band] += Math.max(0, Math.min(60, (stem.bandDb[band] ?? -80) + 60));
      }
    }
    const divisor = Math.max(1, stems.length * 60);
    return average.map((value) => Number((value / divisor).toFixed(4)));
  }, [arrangement]);

  const referenceArc: BalanceArc | null = useMemo(
    () => (reference ? balanceArc(reference.bands, targetBands) : null),
    [reference, targetBands],
  );

  const handleReferenceFile = useCallback(async (file: File) => {
    setReferenceError(null);
    const context = studioAudioBus.audioContext;
    if (!context) {
      setReferenceError('File playback is not available in this browser.');
      return;
    }
    try {
      const decoded = await decodeReferenceFile(context, file);
      setReference({
        name: decoded.name,
        durationSec: decoded.durationSec,
        buffer: decoded.buffer,
        bands: decoded.bands,
      });
      setAuditionSource('reference');
      studioAudioBus.stopLoop();
      setLooping(false);
      studioAudioBus.setProgramFromBuffer(decoded.buffer);
      studioAudioBus.playReference(decoded.buffer, true);
    } catch (error) {
      setReferenceError(
        error instanceof Error ? error.message : 'That song could not be read.',
      );
    }
  }, []);

  const useArrangementSource = useCallback(() => {
    setAuditionSource('arrangement');
    studioAudioBus.stopReference();
    studioAudioBus.clearProgramReference();
  }, []);

  const removeReference = useCallback(() => {
    setReference(null);
    setReferenceError(null);
    setAuditionSource('arrangement');
    studioAudioBus.stopReference();
    studioAudioBus.clearProgramReference();
  }, []);

  const handleExport = useCallback(
    async (kind: 'audio' | 'midi') => {
      setExporting(kind);
      setExportNote(null);
      try {
        const base = slugify(arrangement.title) || 'sonawave-take';
        if (kind === 'midi') {
          downloadBlob(midiBlob(exportArrangementMidi(arrangement)), `${base}.mid`);
          setExportNote('MIDI draft saved.');
        } else {
          const blob = await exportArrangementAudio(arrangement, 2, {
            eqCurveDb: audibleCurve,
            deviceId: activeDevice,
            listeningPhon: listeningMode === 'quiet_night' ? 55 : 85,
          });
          downloadBlob(blob, `${base}.wav`);
          setExportNote('Audio file saved.');
        }
      } catch {
        setExportNote('Export is not available in this browser.');
      } finally {
        setExporting(null);
      }
    },
    [activeDevice, arrangement, audibleCurve, listeningMode],
  );

  useEffect(() => {
    studioAudioBus.setDevice(activeDevice);
  }, [activeDevice]);

  useEffect(
    () => () => {
      studioAudioBus.stopLoop();
      studioAudioBus.stopReference();
    },
    [],
  );

  useEffect(() => {
    if (!balancedApplied) return;
    studioAudioBus.setListeningPhon(listeningMode === 'quiet_night' ? 55 : 85);
    studioAudioBus.setEqCurve(audibleCurve);
    studioAudioBus.setBeforeAfter(beforeAfter);
  }, [audibleCurve, balancedApplied, beforeAfter, listeningMode]);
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

  const prahar = praharForHour(localHour ?? new Date().getHours());

  const referenceComparison = useMemo(() => {
    const sections =
      arrangement.progression.length > 0
        ? arrangement.progression.slice(0, 12).map((chord, index) => ({
            name: `Phrase ${index + 1}`,
            bars: 2,
            amplitude: Math.min(1, 0.35 + (chord.tension ?? 0.3) * 0.5),
            tension: Math.min(1, chord.tension ?? 0.4),
            density: Math.min(
              1,
              0.3 +
                arrangement.chords.filter((note) => note.step >= index * 8 && note.step < (index + 1) * 8)
                  .length /
                  12,
            ),
            hook: index === 0 ? 0.3 : 0.4,
          }))
        : [{ name: 'Verse', bars: 4, amplitude: 0.45, tension: 0.4, density: 0.4, hook: 0.3 }];
    const tracks: StudioTrack[] = ([
      {
        id: 'lead',
        voice: 'bansuri',
        gainDb: 0,
        notes: arrangement.melody.slice(0, 128).map((note) => ({
          step: note.step,
          midi: note.midi,
          length: note.length,
          velocity: note.velocity / 127,
        })),
      },
      {
        id: 'keys',
        voice: 'piano',
        gainDb: -4,
        notes: arrangement.chords.slice(0, 128).map((note) => ({
          step: note.step,
          midi: note.midi,
          length: note.length,
          velocity: note.velocity / 127,
        })),
      },
      {
        id: 'low',
        voice: 'bass',
        gainDb: -6,
        notes: arrangement.bass.slice(0, 128).map((note) => ({
          step: note.step,
          midi: note.midi,
          length: note.length,
          velocity: note.velocity / 127,
        })),
      },
      {
        id: 'tabla',
        voice: 'percussion',
        gainDb: -8,
        notes: arrangement.drums.tabla.flatMap((velocity, step) =>
          velocity > 0 ? [{ step, midi: 36, length: 1, velocity }] : [],
        ),
      },
    ] satisfies StudioTrack[]).filter((track) => track.notes.length > 0);
    const song: StudioSong = {
      schema: 'sonawave.song.v1',
      title: arrangement.title,
      prompt: '',
      bpm: arrangement.bpm,
      scaleId,
      rootMidi,
      seed: arrangement.progression.length + 1,
      sections,
      tracks,
      lyrics: [],
    };
    const features = songFeatures(song);
    const matches = matchCorpus(features);
    return { features, matches, insights: corpusInsights(features, matches) };
  }, [arrangement, scaleId, rootMidi]);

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
          <AudienceSwitcher
            mode={audience}
            onChange={onAudienceChange}
            localHour={localHour}
            compact
          />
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
            <Readout label="Loudness" value={formatLufs(mix.integratedLufs)} unit="overall" />
            <Readout label="Recent loudness" value={formatLufs(mix.shortTermLufs)} unit="recent" />
            <Readout label="Headroom" value={formatDb(mix.truePeakDbtp)} unit="peak" />
            <Readout
              label="Phase"
              value={mix.correlation.toFixed(2)}
              unit={mix.correlation < 0 ? 'mono risk' : 'phase'}
            />
            <Readout label="Punch" value={mix.crestFactor.toFixed(1)} unit="dynamic" />
            <Readout label="Low bands" value={Math.round((mix.bands.sub + mix.bands.low) * 100)} unit="%" />
          </div>

          <div className="reference-compare" aria-live="polite">
            <div className="reference-compare-head">
              <strong>Compared against open references</strong>
              {referenceComparison.matches[0] ? (
                <Badge variant="outline">{referenceComparison.matches[0].record.tradition}</Badge>
              ) : null}
            </div>
            <ul>
              {referenceComparison.insights.map((insight) => (
                <li key={insight}>{insight}</li>
              ))}
            </ul>
            <p className="hint">
              {audienceProfile(audience).feedbackHint}
              {audience === 'indian_classical'
                ? ` ${prahar.name}: ${prahar.hint} Try ${prahar.ragaHint}.`
                : ''}
            </p>
          </div>

          <MultiDeviceBalancePanel
            result={deviceMastering}
            activeDevice={activeDevice}
            onSelectDevice={(device) => {
              commitBalance('Changed the speaker', { device });
              studioAudioBus.previewChord([60, 64, 67]);
            }}
            listeningMode={listeningMode}
            onChangeListeningMode={(mode) => commitBalance('Changed the listening level', { listening: mode })}
            beforeAfter={beforeAfter}
            onChangeBeforeAfter={(mode) => {
              commitBalance('Compared before and after', { beforeAfter: mode });
              if (!looping) studioAudioBus.previewChord([60, 64, 67]);
            }}
            looping={looping}
            onToggleLoop={() => {
              if (looping) {
                studioAudioBus.stopLoop();
                setLooping(false);
                studioAudioBus.clearProgramReference();
                return;
              }
              studioAudioBus.stopReference();
              setAuditionSource('arrangement');
              const started = studioAudioBus.startLoop(
                arrangementLoopNotes(arrangement),
                arrangement.bpm,
                Math.max(16, arrangement.steps),
              );
              setLooping(started);
              if (started) {
                void renderArrangementPcm(arrangement, 'master', 1)
                  .then((pcm) =>
                    studioAudioBus.setProgramReference([pcm.left, pcm.right], pcm.sampleRate),
                  )
                  .catch(() => undefined);
              }
            }}
            isBalancedApplied={balancedApplied}
            onApplyMultiDeviceBalance={() => {
              commitBalance('Made it shine', { applied: true, beforeAfter: 'after' });
              studioAudioBus.previewChord([48, 55, 60, 64]);
              onChecked?.();
            }}
          />

          <ReferenceDeckPanel
            referenceName={reference?.name ?? null}
            durationSec={reference?.durationSec ?? 0}
            arc={referenceArc}
            error={referenceError}
            activeSource={auditionSource}
            onFile={(file) => void handleReferenceFile(file)}
            onUseArrangement={useArrangementSource}
            onRemove={removeReference}
          />

          <div className="acoustic-clash">
            <div className="acoustic-clash-head">
              <strong>Take it with you</strong>
              <span className="hint">{exportNote ?? 'Rendered on this device'}</span>
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => void handleExport('audio')}
                disabled={exporting !== null}
              >
                {exporting === 'audio' ? 'Rendering…' : 'Export audio file'}
              </button>
              <button
                type="button"
                className="btn btn-soft btn-sm"
                onClick={() => void handleExport('midi')}
                disabled={exporting !== null}
              >
                {exporting === 'midi' ? 'Writing…' : 'Export MIDI draft'}
              </button>
            </div>
          </div>

          <div className="acoustic-clash">
            <div className="acoustic-clash-head">
              <strong>Recent changes</strong>
              <span className="hint">
                {historyState.canUndo ? historyState.undoLabel : 'Nothing to undo yet'}
              </span>
            </div>
            <div className="btn-row">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => stepHistory('undo')}
                disabled={!historyState.canUndo}
              >
                Undo
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => stepHistory('redo')}
                disabled={!historyState.canRedo}
              >
                Redo
              </button>
            </div>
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
