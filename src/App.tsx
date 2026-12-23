import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_MASTER_PARAMS,
  DEFAULT_SYNTH_PARAMS,
  DrumKind,
  MasterParams,
  SonaEngine,
  SynthParams,
} from './lib/audio/engine';
import {
  ExportTarget,
  StudioExport,
  renderArrangementPcm,
  renderArrangementWav,
  renderSongPcm,
} from './lib/audio/offline';
import { encodeMp3 } from './lib/audio/mp3';
import { LookaheadScheduler } from './lib/audio/scheduler';
import {
  CrossfadeCurve,
  DECK_PRESETS,
  DEFAULT_DECK_PARAMS,
  DeckId,
  DeckParams,
} from './lib/djMixer';
import { JugalbandiAnswer, JugalbandiMode, generateJugalbandiAnswer } from './lib/jugalbandi';
import { buildNotationCard } from './lib/notation';
import { buildStemPack } from './lib/stems';
import { downloadBlob, slugify } from './lib/download';
import { encodeWav } from './lib/wav';
import {
  SharedLoopPattern,
  SharedPatch,
  SharedSession,
  encodeSession,
  sessionFromUrlHash,
} from './lib/share';
import { SECTION_NAMES, SongSection, songToMidiTracks } from './lib/song';
import {
  Chord,
  NOTE_NAMES,
  ProgressionStyle,
  TuningSystem,
  generateProgression,
  getScale,
  noteName,
  scaleMidi,
  tensionCurve,
} from './lib/harmony';
import { encodeMidi } from './lib/midi';
import { fetchHarmonyReadings } from './lib/harmonyApi';
import { createMigratingStore, createSafeStore } from './lib/persistence';
import {
  buildTuningConfig,
  centsDeviation,
  frequencyForMidi,
  matchThaat,
  pitchClassMask,
  swaraForPc,
} from './lib/tuning';
import {
  CURATED_PALETTES,
  PALETTE_TOKEN_KEYS,
  StudioPalette,
  syncPaletteToMusic,
} from './lib/palette';
import {
  ArpParams,
  DEFAULT_ARP_PARAMS,
  arohaContour,
  avarohaContour,
  buildArpSequence,
} from './lib/arpeggiator';
import {
  Arrangement,
  CriticSuggestion,
  DrumPattern,
  TrackNote,
  VIBE_PRESETS,
  addCounterMelody,
  arrangementToMidiTracks,
  critiqueArrangement,
  generateArrangement,
  humanizeArrangement,
  reharmonizeArrangement,
} from './lib/producer';
import { ArpeggiatorPanel } from './components/ArpeggiatorPanel';
import { CommandAction, CommandPalette } from './components/CommandPalette';
import { DiscoveryPanel } from './components/DiscoveryPanel';
import { DJMixerPanel } from './components/DJMixerPanel';
import { GuitarPanel } from './components/GuitarPanel';
import { HarmonyPanel } from './components/HarmonyPanel';
import { JugalbandiPanel } from './components/JugalbandiPanel';
import { MasteringPanel } from './components/MasteringPanel';
import { PsychoacousticPanel } from './components/PsychoacousticPanel';
import { MathLab } from './components/MathLab';
import { MicPanel } from './components/MicPanel';
import { MusicCheckPanel } from './components/MusicCheckPanel';
import { PaletteStudio } from './components/PaletteStudio';
import { PercussionPanel } from './components/PercussionPanel';
import { ProducerPanel } from './components/ProducerPanel';
import { SongCreatorPanel } from './components/SongCreatorPanel';
import { SongStudioPanel } from './components/SongStudio/SongStudioPanel';
import { ScenarioStudioPanel } from './components/ScenarioStudioPanel';
import { ProvenancePanel } from './components/ProvenancePanel';
import { RealtimeLabPanel } from './components/RealtimeLabPanel';
import { SequencerPanel } from './components/SequencerPanel';
import { SketchBar } from './components/SketchBar';
import { StemExportPanel } from './components/StemExportPanel';
import { StudioHeader } from './components/StudioHeader';
import { SynthPanel } from './components/SynthPanel';
import { TimelinePanel } from './components/TimelinePanel';
import { StudioMode, Theme } from './components/ui';
import { Icon } from './components/Icon';
import { TheoryWorkbench } from './components/studio/TheoryWorkbench';
import { LoopStationPanel } from './components/studio/LoopStationPanel';
import { CoPilotPanel } from './components/studio/CoPilotPanel';
import type { NoteEvent } from './lib/musicMath/liveMusicCheck';
import { degreeLabelForPc } from './lib/musicMath/pitchAlgebra';
import { arrangementToMusicXml, songToMusicXml } from './lib/musicxml';
import type { CoPilotNote, CoPilotPatch } from './lib/aiCoPilot';
import { AudienceMode, ragaAnchorPcs } from './lib/studio/audienceProfiles';

const INITIAL_VIBE = '1995 Biddu / Alisha Chinai breezy synth-pop hook';
const INITIAL_ARRANGEMENT = generateArrangement(INITIAL_VIBE, 1);

const VIBE_PROFILES: Array<[RegExp, Partial<SynthParams>, TuningSystem]> = [
  [/lofi|rain|night/i, { cutoff: 1400, chorus: 0.32, reverb: 0.42, attack: 0.02 }, '12-TET'],
  [/yaman|raga|fusion|indian/i, { cutoff: 3200, chorus: 0.18, reverb: 0.45, waveA: 'triangle' }, 'just'],
  [/synthwave|analog|neon/i, { cutoff: 4200, chorus: 0.3, reverb: 0.2, waveA: 'sawtooth' }, '12-TET'],
  [/neo.?soul|jazz|soul/i, { cutoff: 2400, chorus: 0.3, reverb: 0.3, attack: 0.012, decay: 0.35 }, 'just'],
  [/indipop|biddu|alisha/i, { cutoff: 3000, chorus: 0.24, reverb: 0.25 }, '12-TET'],
];

interface UiPreferences {
  theme: Theme;
  mode: StudioMode;
  ambient: boolean;
  ambientLevel: number;
  chimes: boolean;
}

interface PaletteSnapshot {
  activeId: string;
  custom: StudioPalette | null;
}

interface SongSnapshot {
  sections: SongSection[];
}

interface PatchSnapshot {
  synth: SynthParams;
  master: MasterParams;
}

interface SessionSnapshot {
  vibe: string;
  seed: number;
  scaleId: string;
  rootMidi: number;
  tuning: TuningSystem;
  arrangement: Arrangement;
}

const uiStore = createSafeStore<UiPreferences>('sonawave.ui', {
  theme: 'light',
  mode: 'sketch',
  ambient: false,
  ambientLevel: -30,
  chimes: true,
});
const paletteStore = createSafeStore<PaletteSnapshot>('sonawave.palette', {
  activeId: '',
  custom: null,
});
const songStore = createSafeStore<SongSnapshot>('sonawave.song', { sections: [] });
const patchStore = createSafeStore<PatchSnapshot>('sonawave.patch', {
  synth: DEFAULT_SYNTH_PARAMS,
  master: DEFAULT_MASTER_PARAMS,
});
const sessionStore = createMigratingStore<SessionSnapshot>(
  'sonawave.session',
  {
    vibe: INITIAL_VIBE,
    seed: 1,
    scaleId: INITIAL_ARRANGEMENT.scaleId,
    rootMidi: INITIAL_ARRANGEMENT.rootMidi,
    tuning: '12-TET',
    arrangement: INITIAL_ARRANGEMENT,
  },
  2,
  { 1: (data) => data },
);

