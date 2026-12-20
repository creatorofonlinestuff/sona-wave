export interface StoredEnvelope<T> {
  schemaVersion: number;
  savedAt: string;
  data: T;
}

export interface SafeStore<T> {
  read: () => T;
  write: (value: T) => void;
  clear: () => void;
  key: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function createSafeStore<T>(key: string, fallback: T, schemaVersion = 1): SafeStore<T> {
  const read = (): T => {
    const storage = getStorage();
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<StoredEnvelope<T>> | null;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.schemaVersion !== 'number') {
        storage.removeItem(key);
        return fallback;
      }
      if (parsed.schemaVersion !== schemaVersion) {
        storage.setItem(`${key}.backup.v${parsed.schemaVersion}`, raw);
        storage.removeItem(key);
        return fallback;
      }
      if (isPlainObject(fallback) && isPlainObject(parsed.data)) {
        return { ...fallback, ...parsed.data } as T;
      }
      return (parsed.data as T) ?? fallback;
    } catch {
      try {
        storage.removeItem(key);
      } catch {
        /* ignore */
      }
      return fallback;
    }
  };

  const write = (value: T): void => {
    const storage = getStorage();
    if (!storage) return;
    try {
      const envelope: StoredEnvelope<T> = {
        schemaVersion,
        savedAt: new Date().toISOString(),
        data: value,
      };
      storage.setItem(key, JSON.stringify(envelope));
    } catch {
      /* quota or private mode - stay silent */
    }
  };

  const clear = (): void => {
    const storage = getStorage();
    try {
      storage?.removeItem(key);
    } catch {
      /* ignore */
    }
  };

  return { read, write, clear, key };
}

export type Migration = (data: unknown) => unknown;

export function createMigratingStore<T>(
  key: string,
  fallback: T,
  currentVersion: number,
  migrations: Record<number, Migration>,
): SafeStore<T> {
  const base = createSafeStore<T>(key, fallback, currentVersion);

  const read = (): T => {
    const storage = getStorage();
    if (!storage) return fallback;
    try {
      const raw = storage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as { schemaVersion?: unknown; data?: unknown } | null;
      if (!parsed || typeof parsed !== 'object' || typeof parsed.schemaVersion !== 'number') {
        storage.removeItem(key);
        return fallback;
      }

      let version = parsed.schemaVersion;
      let data = parsed.data;

      if (version > currentVersion) {
        storage.setItem(`${key}.backup.v${version}`, raw);
        storage.removeItem(key);
        return fallback;
      }

      while (version < currentVersion) {
        const migrate = migrations[version];
        if (!migrate) {
          storage.setItem(`${key}.backup.v${version}`, raw);
          storage.removeItem(key);
          return fallback;
        }
        data = migrate(data);
        version += 1;
      }

      if (isPlainObject(fallback) && isPlainObject(data)) {
        return { ...fallback, ...data } as T;
      }
      return (data as T) ?? fallback;
    } catch {
      try {
        storage.removeItem(key);
      } catch {
        /* ignore */
      }
      return fallback;
    }
  };

  return { ...base, read };
}
