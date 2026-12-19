import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_MASTER_PARAMS,
  DEFAULT_SYNTH_PARAMS,
  MasterParams,
  SonaEngine,
  SynthParams,
} from './lib/audio/engine';
import { ExportTarget, renderArrangementWav } from './lib/audio/offline';
import { downloadBlob, slugify } from './lib/download';
import {
  Chord,
  ProgressionStyle,
  TuningSystem,
  generateProgression,
  getScale,
  midiToFreq,
  tensionCurve,
} from './lib/harmony';
import { encodeMidi } from './lib/midi';
import { fetchHarmonyReadings } from './lib/harmonyApi';
import {
  Arrangement,
  CriticSuggestion,
  DrumPattern,
  VIBE_PRESETS,
  arrangementToMidiTracks,
  critiqueArrangement,
  generateArrangement,
} from './lib/producer';
import { CommandAction, CommandPalette } from './components/CommandPalette';
import { HarmonyPanel } from './components/HarmonyPanel';
import { MasteringPanel } from './components/MasteringPanel';
import { MicPanel } from './components/MicPanel';
import { ProducerPanel } from './components/ProducerPanel';
import { SequencerPanel } from './components/SequencerPanel';
import { StudioHeader } from './components/StudioHeader';
import { SynthPanel } from './components/SynthPanel';
import { StudioMode, Theme } from './components/ui';
import { Icon } from './components/Icon';

const INITIAL_VIBE = '1995 Biddu / Alisha Chinai breezy synth-pop hook';
const INITIAL_ARRANGEMENT = generateArrangement(INITIAL_VIBE, 1);

