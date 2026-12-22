/**
 * Typed adapters for open music APIs (MusicBrainz, TheAudioDB, Freesound).
 *
 * Every call is optional and guarded: when the network, CORS or an API key is
 * missing, the adapter returns the deterministic local catalog instead of
 * throwing. The UI therefore never issues a broken request, and offline
 * playback can always fall back to locally synthesized buffers.
 */

import { hashString } from './random';
import { fmVoice, karplusStrongWaveguide, tanpuraDrone } from './musicMath/proceduralSynth';

export interface MusicArtist {
  id: string;
  name: string;
  country?: string;
  disambiguation?: string;
  tags?: Array<{ name: string }>;
  source?: 'musicbrainz' | 'theaudiodb' | 'local';
  url?: string;
}

export type SampleKind = 'tanpura' | 'pluck' | 'chime';

export interface MusicSample {
  id: string;
  name: string;
  kind: SampleKind;
  source: 'freesound' | 'local';
  url?: string;
  license?: string;
}

export interface MusicSearchResult {
  query: string;
  source: 'remote' | 'fallback';
  artists: MusicArtist[];
  samples: MusicSample[];
  error?: string;
}

export interface FetchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const LOCAL_ARTISTS: MusicArtist[] = [
  {
    id: 'local-yaman',
    name: 'Yaman · evening raga',
    country: 'IN',
    disambiguation: 'Local theory library',
    tags: [{ name: 'raga' }, { name: 'hindustani' }],
    source: 'local',
  },
  {
    id: 'local-melakarta-65',
    name: 'Kalyani · Melakarta 65',
    country: 'IN',
    disambiguation: 'Local theory library',
    tags: [{ name: 'carnatic' }, { name: 'melakarta' }],
    source: 'local',
  },
  {
    id: 'local-bhairav',
    name: 'Bhairav · dawn raga',
    country: 'IN',
    disambiguation: 'Local theory library',
    tags: [{ name: 'raga' }, { name: 'bhairav' }],
    source: 'local',
  },
  {
    id: 'local-teental',
    name: 'Teental · 16-matras cycle',
    country: 'IN',
    disambiguation: 'Local rhythm library',
    tags: [{ name: 'tala' }, { name: 'tabla' }],
    source: 'local',
  },
];

const LOCAL_SAMPLES: MusicSample[] = [
  { id: 'local-tanpura-sa-pa', name: 'Tanpura Sa–Pa bed', kind: 'tanpura', source: 'local' },
  { id: 'local-tanpura-sa-ma', name: 'Tanpura Sa–Ma bed', kind: 'tanpura', source: 'local' },
  { id: 'local-pluck-karplus', name: 'Karplus-Strong pluck', kind: 'pluck', source: 'local' },
  { id: 'local-chime-fm', name: 'FM bell chime', kind: 'chime', source: 'local' },
];

/** Deterministic local selection so the offline fallback varies with the query. */
export function localIndexFor(query: string, length: number): number {
  if (length <= 0) return 0;
  return hashString(query.trim().toLowerCase() || 'sonawave') % length;
}

export function localArtists(query: string): MusicArtist[] {
  const offset = localIndexFor(query, LOCAL_ARTISTS.length);
  return [...LOCAL_ARTISTS.slice(offset), ...LOCAL_ARTISTS.slice(0, offset)];
}

export function localSamples(query: string): MusicSample[] {
  const offset = localIndexFor(query, LOCAL_SAMPLES.length);
  return [...LOCAL_SAMPLES.slice(offset), ...LOCAL_SAMPLES.slice(0, offset)];
}

function resolveFetch(options: FetchOptions): typeof fetch | null {
  if (options.fetchImpl) return options.fetchImpl;
  return typeof fetch === 'function' ? fetch : null;
}

