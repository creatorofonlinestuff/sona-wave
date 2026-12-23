import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import App from '../App';
import { generateProgression, getScale } from '../lib/harmony';
import { encodeSession } from '../lib/share';

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('adaptive studio UI', () => {
  it('renders the sketch workspace by default', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /Scale & Progression Studio/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Dual-Oscillator Synth/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Mastering Rack/i })).not.toBeInTheDocument();
  });

  it('switches between archival light and velvet midnight themes', () => {
    render(<App />);
    const toggle = screen.getByRole('button', { name: /velvet midnight/i });
    fireEvent.click(toggle);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(screen.getByRole('button', { name: /archival light/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /archival light/i }));
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('morphs the workspace between sketch, producer and mastering modes', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('radio', { name: 'Arrangement' }));
    expect(screen.getByRole('heading', { name: /Multi-Track Sequencer/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Mic Tuner/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Math Music Maker/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Arrangement Timeline/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export MusicXML/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Music Check' }));
    expect(screen.getByRole('heading', { name: /Mastering Rack/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Multi-Track Sequencer/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Sequencer' }));
    expect(screen.queryByRole('heading', { name: /Mastering Rack/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Multi-Track Sequencer/i })).not.toBeInTheDocument();
  });

  it('surfaces the AI vibe bar and genre chips in Sketch mode', () => {
    render(<App />);
    expect(screen.getByLabelText(/Describe a vibe or song idea/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /’90s Indipop/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Yaman Ambient/i })).toBeInTheDocument();
  });

  it('reveals harmonic upgrades from the progression studio', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Upgrade/i }));
    expect(screen.getAllByText(/Secondary dominant lift/i).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Apply' }).length).toBeGreaterThan(0);
  });

  it('lets producers edit note steps in the sequencer', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('radio', { name: 'Arrangement' }));
    const step = screen.getByRole('button', { name: 'Toggle Bass step 5' });
    const before = step.getAttribute('aria-pressed');
    fireEvent.click(step);
    expect(step.getAttribute('aria-pressed')).not.toBe(before);
  });

  it('keeps the header to a single hardware strip', () => {
    render(<App />);
    expect(screen.getByRole('group', { name: 'Transport' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Play transport|Stop transport/ })).toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Tempo in BPM' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ambient tanpura bed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open palette studio' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open command palette/ })).toBeInTheDocument();
  });

  it('opens the instruments workspace with guitar, percussion and discovery', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('radio', { name: 'Instruments' }));
    expect(screen.getByRole('heading', { name: /Guitar & Fretboard/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Drum & Tala Pads/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Music Library & Hardware/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Raga × Roman Lattice/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Raga Modulation & Sound Co-Pilot/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send tabla pattern/i })).toBeInTheDocument();
  });

  it('saves an AI palette from the palette studio library', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Open palette studio/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Synthesize$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save to library/i }));
    expect(screen.getByText(/Saved palettes · 1/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Delete .*Rainy Tokyo Jazz Club/i })).toBeInTheDocument();
  });

  it('applies a curated palette from the palette studio', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Open palette studio/i }));
    expect(screen.getByRole('dialog', { name: /Palette studio/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Midnight Studio Ink/i }));
    expect(document.documentElement.style.getPropertyValue('--bg-canvas')).toBeTruthy();
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('switches into 22-Shruti tuning mode', () => {
    render(<App />);
    const toggle = screen.getByRole('button', { name: '22-Shruti JI' });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('restores a shared session from the URL hash', () => {
    const token = encodeSession({
      v: 1,
      scaleId: 'yaman',
      rootMidi: 62,
      tuning: 'just',
      bpm: 66,
      swing: 0.04,
      seed: 4,
      vibe: 'Yaman dawn',
      progression: generateProgression({ scale: getScale('yaman'), rootMidi: 62, seed: 4 }),
      palette: null,
    });
    window.history.replaceState(null, '', `/#s=${token}`);
    render(<App />);
    expect((screen.getByLabelText(/Scale or Raga/i) as HTMLSelectElement).value).toBe('yaman');
    expect(screen.getByRole('button', { name: '22-Shruti JI' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText(/Shared session restored from link/i)).toBeInTheDocument();
  });

  it('opens and closes the command palette with the keyboard', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = screen.getByPlaceholderText(/Type a command/i);
    expect(input).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByPlaceholderText(/Type a command/i)).not.toBeInTheDocument();
  });

  it('runs a command from the palette', () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.click(screen.getByRole('option', { name: /Music Check mode/i }));
    expect(screen.getByRole('heading', { name: /Mastering Rack/i })).toBeInTheDocument();
  });

  it('opens the low-bandwidth audio lab with stems, radio and telemetry', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('radio', { name: 'Music Check' }));
    expect(screen.getByRole('heading', { name: /Low-Bandwidth Audio Lab/i })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /High definition waveform envelope/i })).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Stems/i }));
    expect(screen.getByRole('switch', { name: 'vocal mute' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'bass mute' })).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Scope/i }));
    expect(screen.getByRole('switch', { name: 'Phase-lock identity locking' })).toBeInTheDocument();
    expect(screen.getByLabelText('Constant-Q mel spectrogram')).toBeInTheDocument();
    expect(screen.getByLabelText('Lissajous stereo phase goniometer')).toBeInTheDocument();
    expect(screen.getByText('Auto-crossfade')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Demo Groove' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Audio File/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Live Mic/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Live chord')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Beat-Sync Crossfade/ })).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Harmonic radio/i }));
    expect(screen.getByRole('button', { name: /Open radio drawer/i })).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Telemetry/i }));
    expect(screen.getAllByText(/Loudness/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Clock sync/).length).toBeGreaterThan(0);
  });
});