function readStored<T extends string>(key: string, fallback: T): T {
  try {
    const value = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    return (value as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => readStored('sonawave.theme', 'light'));
  const [mode, setMode] = useState<StudioMode>(() => readStored('sonawave.mode', 'sketch'));
  const [paletteOpen, setPaletteOpen] = useState(false);

  const [synth, setSynth] = useState<SynthParams>(DEFAULT_SYNTH_PARAMS);
  const [master, setMaster] = useState<MasterParams>(DEFAULT_MASTER_PARAMS);
  const [engine] = useState(() => new SonaEngine());

  const [arrangement, setArrangement] = useState<Arrangement>(INITIAL_ARRANGEMENT);
  const [vibeDraft, setVibeDraft] = useState(INITIAL_VIBE);
  const [vibe, setVibe] = useState(INITIAL_VIBE);
  const [seed, setSeed] = useState(1);
  const [scaleId, setScaleId] = useState(INITIAL_ARRANGEMENT.scaleId);
  const [rootMidi, setRootMidi] = useState(INITIAL_ARRANGEMENT.rootMidi);
  const [tuning, setTuning] = useState<TuningSystem>('12-TET');
  const [lockedProgression, setLockedProgression] = useState<Chord[] | null>(null);
  const [selectedChordIndex, setSelectedChordIndex] = useState(0);

  const [playing, setPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [heldNotes, setHeldNotes] = useState<Set<number>>(new Set());
  const [audioReady, setAudioReady] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [leftAnalyser, setLeftAnalyser] = useState<AnalyserNode | null>(null);
  const [rightAnalyser, setRightAnalyser] = useState<AnalyserNode | null>(null);
  const [exporting, setExporting] = useState<ExportTarget | 'midi' | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [engineSource, setEngineSource] = useState<'go' | 'fallback'>('fallback');

  const toastTimer = useRef<number | undefined>(undefined);
  const pendingNotes = useRef<Set<number>>(new Set());
  const arrangementRef = useRef(arrangement);
  arrangementRef.current = arrangement;
  const firstArrangementEffect = useRef(true);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('sonawave.theme', theme);
    } catch {
      /* storage unavailable */
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#12100E' : '#FAF8F5');
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('sonawave.mode', mode);
    } catch {
      /* storage unavailable */
    }
  }, [mode]);

  useEffect(() => {
    const endpoint = import.meta.env.VITE_HARMONY_ENDPOINT as string | undefined;
    if (!import.meta.env.PROD && !endpoint) {
      setEngineSource('fallback');
      return;
    }
    let alive = true;
    void fetchHarmonyReadings(scaleId, rootMidi, tuning).then((result) => {
      if (alive) setEngineSource(result.source);
    });
    return () => {
      alive = false;
    };
  }, [scaleId, rootMidi, tuning]);

  useEffect(() => {
    engine.setSynthParams(synth);
  }, [engine, synth]);

  useEffect(() => {
    engine.setMasterParams(master);
  }, [engine, master]);

  const ensureAudio = useCallback(async (): Promise<boolean> => {
    try {
      const ctx = await engine.ensure();
      if (!ctx) {
        notify('Web Audio is not available in this browser.');
        return false;
      }
      setAnalyser(engine.getAnalyser());
      const [left, right] = engine.getStereoAnalysers();
      setLeftAnalyser(left);
      setRightAnalyser(right);
      setAudioReady(true);
      return true;
    } catch {
      notify('Could not start the audio engine.');
      return false;
    }
  }, [engine, notify]);

  const generatedProgression = useMemo(() => {
    const scale = getScale(scaleId);
    const style: ProgressionStyle =
      scale.id === 'yaman' ? 'yaman' : scale.tradition === 'indian' ? 'ambient' : 'indipop';
    return generateProgression({ scale, rootMidi, seed, style, seventh: true });
  }, [scaleId, rootMidi, seed]);

  const progression = lockedProgression ?? generatedProgression;

  const displayProgression = useMemo(() => {
    const tensions = tensionCurve(progression, tuning);
    return progression.map((chord, index) => ({ ...chord, tension: tensions[index] ?? 0 }));
  }, [progression, tuning]);

  const selectedChord =
    displayProgression[Math.min(selectedChordIndex, displayProgression.length - 1)] ?? null;
  const suggestions = useMemo(() => critiqueArrangement(arrangement), [arrangement]);

  useEffect(() => {
    if (firstArrangementEffect.current) {
      firstArrangementEffect.current = false;
      return;
    }
    setArrangement((previous) =>
      generateArrangement(vibe, seed, {
        progression,
        scaleId,
        rootMidi,
        bpm: previous.bpm,
        swing: previous.swing,
      }),
    );
  }, [vibe, seed, progression, scaleId, rootMidi]);

  const commitVibe = useCallback(
    (value: string) => {
      const nextSeed = seed + 1;
      const next = generateArrangement(value, nextSeed);
      setVibeDraft(value);
      setVibe(value);
      setSeed(nextSeed);
      setScaleId(next.scaleId);
      setRootMidi(next.rootMidi);
      setLockedProgression(null);
      setSelectedChordIndex(0);
      setArrangement((previous) => ({ ...previous, bpm: next.bpm, swing: next.swing }));
      notify(next.title);
    },
    [seed, notify],
  );

  const regenerate = useCallback(() => {
    setLockedProgression(null);
    setSeed((value) => value + 1);
  }, []);

  const applySuggestion = useCallback(
    (suggestion: CriticSuggestion) => {
      if (!suggestion.chord) return;
      const next = [...progression];
      next[next.length - 1] = suggestion.chord;
      const tensions = tensionCurve(next, tuning);
      setLockedProgression(next.map((chord, index) => ({ ...chord, tension: tensions[index] })));
      notify(`${suggestion.title} applied`);
    },
    [progression, tuning, notify],
  );

  const toggleTransport = useCallback(async () => {
    if (playing) {
      setPlaying(false);
      engine.stopAll();
      setCurrentStep(0);
      return;
    }
    const ok = await ensureAudio();
    if (ok) setPlaying(true);
  }, [playing, engine, ensureAudio]);

  useEffect(() => {
    if (!playing) return;
    let cancelled = false;
    let step = 0;
    let timer = 0;

    const schedule = () => {
      if (cancelled) return;
      const current = arrangementRef.current;
      const stepDuration = 60 / current.bpm / 4;
      setCurrentStep(step);

      const drums = current.drums;
      for (const kind of ['kick', 'snare', 'hat', 'tabla'] as const) {
        const velocity = drums[kind][step] ?? 0;
        if (velocity > 0) engine.playDrum(kind, velocity);
      }
      for (const note of current.chords) {
        if (note.step === step) {
          engine.playNote(note.midi, note.length * stepDuration * 0.92, note.velocity / 127, 'chord');
        }
      }
      for (const note of current.bass) {
        if (note.step === step) {
          engine.playNote(note.midi, note.length * stepDuration * 0.9, note.velocity / 127, 'bass');
        }
      }
      for (const note of current.melody) {
        if (note.step === step) {
          engine.playNote(note.midi, note.length * stepDuration * 0.88, note.velocity / 127, 'lead');
        }
      }

      const swingFactor = step % 2 === 0 ? 1 + current.swing : 1 - current.swing;
      step = (step + 1) % current.steps;
      timer = window.setTimeout(schedule, stepDuration * 1000 * swingFactor);
    };

    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [playing, engine]);

  const noteOn = useCallback(
    (midi: number) => {
      pendingNotes.current.add(midi);
      void ensureAudio().then((ok) => {
        if (!ok || !pendingNotes.current.has(midi)) return;
        engine.noteOn(midi, 0.8, 'synth');
        setHeldNotes((previous) => new Set(previous).add(midi));
      });
    },
    [engine, ensureAudio],
  );

  const noteOff = useCallback(
    (midi: number) => {
      pendingNotes.current.delete(midi);
      engine.noteOff(midi);
      setHeldNotes((previous) => {
        if (!previous.has(midi)) return previous;
        const next = new Set(previous);
        next.delete(midi);
        return next;
      });
    },
    [engine],
  );

  const auditionChord = useCallback(
    async (chord: Chord) => {
      if (!(await ensureAudio())) return;
      for (const note of chord.notes) engine.playNote(note, 1.1, 0.75, 'chord');
      engine.playNote(chord.rootMidi - 12, 1, 0.5, 'bass');
    },
    [engine, ensureAudio],
  );

  const auditionProgression = useCallback(async () => {
    if (!(await ensureAudio())) return;
    const interval = (60 / arrangementRef.current.bpm) * 2;
    displayProgression.forEach((chord, index) => {
      window.setTimeout(() => {
        for (const note of chord.notes) engine.playNote(note, interval * 0.85, 0.7, 'chord');
        engine.playNote(chord.rootMidi - 24, interval * 0.8, 0.5, 'bass');
      }, index * interval * 1000);
    });
  }, [displayProgression, engine, ensureAudio]);

  const toggleDrum = useCallback((row: keyof DrumPattern, step: number) => {
    setArrangement((previous) => ({
      ...previous,
      drums: {
        ...previous.drums,
        [row]: previous.drums[row].map((value, index) =>
          index === step ? (value > 0 ? 0 : 0.8) : value,
        ),
      },
    }));
  }, []);

  const handleExport = useCallback(
    async (target: ExportTarget | 'midi') => {
      setExporting(target);
      try {
        if (target === 'midi') {
          const bytes = encodeMidi(arrangementToMidiTracks(arrangement), arrangement.bpm);
          downloadBlob(
            new Blob([bytes], { type: 'audio/midi' }),
            `sonawave-${slugify(arrangement.title)}.mid`,
          );
        } else {
          const blob = await renderArrangementWav(arrangement, target, 4);
          downloadBlob(blob, `sonawave-${slugify(arrangement.title)}-${target}.wav`);
        }
        notify(target === 'midi' ? 'Multi-track MIDI exported' : 'WAV bounce ready');
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Export failed');
      } finally {
        setExporting(null);
      }
    },
    [arrangement, notify],
  );

  const updateSynth = useCallback((patch: Partial<SynthParams>) => {
    setSynth((previous) => ({ ...previous, ...patch }));
  }, []);

  const updateMaster = useCallback((patch: Partial<MasterParams>) => {
    setMaster((previous) => ({ ...previous, ...patch }));
  }, []);

  const getGainReduction = useCallback(() => engine.getCompressorReduction(), [engine]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activePresetId = VIBE_PRESETS.find((preset) => preset.vibe === vibe)?.id ?? '';

  const roughFreqs = useMemo(
    () =>
      selectedChord
        ? selectedChord.notes.map((note) => midiToFreq(note, tuning, rootMidi))
        : [],
    [selectedChord, tuning, rootMidi],
  );

  const commands: CommandAction[] = [
    {
      id: 'theme',
      label: theme === 'dark' ? 'Switch to Archival Light' : 'Switch to Velvet Midnight',
      hint: 'Theme',
      icon: theme === 'dark' ? 'sun' : 'moon',
      run: () => setTheme((value) => (value === 'dark' ? 'light' : 'dark')),
    },
    { id: 'mode-sketch', label: 'Sketch mode', hint: 'Mode', icon: 'music', run: () => setMode('sketch') },
    { id: 'mode-producer', label: 'Producer mode', hint: 'Mode', icon: 'layers', run: () => setMode('producer') },
    { id: 'mode-mastering', label: 'Mastering mode', hint: 'Mode', icon: 'gauge', run: () => setMode('mastering') },
    {
      id: 'transport',
      label: playing ? 'Stop groove' : 'Play groove',
      hint: 'Transport',
      icon: playing ? 'stop' : 'play',
      run: () => void toggleTransport(),
    },
    { id: 'regen', label: 'Regenerate progression', hint: 'Harmony', icon: 'refresh', run: regenerate },
    { id: 'export-wav', label: 'Bounce master WAV', hint: 'Export', icon: 'fileAudio', run: () => void handleExport('master') },
    { id: 'export-midi', label: 'Export multi-track MIDI', hint: 'Export', icon: 'fileMidi', run: () => void handleExport('midi') },
    ...VIBE_PRESETS.map((preset, index) => ({
      id: `preset-${preset.id}`,
      label: `Load ${preset.label} preset`,
      hint: 'Preset',
      icon: 'sparkles' as const,
      run: () => commitVibe(VIBE_PRESETS[index].vibe),
    })),
  ];

  const sampleRate = audioReady ? engine.getSampleRate() : 48000;

  return (
    <div className="app-shell">
      <StudioHeader
        theme={theme}
        onToggleTheme={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
        mode={mode}
        onModeChange={setMode}
        playing={playing}
        onToggleTransport={() => void toggleTransport()}
        onOpenPalette={() => setPaletteOpen(true)}
      />

      <main className="workspace">
        <div className="studio-grid">
          <HarmonyPanel
            className={mode === 'sketch' ? 'span-7' : 'span-5'}
            rootMidi={rootMidi}
            onRootChange={(midi) => {
              setRootMidi(midi);
              setLockedProgression(null);
            }}
            scaleId={scaleId}
            onScaleChange={(id) => {
              setScaleId(id);
              setLockedProgression(null);
            }}
            tuning={tuning}
            onTuningChange={setTuning}
            progression={displayProgression}
            onRegenerate={regenerate}
            onAuditionChord={(chord) => void auditionChord(chord)}
            onAuditionProgression={() => void auditionProgression()}
            selectedIndex={Math.min(selectedChordIndex, displayProgression.length - 1)}
            onSelectChord={setSelectedChordIndex}
            detailed={mode !== 'sketch'}
          />

          <SynthPanel
            className={mode === 'sketch' ? 'span-5' : 'span-7'}
            params={synth}
            onChange={updateSynth}
            analyser={analyser}
            theme={theme}
            activeNotes={heldNotes}
            onNoteOn={noteOn}
            onNoteOff={noteOff}
            onPanic={() => {
              engine.stopAll();
              setHeldNotes(new Set());
            }}
            compact={mode === 'sketch'}
            keyboardEnabled={!paletteOpen}
          />

          {mode !== 'sketch' ? (
            <SequencerPanel
              className="span-7"
              arrangement={arrangement}
              currentStep={currentStep}
              playing={playing}
              onPlay={() => void toggleTransport()}
              onStop={() => void toggleTransport()}
              onToggleDrum={toggleDrum}
              bpm={arrangement.bpm}
              onBpmChange={(value) => setArrangement((previous) => ({ ...previous, bpm: value }))}
              swing={arrangement.swing}
              onSwingChange={(value) => setArrangement((previous) => ({ ...previous, swing: value }))}
              onPreset={commitVibe}
              activePresetId={activePresetId}
            />
          ) : null}

          <ProducerPanel
            className={mode === 'sketch' ? 'span-12' : 'span-5'}
            vibe={vibeDraft}
            onVibeChange={setVibeDraft}
            onGenerate={() => commitVibe(vibeDraft)}
            arrangement={arrangement}
            suggestions={suggestions}
            onApplySuggestion={applySuggestion}
            onExportWav={() => void handleExport('master')}
            onExportMidi={() => void handleExport('midi')}
            exporting={exporting !== null}
          />

          {mode === 'mastering' ? (
            <MasteringPanel
              className="span-12"
              master={master}
              onChange={updateMaster}
              analyser={analyser}
              left={leftAnalyser}
              right={rightAnalyser}
              sampleRate={sampleRate}
              theme={theme}
              getGainReduction={getGainReduction}
              onExport={(target) => void handleExport(target)}
              exporting={exporting}
              roughFreqs={roughFreqs}
            />
          ) : null}

          {mode !== 'sketch' ? <MicPanel className="span-12" theme={theme} /> : null}
        </div>
      </main>

      <footer className="status-bar">
        <span className="status-item">
          <span className="status-dot" />
          {audioReady ? 'Audio live' : 'Audio idle'}
        </span>
        <span className="status-item">{(sampleRate / 1000).toFixed(1)} kHz</span>
        <span className="status-item">{getScale(scaleId).name}</span>
        <span className="status-item">{tuning}</span>
        <span className="status-item">
          <Icon name="cpu" size={11} /> {engineSource === 'go' ? 'Go harmony endpoint' : 'TS fallback engine'}
        </span>
        <span className="spacer" />
        <span className="status-item">
          <Icon name="gitBranch" size={11} /> main
        </span>
        <span className="status-item">{arrangement.bpm} BPM</span>
        <span className="status-item">SonaWave 0.1</span>
      </footer>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} actions={commands} />
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
