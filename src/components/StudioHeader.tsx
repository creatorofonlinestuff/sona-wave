import { Icon } from './Icon';
import { StudioMode, Theme } from './ui';

const MODES: { value: StudioMode; label: string; icon: 'music' | 'layers' | 'gauge' }[] = [
  { value: 'sketch', label: 'Sketch', icon: 'music' },
  { value: 'producer', label: 'Producer', icon: 'layers' },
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
}: {
  theme: Theme;
  onToggleTheme: () => void;
  mode: StudioMode;
  onModeChange: (mode: StudioMode) => void;
  playing: boolean;
  onToggleTransport: () => void;
  onOpenPalette: () => void;
}) {
  return (
    <header className="studio-header">
      <div className="brand">
        <span className="brand-mark">
          <Icon name="waves" size={17} />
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
