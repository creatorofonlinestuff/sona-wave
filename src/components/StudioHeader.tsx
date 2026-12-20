import { useEffect, useState, type ReactNode } from 'react';
import {
  ClipboardCheck,
  Command,
  Download,
  AudioLines,
  Keyboard,
  Layers,
  ListMusic,
  Mic,
  Minus,
  Moon,
  Palette,
  Play,
  Plus,
  Square,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Icon } from './Icon';
import { SonaWaveLogo } from './SonaWaveLogo';
import { StudioMode, Theme } from './ui';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Slider,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipProvider,
} from './kit';

const MODES: { value: StudioMode; label: string; icon: ReactNode }[] = [
  { value: 'sketch', label: 'Sequencer', icon: <ListMusic /> },
  { value: 'instruments', label: 'Instruments', icon: <Keyboard /> },
  { value: 'producer', label: 'Arrangement', icon: <Layers /> },
  { value: 'mastering', label: 'Music Check', icon: <ClipboardCheck /> },
];

function TempoReadout({ bpm, onBpmChange }: { bpm: number; onBpmChange: (value: number) => void }) {
  const clamp = (value: number) => Math.max(40, Math.min(208, Math.round(value)));
  const [draft, setDraft] = useState(String(bpm));

  useEffect(() => {
    setDraft(String(bpm));
  }, [bpm]);

  const commit = () => {
    const next = Number(draft);
    if (Number.isFinite(next) && draft.trim() !== '') onBpmChange(clamp(next));
    else setDraft(String(bpm));
  };

  return (
    <div className="transport-readout transport-readout--bpm">
      <span className="transport-readout-label">Tempo</span>
      <div className="transport-stepper">
        <button
          type="button"
          className="transport-stepper-btn"
          aria-label="Decrease tempo"
          onClick={() => onBpmChange(clamp(bpm - 1))}
        >
          <Minus size={10} />
        </button>
        <input
          className="transport-bpm mono"
          type="number"
          inputMode="numeric"
          min={40}
          max={208}
          step={1}
          value={draft}
          aria-label="Tempo in BPM"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
              event.currentTarget.blur();
            }
          }}
        />
        <span className="transport-unit">BPM</span>
        <button
          type="button"
          className="transport-stepper-btn"
          aria-label="Increase tempo"
          onClick={() => onBpmChange(clamp(bpm + 1))}
        >
          <Plus size={10} />
        </button>
      </div>
    </div>
  );
}

function TonicReadout({
  tonicHz,
  scaleName,
  thaatName,
  tuningLabel,
}: {
  tonicHz: number;
  scaleName: string;
  thaatName: string;
  tuningLabel: string;
}) {
  return (
    <div className="transport-readout transport-readout--tonic">
      <span className="transport-readout-label">
        Sa <span className="transport-readout-tuning">{tuningLabel}</span>
      </span>
      <div className="transport-tonic-value mono">
        <strong>{tonicHz.toFixed(2)}</strong>
        <span className="transport-unit">Hz</span>
      </div>
      <span className="transport-readout-sub">
        {scaleName}
        <i aria-hidden="true">·</i>
        {thaatName}
      </span>
    </div>
  );
}

