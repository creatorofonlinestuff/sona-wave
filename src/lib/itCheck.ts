export type CheckStatus = 'ok' | 'warn' | 'fail' | 'info';

export interface StudioCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  fix?: string;
}

export interface StudioCheckContext {
  audioState: string;
  sampleRate: number;
  baseLatency: number;
  midiSupported: boolean;
  midiDevices?: number;
  online: boolean;
  storage: Storage | null;
  playing: boolean;
  apiReachable?: boolean | null;
  paletteCount?: number;
}

export function storageHealth(storage: Storage | null): { status: CheckStatus; detail: string } {
  if (!storage) {
    return { status: 'warn', detail: 'localStorage unavailable - patches will not persist.' };
  }
  const key = `sonawave.diagnostic.${Date.now()}`;
  try {
    storage.setItem(key, 'ok');
    const value = storage.getItem(key);
    storage.removeItem(key);
    if (value !== 'ok') throw new Error('read-back mismatch');
    return { status: 'ok', detail: `Writable · ${storage.length} keys stored.` };
  } catch {
    return { status: 'fail', detail: 'localStorage is full, blocked or running in private mode.' };
  }
}

export function runStudioChecks(context: StudioCheckContext): StudioCheck[] {
  const checks: StudioCheck[] = [];

  if (context.audioState === 'running') {
    checks.push({ id: 'audio-state', label: 'Web Audio context', status: 'ok', detail: 'Running.' });
  } else if (context.audioState === 'suspended') {
    checks.push({
      id: 'audio-state',
      label: 'Web Audio context',
      status: 'warn',
      detail: 'Suspended - the browser is waiting for a gesture.',
      fix: 'Press Repair to resume the AudioContext.',
    });
  } else if (context.audioState === 'closed') {
    checks.push({
      id: 'audio-state',
      label: 'Web Audio context',
      status: 'fail',
      detail: 'Closed.',
      fix: 'Reload the page to create a new audio graph.',
    });
  } else {
    checks.push({
      id: 'audio-state',
      label: 'Web Audio context',
      status: 'info',
      detail: 'Idle - audio starts on the first play or key press.',
    });
  }

  checks.push({
    id: 'sample-rate',
    label: 'Sample rate',
    status: context.sampleRate === 44100 || context.sampleRate === 48000 ? 'ok' : 'info',
    detail: `${(context.sampleRate / 1000).toFixed(1)} kHz output.`,
  });

  const latencyMs = context.baseLatency * 1000;
  checks.push({
    id: 'latency',
    label: 'Output latency',
    status: latencyMs === 0 ? 'info' : latencyMs < 20 ? 'ok' : latencyMs < 45 ? 'info' : 'warn',
    detail: latencyMs === 0 ? 'Not reported by this browser.' : `${latencyMs.toFixed(1)} ms base latency.`,
    fix: latencyMs >= 45 ? 'Close heavy tabs or use wired headphones to reduce latency.' : undefined,
  });

  checks.push({
    id: 'midi',
    label: 'Web MIDI',
    status: context.midiSupported ? 'ok' : 'info',
    detail: context.midiSupported
      ? `${context.midiDevices ?? 0} input${(context.midiDevices ?? 0) === 1 ? '' : 's'} detected.`
      : 'Web MIDI is not available in this browser - on-screen instruments still work.',
  });

  checks.push({
    id: 'network',
    label: 'Network',
    status: context.online ? 'ok' : 'warn',
    detail: context.online ? 'Online.' : 'Offline - local engines still work.',
  });

  const storage = storageHealth(context.storage);
  checks.push({
    id: 'storage',
    label: 'localStorage health',
    status: storage.status,
    detail: storage.detail,
    fix: storage.status === 'fail' ? 'Clear old SonaWave keys or leave private mode.' : undefined,
  });

  checks.push({
    id: 'transport',
    label: 'Lookahead transport',
    status: context.playing ? 'ok' : 'info',
    detail: context.playing ? 'Scheduler running against the audio clock.' : 'Transport idle.',
  });

  checks.push({
    id: 'api',
    label: 'Open-source APIs',
    status:
      context.apiReachable === true ? 'ok' : context.apiReachable === false ? 'warn' : 'info',
    detail:
      context.apiReachable === true
        ? 'MusicBrainz reachable.'
        : context.apiReachable === false
          ? 'MusicBrainz unreachable - local theory and DSP fallbacks are active.'
          : 'Not checked yet.',
    fix: context.apiReachable === false ? 'Retry when online, or keep using the local engines.' : undefined,
  });

  if (context.paletteCount !== undefined) {
    checks.push({
      id: 'palettes',
      label: 'Palette engine',
      status: context.paletteCount > 0 ? 'ok' : 'warn',
      detail: `${context.paletteCount} palette${context.paletteCount === 1 ? '' : 's'} available.`,
    });
  }

  return checks;
}
