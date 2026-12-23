import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AcousticBodyPanel } from '../components/studio/AcousticBodyPanel';
import { MultiDeviceBalancePanel } from '../components/studio/MultiDeviceBalancePanel';
import { STUDIO_JARGON } from '../lib/songStudio';
import { solveGamakaTrajectory } from '../lib/physics/gamakaResonatorField';
import type {
  MinimaxMasteringResult,
  PlaybackDeviceId,
} from '../lib/physics/psychoacousticMastering';

const frames = solveGamakaTrajectory({
  type: 'meend',
  startCents: 0,
  targetCents: 702,
  durationSec: 0.6,
  oscillationHz: 5,
  depthCents: 20,
  dampingZeta: 0.25,
  cubicStiffness: 0.001,
  constraints: {
    allowedCents: [0, 200, 400, 500, 700, 900, 1100],
    varjyaCents: [],
    vadiCents: 700,
    samvadiCents: 500,
  },
});

const drift = (value: number): Record<PlaybackDeviceId, number> => ({
  phone: value,
  earbuds: value * 0.8,
  laptop: value * 0.9,
  car: value * 0.7,
  studio: 0,
});

const mastering: MinimaxMasteringResult = {
  stemEqAdjustmentsDb: { lead: new Array(24).fill(-1), chords: new Array(24).fill(0.5) },
  initialDeviceDrift: drift(0.12),
  optimizedDeviceDrift: drift(0.08),
  consistencyScore: 72,
  topCollisions: [
    {
      maskerStemId: 'chords',
      maskerRole: 'harmony',
      maskedStemId: 'lead',
      maskedRole: 'lead',
      bandIndex: 5,
      centerHz: 340,
      maskingMarginDb: 6,
      suggestedBar: 4,
    },
  ],
  truePeakDbfs: -0.3,
};

function assertNoJargon(container: HTMLElement) {
  const text = (container.textContent ?? '').toLowerCase();
  for (const banned of STUDIO_JARGON) {
    expect(text).not.toContain(banned.toLowerCase());
  }
}

describe('acoustic studio panels', () => {
  it('renders the body and glide controls with zero banned terms', () => {
    const onBodyChange = vi.fn();
    const onCarveSpace = vi.fn();
    const { container } = render(
      <AcousticBodyPanel
        audienceMode="indian_classical"
        body="tanpura_gourd"
        onBodyChange={onBodyChange}
        glideStyle="meend"
        onGlideStyleChange={vi.fn()}
        trajectoryFrames={frames}
        collisions={mastering.topCollisions}
        isSpaceCarved={false}
        onCarveSpace={onCarveSpace}
      />,
    );

    assertNoJargon(container);
    expect(screen.getByRole('img', { name: /pitch movement contour/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /wooden acoustic body/i }));
    expect(onBodyChange).toHaveBeenCalledWith('acoustic_guitar');

    fireEvent.click(screen.getByRole('button', { name: /carve space automatically/i }));
    expect(onCarveSpace).toHaveBeenCalledTimes(1);
  });

  it('adapts glide wording to the audience mode', () => {
    const { container, rerender } = render(
      <AcousticBodyPanel
        audienceMode="songwriter"
        body="acoustic_guitar"
        onBodyChange={vi.fn()}
        glideStyle="meend"
        onGlideStyleChange={vi.fn()}
        trajectoryFrames={frames}
        collisions={[]}
        isSpaceCarved={false}
        onCarveSpace={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Vocal slide' })).toBeInTheDocument();

    rerender(
      <AcousticBodyPanel
        audienceMode="producer"
        body="grand_piano"
        onBodyChange={vi.fn()}
        glideStyle="meend"
        onGlideStyleChange={vi.fn()}
        trajectoryFrames={frames}
        collisions={[]}
        isSpaceCarved={false}
        onCarveSpace={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Portamento glide' })).toBeInTheDocument();
    assertNoJargon(container);
  });

  it('renders the every-speaker balance panel with zero banned terms', () => {
    const onSelectDevice = vi.fn();
    const onChangeListeningMode = vi.fn();
    const onApply = vi.fn();
    const { container } = render(
      <MultiDeviceBalancePanel
        result={mastering}
        activeDevice="studio"
        onSelectDevice={onSelectDevice}
        listeningMode="studio_reference"
        onChangeListeningMode={onChangeListeningMode}
        beforeAfter="after"
        onChangeBeforeAfter={vi.fn()}
        looping={false}
        onToggleLoop={vi.fn()}
        isBalancedApplied={false}
        onApplyMultiDeviceBalance={onApply}
      />,
    );

    assertNoJargon(container);
    expect(screen.getByText(/Balance score 72\/100/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: /quiet late-night level/i }));
    expect(onChangeListeningMode).toHaveBeenCalledWith('quiet_night');

    fireEvent.click(screen.getByRole('radio', { name: /phone speaker/i }));
    expect(onSelectDevice).toHaveBeenCalledWith('phone');

    fireEvent.click(screen.getByRole('button', { name: /make it shine on every speaker/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
  });
});