export function StudioHeader({
  theme,
  onToggleTheme,
  mode,
  onModeChange,
  playing,
  onToggleTransport,
  bpm,
  onBpmChange,
  tonicHz,
  scaleName,
  thaatName,
  tuningLabel,
  onOpenPalette,
  onExportWav,
  onExportMp3,
  onExportMidi,
  onOpenAnalyzer,
  exporting,
  logoSignal,
  onOpenPaletteStudio,
  ambientOn,
  onToggleAmbient,
  ambientLevel,
  onAmbientLevelChange,
}: {
  theme: Theme;
  onToggleTheme: () => void;
  mode: StudioMode;
  onModeChange: (mode: StudioMode) => void;
  playing: boolean;
  onToggleTransport: () => void;
  bpm: number;
  onBpmChange: (value: number) => void;
  tonicHz: number;
  scaleName: string;
  thaatName: string;
  tuningLabel: string;
  onOpenPalette: () => void;
  onExportWav: () => void;
  onExportMp3: () => void;
  onExportMidi: () => void;
  onOpenAnalyzer: () => void;
  exporting: boolean;
  logoSignal: { analyser: AnalyserNode | null; ratio: number; tempo: number; tonic: number };
  onOpenPaletteStudio: () => void;
  ambientOn: boolean;
  onToggleAmbient: () => void;
  ambientLevel: number;
  onAmbientLevelChange: (value: number) => void;
}) {
  return (
    <TooltipProvider delayDuration={350}>
      <header className="studio-header">
        <div className="brand">
          <span className="brand-mark">
            <SonaWaveLogo {...logoSignal} />
          </span>
          <span className="brand-name">
            Sona<em>Wave</em>
          </span>
          <span className="brand-badge">Studio</span>
        </div>

        <div className="transport-strip" role="group" aria-label="Transport">
          <button
            type="button"
            className={`transport-btn${playing ? ' is-playing' : ''}`}
            onClick={onToggleTransport}
            aria-label={playing ? 'Stop transport' : 'Play transport'}
            title={playing ? 'Stop' : 'Play groove'}
          >
            {playing ? <Square size={13} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
          </button>
          <span className="transport-hairline" aria-hidden="true" />
          <TempoReadout bpm={bpm} onBpmChange={onBpmChange} />
          <span className="transport-hairline" aria-hidden="true" />
          <TonicReadout
            tonicHz={tonicHz}
            scaleName={scaleName}
            thaatName={thaatName}
            tuningLabel={tuningLabel}
          />
        </div>

        <ToggleGroup
          type="single"
          value={mode}
          onValueChange={(value) => {
            if (value) onModeChange(value as StudioMode);
          }}
          aria-label="Workspace mode"
          className="mode-switch"
        >
          {MODES.map((item) => (
            <ToggleGroupItem key={item.value} value={item.value} className="mode-btn">
              {item.icon}
              <span>{item.label}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="header-actions">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`icon-btn${ambientOn ? ' is-on' : ''}`}
                aria-pressed={ambientOn}
                aria-label="Ambient tanpura bed"
                title="Ambient tanpura bed"
              >
                {ambientOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="ambient-popover">
              <p className="sw-popover-title">Ambient tanpura bed</p>
              <div className="ambient-popover-row">
                <button
                  type="button"
                  className="switch"
                  aria-pressed={ambientOn}
                  aria-label="Toggle ambient bed"
                  onClick={onToggleAmbient}
                />
                <span className="mono ambient-state">{ambientOn ? 'PLAYING' : 'MUTED'}</span>
              </div>
              <Slider
                label="Bed level"
                valueLabel={`${ambientLevel} dB`}
                value={[ambientLevel]}
                min={-36}
                max={-18}
                step={1}
                onValueChange={([value]) => onAmbientLevelChange(value)}
                aria-label="Ambient bed level"
              />
              <p className="hint">Tanpura drone locked to Sa, ducked while the transport runs.</p>
            </PopoverContent>
          </Popover>

          <Tooltip label="AI Palette Studio">
            <button
              type="button"
              className="icon-btn"
              onClick={onOpenPaletteStudio}
              aria-label="Open palette studio"
            >
              <Palette size={15} />
            </button>
          </Tooltip>

          <span className="header-hairline" aria-hidden="true" />

          <div className="header-export-group">
            <Tooltip label="Bounce master WAV">
              <button
                type="button"
                className="btn btn-ghost btn-sm header-export"
                onClick={onExportWav}
                disabled={exporting}
                aria-label="Export WAV"
              >
                <AudioLines size={12} />
                <span className="export-label">WAV</span>
              </button>
            </Tooltip>
            <Tooltip label="Bounce MP3">
              <button
                type="button"
                className="btn btn-ghost btn-sm header-export"
                onClick={onExportMp3}
                disabled={exporting}
                aria-label="Export MP3"
              >
                <Download size={12} />
                <span className="export-label">MP3</span>
              </button>
            </Tooltip>
            <Tooltip label="Export multi-track MIDI">
              <button
                type="button"
                className="btn btn-ghost btn-sm header-export"
                onClick={onExportMidi}
                disabled={exporting}
                aria-label="Export MIDI"
              >
                <Icon name="fileMidi" size={12} />
                <span className="export-label">MIDI</span>
              </button>
            </Tooltip>
            <Tooltip label="Mic tuner / drop MP3">
              <button
                type="button"
                className="btn btn-soft btn-sm header-export"
                onClick={onOpenAnalyzer}
                aria-label="Analyze microphone or audio file"
              >
                <Mic size={12} />
                <span className="export-label">Mic / MP3</span>
              </button>
            </Tooltip>
          </div>

          <span className="header-hairline" aria-hidden="true" />

          <button
            type="button"
            className="cmd-trigger"
            onClick={onOpenPalette}
            aria-label="Open command palette"
          >
            <Command size={13} />
            <span>Commands</span>
            <kbd>Ctrl K</kbd>
          </button>

          <Tooltip label={theme === 'dark' ? 'Archival light' : 'Velvet midnight'}>
            <button
              type="button"
              className="icon-btn"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to archival light theme' : 'Switch to velvet midnight theme'}
            >
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </Tooltip>
        </div>
      </header>
    </TooltipProvider>
  );
}
