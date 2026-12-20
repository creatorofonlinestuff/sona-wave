import { describe, expect, it } from 'vitest';
import { runStudioChecks, storageHealth } from '../lib/itCheck';

describe('Studio IT check', () => {
  it('reports a healthy running studio', () => {
    const checks = runStudioChecks({
      audioState: 'running',
      sampleRate: 48000,
      baseLatency: 0.005,
      midiSupported: true,
      midiDevices: 1,
      online: true,
      storage: window.localStorage,
      playing: true,
      apiReachable: true,
      paletteCount: 5,
    });
    expect(checks.find((check) => check.id === 'audio-state')?.status).toBe('ok');
    expect(checks.find((check) => check.id === 'latency')?.status).toBe('ok');
    expect(checks.find((check) => check.id === 'storage')?.status).toBe('ok');
    expect(checks.find((check) => check.id === 'transport')?.status).toBe('ok');
  });

  it('warns on suspended audio, offline network and unreachable APIs', () => {
    const checks = runStudioChecks({
      audioState: 'suspended',
      sampleRate: 44100,
      baseLatency: 0.06,
      midiSupported: false,
      online: false,
      storage: window.localStorage,
      playing: false,
      apiReachable: false,
    });
    const suspended = checks.find((check) => check.id === 'audio-state');
    expect(suspended?.status).toBe('warn');
    expect(suspended?.fix).toMatch(/resume/i);
    expect(checks.find((check) => check.id === 'network')?.status).toBe('warn');
    expect(checks.find((check) => check.id === 'api')?.status).toBe('warn');
    expect(checks.find((check) => check.id === 'latency')?.status).toBe('warn');
  });

  it('detects blocked storage', () => {
    const broken = {
      length: 0,
      clear: () => undefined,
      getItem: () => null,
      key: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error('quota');
      },
    } as unknown as Storage;
    expect(storageHealth(broken).status).toBe('fail');
    expect(storageHealth(null).status).toBe('warn');
  });
});