function offline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function withTimeout<T>(
  task: (signal: AbortSignal | undefined) => Promise<T>,
  options: FetchOptions,
): Promise<T> {
  const controller = !options.signal && typeof AbortController !== 'undefined'
    ? new AbortController()
    : null;
  const signal = options.signal ?? controller?.signal;
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (controller) {
    timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 3500);
  }
  try {
    return await task(signal);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function searchMusicBrainzArtists(
  query: string,
  options: FetchOptions = {},
): Promise<{ artists: MusicArtist[]; source: 'remote' | 'fallback'; error?: string }> {
  const fetchImpl = resolveFetch(options);
  if (!fetchImpl || offline()) {
    return { artists: localArtists(query), source: 'fallback', error: 'offline' };
  }
  try {
    const url = `https://musicbrainz.org/ws/2/artist?query=${encodeURIComponent(query)}&fmt=json&limit=5`;
    const response = await withTimeout(
      (signal) => fetchImpl(url, { signal, headers: { Accept: 'application/json' } }),
      options,
    );
    if (!response.ok) throw new Error(`MusicBrainz responded ${response.status}`);
    const data = (await response.json()) as {
      artists?: Array<Omit<MusicArtist, 'source'>>;
    };
    const artists = (data.artists ?? []).map((artist) => ({
      ...artist,
      source: 'musicbrainz' as const,
    }));
    if (artists.length === 0) return { artists: localArtists(query), source: 'fallback' };
    return { artists, source: 'remote' };
  } catch (error) {
    return {
      artists: localArtists(query),
      source: 'fallback',
      error: error instanceof Error ? error.message : 'network error',
    };
  }
}

export async function searchTheAudioDbArtists(
  query: string,
  options: FetchOptions = {},
): Promise<{ artists: MusicArtist[]; source: 'remote' | 'fallback'; error?: string }> {
  const fetchImpl = resolveFetch(options);
  if (!fetchImpl || offline()) {
    return { artists: localArtists(query), source: 'fallback', error: 'offline' };
  }
  try {
    // "2" is TheAudioDB's public documentation key.
    const url = `https://www.theaudiodb.com/api/v1/json/2/search.php?s=${encodeURIComponent(query)}`;
    const response = await withTimeout((signal) => fetchImpl(url, { signal }), options);
    if (!response.ok) throw new Error(`TheAudioDB responded ${response.status}`);
    const data = (await response.json()) as {
      artists?: Array<{
        idArtist?: string;
        strArtist?: string;
        strCountry?: string;
        strGenre?: string;
        strStyle?: string;
      }> | null;
    };
    const artists = (data.artists ?? []).map((artist) => ({
      id: `audiodb-${artist.idArtist ?? artist.strArtist ?? 'unknown'}`,
      name: artist.strArtist ?? 'Unknown artist',
      country: artist.strCountry,
      disambiguation: [artist.strGenre, artist.strStyle].filter(Boolean).join(' · ') || undefined,
      tags: artist.strGenre ? [{ name: artist.strGenre }] : undefined,
      source: 'theaudiodb' as const,
    }));
    if (artists.length === 0) return { artists: localArtists(query), source: 'fallback' };
    return { artists, source: 'remote' };
  } catch (error) {
    return {
      artists: localArtists(query),
      source: 'fallback',
      error: error instanceof Error ? error.message : 'network error',
    };
  }
}

export async function searchFreesoundSamples(
  query: string,
  options: FetchOptions & { token?: string } = {},
): Promise<{ samples: MusicSample[]; source: 'remote' | 'fallback'; error?: string }> {
  const fetchImpl = resolveFetch(options);
  if (!fetchImpl || offline() || !options.token) {
    return { samples: localSamples(query), source: 'fallback', error: 'no Freesound token' };
  }
  try {
    const url = `https://freesound.org/apiv2/search/text/?query=${encodeURIComponent(
      query,
    )}&fields=id,name,previews,license&token=${encodeURIComponent(options.token)}`;
    const response = await withTimeout((signal) => fetchImpl(url, { signal }), options);
    if (!response.ok) throw new Error(`Freesound responded ${response.status}`);
    const data = (await response.json()) as {
      results?: Array<{
        id: number;
        name: string;
        license?: string;
        previews?: Record<string, string>;
      }>;
    };
    const samples: MusicSample[] = (data.results ?? []).slice(0, 6).map((sample) => ({
      id: `freesound-${sample.id}`,
      name: sample.name,
      kind: 'pluck',
      source: 'freesound',
      url: sample.previews?.['preview-hq-mp3'],
      license: sample.license,
    }));
    if (samples.length === 0) return { samples: localSamples(query), source: 'fallback' };
    return { samples, source: 'remote' };
  } catch (error) {
    return {
      samples: localSamples(query),
      source: 'fallback',
      error: error instanceof Error ? error.message : 'network error',
    };
  }
}

/** Resolve metadata and samples together, never throwing. */
export async function resolveMusicSearch(
  query: string,
  options: FetchOptions & { freesoundToken?: string } = {},
): Promise<MusicSearchResult> {
  const [metadata, samples] = await Promise.all([
    searchMusicBrainzArtists(query, options),
    searchFreesoundSamples(query, { ...options, token: options.freesoundToken }),
  ]);
  return {
    query,
    source: metadata.source === 'remote' ? 'remote' : 'fallback',
    artists: metadata.artists,
    samples: samples.samples,
    error: metadata.error,
  };
}

/** Deterministic local audio for a sample descriptor, using the DSP kernels. */
export function renderFallbackSample(
  sample: MusicSample,
  sampleRate = 48000,
  duration = 1.4,
): Float32Array {
  if (sample.kind === 'tanpura') {
    return tanpuraDrone({
      saHz: 130.81,
      mode: sample.id.includes('sa-ma') ? 'sa-ma' : 'sa-pa',
      duration,
      sampleRate,
    });
  }
  if (sample.kind === 'chime') {
    return fmVoice({ carrierHz: 880, sampleRate, duration: Math.min(duration, 0.9), ratio: 3.5, index: 1.6 });
  }
  return karplusStrongWaveguide({
    frequency: 220,
    sampleRate,
    duration,
    damping: 0.997,
    brightness: 0.55,
    seed: hashString(sample.id) || 1,
  });
}
