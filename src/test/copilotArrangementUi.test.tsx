import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoPilotPanel } from '../components/studio/CoPilotPanel';
import { studioHash, type StudioSong } from '../lib/songStudio';

const patch = {
  headline: 'Warm evening lift',
  actionSummary: 'Opens the chord spacing and adds a gentle pulse.',
  suggestedVoicings: [
    { stemId: 'voice_1', label: 'Warm lift', pitches: [55, 59, 62, 65], velocity: 0.72 },
  ],
  rhythmPattern: {
    cycleLength: 8,
    activeSteps: [0, 2, 4, 6],
    stepAccents: [1, 0.7, 0.8, 0.7],
    tala: 'keherwa',
  },
  libraryNote: 'Inspired by an evening raga phrase.',
};

vi.mock('../lib/aiCoPilot', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/aiCoPilot')>();
  return {
    ...actual,
    requestCoPilotSuggestions: vi.fn(async () => ({
      suggestions: [],
      source: 'fallback' as const,
      provider: 'local' as const,
      arrangementPatch: patch,
    })),
  };
});

const song: StudioSong = {
  schema: 'sonawave.song.v1',
  title: 'Evening Take',
  prompt: 'evening',
  bpm: 92,
  scaleId: 'yaman',
  rootMidi: 60,
  seed: 3,
  sections: [{ name: 'Intro', bars: 4, amplitude: 0.5, tension: 0.4, density: 0.4, hook: 0.5 }],
  tracks: [
    { id: 'lead', voice: 'bansuri', gainDb: -3, notes: [{ step: 0, midi: 67, length: 2, velocity: 0.7 }] },
  ],
  lyrics: [],
};

function renderPanel() {
  return render(
    <CoPilotPanel
      scaleId="yaman"
      rootMidi={60}
      chordPcs={[0, 4, 7]}
      bpm={92}
      seed={3}
      onAuditionNotes={vi.fn()}
      onApplyNotes={vi.fn()}
      onApplyChord={vi.fn()}
      onApplyTala={vi.fn()}
      onApplyPatch={vi.fn()}
      onApplyDrone={vi.fn()}
      onApplyPalette={vi.fn()}
      audience="indian_classical"
      onAudienceChange={vi.fn()}
    />,
  );
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Co-Pilot arrangement actuation', () => {
  it('applies a validated arrangement to the song hash and undoes it exactly', async () => {
    const originalHash = `#${studioHash('', song)}`;
    window.history.replaceState(null, '', `/${originalHash}`);
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /generate/i }));

    const apply = await screen.findByRole('button', { name: /apply arrangement/i });
    const undo = screen.getByRole('button', { name: /undo change/i });
    expect(undo).toBeDisabled();

    fireEvent.click(apply);
    await waitFor(() => expect(window.location.hash).not.toBe(originalHash));
    expect(window.location.hash).toContain('song=');
    expect(screen.getByRole('status').textContent).toMatch(/applied/i);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /undo change/i })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole('button', { name: /undo change/i }));
    await waitFor(() => expect(window.location.hash).toBe(originalHash));
    expect(screen.getByRole('status').textContent).toMatch(/undone/i);
  });

  it('asks for a Song Studio take when the hash has no song', async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: /generate/i }));
    fireEvent.click(await screen.findByRole('button', { name: /apply arrangement/i }));
    expect(screen.getByRole('status').textContent).toMatch(/write a song/i);
  });
});
