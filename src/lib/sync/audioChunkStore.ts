/**
 * IndexedDB-backed audio/waveform chunk cache with HTTP Range download,
 * multi-tab-safe chunk keys, and streaming telemetry sketches.
 *
 * The IndexedDB path is feature-detected: in jsdom (or private modes where the
 * database is unavailable) the store transparently falls back to an in-memory
 * map with the same async API, so callers never branch on the runtime.
 */

import { PackedWaveform, compressWaveform, decompressEnvelope } from '../dsp/eliasWaveform';
import { StreamTelemetry } from './sketches';

export interface ChunkRecord {
  key: string;
  url: string;
  etag: string;
  start: number;
  end: number;
  total: number;
  data: Uint8Array;
  savedAt: number;
}

export interface WaveformRecord {
  key: string;
  bytes: Uint8Array;
  buckets: number;
  blockSize: number;
  quantBits: number;
  originalSamples: number;
  savedAt: number;
}

export interface AudioChunkStoreOptions {
  dbName?: string;
  /** Force the memory backend (tests, private browsing). */
  memoryOnly?: boolean;
}

type Backend = 'indexeddb' | 'memory';

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export class AudioChunkStore {
  private readonly chunks = new Map<string, ChunkRecord>();
  private readonly waveforms = new Map<string, WaveformRecord>();
  private db: IDBDatabase | null = null;
  private backend: Backend = 'memory';

  private constructor(db: IDBDatabase | null) {
    this.db = db;
    this.backend = db ? 'indexeddb' : 'memory';
  }

  static async open(options: AudioChunkStoreOptions = {}): Promise<AudioChunkStore> {
    const dbName = options.dbName ?? 'sonawave-audio-cache';
    if (options.memoryOnly || typeof indexedDB === 'undefined') return new AudioChunkStore(null);
    try {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks', { keyPath: 'key' });
        if (!db.objectStoreNames.contains('waveforms')) db.createObjectStore('waveforms', { keyPath: 'key' });
      };
      const db = await requestToPromise(request);
      return new AudioChunkStore(db);
    } catch {
      return new AudioChunkStore(null);
    }
  }

  get kind(): Backend {
    return this.backend;
  }

  async putChunk(record: ChunkRecord): Promise<void> {
    if (!this.db) {
      this.chunks.set(record.key, record);
      return;
    }
    const transaction = this.db.transaction('chunks', 'readwrite');
    transaction.objectStore('chunks').put(record);
    await transactionDone(transaction);
  }

  async getChunk(key: string): Promise<ChunkRecord | undefined> {
    if (!this.db) return this.chunks.get(key);
    const transaction = this.db.transaction('chunks', 'readonly');
    const record = await requestToPromise<ChunkRecord | undefined>(
      transaction.objectStore('chunks').get(key),
    );
    return record;
  }

  async hasChunk(key: string): Promise<boolean> {
    return (await this.getChunk(key)) !== undefined;
  }

  async deleteChunk(key: string): Promise<void> {
    if (!this.db) {
      this.chunks.delete(key);
      return;
    }
    const transaction = this.db.transaction('chunks', 'readwrite');
    transaction.objectStore('chunks').delete(key);
    await transactionDone(transaction);
  }

  async putWaveform(record: WaveformRecord): Promise<void> {
    if (!this.db) {
      this.waveforms.set(record.key, record);
      return;
    }
    const transaction = this.db.transaction('waveforms', 'readwrite');
    transaction.objectStore('waveforms').put(record);
    await transactionDone(transaction);
  }

  async getWaveform(key: string): Promise<WaveformRecord | undefined> {
    if (!this.db) return this.waveforms.get(key);
    const transaction = this.db.transaction('waveforms', 'readonly');
    return requestToPromise<WaveformRecord | undefined>(transaction.objectStore('waveforms').get(key));
  }

  async stats(): Promise<{ backend: Backend; chunks: number; waveforms: number; bytes: number }> {
    if (!this.db) {
      let bytes = 0;
      for (const record of this.chunks.values()) bytes += record.data.length;
      for (const record of this.waveforms.values()) bytes += record.bytes.length;
      return { backend: this.backend, chunks: this.chunks.size, waveforms: this.waveforms.size, bytes };
    }
    const transaction = this.db.transaction(['chunks', 'waveforms'], 'readonly');
    const chunkCount = await requestToPromise<number>(transaction.objectStore('chunks').count());
    const waveformCount = await requestToPromise<number>(transaction.objectStore('waveforms').count());
    return { backend: this.backend, chunks: chunkCount, waveforms: waveformCount, bytes: 0 };
  }

  async clear(): Promise<void> {
    if (!this.db) {
      this.chunks.clear();
      this.waveforms.clear();
      return;
    }
    const transaction = this.db.transaction(['chunks', 'waveforms'], 'readwrite');
    transaction.objectStore('chunks').clear();
    transaction.objectStore('waveforms').clear();
    await transactionDone(transaction);
  }

  close(): void {
    this.db?.close();
    this.db = null;
    this.backend = 'memory';
  }
}

