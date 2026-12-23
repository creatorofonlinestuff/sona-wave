import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Link2, Music, Play, Sparkles, Square, Undo2, Wand2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ToggleGroup,
  ToggleGroupItem,
} from '../kit';
import { getScale } from '../../lib/harmony';
import { downloadBlob } from '../../lib/download';
import { hashString } from '../../lib/random';
import {
  StudioSong,
  analyzeStudioSong,
  applyStudioFix,
  studioHash,
  studioMasking,
  studioSongFromUrlHash,
} from '../../lib/songStudio';
import {
  QUICK_CHIPS,
  STUDIO_TALAS,
  StudioGenerationResult,
  generateStudioSong,
  studioArcBars,
  suggestedStudioFix,
} from '../../lib/songStudioClient';
import { getTala, scoreProsody } from '../../lib/physics/prosodySync';
import { renderStudioWav, studioExportName, studioSongToMidi } from '../../lib/songStudioExport';
import { AudienceMode, audienceFeedback } from '../../lib/studio/audienceProfiles';
import { AcousticBodyPanel } from '../studio/AcousticBodyPanel';
import { GrooveCoachPanel } from '../studio/GrooveCoachPanel';
import { defaultBodyForAudience } from '../../lib/audio/deviceChain';
import type { AcousticBodyPreset, GamakaType } from '../../lib/physics/gamakaResonatorField';
import { solveMinimaxDeviceMastering } from '../../lib/physics/psychoacousticMastering';
import { stemProfilesFromStudioSong, trajectoryForNotes } from '../../lib/studio/acousticTools';
import { InvertibleCommandRingBuffer } from '../../lib/studio/commandRingBuffer';
import { AudienceSwitcher } from '../studio/AudienceSwitcher';
import { DevicePreview } from '../studio/DevicePreview';
import { ReferenceLibrary } from '../studio/ReferenceLibrary';
import { DeviceId, diagnoseDevice, shineFix } from '../../lib/physics/devicePerception';
import {
  CorpusRecord,
  corpusInsights,
  corpusRecordToStudioSong,
  importOpenMusicJson,
  matchCorpus,
  sampleCorpusRecords,
  songFeatures,
} from '../../lib/corpus/openMusicCorpus';
import { ArcRibbon } from './ArcRibbon';
import { StudioTrackGrid } from './StudioTrackGrid';
import { useStudioPlayback } from './useStudioPlayback';

interface Suggestion {
  label: string;
  song: StudioSong;
}

function suggestionFor(song: StudioSong): Suggestion | null {
  const fix = suggestedStudioFix(song);
  if (!fix) return null;
  return { label: fix.label, song: applyStudioFix(song, fix) };
}

function initialSong(): StudioSong | null {
  if (typeof window === 'undefined') return null;
  return studioSongFromUrlHash(window.location.hash);
}

/**
 * Song Studio: describe a mood, get a playable multi-part song, audition the
 * current take against a suggested lift while it plays, and take the result
 * out as a MIDI file or a rendered WAV.
 */
