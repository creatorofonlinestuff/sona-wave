import { describe, expect, it } from 'vitest';
import {
  AudioChunkStore,
  ChunkedAudioCache,
  downloadAudioChunks,
  fetchRange,
} from '../lib/sync/audioChunkStore';

function fakeSource(length: number): Uint8Array {
  const data = new Uint8Array(length);
  for (let i = 0; i < length; i++) data[i] = (i * 31 + 7) & 0xff;
  return data;
}

function makeFetch(source: Uint8Array, options: { ignoreRange?: boolean; etag?: string } = {}): typeof fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const rawHeaders = init?.headers as Record<string, string> | undefined;
    const range = rawHeaders?.Range ?? rawHeaders?.range ?? null;
    const etag = options.etag ?? '"v1"';
    if (options.ignoreRange) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ etag }),
        arrayBuffer: async () => source.buffer.slice(0),
      } as Response;
    }
    const match = range ? /bytes=(\d+)-(\d+)/.exec(range) : null;
    if (!match) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ etag }),
        arrayBuffer: async () => source.buffer.slice(0),
      } as Response;
    }
    const start = Number(match[1]);
    const end = Math.min(Number(match[2]), source.length - 1);
    if (start >= source.length) {
      return {
        ok: false,
        status: 416,
        headers: new Headers({ 'content-range': `bytes */${source.length}` }),
        arrayBuffer: async () => new ArrayBuffer(0),
      } as Response;
    }
    const body = source.slice(start, end + 1);
    return {
      ok: true,
      status: 206,
      headers: new Headers({
        'content-range': `bytes ${start}-${end}/${source.length}`,
        etag,
      }),
      arrayBuffer: async () => body.buffer.slice(0),
    } as Response;
  }) as typeof fetch;
}

describe('AudioChunkStore', () => {
  it('works through the memory fallback with the async API', async () => {
    const store = await AudioChunkStore.open({ memoryOnly: true });
    expect(store.kind).toBe('memory');
    await store.putChunk({
      key: 'k1',
      url: 'u',
      etag: 'e',
      start: 0,
      end: 3,
      total: 4,
      data: Uint8Array.from([1, 2, 3, 4]),
      savedAt: 1,
    });
    expect(await store.hasChunk('k1')).toBe(true);
    expect((await store.getChunk('k1'))?.data.length).toBe(4);
    await store.putWaveform({
      key: 'w1',
      bytes: Uint8Array.from([9, 9]),
      buckets: 4,
      blockSize: 8,
      quantBits: 5,
      originalSamples: 64,
      savedAt: 1,
    });
    expect((await store.getWaveform('w1'))?.buckets).toBe(4);
    expect((await store.stats()).chunks).toBe(1);
    await store.deleteChunk('k1');
    expect(await store.hasChunk('k1')).toBe(false);
    await store.clear();
    expect((await store.stats()).waveforms).toBe(0);
    store.close();
  });
});

describe('HTTP Range fetching', () => {
  const source = fakeSource(10000);

  it('parses 206 Content-Range responses', async () => {
    const response = await fetchRange('demo://audio', 100, 199, { fetchImpl: makeFetch(source) });
    expect(response.acceptRanges).toBe(true);
    expect(response.total).toBe(10000);
    expect(response.rangeStart).toBe(100);
    expect(response.rangeEnd).toBe(199);
    expect(Array.from(response.data)).toEqual(Array.from(source.slice(100, 200)));
  });

  it('returns the full body when the origin ignores Range', async () => {
    const response = await fetchRange('demo://audio', 10, 19, {
      fetchImpl: makeFetch(source, { ignoreRange: true }),
    });
    expect(response.acceptRanges).toBe(false);
    expect(response.total).toBe(10000);
    expect(Array.from(response.data)).toEqual(Array.from(source));
  });

  it('handles 416 and non-ok responses', async () => {
    const ranged = await fetchRange('demo://audio', 20000, 20100, { fetchImpl: makeFetch(source) });
    expect(ranged.data.length).toBe(0);
    const failing = (async () => ({ ok: false, status: 500, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) })) as unknown as typeof fetch;
    await expect(fetchRange('demo://audio', 0, 10, { fetchImpl: failing })).rejects.toThrow('Range request failed');
  });
});

describe('chunked download cache', () => {
  it('downloads in ranges, assembles the file and reuses cached chunks', async () => {
    const source = fakeSource(10000);
    const store = await AudioChunkStore.open({ memoryOnly: true });
    const progress: number[] = [];
    const first = await downloadAudioChunks('demo://audio', store, {
      chunkSize: 4096,
      fetchImpl: makeFetch(source),
      onProgress: (value) => progress.push(value.loaded),
    });
    expect(Array.from(first.data)).toEqual(Array.from(source));
    expect(first.chunks).toBe(3);
    expect(first.fetchedChunks).toBe(3);
    expect(first.cachedChunks).toBe(0);
    expect(progress[progress.length - 1]).toBe(10000);

    const second = await downloadAudioChunks('demo://audio', store, {
      chunkSize: 4096,
      fetchImpl: makeFetch(source),
    });
    expect(second.fetchedChunks).toBe(0);
    expect(second.cachedChunks).toBe(3);
    expect(Array.from(second.data)).toEqual(Array.from(source));
  });

  it('stores a single chunk when the server ignores Range', async () => {
    const source = fakeSource(6000);
    const store = await AudioChunkStore.open({ memoryOnly: true });
    const result = await downloadAudioChunks('demo://audio', store, {
      chunkSize: 2048,
      fetchImpl: makeFetch(source, { ignoreRange: true }),
    });
    expect(result.acceptRanges).toBe(false);
    expect(result.chunks).toBe(1);
    expect(Array.from(result.data)).toEqual(Array.from(source));
  });

  it('caches compressed waveforms and records telemetry', async () => {
    const store = await AudioChunkStore.open({ memoryOnly: true });
    const cache = new ChunkedAudioCache(store);
    const samples = new Float32Array(2048);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((i / samples.length) * Math.PI * 8) * 0.6;
    const packed = await cache.saveWaveformFromSamples('track-1', samples, 128);
    const restored = await cache.loadWaveform('track-1');
    expect(packed.buckets).toBe(128);
    expect(restored).not.toBeNull();
    expect(restored!.length).toBe(256);
    expect(await cache.loadWaveform('missing')).toBeNull();
    const audio = await cache.load('demo://audio', {
      chunkSize: 2048,
      fetchImpl: makeFetch(fakeSource(5000)),
    });
    expect(audio.total).toBe(5000);
    expect(cache.telemetry.snapshot().uniqueListeners).toBeGreaterThan(0);
  });
});
