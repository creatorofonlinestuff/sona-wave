import type { CSSProperties } from 'react';
import { Icon } from './Icon';
import { SonaWaveLogo } from './SonaWaveLogo';
import { StudioMode, Theme } from './ui';

const MODES: { value: StudioMode; label: string; icon: 'music' | 'layers' | 'keyboard' | 'gauge' }[] = [
  { value: 'sketch', label: 'Sketch', icon: 'music' },
  { value: 'producer', label: 'Producer', icon: 'layers' },
  { value: 'instruments', label: 'Instruments', icon: 'keyboard' },
  { value: 'mastering', label: 'Mastering', icon: 'gauge' },
];

export function StudioHeader({
  theme,
  onToggleTheme,
  mode,
  onModeChange,
  playing,
  onToggleTransport,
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

      <nav className="mode-switch" aria-label="Workspace mode">
        {MODES.map((item) => (
          <button
            key={item.value}
            type="button"
            className="mode-btn"
            aria-pressed={mode === item.value}
            onClick={() => onModeChange(item.value)}
          >
            <Icon name={item.icon} size={13} />
            {item.label}
          </button>
        ))}
      </nav>

      <div className="header-actions">
        <div className="header-export-group">
          <button
            type="button"
            className="btn btn-ghost btn-sm header-export"
            onClick={onExportWav}
            disabled={exporting}
            aria-label="Export WAV"
            title="Bounce master WAV"
          >
            <Icon name="fileAudio" size={12} />
            <span className="export-label">WAV</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm header-export"
            onClick={onExportMp3}
            disabled={exporting}
            aria-label="Export MP3"
            title="Bounce MP3"
          >
            <Icon name="download" size={12} />
            <span className="export-label">MP3</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm header-export"
            onClick={onExportMidi}
            disabled={exporting}
            aria-label="Export MIDI"
            title="Export multi-track MIDI"
          >
            <Icon name="fileMidi" size={12} />
            <span className="export-label">MIDI</span>
          </button>
          <button
            type="button"
            className="btn btn-soft btn-sm header-export"
            onClick={onOpenAnalyzer}
            aria-label="Analyze microphone or audio file"
            title="Mic tuner / drop MP3"
          >
            <Icon name="mic" size={12} />
            <span className="export-label">Mic / MP3</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenPaletteStudio}
            aria-label="Open palette studio"
            title="Palette Studio"
          >
            <Icon name="palette" />
          </button>
        </div>

        <button
          type="button"
          className={`icon-btn${ambientOn ? ' is-on' : ''}`}
          onClick={onToggleAmbient}
          aria-pressed={ambientOn}
          aria-label="Ambient tanpura bed"
          title="Ambient tanpura bed"
        >
          <Icon name="volume" />
        </button>
        {ambientOn ? (
          <input
            className="header-ambient-range"
            type="range"
            min={-36}
            max={-18}
            step={1}
            value={ambientLevel}
            aria-label="Ambient bed level"
            onChange={(event) => onAmbientLevelChange(Number(event.target.value))}
            style={{ '--fill': `${((ambientLevel + 36) / 18) * 100}%` } as CSSProperties}
          />
        ) : null}

        <button
          type="button"
          className="cmd-trigger"
          onClick={onOpenPalette}
          aria-label="Open command palette"
        >
          <Icon name="command" size={13} />
          <span>Commands</span>
          <kbd>Ctrl K</kbd>
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to archival light theme' : 'Switch to velvet midnight theme'}
          title={theme === 'dark' ? 'Archival light' : 'Velvet midnight'}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
        <button
          type="button"
          className="transport-btn"
          onClick={onToggleTransport}
          aria-label={playing ? 'Stop transport' : 'Play transport'}
          title={playing ? 'Stop' : 'Play groove'}
        >
          <Icon name={playing ? 'stop' : 'play'} size={15} />
        </button>
      </div>
    </header>
  );
}
