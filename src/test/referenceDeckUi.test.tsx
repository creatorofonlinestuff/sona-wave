import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReferenceDeckPanel } from '../components/studio/ReferenceDeckPanel';
import { STUDIO_JARGON } from '../lib/songStudio';
import type { BalanceArc } from '../lib/audio/referenceDeck';

const arc: BalanceArc = {
  reference: new Array(24).fill(0.5),
  target: new Array(24).fill(0.4),
  overlap: new Array(24).fill(0.3),
  summary: 'This track sits close to the studio balance - it should translate well.',
};

function assertNoJargon(container: HTMLElement) {
  const text = (container.textContent ?? '').toLowerCase();
  for (const banned of STUDIO_JARGON) expect(text).not.toContain(banned.toLowerCase());
}

describe('ReferenceDeckPanel', () => {
  it('invites a drop and hides reference actions until a file is loaded', () => {
    const { container } = render(
      <ReferenceDeckPanel
        referenceName={null}
        durationSec={0}
        arc={null}
        error={null}
        activeSource="arrangement"
        onFile={vi.fn()}
        onUseArrangement={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByText(/Drop a song or mix/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /back to studio arrangement/i })).toBeNull();
    assertNoJargon(container);
  });

  it('shows the loaded track, balance arc and actions', () => {
    const onUseArrangement = vi.fn();
    const onRemove = vi.fn();
    const { container } = render(
      <ReferenceDeckPanel
        referenceName="evening-take.wav"
        durationSec={42}
        arc={arc}
        error={null}
        activeSource="reference"
        onFile={vi.fn()}
        onUseArrangement={onUseArrangement}
        onRemove={onRemove}
      />,
    );

    expect(screen.getByText('evening-take.wav')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /balance and masking arc/i })).toBeInTheDocument();
    expect(screen.getByText(/translate well/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /back to studio arrangement/i }));
    expect(onUseArrangement).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /remove reference/i }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    assertNoJargon(container);
  });

  it('shows a plain-language error and passes chosen files on', () => {
    const onFile = vi.fn();
    render(
      <ReferenceDeckPanel
        referenceName={null}
        durationSec={0}
        arc={null}
        error="Choose a song file: WAV, MP3, FLAC, OGG or M4A."
        activeSource="arrangement"
        onFile={onFile}
        onUseArrangement={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(/choose a song file/i);
    const input = screen.getByLabelText('Choose a song file') as HTMLInputElement;
    const file = new File([new Uint8Array([1, 2, 3])], 'take.wav', { type: 'audio/wav' });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFile).toHaveBeenCalledWith(file);
  });
});
