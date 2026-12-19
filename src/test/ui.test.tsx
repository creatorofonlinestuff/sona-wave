import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import App from '../App';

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
    fireEvent.click(screen.getByRole('button', { name: 'Producer' }));
    expect(screen.getByRole('heading', { name: /Multi-Track Sequencer/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Mic Tuner/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mastering' }));
    expect(screen.getByRole('heading', { name: /Mastering Rack/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Multi-Track Sequencer/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sketch' }));
    expect(screen.queryByRole('heading', { name: /Mastering Rack/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Multi-Track Sequencer/i })).not.toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('option', { name: /Mastering mode/i }));
    expect(screen.getByRole('heading', { name: /Mastering Rack/i })).toBeInTheDocument();
  });
});
