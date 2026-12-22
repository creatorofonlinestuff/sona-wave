/**
 * Session-only BYOK (bring your own key) storage.
 *
 * The caller passes `window.sessionStorage`; nothing here touches
 * localStorage, disk or logs. Keys are validated, kept for the tab lifetime
 * and cleared when the user removes them or the session ends.
 */

import type { CoPilotRemoteProvider } from './aiCoPilot';

export const BYOK_STORAGE_KEY = 'sonawave.byok.v1';
export const BYOK_PROVIDERS: CoPilotRemoteProvider[] = [
  'gemini',
  'openrouter',
  'openai',
  'mistral',
];

export interface ByokCredential {
  provider: CoPilotRemoteProvider;
  key: string;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function parseByokCredential(raw: unknown): ByokCredential | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const provider =
    typeof record.provider === 'string'
      ? BYOK_PROVIDERS.find((candidate) => candidate === record.provider)
      : undefined;
  const key = typeof record.key === 'string' ? record.key.trim() : '';
  if (!provider || key.length < 8 || key.length > 256) return null;
  return { provider, key };
}

export function readByok(storage: Pick<Storage, 'getItem'> | null | undefined): ByokCredential | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(BYOK_STORAGE_KEY);
    return raw ? parseByokCredential(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeByok(
  storage: StorageLike | null | undefined,
  credential: ByokCredential | null,
): void {
  if (!storage) return;
  try {
    if (credential) storage.setItem(BYOK_STORAGE_KEY, JSON.stringify(credential));
    else storage.removeItem(BYOK_STORAGE_KEY);
  } catch {
    /* storage can be disabled by the browser */
  }
}

/** Display form that never reveals the whole secret. */
export function maskKey(key: string): string {
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}