export interface RangeResponse {
  data: Uint8Array;
  total: number;
  rangeStart: number;
  rangeEnd: number;
  acceptRanges: boolean;
  etag: string;
}

function parseContentRange(header: string | null): { start: number; end: number; total: number } | null {
  if (!header) return null;
  const match = /bytes\s+(\d+)-(\d+)\/(\d+|\*)/i.exec(header);
  if (!match) return null;
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: match[3] === '*' ? Number(match[2]) + 1 : Number(match[3]),
  };
}

/** HTTP Range GET with graceful handling of servers that ignore Range. */
export async function fetchRange(
  url: string,
  start: number,
  end: number,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; etag?: string } = {},
): Promise<RangeResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    headers: { Range: `bytes=${start}-${end}` },
    signal: options.signal,
  });
  if (response.status === 416) {
    return {
      data: new Uint8Array(0),
      total: start,
      rangeStart: start,
      rangeEnd: start,
      acceptRanges: true,
      etag: options.etag ?? '',
    };
  }
  if (!response.ok) throw new Error(`Range request failed: ${response.status}`);
  const body = new Uint8Array(await response.arrayBuffer());
  const etag = response.headers.get('etag') ?? options.etag ?? '';
  if (response.status === 206) {
    const range = parseContentRange(response.headers.get('content-range'));
    const rangeStart = range?.start ?? start;
    const rangeEnd = range?.end ?? start + body.length - 1;
    return {
      data: body,
      total: range?.total ?? rangeEnd + 1,
      rangeStart,
      rangeEnd,
      acceptRanges: true,
      etag,
    };
  }
  // Server ignored Range: return the full representation and flag it, so the
  // chunk downloader can store the whole file instead of a truncated slice.
  const total = body.length;
  return { data: body, total, rangeStart: 0, rangeEnd: total - 1, acceptRanges: false, etag };
}

export interface DownloadOptions {
  chunkSize?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onProgress?: (progress: { loaded: number; total: number; fromCache: boolean }) => void;
}

export interface DownloadResult {
  data: Uint8Array;
  total: number;
  chunks: number;
  cachedChunks: number;
  fetchedChunks: number;
  acceptRanges: boolean;
  etag: string;
}

