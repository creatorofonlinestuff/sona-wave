import { describe, expect, it } from 'vitest';
import workletSource from '../lib/audio/worklets/spectral-processor.js?raw';
import {
  PitchTracker,
  SpectralFrame,
  mockSpectralFrame,
  needleCents,
} from '../lib/audio/spectralWorklet';

const SA = 261.625565;

function frame(pitchHz: number, rms = 0.05, clarity = 0.9): SpectralFrame {
  return { ...mockSpectralFrame({ pitchHz, saHz: SA }), rms, clarity };
}

describe('pitch gate hysteresis', () => {
  it('opens high, stays open in the hysteresis band and closes low', () => {
    const tracker = new PitchTracker(SA, {
      openRms: 0.02,
      closeRms: 0.008,
      minClarity: 0.5,
      holdFrames: 2,
    });
    expect(tracker.update(frame(SA * 1.5, 0.01)).active).toBe(false);
    expect(tracker.isOpen).toBe(false);
    expect(tracker.update(frame(SA * 1.5, 0.025)).active).toBe(true);
    expect(tracker.isOpen).toBe(true);
    // Between close and open: an open gate must not chatter closed.
    expect(tracker.update(frame(SA * 1.5, 0.012)).active).toBe(true);
    expect(tracker.update(frame(SA * 1.5, 0.004)).active).toBe(false);
    expect(tracker.isOpen).toBe(false);
  });

  it('ignores low-clarity and silent frames', () => {
    const tracker = new PitchTracker(SA, { minClarity: 0.6 });
    expect(tracker.update(frame(SA, 0.05, 0.2)).active).toBe(false);
    expect(tracker.update(frame(0, 0.05, 0.95)).active).toBe(false);
    expect(tracker.update(frame(SA, 0.05, 0.95)).active).toBe(true);
  });

  it('holds the last pitch briefly, then resets', () => {
    const tracker = new PitchTracker(SA, { openRms: 0.01, closeRms: 0.005, holdFrames: 2 });
    const locked = tracker.update(frame(SA * 1.25, 0.05));
    expect(locked.active).toBe(true);
    const held = tracker.update(frame(SA * 1.25, 0));
    expect(held.active).toBe(false);
    expect(held.pitchHz).toBeCloseTo(locked.pitchHz, 6);
    tracker.update(frame(SA * 1.25, 0));
    const reset = tracker.update(frame(SA * 1.25, 0));
    expect(reset.pitchHz).toBe(0);
    expect(tracker.isOpen).toBe(false);
  });
});

describe('pitch confidence smoothing', () => {
  it('reduces frame-to-frame cents jitter', () => {
    const tracker = new PitchTracker(SA, { history: 5, smoothing: 0.3, minClarity: 0.2 });
    const target = SA * Math.pow(2, 7 / 12);
    const raw: number[] = [];
    const smoothed: number[] = [];
    for (let i = 0; i < 14; i++) {
      const jitter = i % 2 === 0 ? 18 : -18;
      raw.push(700 + jitter);
      smoothed.push(tracker.update(frame(target * Math.pow(2, jitter / 1200))).centsFromSa);
    }
    const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
    expect(spread(smoothed.slice(6))).toBeLessThan(spread(raw.slice(6)));
    expect(spread(smoothed.slice(6))).toBeLessThan(30);
    for (const value of smoothed) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1200);
    }
  });

  it('tracks Sa changes and resets cleanly', () => {
    const tracker = new PitchTracker(SA, { smoothing: 1 });
    expect(tracker.update(frame(SA)).centsFromSa).toBeCloseTo(0, 4);
    tracker.setSa(SA * 2);
    tracker.reset();
    expect(tracker.update(frame(SA * 2)).centsFromSa).toBeCloseTo(0, 4);
    tracker.setSa(0);
    expect(tracker.update(frame(SA * 1.5)).centsFromSa).toBeCloseTo(701.96, 1);
  });

  it('clamps the tuning needle to ±50 cents', () => {
    expect(needleCents(-80)).toBe(-50);
    expect(needleCents(35)).toBe(35);
    expect(needleCents(50)).toBe(50);
    expect(needleCents(Number.NaN)).toBe(0);
  });

  it('ships the RMS hysteresis inside the audio-thread processor', () => {
    expect(workletSource).toContain('this.gateOpen ? 0.005 : 0.012');
    expect(workletSource).toContain('this.gateOpen = rms >= gateThreshold');
  });
});
