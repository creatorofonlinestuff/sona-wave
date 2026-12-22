import { describe, expect, it } from 'vitest';
import {
  BYOK_STORAGE_KEY,
  maskKey,
  parseByokCredential,
  readByok,
  writeByok,
} from '../lib/byok';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  get size(): number {
    return this.store.size;
  }
}

describe('session-only BYOK credentials', () => {
  it('accepts only supported providers and sane key lengths', () => {
    expect(parseByokCredential({ provider: 'gemini', key: 'abcdefgh' })).toEqual({
      provider: 'gemini',
      key: 'abcdefgh',
    });
    expect(parseByokCredential({ provider: 'openrouter', key: '  key-with-space  ' })).toEqual({
      provider: 'openrouter',
      key: 'key-with-space',
    });
    expect(parseByokCredential({ provider: 'local', key: 'abcdefgh' })).toBeNull();
    expect(parseByokCredential({ provider: 'gemini', key: 'short' })).toBeNull();
    expect(parseByokCredential({ provider: 'gemini', key: 'x'.repeat(257) })).toBeNull();
    expect(parseByokCredential(null)).toBeNull();
    expect(parseByokCredential('gemini')).toBeNull();
  });

  it('round-trips through the provided storage only', () => {
    const session = new MemoryStorage();
    const local = new MemoryStorage();
    expect(readByok(session)).toBeNull();
    writeByok(session, { provider: 'openai', key: 'test-key-123456' });
    expect(session.size).toBe(1);
    expect(local.size).toBe(0);
    expect(readByok(session)).toEqual({ provider: 'openai', key: 'test-key-123456' });
    writeByok(session, null);
    expect(session.size).toBe(0);
    expect(readByok(session)).toBeNull();
  });

  it('fails closed on malformed storage and disabled storage', () => {
    const storage = new MemoryStorage();
    storage.setItem(BYOK_STORAGE_KEY, '{not json');
    expect(readByok(storage)).toBeNull();
    storage.setItem(BYOK_STORAGE_KEY, JSON.stringify({ provider: 'nope', key: 'abcdefgh' }));
    expect(readByok(storage)).toBeNull();
    expect(readByok(null)).toBeNull();
    expect(() => writeByok(null, { provider: 'gemini', key: 'abcdefgh' })).not.toThrow();
  });

  it('masks keys for display without revealing the secret', () => {
    expect(maskKey('AIzaSy-very-secret-value')).toBe('AIza…alue');
    expect(maskKey('short')).toBe('••••');
    expect(maskKey('exactly8')).toBe('••••');
    expect(maskKey('AIzaSy-very-secret-value')).not.toContain('very-secret');
  });
});