export function SongStudioPanel({
  className,
  audience = 'songwriter',
  onAudienceChange = () => undefined,
  localHour,
}: {
  className?: string;
  audience?: AudienceMode;
  onAudienceChange?: (mode: AudienceMode) => void;
  localHour?: number;
}) {
  const [prompt, setPrompt] = useState('Monsoon Yaman fusion with sitar and bansuri');
  const [talaId, setTalaId] = useState('teentaal');
  const [song, setSong] = useState<StudioSong | null>(initialSong);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(() => {
    const restored = initialSong();
    return restored ? suggestionFor(restored) : null;
  });
  const [previous, setPrevious] = useState<StudioSong | null>(null);
  const [variant, setVariant] = useState<'current' | 'suggested'>('current');
  const [generation, setGeneration] = useState<StudioGenerationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeBar, setActiveBar] = useState(0);
  const [exporting, setExporting] = useState<'midi' | 'wav' | null>(null);
  const [progress, setProgress] = useState(0);
  const [copied, setCopied] = useState(false);
  const [deviceId, setDeviceId] = useState<DeviceId>('phone');
  const [bodyPreset, setBodyPreset] = useState<AcousticBodyPreset>(() =>
    defaultBodyForAudience(audience),
  );
  const [glideStyle, setGlideStyle] = useState<GamakaType>('meend');
  const [spaceCarved, setSpaceCarved] = useState(false);
  const [importedRecords, setImportedRecords] = useState<CorpusRecord[]>([]);
  const [importIssues, setImportIssues] = useState<string[]>([]);
  const [previewRecord, setPreviewRecord] = useState<CorpusRecord | null>(null);
  const [shineSummary, setShineSummary] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const lastWrittenHashRef = useRef('');

  useEffect(() => {
    setBodyPreset(defaultBodyForAudience(audience));
  }, [audience]);

  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  useEffect(() => {
    const onHashChange = () => {
      // Our own writes must not clobber the take that produced them.
      if (window.location.hash === lastWrittenHashRef.current) return;
      const restored = studioSongFromUrlHash(window.location.hash);
      if (restored) {
        setSong(restored);
        setSuggestion(suggestionFor(restored));
        setPrevious(null);
        setVariant('current');
        setActiveBar(0);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const audible = variant === 'suggested' && suggestion ? suggestion.song : song;
  const previewSong = useMemo(
    () => (previewRecord ? corpusRecordToStudioSong(previewRecord) : null),
    [previewRecord],
  );
  const playback = useStudioPlayback(previewSong ?? audible, { deviceId, bodyPreset });

  useEffect(() => {
    if (previewRecord && !playback.playing) playback.toggle();
    // The preview song is set first, then the hook starts it on the next render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewRecord]);

  const togglePlayback = useCallback(() => {
    if (playback.playing) {
      playback.stop();
      setPreviewRecord(null);
      return;
    }
    playback.toggle();
  }, [playback]);

  const masking = useMemo(() => (audible ? studioMasking(audible) : null), [audible]);
  const bars = useMemo(
    () => (audible ? studioArcBars(audible, masking?.mudZone ?? 0) : []),
    [audible, masking],
  );
  const analysis = useMemo(() => (audible ? analyzeStudioSong(audible) : null), [audible]);
  const acousticStems = useMemo(
    () => (audible ? stemProfilesFromStudioSong(audible) : []),
    [audible],
  );
  const acousticMastering = useMemo(
    () => (acousticStems.length >= 2 ? solveMinimaxDeviceMastering(acousticStems, 20) : null),
    [acousticStems],
  );
  const acousticTrajectory = useMemo(() => {
    if (!audible) return [];
    const lead =
      audible.tracks.find((track) => track.voice === 'bansuri') ??
      audible.tracks.find((track) => track.voice === 'sitar') ??
      audible.tracks[0];
    return lead
      ? trajectoryForNotes(lead.notes, audible.scaleId, glideStyle, audible.rootMidi)
      : [];
  }, [audible, glideStyle]);

  const carveHistoryRef = useRef<InvertibleCommandRingBuffer<StudioSong> | null>(null);
  const [carveHistory, setCarveHistory] = useState({ canUndo: false, canRedo: false });

  const restoreSong = useCallback(
    (next: StudioSong) => {
      if (variant === 'suggested' && suggestion) {
        setSuggestion({ ...suggestion, song: next });
      } else {
        setSong(next);
      }
    },
    [suggestion, variant],
  );

  const commitSongChange = useCallback(
    (label: string, mutator: (source: StudioSong) => StudioSong) => {
      if (!audible) return;
      const previous = audible;
      const next = mutator(previous);
      if (!carveHistoryRef.current || carveHistoryRef.current.state !== previous) {
        carveHistoryRef.current = new InvertibleCommandRingBuffer<StudioSong>(previous, 32);
      }
      const history = carveHistoryRef.current;
      history.execute({
        id: `song_change_${Date.now()}`,
        label,
        timestampMs: Date.now(),
        apply: () => next,
        invert: () => previous,
      });
      restoreSong(next);
      setCarveHistory({ canUndo: history.canUndo, canRedo: history.canRedo });
    },
    [audible, restoreSong],
  );

  const stepCarveHistory = useCallback(
    (direction: 'undo' | 'redo') => {
      const history = carveHistoryRef.current;
      if (!history) return;
      if (direction === 'undo') history.undo();
      else history.redo();
      restoreSong(history.state);
      setCarveHistory({ canUndo: history.canUndo, canRedo: history.canRedo });
    },
    [restoreSong],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      const target = event.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      event.preventDefault();
      stepCarveHistory(event.shiftKey ? 'redo' : 'undo');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stepCarveHistory]);

  const carveSpace = useCallback(() => {
    if (!acousticMastering) return;
    commitSongChange('Carved space for the lead voice', (source) => ({
      ...source,
      tracks: source.tracks.map((track) => {
        const eq = acousticMastering.stemEqAdjustmentsDb[track.id];
        if (!eq || eq.length === 0) return track;
        const mean = eq.reduce((sum, value) => sum + value, 0) / eq.length;
        const lowMidCut = Math.min(0, ...eq.slice(4, 12));
        const delta = Math.max(-6, Math.min(2, mean + lowMidCut * 0.35));
        return { ...track, gainDb: Math.max(-24, Math.min(6, track.gainDb + delta)) };
      }),
    }));
    setSpaceCarved(true);
  }, [acousticMastering, commitSongChange]);

  const nudgePercussion = useCallback(
    (stepDelta: number) => {
      if (!stepDelta) return;
      commitSongChange('Tightened the pocket', (source) => ({
        ...source,
        tracks: source.tracks.map((track) =>
          track.voice === 'percussion'
            ? {
                ...track,
                notes: track.notes.map((note) => ({
                  ...note,
                  step: Math.max(0, note.step + stepDelta),
                })),
              }
            : track,
        ),
      }));
    },
    [commitSongChange],
  );

  const applySupportGain = useCallback(
    (linearScale: number) => {
      const gainDb = 20 * Math.log10(Math.max(0.5, Math.min(1, linearScale)));
      if (gainDb >= -0.05) return;
      commitSongChange('Made room around the lead', (source) => ({
        ...source,
        tracks: source.tracks.map((track) =>
          track.voice === 'bass' || track.voice === 'tanpura'
            ? { ...track, gainDb: Math.max(-24, track.gainDb + gainDb) }
            : track,
        ),
      }));
    },
    [commitSongChange],
  );
  const prosody = useMemo(
    () =>
      scoreProsody(audible?.lyrics[0]?.text ?? '', {
        tala: getTala(talaId),
        subdivision: 2,
      }),
    [audible, talaId],
  );
  const active = bars[Math.min(activeBar, Math.max(0, bars.length - 1))];

  const referenceRecords = useMemo(() => {
    const merged = new Map<string, CorpusRecord>();
    for (const record of [...sampleCorpusRecords(6), ...importedRecords]) merged.set(record.id, record);
    return [...merged.values()].slice(0, 24);
  }, [importedRecords]);
  const songFeaturesValue = useMemo(() => (audible ? songFeatures(audible) : null), [audible]);
  const corpusMatches = useMemo(
    () => (songFeaturesValue ? matchCorpus(songFeaturesValue, referenceRecords, 3) : []),
    [songFeaturesValue, referenceRecords],
  );
  const corpusReadout = useMemo(
    () => (songFeaturesValue ? corpusInsights(songFeaturesValue, corpusMatches) : []),
    [songFeaturesValue, corpusMatches],
  );
  const deviceFindings = useMemo(
    () => (audible ? diagnoseDevice(audible, deviceId) : []),
    [audible, deviceId],
  );
  const coaching = useMemo(
    () => (analysis ? audienceFeedback(audience, analysis) : []),
    [analysis, audience],
  );

  const importReference = useCallback((raw: string) => {
    const result = importOpenMusicJson(raw);
    setImportIssues(result.issues);
    if (result.records.length > 0) {
      setImportedRecords((previous) => {
        const merged = new Map(previous.map((record) => [record.id, record]));
        for (const record of result.records) merged.set(record.id, record);
        return [...merged.values()].slice(-24);
      });
    }
  }, []);

  const auditionReference = useCallback(
    (record: CorpusRecord) => {
      if (previewRecord?.id === record.id && playback.playing) {
        playback.stop();
        setPreviewRecord(null);
        return;
      }
      setPreviewRecord(record);
    },
    [previewRecord, playback],
  );

  const writeHash = useCallback((next: StudioSong) => {
    if (typeof window === 'undefined') return;
    const hash = studioHash(window.location.hash, next);
    lastWrittenHashRef.current = `#${hash}`;
    window.location.hash = hash;
  }, []);

  const applyShine = useCallback(() => {
    if (!audible) return;
    const fixed = shineFix(audible);
    setSong(fixed.song);
    setSuggestion(suggestionFor(fixed.song));
    setShineSummary(fixed.summary);
    setVariant('current');
    writeHash(fixed.song);
  }, [audible, writeHash]);

  const generate = useCallback(
    async (rawPrompt?: string) => {
      const text = (rawPrompt ?? prompt).trim();
      if (!text) return;
      setBusy(true);
      setError(null);
      const seed = hashString(`${text}|${talaId}`) % 2_147_483_647;
      const result = await generateStudioSong({
        prompt: text,
        talaId,
        context: { seed },
        audience,
        localHour,
      });
      if (!mountedRef.current) return;
      setGeneration(result);
      setSong(result.song);
      setSuggestion(suggestionFor(result.song));
      setPrevious(null);
      setVariant('current');
      setActiveBar(0);
      setBusy(false);
      writeHash(result.song);
    },
    [prompt, talaId, writeHash, audience, localHour],
  );

  const applyNudge = () => {
    if (!suggestion) return;
    setPrevious(song);
    setSong(suggestion.song);
    setSuggestion(suggestionFor(suggestion.song));
    setVariant('current');
    writeHash(suggestion.song);
  };

  const revertNudge = () => {
    if (!previous) return;
    setSong(previous);
    setSuggestion(suggestionFor(previous));
    setPrevious(null);
    setVariant('current');
    writeHash(previous);
  };

  const exportMidi = () => {
    if (!audible) return;
    setExporting('midi');
    setError(null);
    try {
      const bytes = studioSongToMidi(audible);
      downloadBlob(new Blob([bytes], { type: 'audio/midi' }), studioExportName(audible, 'mid'));
    } catch {
      setError('The MIDI file could not be prepared in this browser.');
    } finally {
      setExporting(null);
    }
  };

  const exportWav = async () => {
    if (!audible) return;
    setExporting('wav');
    setProgress(0);
    setError(null);
    try {
      const blob = await renderStudioWav(audible, {
        onProgress: (ratio) => {
          if (mountedRef.current) setProgress(ratio);
        },
      });
      downloadBlob(blob, studioExportName(audible, 'wav'));
    } catch {
      setError('The audio could not be rendered in this browser.');
    } finally {
      if (mountedRef.current) setExporting(null);
    }
  };

  const copyLink = async () => {
    if (!audible) return;
    writeHash(audible);
    const hash = window.location.hash.replace(/^#/, '');
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}#${hash}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="song-studio-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Full song · words · parts · takes</span>
          <h2 className="card-title" id="song-studio-title">
            Song Studio
          </h2>
          <p className="card-sub">
            Hum a mood. Get a whole song back: flute, sitar, bass and tabla locked to a rhythm
            cycle, with words that sit where they are easy to sing.
          </p>
        </div>
        <Badge variant="accent">
          <Sparkles size={10} /> {song ? `${song.sections.length} parts` : 'ready'}
        </Badge>
      </div>

      <AudienceSwitcher
        mode={audience}
        onChange={onAudienceChange}
        localHour={localHour}
      />

      <form
        className="vibe-form"
        onSubmit={(event) => {
          event.preventDefault();
          void generate();
        }}
      >
        <input
          className="text-input"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          aria-label="Describe the song you want"
          placeholder="e.g. monsoon raga with sitar, flute and a slow tabla"
        />
        <Button type="submit" disabled={busy} aria-label="Write the song">
          <Wand2 size={14} /> {busy ? 'Writing…' : 'Write the song'}
        </Button>
      </form>

      <div className="tag-row" style={{ marginTop: 8 }}>
        {QUICK_CHIPS.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="tag tag--accent studio-chip"
            onClick={() => {
              setPrompt(chip.prompt.trim());
              void generate(chip.prompt);
            }}
            disabled={busy}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className="studio-controls">
        <label className="sw-slider-label" htmlFor="studio-tala">
          Rhythm cycle
        </label>
        <select
          id="studio-tala"
          className="text-input studio-select"
          value={talaId}
          onChange={(event) => setTalaId(event.target.value)}
          aria-label="Rhythm cycle"
        >
          {STUDIO_TALAS.map((tala) => (
            <option key={tala.id} value={tala.id}>
              {tala.name} · {tala.matras} beats
            </option>
          ))}
        </select>
        {playback.playing ? (
          <Badge variant="ok">
            <Play size={9} /> Playing
          </Badge>
        ) : null}
      </div>

      {song && audible ? (
        <AcousticBodyPanel
          audienceMode={audience}
          body={bodyPreset}
          onBodyChange={setBodyPreset}
          glideStyle={glideStyle}
          onGlideStyleChange={setGlideStyle}
          trajectoryFrames={acousticTrajectory}
          collisions={acousticMastering?.topCollisions ?? []}
          isSpaceCarved={spaceCarved}
          onCarveSpace={carveSpace}
        />
      ) : null}

      {song && audible && !previewRecord ? (
        <GrooveCoachPanel
          song={audible}
          talaId={talaId}
          onNudgePercussion={nudgePercussion}
          onApplySupportGain={applySupportGain}
        />
      ) : null}

      {song && audible && !previewRecord ? (
        <div className="acoustic-clash">
          <div className="acoustic-clash-head">
            <strong>Recent changes</strong>
            <span className="hint">
              {carveHistory.canUndo ? 'Undo is ready' : 'Nothing to undo yet'}
            </span>
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => stepCarveHistory('undo')}
              disabled={!carveHistory.canUndo}
            >
              Undo
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => stepCarveHistory('redo')}
              disabled={!carveHistory.canRedo}
            >
              Redo
            </button>
          </div>
        </div>
      ) : null}

      {error ? (
        <p className="hint" role="alert">
          {error}
        </p>
      ) : null}

      {song && audible ? (
        <div className="studio-result">
          <div className="badge-row">
            <Badge variant="accent">{audible.title}</Badge>
            <Badge variant="ok">
              {generation?.source === 'server' ? 'Fresh from the studio' : 'Made on this device'}
            </Badge>
            <Badge variant="outline">{audible.bpm} BPM</Badge>
            <Badge variant="cool">{getScale(audible.scaleId).name}</Badge>
            {analysis ? <Badge variant="warm">Shape {Math.round(analysis.score * 100)}</Badge> : null}
          </div>

          <div className="studio-transport">
            <Button
              size="sm"
              variant="soft"
              onClick={togglePlayback}
              disabled={!playback.supported}
              aria-label={
                previewRecord
                  ? playback.playing
                    ? 'Stop the reference'
                    : 'Play the reference'
                  : playback.playing
                    ? 'Stop playback'
                    : 'Play the song'
              }
            >
              {playback.playing ? <Square size={12} /> : <Play size={12} />}
              {playback.playing ? 'Stop' : 'Play'}
            </Button>
            <ToggleGroup
              type="single"
              value={variant}
              onValueChange={(value) => {
                if (value === 'current' || value === 'suggested') setVariant(value);
              }}
              aria-label="Compare the current take with the suggested lift"
            >
              <ToggleGroupItem value="current">Current</ToggleGroupItem>
              <ToggleGroupItem value="suggested" disabled={!suggestion}>
                Suggested lift
              </ToggleGroupItem>
            </ToggleGroup>
            {suggestion ? (
              <Button size="sm" variant="outline" onClick={applyNudge} aria-label="Keep this lift">
                <Sparkles size={12} /> Keep this lift
              </Button>
            ) : null}
            {previous ? (
              <Button size="sm" variant="ghost" onClick={revertNudge} aria-label="Undo the lift">
                <Undo2 size={12} /> Undo
              </Button>
            ) : null}
          </div>

          <DevicePreview
            device={deviceId}
            onDeviceChange={setDeviceId}
            findings={deviceFindings}
            onShine={applyShine}
            shineSummary={shineSummary}
          />

          {suggestion ? (
            <p className="hint">
              {variant === 'suggested'
                ? `Previewing: ${suggestion.label}.`
                : `On deck: ${suggestion.label}. Toggle it while the song plays.`}
            </p>
          ) : (
            <p className="hint">This take already sits where it wants to. Play it or export it.</p>
          )}

          <ArcRibbon bars={bars} activeBar={activeBar} onSelect={setActiveBar} />

          {active ? (
            <p className="studio-bar-readout" aria-live="polite">
              <strong>
                Bar {active.bar + 1} · {active.section}
              </strong>{' '}
              · {Math.round(active.energy * 100)}% energy
              {active.isHook ? ' · the hook lands here' : ''}
              {active.crowding > 0.28 ? ' · the middle is crowded here' : ''}
            </p>
          ) : null}

          <div className="studio-columns">
            <div>
              <h3 className="studio-subtitle">
                <Music size={13} /> Parts
              </h3>
              <StudioTrackGrid song={audible} />
            </div>
            <div>
              <h3 className="studio-subtitle">
                <Sparkles size={13} /> Words
              </h3>
              <div className="studio-lyrics">
                {audible.lyrics.length > 0 ? (
                  audible.lyrics.map((line) => (
                    <p className="studio-lyric" key={`${line.section}-${line.text}`}>
                      <span className="studio-lyric-section">{line.section}</span>
                      {line.text}
                    </p>
                  ))
                ) : (
                  <p className="hint">This take is instrumental.</p>
                )}
              </div>
              <p className="hint">{prosody.issues[0]}</p>
            </div>
          </div>

          <div className="badge-row" style={{ marginTop: 10 }}>
            <Button size="sm" variant="outline" onClick={exportMidi} disabled={exporting !== null} aria-label="Export MIDI file">
              <Download size={12} /> {exporting === 'midi' ? 'Preparing…' : 'MIDI file'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => void exportWav()} disabled={exporting !== null} aria-label="Export WAV audio">
              <Download size={12} /> {exporting === 'wav' ? `Rendering ${Math.round(progress * 100)}%` : 'WAV audio'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void copyLink()}>
              <Link2 size={12} /> {copied ? 'Link copied' : 'Copy link'}
            </Button>
          </div>

          {exporting === 'wav' ? (
            <div
              className="studio-progress"
              role="progressbar"
              aria-label="Rendering audio"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
            >
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          ) : null}

          <Card style={{ marginTop: 12 }}>
            <CardHeader>
              <CardTitle>What the room hears</CardTitle>
              <CardDescription>
                {masking && masking.mudZone > 0.28
                  ? 'The low middle is crowded: lift the lead or soften the strings.'
                  : 'The parts have room to breathe.'}{' '}
                {analysis && analysis.dynamicLift > 0.15
                  ? 'The chorus opens up.'
                  : 'The chorus could open up more.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="badge-row">
                <Badge variant="outline">{audible.tracks.length} parts</Badge>
                <Badge variant="outline">
                  {audible.tracks.reduce((sum, track) => sum + track.notes.length, 0)} notes
                </Badge>
                <Badge variant="cool">{prosody.tala.name} cycle</Badge>
                <Badge variant="warm">{Math.round(prosody.score * 100)} word fit</Badge>
                <Badge variant="outline">
                  {generation
                    ? generation.latencyMs < 1200
                      ? 'quick take'
                      : 'steady take'
                    : 'ready'}
                </Badge>
              </div>
              {coaching.length > 0 ? (
                <ul className="audience-coaching">
                  {coaching.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
        </div>
      ) : (
        <p className="hint">
          Describe a mood or pick a chip. Song Studio writes the parts, the words and a take you
          can lift in one click.
        </p>
      )}

      <ReferenceLibrary
        records={referenceRecords}
        matches={corpusMatches}
        insights={corpusReadout}
        onAudition={auditionReference}
        onImport={importReference}
        importIssues={importIssues}
        playingId={previewRecord?.id ?? null}
      />
    </section>
  );
}
