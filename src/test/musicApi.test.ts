import { describe, expect, it } from 'vitest';
import {
  localArtists,
  localIndexFor,
  localSamples,
  renderFallbackSample,
  resolveMusicSearch,
  searchFreesoundSamples,
  searchMusicBrainzArtists,
  searchTheAudioDbArtists,
} from '../lib/musicApi';

function jsonResponse(body: unknown, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 503,
    json: async () => body,
  } as unknown as Response;
}

describe('open music API adapters', () => {
  it('maps a successful MusicBrainz response', async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        artists: [{ id: 'abc', name: 'Yaman Ensemble', country: 'IN', tags: [{ name: 'raga' }] }],
      })) as unknown as typeof fetch;
    const result = await searchMusicBrainzArtists('Yaman', { fetchImpl });
    expect(result.source).toBe('remote');
    expect(result.artists[0]).toMatchObject({ id: 'abc', name: 'Yaman Ensemble', source: 'musicbrainz' });
  });

  it('falls back deterministically when the network rejects', async () => {
    const fetchImpl = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const first = await searchMusicBrainzArtists('Bhairav', { fetchImpl });
    const second = await searchMusicBrainzArtists('Bhairav', { fetchImpl });
    expect(first.source).toBe('fallback');
    expect(first.error).toBe('offline');
    expect(first.artists).toEqual(second.artists);
    expect(first.artists.every((artist) => artist.source === 'local')).toBe(true);
  });

  it('falls back on non-OK responses without throwing', async () => {
    const fetchImpl = (async () => jsonResponse({}, false)) as unknown as typeof fetch;
    const result = await searchMusicBrainzArtists('Teental', { fetchImpl });
    expect(result.source).toBe('fallback');
    expect(result.artists.length).toBeGreaterThan(0);
  });

  it('maps TheAudioDB records into the shared artist shape', async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        artists: [
          {
            idArtist: '112',
            strArtist: 'Ravi Shankar',
            strCountry: 'India',
            strGenre: 'Indian Classical',
            strStyle: 'Sitar',
          },
        ],
      })) as unknown as typeof fetch;
    const result = await searchTheAudioDbArtists('Ravi', { fetchImpl });
    expect(result.source).toBe('remote');
    expect(result.artists[0].name).toBe('Ravi Shankar');
    expect(result.artists[0].source).toBe('theaudiodb');
    expect(result.artists[0].disambiguation).toContain('Indian Classical');
  });

  it('uses local samples when no Freesound token is available', async () => {
    const result = await searchFreesoundSamples('tanpura');
    expect(result.source).toBe('fallback');
    expect(result.samples).toEqual(localSamples('tanpura'));
    expect(result.error).toMatch(/token/i);
  });

  it('maps Freesound previews when a token is supplied', async () => {
    const fetchImpl = (async () =>
      jsonResponse({
        results: [
          { id: 7, name: 'Tanpura loop', license: 'CC0', previews: { 'preview-hq-mp3': 'https://x/7.mp3' } },
        ],
      })) as unknown as typeof fetch;
    const result = await searchFreesoundSamples('tanpura', { fetchImpl, token: 'demo' });
    expect(result.source).toBe('remote');
    expect(result.samples[0]).toMatchObject({ id: 'freesound-7', source: 'freesound', kind: 'pluck' });
    expect(result.samples[0].url).toBe('https://x/7.mp3');
  });

  it('resolves metadata and samples together', async () => {
    const fetchImpl = (async (url: string) => {
      if (String(url).includes('musicbrainz')) {
        return jsonResponse({ artists: [{ id: 'mb-1', name: 'Kalyani Quartet' }] });
      }
      throw new Error('no freesound');
    }) as unknown as typeof fetch;
    const result = await resolveMusicSearch('Kalyani', { fetchImpl });
    expect(result.source).toBe('remote');
    expect(result.artists[0].name).toBe('Kalyani Quartet');
    expect(result.samples.length).toBeGreaterThan(0);
  });

  it('selects local entries deterministically', () => {
    expect(localIndexFor('Yaman', 4)).toBe(localIndexFor('Yaman', 4));
    expect(localArtists('Yaman')).toHaveLength(4);
    expect(localSamples('Yaman')).toHaveLength(4);
    expect(localIndexFor('', 0)).toBe(0);
  });

  it('renders deterministic offline sample buffers', () => {
    for (const sample of localSamples('drone')) {
      const buffer = renderFallbackSample(sample, 8000, 0.25);
      expect(buffer.length).toBe(2000);
      let energy = 0;
      for (let i = 0; i < buffer.length; i++) {
        expect(Number.isFinite(buffer[i])).toBe(true);
        energy += buffer[i] * buffer[i];
      }
      expect(energy).toBeGreaterThan(0);
    }
  });
});
