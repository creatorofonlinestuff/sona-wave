import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SongStudioPanel } from '../components/SongStudio/SongStudioPanel';
import { STUDIO_JARGON, clampStudioSong, studioHash } from '../lib/songStudio';

const EXTRA_FORBIDDEN = [
  'fft',
  'plomp',
  'waveguide',
  'matrix',
  'llm',
  'weights',
  'corpus',
  'dataset',
  'imdb',
  'api',
  'json',
  'algorithm',
  'telemetry',
];

const FORBIDDEN = [...new Set([...STUDIO_JARGON, ...EXTRA_FORBIDDEN])];

function jargonIn(text: string): string[] {
  const lower = text.toLowerCase();
  return FORBIDDEN.filter((word) => new RegExp(`\\b${word}\\b`).test(lower));
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('song studio UI', () => {
  it('renders without forbidden technical words', () => {
    const { container } = render(<SongStudioPanel />);
    expect(screen.getByRole('heading', { name: 'Song Studio' })).toBeInTheDocument();
    expect(jargonIn(container.textContent ?? '')).toEqual([]);
  });

  it('writes a song, stays jargon-free and restores from the URL hash', async () => {
    const first = render(<SongStudioPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Monsoon Yaman Fusion' }));
    await screen.findByRole('heading', { name: /Parts/i });
    expect(jargonIn(first.container.textContent ?? '')).toEqual([]);
    expect(window.location.hash).toContain('song=');

    first.unmount();
    render(<SongStudioPanel />);
    expect(screen.getByRole('heading', { name: /Parts/i })).toBeInTheDocument();
    expect(jargonIn(document.body.textContent ?? '')).toEqual([]);
  });

  it('keeps and undoes a lift without the URL write resetting it', async () => {
    const flat = clampStudioSong({
      title: 'Flat Loop',
      bpm: 90,
      scaleId: 'minor',
      sections: [
        { name: 'Verse', bars: 4, amplitude: 0.4, tension: 0.3, density: 0.35, hook: 0.2 },
        { name: 'Chorus', bars: 4, amplitude: 0.42, tension: 0.35, density: 0.36, hook: 0.22 },
      ],
      tracks: [
        {
          id: 'flute',
          voice: 'bansuri',
          gainDb: 0,
          notes: [
            { step: 0, midi: 72, length: 2, velocity: 0.7 },
            { step: 4, midi: 74, length: 2, velocity: 0.7 },
          ],
        },
      ],
      lyrics: [{ section: 'Verse', text: 'slow morning' }],
    })!;
    window.history.replaceState(null, '', `/#${studioHash('', flat)}`);
    render(<SongStudioPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep this lift' }));
    expect(await screen.findByRole('button', { name: 'Undo the lift' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo the lift' }));
    expect(screen.queryByRole('button', { name: 'Undo the lift' })).not.toBeInTheDocument();
  });
});