function concatChunks(records: ChunkRecord[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  for (const record of records) {
    out.set(record.data.subarray(0, Math.min(record.data.length, total - record.start)), record.start);
  }
  return out;
}

/**
 * Download a URL as Range chunks into the store, reusing cached chunks. If the
 * origin ignores Range the full body is stored as a single chunk.
 */
export async function downloadAudioChunks(
  url: string,
  store: AudioChunkStore,
  options: DownloadOptions = {},
): Promise<DownloadResult> {
  const chunkSize = Math.max(1024, options.chunkSize ?? 256 * 1024);
  const first = await fetchRange(url, 0, chunkSize - 1, {
    fetchImpl: options.fetchImpl,
    signal: options.signal,
  });
  const total = first.total;
  const etag = first.etag;
  const prefix = `${url}#${etag || total}`;
  const records: ChunkRecord[] = [];
  let cachedChunks = 0;
  let fetchedChunks = 0;

  const storeChunk = async (start: number, end: number, data: Uint8Array): Promise<ChunkRecord> => {
    const record: ChunkRecord = {
      key: `${prefix}#${start}`,
      url,
      etag,
      start,
      end,
      total,
      data,
      savedAt: Date.now(),
    };
    await store.putChunk(record);
    return record;
  };

  if (!first.acceptRanges) {
    await storeChunk(0, total - 1, first.data);
    options.onProgress?.({ loaded: total, total, fromCache: false });
    return {
      data: first.data,
      total,
      chunks: 1,
      cachedChunks: 0,
      fetchedChunks: 1,
      acceptRanges: false,
      etag,
    };
  }

  for (let start = 0; start < total; start += chunkSize) {
    const end = Math.min(total - 1, start + chunkSize - 1);
    const key = `${prefix}#${start}`;
    let record = await store.getChunk(key);
    if (record && record.end === end && record.data.length === end - start + 1) {
      cachedChunks += 1;
    } else {
      const response = await fetchRange(url, start, end, {
        fetchImpl: options.fetchImpl,
        signal: options.signal,
        etag,
      });
      record = await storeChunk(start, end, response.data);
      fetchedChunks += 1;
    }
    records.push(record);
    const loaded = Math.min(total, end + 1);
    options.onProgress?.({ loaded, total, fromCache: cachedChunks > fetchedChunks });
    if (record.data.length === 0) break;
  }

  records.sort((a, b) => a.start - b.start);
  return {
    data: concatChunks(records, total),
    total,
    chunks: records.length,
    cachedChunks,
    fetchedChunks,
    acceptRanges: true,
    etag,
  };
}

export interface CachedAudio {
  data: Uint8Array;
  total: number;
  cachedChunks: number;
  fetchedChunks: number;
  etag: string;
}

/** High-level facade: chunked audio + compressed waveform cache + telemetry. */
export class ChunkedAudioCache {
  readonly telemetry = new StreamTelemetry();

  constructor(readonly store: AudioChunkStore) {}

  async load(url: string, options: DownloadOptions = {}): Promise<CachedAudio> {
    const result = await downloadAudioChunks(url, this.store, options);
    this.telemetry.record(url, 128, result.total);
    return {
      data: result.data,
      total: result.total,
      cachedChunks: result.cachedChunks,
      fetchedChunks: result.fetchedChunks,
      etag: result.etag,
    };
  }

  async saveWaveform(key: string, packed: PackedWaveform): Promise<void> {
    await this.store.putWaveform({
      key,
      bytes: packed.bytes,
      buckets: packed.buckets,
      blockSize: packed.blockSize,
      quantBits: packed.quantBits,
      originalSamples: packed.originalSamples,
      savedAt: Date.now(),
    });
  }

  async saveWaveformFromSamples(key: string, samples: Float32Array, buckets = 256): Promise<PackedWaveform> {
    const packed = compressWaveform(samples, { buckets });
    await this.saveWaveform(key, packed);
    return packed;
  }

  async loadWaveform(key: string): Promise<Float32Array | null> {
    const record = await this.store.getWaveform(key);
    if (!record) return null;
    const packed: PackedWaveform = {
      bytes: record.bytes,
      buckets: record.buckets,
      blockSize: record.blockSize,
      quantBits: record.quantBits,
      markers: [],
      originalSamples: record.originalSamples,
    };
    return decompressEnvelope(packed).envelope;
  }
}