export default function App() {
  const [restored] = useState(() => ({
    ui: uiStore.read(),
    patch: patchStore.read(),
    session: sessionStore.read(),
    palette: paletteStore.read(),
    song: songStore.read(),
  }));
  const [theme, setTheme] = useState<Theme>(restored.ui.theme);
  const [mode, setMode] = useState<StudioMode>(restored.ui.mode);
  const [audienceMode, setAudienceMode] = useState<AudienceMode>('songwriter');
  const localHour = useMemo(() => new Date().getHours(), []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteStudioOpen, setPaletteStudioOpen] = useState(false);
  const [activePalette, setActivePalette] = useState<StudioPalette | null>(() => {
    const snapshot = restored.palette;
    if (!snapshot.activeId) return null;
    if (snapshot.custom && snapshot.custom.id === snapshot.activeId) return snapshot.custom;
    return CURATED_PALETTES.find((palette) => palette.id === snapshot.activeId) ?? null;
  });
  const [ambientOn, setAmbientOn] = useState(restored.ui.ambient);
  const [ambientLevel, setAmbientLevel] = useState(restored.ui.ambientLevel);
  const [chimesEnabled, setChimesEnabled] = useState(restored.ui.chimes);
  const [sustain, setSustain] = useState(false);
  const [recording, setRecording] = useState(false);
  const [arpOn, setArpOn] = useState(false);
  const [arpParams, setArpParams] = useState<ArpParams>(DEFAULT_ARP_PARAMS);
  const [guitarVoicing, setGuitarVoicing] = useState<number[]>([]);
  const [currentArpStep, setCurrentArpStep] = useState(0);
  const [sections, setSections] = useState<SongSection[]>(restored.song.sections);
  const [exportingSong, setExportingSong] = useState<'wav' | 'mp3' | 'midi' | null>(null);
  const [deckParams, setDeckParams] = useState<Record<DeckId, DeckParams>>({
    A: { ...DEFAULT_DECK_PARAMS },
    B: { ...DECK_PRESETS.B },
    C: { ...DECK_PRESETS.C },
  });
  const [crossfader, setCrossfader] = useState(0.5);
  const [crossfadeCurve, setCrossfadeCurve] = useState<CrossfadeCurve>('equal-power');
  const [deckPlaying, setDeckPlaying] = useState<Record<DeckId, boolean>>({ A: false, B: false, C: false });
  const [deckBArrangement, setDeckBArrangement] = useState<Arrangement>(() =>
    generateArrangement(INITIAL_VIBE, 11),
  );
  const [deckCArrangement, setDeckCArrangement] = useState<Arrangement>(() =>
    generateArrangement('Raga fusion tabla groove', 23),
  );
  const [jugalbandiArmed, setJugalbandiArmed] = useState(false);
  const [jugalbandiMode, setJugalbandiMode] = useState<JugalbandiMode>('answer');
  const [jugalbandiCall, setJugalbandiCall] = useState<TrackNote[]>([]);
  const [jugalbandiAnswer, setJugalbandiAnswer] = useState<JugalbandiAnswer | null>(null);
  const [exportingStems, setExportingStems] = useState<'wav' | 'flac' | null>(null);

  const [synth, setSynth] = useState<SynthParams>(restored.patch.synth);
  const [master, setMaster] = useState<MasterParams>(restored.patch.master);
  const [engine] = useState(() => new SonaEngine());

  const [arrangement, setArrangement] = useState<Arrangement>(restored.session.arrangement);
  const [vibeDraft, setVibeDraft] = useState(restored.session.vibe);
  const [vibe, setVibe] = useState(restored.session.vibe);
  const [seed, setSeed] = useState(restored.session.seed);
  const [scaleId, setScaleId] = useState(restored.session.scaleId);
  const [rootMidi, setRootMidi] = useState(restored.session.rootMidi);
  const [tuning, setTuning] = useState<TuningSystem>(restored.session.tuning);
  const [lockedProgression, setLockedProgression] = useState<Chord[] | null>(null);
  const [selectedChordIndex, setSelectedChordIndex] = useState(0);

  const [playing, setPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState(0);
  const [heldNotes, setHeldNotes] = useState<Set<number>>(new Set());
  const [noteEvents, setNoteEvents] = useState<NoteEvent[]>([]);
  const [auditionTones, setAuditionTones] = useState<Set<number>>(new Set());
  const [audioReady, setAudioReady] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [leftAnalyser, setLeftAnalyser] = useState<AnalyserNode | null>(null);
  const [rightAnalyser, setRightAnalyser] = useState<AnalyserNode | null>(null);
  const [exporting, setExporting] = useState<StudioExport | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [engineSource, setEngineSource] = useState<'go' | 'fallback'>('fallback');

  const toastTimer = useRef<number | undefined>(undefined);
  const auditionTimer = useRef<number | undefined>(undefined);
  const pendingNotes = useRef<Set<number>>(new Set());
  const sustainedNotes = useRef<Set<number>>(new Set());
  const recordStep = useRef(0);
  const captureStep = useRef(0);
  const arrangementRef = useRef(arrangement);
  arrangementRef.current = arrangement;
  const deckBRef = useRef(deckBArrangement);
  deckBRef.current = deckBArrangement;
  const deckCRef = useRef(deckCArrangement);
  deckCRef.current = deckCArrangement;
  const jugalbandiStep = useRef(0);
  const arpParamsRef = useRef(arpParams);
  arpParamsRef.current = arpParams;
  const arpSourceRef = useRef<number[]>([]);
  const firstArrangementEffect = useRef(true);
  const skipNextArrangementSync = useRef(false);
  const shareApplied = useRef(false);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(toastTimer.current);
      window.clearTimeout(auditionTimer.current);
    },
    [],
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#12100E' : '#FAF8F5');
  }, [theme]);

  useEffect(() => {
    uiStore.write({ theme, mode, ambient: ambientOn, ambientLevel, chimes: chimesEnabled });
  }, [theme, mode, ambientOn, ambientLevel, chimesEnabled]);

  useEffect(() => {
    const root = document.documentElement;
    for (const key of PALETTE_TOKEN_KEYS) root.style.removeProperty(key);
    if (!activePalette) {
      paletteStore.write({ activeId: '', custom: null });
      return;
    }
    for (const [key, value] of Object.entries(activePalette.tokens)) {
      root.style.setProperty(key, value);
    }
    setTheme(activePalette.mode);
    paletteStore.write({
      activeId: activePalette.id,
      custom: CURATED_PALETTES.some((palette) => palette.id === activePalette.id)
        ? null
        : activePalette,
    });
    return () => {
      for (const key of PALETTE_TOKEN_KEYS) root.style.removeProperty(key);
    };
  }, [activePalette]);

  useEffect(() => {
    patchStore.write({ synth, master });
  }, [synth, master]);

  useEffect(() => {
    sessionStore.write({ vibe, seed, scaleId, rootMidi, tuning, arrangement });
  }, [vibe, seed, scaleId, rootMidi, tuning, arrangement]);

  useEffect(() => {
    songStore.write({ sections });
  }, [sections]);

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

  useEffect(() => {
    engine.setCrossfader(crossfader, crossfadeCurve);
  }, [engine, crossfader, crossfadeCurve]);

  useEffect(() => {
    engine.setDeckParams('A', deckParams.A);
    engine.setDeckParams('B', deckParams.B);
  }, [engine, deckParams]);

  useEffect(() => {
    engine.setDeckTempo(arrangement.bpm);
  }, [engine, arrangement.bpm]);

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

  const chime = useCallback(
    (midi?: number) => {
      if (!chimesEnabled || !audioReady) return;
      engine.playChime(midi ?? rootMidi + 12, 0.35);
    },
    [chimesEnabled, audioReady, engine, rootMidi],
  );

  const toggleAmbient = useCallback(async () => {
    if (ambientOn) {
      setAmbientOn(false);
      engine.stopDrone();
      return;
    }
    if (await ensureAudio()) setAmbientOn(true);
  }, [ambientOn, engine, ensureAudio]);

  const generatedProgression = useMemo(() => {
    const scale = getScale(scaleId);
    const style: ProgressionStyle =
      scale.id === 'yaman' ? 'yaman' : scale.tradition === 'indian' ? 'ambient' : 'indipop';
    return generateProgression({ scale, rootMidi, seed, style, seventh: true });
  }, [scaleId, rootMidi, seed]);

  const progression = lockedProgression ?? generatedProgression;

  const tuningConfig = useMemo(() => buildTuningConfig(rootMidi, tuning), [rootMidi, tuning]);

  const thaatName = useMemo(
    () => matchThaat(pitchClassMask(getScale(scaleId).intervals))[0]?.name ?? 'Unknown',
    [scaleId],
  );

  useEffect(() => {
    engine.setTuning(tuningConfig);
  }, [engine, tuningConfig]);

  useEffect(() => {
    if (ambientOn && audioReady) {
      engine.startDrone(rootMidi);
      engine.setDroneLevel(ambientLevel);
    } else {
      engine.stopDrone();
    }
    // Tonic and level changes are handled by the effects below without restarting the drone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ambientOn, audioReady, engine]);

  useEffect(() => {
    if (ambientOn) engine.setDroneTonic(rootMidi);
  }, [ambientOn, rootMidi, tuningConfig, engine]);

  useEffect(() => {
    engine.setDroneLevel(ambientLevel);
  }, [ambientLevel, engine]);

  useEffect(() => {
    engine.setDroneDucked(playing);
  }, [playing, engine]);

  const displayProgression = useMemo(() => {
    const tensions = tensionCurve(progression, tuning, (midi) =>
      frequencyForMidi(midi, tuningConfig),
    );
    return progression.map((chord, index) => ({ ...chord, tension: tensions[index] ?? 0 }));
  }, [progression, tuning, tuningConfig]);

  const selectedChord =
    displayProgression[Math.min(selectedChordIndex, displayProgression.length - 1)] ?? null;
  const suggestions = useMemo(() => critiqueArrangement(arrangement), [arrangement]);

  const sessionSnapshot = useMemo<SharedSession>(
    () => ({
      v: 1,
      scaleId,
      rootMidi,
      tuning,
      bpm: arrangement.bpm,
      swing: arrangement.swing,
      seed,
      vibe,
      progression,
      palette: activePalette,
    }),
    [
      scaleId,
      rootMidi,
      tuning,
      arrangement.bpm,
      arrangement.swing,
      seed,
      vibe,
      progression,
      activePalette,
    ],
  );

  const idleRatio = useMemo(() => {
    if (!selectedChord || selectedChord.notes.length < 3) return 1.5;
    return Math.pow(2, (selectedChord.notes[2] - selectedChord.notes[0]) / 12);
  }, [selectedChord]);

  const swaraLabels = useMemo(() => {
    const labels = new Map<number, string>();
    for (let midi = 60; midi <= 83; midi++) labels.set(midi, swaraForPc(midi - rootMidi));
    return labels;
  }, [rootMidi]);

  const degreeLabels = useMemo(() => {
    const labels = new Map<number, string>();
    for (let midi = 60; midi <= 83; midi++) labels.set(midi, degreeLabelForPc(midi - rootMidi));
    return labels;
  }, [rootMidi]);

  const audienceToneRoles = useMemo(() => {
    if (audienceMode !== 'indian_classical') return undefined;
    const anchors = ragaAnchorPcs(scaleId);
    return new Map<number, 'vadi' | 'samvadi'>([
      [anchors.vadi, 'vadi'],
      [anchors.samvadi, 'samvadi'],
    ]);
  }, [audienceMode, scaleId]);

  const centsDeviations = useMemo(() => {
    const deviations = new Map<number, number>();
    if (tuning === '12-TET') return deviations;
    for (let midi = 60; midi <= 83; midi++) deviations.set(midi, centsDeviation(midi, tuningConfig));
    return deviations;
  }, [tuning, tuningConfig]);

  useEffect(() => {
    if (firstArrangementEffect.current) {
      firstArrangementEffect.current = false;
      return;
    }
    if (skipNextArrangementSync.current) {
      skipNextArrangementSync.current = false;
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

  const [sharedSessionExtras, setSharedSessionExtras] = useState<{
    loop?: SharedLoopPattern;
    patch?: SharedPatch;
  } | null>(null);

  const restoreSharedSession = useCallback(
    (shared: SharedSession, message = 'Shared session restored') => {
      setSharedSessionExtras(
        shared.loop || shared.patch ? { loop: shared.loop, patch: shared.patch } : null,
      );
      setScaleId(shared.scaleId);
      setRootMidi(shared.rootMidi);
      setTuning(shared.tuning);
      setVibe(shared.vibe);
      setVibeDraft(shared.vibe);
      setSeed(shared.seed);
      const tensions = tensionCurve(shared.progression, shared.tuning);
      setLockedProgression(
        shared.progression.map((chord, index) => ({ ...chord, tension: tensions[index] })),
      );
      if (shared.palette) setActivePalette(shared.palette);
      setArrangement((previous) => ({ ...previous, bpm: shared.bpm, swing: shared.swing }));
      notify(message);
    },
    [notify],
  );

  useEffect(() => {
    if (shareApplied.current) return;
    shareApplied.current = true;
    if (typeof window === 'undefined') return;
    const shared = sessionFromUrlHash(window.location.hash);
    if (shared) restoreSharedSession(shared, 'Shared session restored from link');
  }, [restoreSharedSession]);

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
      const profile = VIBE_PROFILES.find(([test]) => test.test(value));
      if (profile) {
        setSynth((previous) => ({ ...previous, ...profile[1] }));
        setTuning(profile[2]);
      }
      notify(next.title);
    },
    [seed, notify],
  );

  const regenerate = useCallback(() => {
    setLockedProgression(null);
    setSeed((value) => value + 1);
  }, []);

  const applyChordUpgrade = useCallback(
    (chord: Chord, label: string) => {
      const next = [...progression];
      next[next.length - 1] = chord;
      const tensions = tensionCurve(next, tuning);
      setLockedProgression(next.map((item, index) => ({ ...item, tension: tensions[index] })));
      notify(label);
    },
    [progression, tuning, notify],
  );

  const applySuggestion = useCallback(
    (suggestion: CriticSuggestion) => {
      if (suggestion.chord) applyChordUpgrade(suggestion.chord, `${suggestion.title} applied`);
    },
    [applyChordUpgrade],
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

  const toggleArp = useCallback(async () => {
    if (arpOn) {
      setArpOn(false);
      return;
    }
    const ok = await ensureAudio();
    if (!ok) return;
    if (playing) {
      setPlaying(false);
      engine.stopAll();
    }
    setArpOn(true);
  }, [arpOn, ensureAudio, playing, engine]);

  useEffect(() => {
    if (!arpOn) return;
    const scheduler = new LookaheadScheduler(
      () => engine.currentTime(),
      () => 60 / arrangementRef.current.bpm / 4,
      (step, time) => {
        const params = arpParamsRef.current;
        const sequence = buildArpSequence(arpSourceRef.current, params);
        if (sequence.length === 0) return;
        const cycle = Math.max(4, Math.min(32, params.steps));
        const localStep = step % cycle;
        setCurrentArpStep(localStep);
        const event = sequence.find((item) => item.step === localStep);
        if (!event) return;
        const stepDuration = 60 / arrangementRef.current.bpm / 4;
        engine.playNote(
          event.midi,
          stepDuration * event.gate * 0.9,
          event.velocity / 127,
          'lead',
          time,
        );
      },
      Math.max(4, Math.min(32, arpParams.steps)),
    );
    scheduler.start();
    return () => scheduler.stop();
  }, [arpOn, engine, arpParams.steps]);

  useEffect(() => {
    if (!playing) return;

    const stepDuration = (step: number): number => {
      const current = arrangementRef.current;
      const base = 60 / current.bpm / 4;
      return base * (step % 2 === 0 ? 1 + current.swing : 1 - current.swing);
    };

    const scheduler = new LookaheadScheduler(
      () => engine.currentTime(),
      stepDuration,
      (step, time) => {
        const current = arrangementRef.current;
        const base = 60 / current.bpm / 4;
        setCurrentStep(step);

        for (const kind of ['kick', 'snare', 'hat', 'tabla'] as const) {
          const velocity = current.drums[kind][step] ?? 0;
          if (velocity > 0) engine.playDrum(kind, velocity, time);
        }
        for (const note of current.chords) {
          if (note.step === step) {
            engine.playNote(note.midi, note.length * base * 0.92, note.velocity / 127, 'chord', time);
          }
        }
        for (const note of current.bass) {
          if (note.step === step) {
            engine.playNote(note.midi, note.length * base * 0.9, note.velocity / 127, 'bass', time);
          }
        }
        for (const note of current.melody) {
          if (note.step === step) {
            engine.playNote(note.midi, note.length * base * 0.88, note.velocity / 127, 'lead', time);
          }
        }
      },
      arrangementRef.current.steps,
    );

    scheduler.start();
    return () => scheduler.stop();
  }, [playing, engine]);

  const recordNote = useCallback(
    (midi: number) => {
      if (!recording) return;
      const step = recordStep.current % 16;
      recordStep.current += 1;
      setArrangement((previous) => ({
        ...previous,
        melody: [...previous.melody, { step, midi, length: 1, velocity: 84, offset: 0 }],
      }));
      notify(`Recorded ${noteName(midi)} at step ${step + 1}`);
    },
    [recording, notify],
  );

  const captureJugalbandi = useCallback(
    (midi: number) => {
      if (!jugalbandiArmed) return;
      const step = jugalbandiStep.current % 64;
      jugalbandiStep.current += 1;
      setJugalbandiCall((previous) => [
        ...previous,
        { step, midi, length: 1, velocity: 84, offset: 0 },
      ]);
      if (jugalbandiStep.current >= 64) {
        setJugalbandiArmed(false);
        notify('Four-bar call captured · improvise an answer');
      }
    },
    [jugalbandiArmed, notify],
  );

  const captureNote = useCallback(
    (midi: number) => {
      const step = captureStep.current % 16;
      captureStep.current += 1;
      setArrangement((previous) => ({
        ...previous,
        melody: [...previous.melody, { step, midi, length: 1, velocity: 76, offset: 0 }],
      }));
      captureJugalbandi(midi);
      notify(`Captured ${noteName(midi)} at step ${step + 1}`);
    },
    [notify, captureJugalbandi],
  );

  const noteOn = useCallback(
    (midi: number, velocity = 0.8) => {
      pendingNotes.current.add(midi);
      void ensureAudio().then((ok) => {
        if (!ok || !pendingNotes.current.has(midi)) return;
        engine.noteOn(midi, velocity, 'synth');
        setHeldNotes((previous) => new Set(previous).add(midi));
        setNoteEvents((previous) => [
          ...previous.slice(-63),
          { midi, timeMs: performance.now(), velocity },
        ]);
        recordNote(midi);
        captureJugalbandi(midi);
      });
    },
    [engine, ensureAudio, recordNote, captureJugalbandi],
  );

  const noteOff = useCallback(
    (midi: number) => {
      pendingNotes.current.delete(midi);
      if (sustain) {
        sustainedNotes.current.add(midi);
        return;
      }
      engine.noteOff(midi);
      setHeldNotes((previous) => {
        if (!previous.has(midi)) return previous;
        const next = new Set(previous);
        next.delete(midi);
        return next;
      });
    },
    [engine, sustain],
  );

  useEffect(() => {
    if (sustain) return;
    const notes = [...sustainedNotes.current];
    if (notes.length === 0) return;
    sustainedNotes.current.clear();
    for (const midi of notes) engine.noteOff(midi);
    setHeldNotes((previous) => {
      const next = new Set(previous);
      for (const midi of notes) next.delete(midi);
      return next;
    });
  }, [sustain, engine]);

  const auditionChord = useCallback(
    async (chord: Chord) => {
      if (!(await ensureAudio())) return;
      for (const note of chord.notes) engine.playNote(note, 1.1, 0.75, 'chord');
      engine.playNote(chord.rootMidi - 12, 1, 0.5, 'bass');
      setAuditionTones(new Set(chord.notes));
      window.clearTimeout(auditionTimer.current);
      auditionTimer.current = window.setTimeout(() => setAuditionTones(new Set()), 1300);
    },
    [engine, ensureAudio],
  );

  const chordTones = useMemo(() => {
    const tones = new Set<number>(auditionTones);
    if (playing && arrangement.progression.length > 0) {
      const chord =
        arrangement.progression[Math.floor(currentStep / 4) % arrangement.progression.length];
      chord?.notes.forEach((note) => tones.add(note));
    }
    return tones;
  }, [auditionTones, playing, currentStep, arrangement.progression]);

  const arpSource = useMemo(() => {
    if (arpParams.mode === 'aroha') return arohaContour(getScale(scaleId), rootMidi);
    if (arpParams.mode === 'avaroha') return avarohaContour(getScale(scaleId), rootMidi);
    if (heldNotes.size > 0) return [...heldNotes];
    if (guitarVoicing.length > 0) return guitarVoicing;
    return selectedChord?.notes ?? [];
  }, [arpParams.mode, scaleId, rootMidi, heldNotes, guitarVoicing, selectedChord]);
  arpSourceRef.current = arpSource;

  const applyMathArrangement = useCallback(
    (next: Arrangement) => {
      skipNextArrangementSync.current = true;
      setScaleId(next.scaleId);
      setRootMidi(next.rootMidi);
      setLockedProgression(next.progression);
      setSelectedChordIndex(0);
      setArrangement(next);
      notify(`${next.title} loaded into the sequencer`);
    },
    [notify],
  );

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

  const loadPakad = useCallback(
    (notes: TrackNote[]) => {
      setArrangement((previous) => ({ ...previous, melody: notes, title: `${previous.title} · Pakad` }));
      notify('Pakad phrase written to the melody lane');
    },
    [notify],
  );

  const loadTala = useCallback(
    (pattern: number[]) => {
      setArrangement((previous) => ({
        ...previous,
        drums: { ...previous.drums, tabla: pattern },
      }));
      notify('Tala pattern written to the tabla lane');
    },
    [notify],
  );

  const auditionCoPilotNotes = useCallback(
    async (notes: CoPilotNote[]) => {
      if (!(await ensureAudio())) return;
      const base = 60 / Math.max(40, arrangementRef.current.bpm) / 4;
      const start = engine.currentTime() + 0.05;
      for (const note of notes) {
        engine.playNote(
          note.midi,
          note.length * base * 0.9,
          note.velocity / 127,
          'lead',
          start + note.step * base,
        );
      }
    },
    [ensureAudio, engine],
  );

  const applyCoPilotPatch = useCallback(
    (patch: CoPilotPatch) => {
      setSynth((previous) => ({ ...previous, ...patch }));
      notify(`${patch.waveA} co-pilot patch applied`);
    },
    [notify],
  );

  const applyCoPilotDrone = useCallback(
    async (drone: { mode: 'sa-pa' | 'sa-ma'; levelDb: number }) => {
      engine.setDroneMode(drone.mode);
      setAmbientLevel(drone.levelDb);
      if (!ambientOn && (await ensureAudio())) setAmbientOn(true);
      notify(`Tanpura ${drone.mode === 'sa-ma' ? 'Sa–Ma' : 'Sa–Pa'} · ${drone.levelDb} dB`);
    },
    [engine, ambientOn, ensureAudio, notify],
  );

  const applyCoPilotChord = useCallback(
    (pcs: number[]) => {
      if (progression.length === 0 || pcs.length === 0) return;
      const root = Math.min(...pcs);
      const chord: Chord = {
        degree: progression[progression.length - 1].degree,
        name: `${NOTE_NAMES[((rootMidi + root) % 12 + 12) % 12]} co-pilot`,
        roman: 'AI',
        swara: swaraForPc(root),
        rootMidi: rootMidi + root,
        notes: pcs.map((pc) => rootMidi + pc),
        inversion: 0,
        tension: 0,
      };
      const next = [...progression];
      next[next.length - 1] = chord;
      const tensions = tensionCurve(next, tuning);
      setLockedProgression(next.map((item, index) => ({ ...item, tension: tensions[index] ?? 0 })));
      void auditionChord(chord);
      notify('Co-pilot harmony applied to the last chord');
    },
    [progression, rootMidi, tuning, auditionChord, notify],
  );

  const handleMusicXmlExport = useCallback(() => {
    const xml =
      sections.length > 0
        ? songToMusicXml(sections, { centsFor: (midi) => centsDeviation(midi, tuningConfig) })
        : arrangementToMusicXml(arrangement, { centsFor: (midi) => centsDeviation(midi, tuningConfig) });
    downloadBlob(
      new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }),
      `sonawave-${slugify(arrangement.title)}.musicxml`,
    );
    notify('MusicXML score exported');
  }, [sections, arrangement, tuningConfig, notify]);

  const toggleNote = useCallback((track: 'chords' | 'bass' | 'melody', step: number) => {
    setArrangement((previous) => {
      const existing = previous[track].some((note) => note.step === step);
      if (existing) {
        return { ...previous, [track]: previous[track].filter((note) => note.step !== step) };
      }
      const chord =
        previous.progression[Math.min(previous.progression.length - 1, Math.floor(step / 4))];
      if (track === 'chords') {
        const added = chord.notes.map((midi) => ({ step, midi, length: 4, velocity: 72, offset: 0 }));
        return { ...previous, chords: [...previous.chords, ...added] };
      }
      if (track === 'bass') {
        return {
          ...previous,
          bass: [...previous.bass, { step, midi: chord.rootMidi - 24, length: 1, velocity: 88, offset: 0 }],
        };
      }
      const scale = getScale(previous.scaleId);
      const midi = scaleMidi(scale, 4 + (step % 5), previous.rootMidi) + 12;
      return {
        ...previous,
        melody: [...previous.melody, { step, midi, length: 1, velocity: 78, offset: 0 }],
      };
    });
  }, []);

  const adjustNote = useCallback(
    (
      track: 'chords' | 'bass' | 'melody',
      step: number,
      patch: { pitchDelta?: number; velocity?: number; length?: number },
    ) => {
      setArrangement((previous) => ({
        ...previous,
        [track]: previous[track].map((note) =>
          note.step === step
            ? {
                ...note,
                midi: patch.pitchDelta !== undefined ? note.midi + patch.pitchDelta : note.midi,
                velocity: patch.velocity ?? note.velocity,
                length: patch.length ?? note.length,
              }
            : note,
        ),
      }));
    },
    [],
  );

  const strumGuitar = useCallback(
    async (
      notes: Array<{ midi: number; cents: number }>,
      direction: 'down' | 'up',
      velocity = 0.72,
    ) => {
      if (!(await ensureAudio())) return;
      const start = engine.currentTime() + 0.05;
      const ordered = direction === 'down' ? notes : [...notes].reverse();
      ordered.forEach((note, index) => {
        engine.pluckString(note.midi, velocity, start + index * 0.018, note.cents);
        captureJugalbandi(note.midi);
      });
      if (recording && ordered.length > 0) recordNote(ordered[0].midi);
    },
    [ensureAudio, engine, recording, recordNote, captureJugalbandi],
  );

  const triggerPercussion = useCallback(
    async (kind: DrumKind, velocity: number) => {
      if (!(await ensureAudio())) return;
      engine.playDrum(kind, velocity);
      if (recording) {
        const step = recordStep.current % 16;
        recordStep.current += 1;
        setArrangement((previous) => ({
          ...previous,
          drums: {
            ...previous.drums,
            [kind]: previous.drums[kind].map((value, index) =>
              index === step ? Math.max(value, velocity) : value,
            ),
          },
        }));
      }
    },
    [ensureAudio, engine, recording],
  );

  const reharmonize = useCallback(() => {
    setArrangement((previous) => reharmonizeArrangement(previous, seed));
    notify('Progression reharmonized');
    chime();
  }, [seed, notify, chime]);

  const addCounter = useCallback(() => {
    setArrangement((previous) => addCounterMelody(previous, seed));
    notify('Counter-melody added');
    chime();
  }, [seed, notify, chime]);

  const humanize = useCallback(() => {
    setArrangement((previous) => humanizeArrangement(previous, 0.7, seed));
    notify('Timing & velocity humanized');
  }, [seed, notify]);

  const applyPalette = useCallback(
    (palette: StudioPalette | null) => {
      setActivePalette(palette);
      if (!palette) setTheme('light');
      chime();
    },
    [chime],
  );

  const syncPalette = useCallback(
    () =>
      syncPaletteToMusic({
        tonicPc: ((rootMidi % 12) + 12) % 12,
        scaleName: getScale(scaleId).name,
        bpm: arrangement.bpm,
        brightness: Math.min(1, Math.max(0.1, synth.cutoff / 7000)),
      }),
    [rootMidi, scaleId, arrangement.bpm, synth.cutoff],
  );

  const toggleTheme = useCallback(() => {
    setActivePalette(null);
    setTheme((value) => (value === 'dark' ? 'light' : 'dark'));
  }, []);

  const repairStudio = useCallback(async () => {
    const ok = await ensureAudio();
    engine.stopAll();
    notify(ok ? 'Studio repaired · audio resumed, voices cleared' : 'Could not start audio in this browser');
  }, [ensureAudio, engine, notify]);

  const handleExport = useCallback(
    async (target: StudioExport) => {
      setExporting(target);
      try {
        if (target === 'midi') {
          const bytes = encodeMidi(
            arrangementToMidiTracks(arrangement, 480, (midi) => centsDeviation(midi, tuningConfig)),
            arrangement.bpm,
          );
          downloadBlob(
            new Blob([bytes], { type: 'audio/midi' }),
            `sonawave-${slugify(arrangement.title)}.mid`,
          );
        } else if (target === 'mp3') {
          const pcm = await renderArrangementPcm(arrangement, 'master', 4);
          const blob = await encodeMp3(pcm);
          downloadBlob(blob, `sonawave-${slugify(arrangement.title)}.mp3`);
        } else {
          const blob = await renderArrangementWav(arrangement, target, 4);
          downloadBlob(blob, `sonawave-${slugify(arrangement.title)}-${target}.wav`);
        }
        notify(
          target === 'midi'
            ? 'Multi-track MIDI exported'
            : target === 'mp3'
              ? 'MP3 bounce ready'
              : 'WAV bounce ready',
        );
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Export failed');
      } finally {
        setExporting(null);
      }
    },
    [arrangement, notify, tuningConfig],
  );

  const captureSection = useCallback(() => {
    setSections((previous) => [
      ...previous,
      {
        id: `section-${Date.now()}-${previous.length}`,
        name: SECTION_NAMES[previous.length % SECTION_NAMES.length],
        arrangement,
        repeats: 1,
      },
    ]);
    notify('Pattern captured into the timeline');
  }, [arrangement, notify]);

  const handleSongExport = useCallback(
    async (format: 'wav' | 'mp3' | 'midi') => {
      const songSections: SongSection[] =
        sections.length > 0
          ? sections
          : [{ id: 'current', name: 'Current pattern', arrangement, repeats: 1 }];
      setExportingSong(format);
      try {
        if (format === 'midi') {
          const { tracks, tempoEvents } = songToMidiTracks(songSections, 480, (midi) =>
            centsDeviation(midi, tuningConfig),
          );
          const bytes = encodeMidi(tracks, songSections[0].arrangement.bpm, 480, tempoEvents);
          downloadBlob(
            new Blob([bytes], { type: 'audio/midi' }),
            `sonawave-song-${slugify(songSections[0].arrangement.title)}.mid`,
          );
        } else {
          const pcm = await renderSongPcm(songSections);
          if (format === 'wav') {
            downloadBlob(
              new Blob([encodeWav([pcm.left, pcm.right], pcm.sampleRate)], { type: 'audio/wav' }),
              `sonawave-song-${slugify(songSections[0].arrangement.title)}.wav`,
            );
          } else {
            downloadBlob(
              await encodeMp3(pcm),
              `sonawave-song-${slugify(songSections[0].arrangement.title)}.mp3`,
            );
          }
        }
        notify(`Song ${format.toUpperCase()} exported`);
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Song export failed');
      } finally {
        setExportingSong(null);
      }
    },
    [sections, arrangement, notify],
  );

  const notationCard = useMemo(
    () =>
      buildNotationCard(arrangement, {
        tuningLabel: tuning === 'just' ? '22-Shruti JI' : '12-TET',
      }),
    [arrangement, tuning],
  );

  const toggleDeck = useCallback(
    async (deck: DeckId) => {
      if (deckPlaying[deck]) {
        setDeckPlaying((previous) => ({ ...previous, [deck]: false }));
        return;
      }
      if (!(await ensureAudio())) return;
      setDeckPlaying((previous) => ({ ...previous, [deck]: true }));
    },
    [deckPlaying, ensureAudio],
  );

  useEffect(() => {
    const active = (['A', 'B', 'C'] as const).filter((deck) => deckPlaying[deck]);
    if (active.length === 0) return;
    const schedulers: LookaheadScheduler[] = [];
    for (const deck of active) {
      const currentArrangement = () =>
        deck === 'A' ? arrangementRef.current : deck === 'B' ? deckBRef.current : deckCRef.current;
      const scheduler = new LookaheadScheduler(
        () => engine.currentTime(),
        (step) => {
          const current = currentArrangement();
          const base = 60 / current.bpm / 4;
          return base * (step % 2 === 0 ? 1 + current.swing : 1 - current.swing);
        },
        (step, time) => {
          const current = currentArrangement();
          const base = 60 / current.bpm / 4;
          for (const kind of ['kick', 'snare', 'hat', 'tabla'] as const) {
            const velocity = current.drums[kind][step] ?? 0;
            if (velocity > 0) engine.playDrumOnDeck(deck, kind, velocity, time);
          }
          for (const note of current.chords) {
            if (note.step === step) {
              engine.playNoteOnDeck(deck, note.midi, note.length * base * 0.92, note.velocity / 127, 'chord', time);
            }
          }
          for (const note of current.bass) {
            if (note.step === step) {
              engine.playNoteOnDeck(deck, note.midi, note.length * base * 0.9, note.velocity / 127, 'bass', time);
            }
          }
          for (const note of current.melody) {
            if (note.step === step) {
              engine.playNoteOnDeck(deck, note.midi, note.length * base * 0.88, note.velocity / 127, 'lead', time);
            }
          }
        },
        arrangementRef.current.steps,
      );
      scheduler.start();
      schedulers.push(scheduler);
    }
    return () => schedulers.forEach((scheduler) => scheduler.stop());
  }, [deckPlaying, engine]);

  const updateDeck = useCallback((deck: DeckId, patch: Partial<DeckParams>) => {
    setDeckParams((previous) => ({ ...previous, [deck]: { ...previous[deck], ...patch } }));
  }, []);

  const swapDecks = useCallback(() => {
    setDeckBArrangement(arrangementRef.current);
    notify('Deck B loaded with the current pattern');
  }, [notify]);

  const regenerateDeck = useCallback(
    (deck: DeckId) => {
      if (deck === 'B') {
        setDeckBArrangement(generateArrangement(vibe, seed + 11));
        notify('Deck B raga variation generated');
      } else if (deck === 'C') {
        setDeckCArrangement(generateArrangement(`${vibe} tabla counter`, seed + 23));
        notify('Deck C stem variation generated');
      }
    },
    [vibe, seed, notify],
  );

  const toggleJugalbandiArm = useCallback(() => {
    setJugalbandiArmed((previous) => {
      if (!previous) {
        jugalbandiStep.current = 0;
        setJugalbandiCall([]);
        setJugalbandiAnswer(null);
      }
      return !previous;
    });
  }, []);

  const clearJugalbandi = useCallback(() => {
    jugalbandiStep.current = 0;
    setJugalbandiCall([]);
    setJugalbandiAnswer(null);
  }, []);

  const generateJugalbandi = useCallback(() => {
    const answer = generateJugalbandiAnswer({
      call: jugalbandiCall,
      scaleId,
      rootMidi,
      seed,
      mode: jugalbandiMode,
      grid: 64,
    });
    setJugalbandiAnswer(answer);
    notify(answer.summary);
  }, [jugalbandiCall, scaleId, rootMidi, seed, jugalbandiMode, notify]);

  const playJugalbandi = useCallback(async () => {
    if (!jugalbandiAnswer) return;
    if (!(await ensureAudio())) return;
    const base = 60 / arrangementRef.current.bpm / 4;
    const start = engine.currentTime() + 0.08;
    for (const note of jugalbandiAnswer.phrase) {
      engine.playNote(note.midi, note.length * base * 0.9, note.velocity / 127, 'lead', start + note.step * base);
    }
  }, [jugalbandiAnswer, ensureAudio, engine]);

  const commitJugalbandi = useCallback(() => {
    if (!jugalbandiAnswer) return;
    setArrangement((previous) => {
      const byStep = new Map<number, TrackNote>();
      for (const note of jugalbandiAnswer.phrase) {
        byStep.set(note.step % 16, {
          ...note,
          step: note.step % 16,
          length: Math.min(note.length, 4),
        });
      }
      const melody = [...previous.melody];
      for (const note of byStep.values()) {
        const index = melody.findIndex((existing) => existing.step === note.step);
        if (index >= 0) melody[index] = note;
        else melody.push(note);
      }
      return { ...previous, melody };
    });
    notify('Answer written to the melody lane');
  }, [jugalbandiAnswer, notify]);

  const handleStemExport = useCallback(
    async (format: 'wav' | 'flac') => {
      setExportingStems(format);
      try {
        const targets: Array<{ name: string; target: ExportTarget }> = [
          { name: '01-master', target: 'master' },
          { name: '02-drums', target: 'drums' },
          { name: '03-bass', target: 'bass' },
          { name: '04-chords', target: 'chords' },
          { name: '05-melody', target: 'melody' },
        ];
        const stems = [];
        for (const item of targets) {
          const pcm = await renderArrangementPcm(arrangement, item.target, 4);
          stems.push({ name: item.name, pcm });
        }
        const bytes = buildStemPack({
          arrangement,
          stems,
          format,
          card: notationCard,
          tuningLabel: tuning === 'just' ? '22-Shruti JI' : '12-TET',
        });
        downloadBlob(
          new Blob([bytes], { type: 'application/zip' }),
          `sonawave-${slugify(arrangement.title)}-${format}-stems.zip`,
        );
        notify(`${format.toUpperCase()} stem pack ready`);
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Stem export failed');
      } finally {
        setExportingStems(null);
      }
    },
    [arrangement, notationCard, tuning, notify],
  );

  const shareSession = useCallback(async (): Promise<string> => {
    const url = `${window.location.origin}${window.location.pathname}#s=${encodeSession(sessionSnapshot)}`;
    try {
      await navigator.clipboard.writeText(url);
      notify('Session link copied to clipboard');
    } catch {
      notify('Session link ready to copy');
    }
    return url;
  }, [sessionSnapshot, notify]);

  const shareLoopSession = useCallback(
    async (loop: SharedLoopPattern, patch: SharedPatch): Promise<string> => {
      const snapshot: SharedSession = { ...sessionSnapshot, loop, patch };
      const url = `${window.location.origin}${window.location.pathname}#s=${encodeSession(snapshot)}`;
      try {
        window.history.replaceState(null, '', url);
      } catch {
        /* history can be restricted in embedded views */
      }
      try {
        await navigator.clipboard.writeText(url);
        notify('Session link copied · loop groove and voice patch included');
      } catch {
        notify('Session link ready to copy');
      }
      return url;
    },
    [sessionSnapshot, notify],
  );

  const updateSynth = useCallback((patch: Partial<SynthParams>) => {
    setSynth((previous) => ({ ...previous, ...patch }));
  }, []);

  const updateMaster = useCallback((patch: Partial<MasterParams>) => {
    setMaster((previous) => ({ ...previous, ...patch }));
  }, []);

  const getGainReduction = useCallback(() => engine.getCompressorReduction(), [engine]);
  const getLimiterReduction = useCallback(() => engine.getLimiterReduction(), [engine]);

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

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'BUTTON' ||
          target.tagName === 'A' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (paletteOpen) return;
      event.preventDefault();
      setSustain((value) => !value);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen]);

  const activePresetId = VIBE_PRESETS.find((preset) => preset.vibe === vibe)?.id ?? '';

  const roughFreqs = useMemo(
    () =>
      selectedChord
        ? selectedChord.notes.map((note) => frequencyForMidi(note, tuningConfig))
        : [],
    [selectedChord, tuningConfig],
  );

  const commands: CommandAction[] = [
    {
      id: 'theme',
      label: theme === 'dark' ? 'Switch to Archival Light' : 'Switch to Velvet Midnight',
      hint: 'Theme',
      icon: theme === 'dark' ? 'sun' : 'moon',
      run: () => setTheme((value) => (value === 'dark' ? 'light' : 'dark')),
    },
    { id: 'mode-sketch', label: 'Sequencer mode', hint: 'Mode', icon: 'music', run: () => setMode('sketch') },
    { id: 'mode-producer', label: 'Arrangement mode', hint: 'Mode', icon: 'layers', run: () => setMode('producer') },
    { id: 'mode-instruments', label: 'Instruments mode', hint: 'Mode', icon: 'keyboard', run: () => setMode('instruments') },
    { id: 'mode-mastering', label: 'Music Check mode', hint: 'Mode', icon: 'gauge', run: () => setMode('mastering') },
    { id: 'palette-studio', label: 'Open Palette Studio', hint: 'Theme', icon: 'palette', run: () => setPaletteStudioOpen(true) },
    {
      id: 'ambient',
      label: ambientOn ? 'Mute ambient bed' : 'Start ambient bed',
      hint: 'Sound',
      icon: 'volume',
      run: () => void toggleAmbient(),
    },
    {
      id: 'transport',
      label: playing ? 'Stop groove' : 'Play groove',
      hint: 'Transport',
      icon: playing ? 'stop' : 'play',
      run: () => void toggleTransport(),
    },
    { id: 'regen', label: 'Regenerate progression', hint: 'Harmony', icon: 'refresh', run: regenerate },
    { id: 'export-wav', label: 'Bounce master WAV', hint: 'Export', icon: 'fileAudio', run: () => void handleExport('master') },
    { id: 'export-mp3', label: 'Bounce MP3', hint: 'Export', icon: 'fileAudio', run: () => void handleExport('mp3') },
    { id: 'export-midi', label: 'Export multi-track MIDI', hint: 'Export', icon: 'fileMidi', run: () => void handleExport('midi') },
    {
      id: 'export-stems',
      label: 'Export WAV stem pack',
      hint: 'Export',
      icon: 'layers',
      run: () => void handleStemExport('wav'),
    },
    {
      id: 'jugalbandi',
      label: 'Compose jugalbandi answer',
      hint: 'Co-pilot',
      icon: 'sparkles',
      run: generateJugalbandi,
    },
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
        onToggleTheme={toggleTheme}
        mode={mode}
        onModeChange={setMode}
        playing={playing}
        onToggleTransport={() => void toggleTransport()}
        bpm={arrangement.bpm}
        onBpmChange={(value) => setArrangement((previous) => ({ ...previous, bpm: value }))}
        tonicHz={frequencyForMidi(rootMidi, tuningConfig)}
        scaleName={getScale(scaleId).name}
        thaatName={thaatName}
        tuningLabel={tuning === 'just' ? '22-Shruti JI' : '12-TET'}
        onOpenPalette={() => setPaletteOpen(true)}
        logoSignal={{
          analyser,
          ratio: idleRatio,
          tempo: arrangement.bpm,
          tonic: frequencyForMidi(rootMidi, tuningConfig),
        }}
        onOpenPaletteStudio={() => setPaletteStudioOpen(true)}
        ambientOn={ambientOn}
        onToggleAmbient={() => void toggleAmbient()}
        ambientLevel={ambientLevel}
        onAmbientLevelChange={setAmbientLevel}
      />

      <main className="workspace">
        <div className="studio-grid">
          {mode === 'sketch' ? (
            <SketchBar
              vibe={vibeDraft}
              onVibeChange={setVibeDraft}
              onGenerate={() => commitVibe(vibeDraft)}
              onPreset={commitVibe}
              activePresetId={activePresetId}
              scaleName={getScale(scaleId).name}
              bpm={arrangement.bpm}
            />
          ) : null}

          <HarmonyPanel
            className={
              mode === 'sketch' ? 'span-7' : mode === 'instruments' ? 'span-5 order-late' : 'span-5'
            }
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
            saFrequency={frequencyForMidi(rootMidi, tuningConfig)}
            progression={displayProgression}
            onRegenerate={regenerate}
            onAuditionChord={(chord) => void auditionChord(chord)}
            onAuditionProgression={() => void toggleTransport()}
            onApplyUpgrade={(chord) => {
              applyChordUpgrade(chord, 'Harmonic upgrade voiced');
              chime();
            }}
            loopPlaying={playing}
            selectedIndex={Math.min(selectedChordIndex, displayProgression.length - 1)}
            onSelectChord={setSelectedChordIndex}
            detailed={mode !== 'sketch'}
          />

          {mode === 'instruments' ? (
            <DiscoveryPanel
              className="span-7 order-late"
              chord={selectedChord}
              scaleId={scaleId}
              onMidiNoteOn={noteOn}
              onMidiNoteOff={noteOff}
            />
          ) : null}

          <SynthPanel
            className={mode === 'sketch' ? 'span-5' : 'span-7'}
            params={synth}
            onChange={updateSynth}
            analyser={analyser}
            theme={theme}
            activeNotes={heldNotes}
            chordTones={chordTones}
            swaraLabels={swaraLabels}
            centsDeviations={centsDeviations}
            showSwara={tuning === 'just' || getScale(scaleId).tradition === 'indian'}
            degreeLabels={degreeLabels}
            toneRoles={audienceToneRoles}
            idleRatio={idleRatio}
            tempo={arrangement.bpm}
            onNoteOn={noteOn}
            onNoteOff={noteOff}
            onPanic={() => {
              engine.stopAll();
              setHeldNotes(new Set());
            }}
            compact={mode === 'sketch'}
            keyboardEnabled={!paletteOpen}
            sustain={mode === 'instruments' ? sustain : undefined}
            onToggleSustain={mode === 'instruments' ? () => setSustain((value) => !value) : undefined}
            recording={mode === 'instruments' ? recording : undefined}
            onToggleRecording={
              mode === 'instruments' ? () => setRecording((value) => !value) : undefined
            }
          />

          {mode === 'instruments' ? (
            <PercussionPanel className="span-5" onTrigger={(kind, velocity) => void triggerPercussion(kind, velocity)} />
          ) : null}

          {mode === 'instruments' ? (
            <GuitarPanel
              className="span-7"
              chord={selectedChord}
              rootMidi={rootMidi}
              tuningConfig={tuningConfig}
              scaleIntervals={getScale(scaleId).intervals}
              toneRoles={audienceToneRoles}
              onVoicingChange={setGuitarVoicing}
              onStrum={(notes, direction, velocity) => void strumGuitar(notes, direction, velocity)}
            />
          ) : null}

          {mode === 'instruments' ? (
            <ArpeggiatorPanel
              className="span-5"
              chord={selectedChord}
              heldNotes={[...heldNotes]}
              voicingNotes={guitarVoicing}
              scaleId={scaleId}
              rootMidi={rootMidi}
              params={arpParams}
              onParamsChange={(patch) => setArpParams((previous) => ({ ...previous, ...patch }))}
              arpOn={arpOn}
              onToggle={() => void toggleArp()}
              currentStep={currentArpStep}
              onLoadPakad={loadPakad}
            />
          ) : null}

          {mode === 'instruments' ? (
            <JugalbandiPanel
              className="span-7"
              call={jugalbandiCall}
              answer={jugalbandiAnswer}
              armed={jugalbandiArmed}
              mode={jugalbandiMode}
              scaleName={getScale(scaleId).name}
              thaatName={thaatName}
              rootMidi={rootMidi}
              onArmToggle={toggleJugalbandiArm}
              onClear={clearJugalbandi}
              onMode={setJugalbandiMode}
              onGenerate={generateJugalbandi}
              onPlay={() => void playJugalbandi()}
              onCommit={commitJugalbandi}
            />
          ) : null}

          {mode === 'instruments' ? (
            <CoPilotPanel
              className="span-12"
              scaleId={scaleId}
              rootMidi={rootMidi}
              chordPcs={selectedChord ? selectedChord.notes.map((note) => ((note - rootMidi) % 12 + 12) % 12) : []}
              bpm={arrangement.bpm}
              seed={seed}
              onAuditionNotes={(notes) => void auditionCoPilotNotes(notes)}
              onApplyNotes={loadPakad}
              onApplyChord={applyCoPilotChord}
              onApplyTala={loadTala}
              onApplyPatch={applyCoPilotPatch}
              onApplyDrone={(drone) => void applyCoPilotDrone(drone)}
              onApplyPalette={applyPalette}
              audience={audienceMode}
              onAudienceChange={setAudienceMode}
              localHour={localHour}
            />
          ) : null}

          {mode === 'instruments' ? (
            <TheoryWorkbench
              className="span-12"
              rootMidi={rootMidi}
              scaleId={scaleId}
              bpm={arrangement.bpm}
              chord={selectedChord}
              heldNotes={[...heldNotes]}
              noteEvents={noteEvents}
              onLoadMelody={loadPakad}
              onLoadTabla={loadTala}
            />
          ) : null}

          {mode === 'mastering' ? (
            <MusicCheckPanel
              className="span-12 order-first"
              arrangement={arrangement}
              scaleId={scaleId}
              rootMidi={rootMidi}
              analyser={analyser}
              left={leftAnalyser}
              right={rightAnalyser}
              sampleRate={sampleRate}
              audioState={audioReady ? engine.getState() : 'idle'}
              baseLatency={engine.getBaseLatency()}
              playing={playing}
              paletteCount={CURATED_PALETTES.length}
              onRepair={() => void repairStudio()}
              onChecked={() => chime()}
              audience={audienceMode}
              onAudienceChange={setAudienceMode}
              localHour={localHour}
            />
          ) : null}

          {mode === 'producer' || mode === 'mastering' ? (
            <SequencerPanel
              className="span-7"
              arrangement={arrangement}
              currentStep={currentStep}
              playing={playing}
              onPlay={() => void toggleTransport()}
              onStop={() => void toggleTransport()}
              onToggleDrum={toggleDrum}
              onToggleNote={toggleNote}
              onAdjustNote={adjustNote}
              bpm={arrangement.bpm}
              onBpmChange={(value) => setArrangement((previous) => ({ ...previous, bpm: value }))}
              swing={arrangement.swing}
              onSwingChange={(value) => setArrangement((previous) => ({ ...previous, swing: value }))}
              onPreset={commitVibe}
              activePresetId={activePresetId}
            />
          ) : null}

          {mode !== 'instruments' ? (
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
              onExportMusicXml={handleMusicXmlExport}
              exporting={exporting !== null}
              onReharmonize={reharmonize}
              onCounterMelody={addCounter}
              onHumanize={humanize}
            />
          ) : null}

          {mode === 'producer' ? (
            <LoopStationPanel
              className="span-12"
              bpm={arrangement.bpm}
              rootMidi={rootMidi}
              scalePcs={getScale(scaleId).intervals}
              talaPattern={arrangement.drums.tabla}
              sampleRate={sampleRate || 44100}
              sharedSession={sharedSessionExtras}
              onShareSession={shareLoopSession}
            />
          ) : null}

          {mode === 'producer' ? (
            <MathLab className="span-7" onApply={applyMathArrangement} />
          ) : null}

          {mode === 'producer' ? <SongCreatorPanel className="span-12" /> : null}

          {mode === 'producer' ? (
            <SongStudioPanel
              className="span-12"
              audience={audienceMode}
              onAudienceChange={setAudienceMode}
              localHour={localHour}
            />
          ) : null}

          {mode === 'producer' ? <ScenarioStudioPanel className="span-12" /> : null}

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

          {mode === 'mastering' ? <PsychoacousticPanel className="span-12" /> : null}

          {mode === 'mastering' ? (
            <DJMixerPanel
              className="span-12"
              theme={theme}
              crossfader={crossfader}
              onCrossfader={setCrossfader}
              curve={crossfadeCurve}
              onCurve={setCrossfadeCurve}
              deckParams={deckParams}
              onDeckChange={updateDeck}
              playing={deckPlaying}
              onToggleDeck={(deck) => void toggleDeck(deck)}
              deckLabels={{
                A: getScale(arrangement.scaleId).name,
                B: getScale(deckBArrangement.scaleId).name,
                C: getScale(deckCArrangement.scaleId).name,
              }}
              onSwap={swapDecks}
              onRegenerateDeck={regenerateDeck}
              limiterCeiling={master.limiterCeiling}
              onLimiterCeiling={(value) => updateMaster({ limiterCeiling: value })}
              analyser={analyser}
              left={leftAnalyser}
              right={rightAnalyser}
              sampleRate={sampleRate}
              getGainReduction={getLimiterReduction}
              bpm={arrangement.bpm}
            />
          ) : null}

          {mode === 'mastering' ? (
            <ProvenancePanel
              className="span-12"
              arrangement={arrangement}
              session={sessionSnapshot}
              onRestoreSession={(restored) =>
                restoreSharedSession(restored, 'Session restored from vault')
              }
            />
          ) : null}

          {mode === 'mastering' ? (
            <StemExportPanel
              className="span-12"
              card={notationCard}
              exporting={exportingStems}
              onExport={(format) => void handleStemExport(format)}
            />
          ) : null}

          {mode === 'mastering' ? <RealtimeLabPanel className="span-12" /> : null}

          {mode === 'producer' || mode === 'mastering' ? (
            <MicPanel
              className={mode === 'producer' ? 'span-5' : 'span-12'}
              theme={theme}
              rootMidi={rootMidi}
              tuningConfig={tuningConfig}
              onCapture={captureNote}
            />
          ) : null}

          {mode === 'producer' ? (
            <TimelinePanel
              className="span-12"
              sections={sections}
              onSectionsChange={setSections}
              onCapture={captureSection}
              onExport={(format) => void handleSongExport(format)}
              exporting={exportingSong}
              onShare={shareSession}
            />
          ) : null}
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
      <PaletteStudio
        open={paletteStudioOpen}
        onClose={() => setPaletteStudioOpen(false)}
        activeId={activePalette?.id ?? ''}
        onApply={applyPalette}
        onSync={syncPalette}
        syncLabel={`${getScale(scaleId).name} · ${arrangement.bpm} BPM · ${tuning === 'just' ? '22-Shruti JI' : '12-TET'}`}
        chimesEnabled={chimesEnabled}
        onToggleChimes={() => setChimesEnabled((value) => !value)}
      />
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
