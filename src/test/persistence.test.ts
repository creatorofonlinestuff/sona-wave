import { describe, expect, it } from 'vitest';
import { createMigratingStore, createSafeStore } from '../lib/persistence';

describe('self-healing safe store', () => {
  it('round-trips versioned data', () => {
    const store = createSafeStore<{ a: number; b: string }>('test.roundtrip', { a: 1, b: 'x' });
    store.write({ a: 42, b: 'y' });
    expect(store.read()).toEqual({ a: 42, b: 'y' });
  });

  it('recovers from corrupt JSON and removes the bad payload', () => {
    window.localStorage.setItem('test.corrupt', '{not json');
    const store = createSafeStore('test.corrupt', { ok: true });
    expect(store.read()).toEqual({ ok: true });
    expect(window.localStorage.getItem('test.corrupt')).toBeNull();
  });

  it('archives an old schema version and returns the fallback', () => {
    window.localStorage.setItem(
      'test.versioned',
      JSON.stringify({ schemaVersion: 0, savedAt: 'x', data: { theme: 'neon' } }),
    );
    const store = createSafeStore('test.versioned', { theme: 'light' }, 1);
    expect(store.read()).toEqual({ theme: 'light' });
    expect(window.localStorage.getItem('test.versioned')).toBeNull();
    expect(window.localStorage.getItem('test.versioned.backup.v0')).toContain('neon');
  });

  it('merges new fallback keys into payloads at the current version', () => {
    window.localStorage.setItem(
      'test.merge',
      JSON.stringify({ schemaVersion: 1, savedAt: 'x', data: { a: 2 } }),
    );
    const store = createSafeStore('test.merge', { a: 1, b: 'new' }, 1);
    expect(store.read()).toEqual({ a: 2, b: 'new' });
  });

  it('clears cleanly', () => {
    const store = createSafeStore('test.clear', 'fallback');
    store.write('value');
    store.clear();
    expect(store.read()).toBe('fallback');
  });

  it('runs a deterministic v1 → v2 → v3 migration chain', () => {
    window.localStorage.setItem(
      'test.migrate',
      JSON.stringify({ schemaVersion: 1, savedAt: 'x', data: { tuningMode: 'just', volume: 5 } }),
    );
    const store = createMigratingStore(
      'test.migrate',
      { tuning: '12-TET', saHz: 261.63, volume: 100 },
      3,
      {
        1: (data) => {
          const value = data as { tuningMode?: string; volume?: number };
          return { tuning: value.tuningMode, volume: (value.volume ?? 0) * 20 };
        },
        2: (data) => ({ ...(data as object), saHz: 261.63 }),
      },
    );
    expect(store.read()).toMatchObject({ tuning: 'just', volume: 100, saHz: 261.63 });
  });

  it('backs up data and falls back when a migration is missing', () => {
    window.localStorage.setItem(
      'test.migrate-missing',
      JSON.stringify({ schemaVersion: 1, savedAt: 'x', data: { a: 1 } }),
    );
    const store = createMigratingStore('test.migrate-missing', { a: 0, b: 2 }, 3, {});
    expect(store.read()).toEqual({ a: 0, b: 2 });
    expect(window.localStorage.getItem('test.migrate-missing.backup.v1')).toContain('"a":1');
  });
});
