import { describe, expect, it, vi } from 'vitest';
import {
  StudioAudioBus,
  aggregateStemEq,
  listeningAdjustedCurve,
  loudnessMatchGain,
} from '../lib/audio/studioAudioBus';

function audioParam(initial = 0) {
  const param = {
    value: initial,
    setValueAtTime: vi.fn((value: number) => {
      param.value = value;
    }),
    setTargetAtTime: vi.fn((value: number) => {
      param.value = value;
    }),
    exponentialRampToValueAtTime: vi.fn((value: number) => {
      param.value = value;
    }),
  };
  return param;
}

function mockContext() {
  const oscillators: Array<{ start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }> = [];
  const context = {
    sampleRate: 48_000,
    currentTime: 0,
    state: 'running',
    destination: {},
    suspend: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    createGain: vi.fn(() => ({
      gain: audioParam(1),
      connect: vi.fn((target: unknown) => target),
      disconnect: vi.fn(),
    })),
    createBiquadFilter: vi.fn(() => ({
      type: 'peaking',
      frequency: audioParam(350),
      Q: audioParam(1),
      gain: audioParam(0),
      connect: vi.fn((target: unknown) => target),
      disconnect: vi.fn(),
    })),
    createOscillator: vi.fn(() => {
      const node = {
        type: 'sine',
        frequency: audioParam(440),
        connect: vi.fn((target: unknown) => target),
        start: vi.fn(),
        stop: vi.fn(),
      };
      oscillators.push(node);
      return node;
    }),
    createWaveShaper: vi.fn(() => ({
      curve: null as Float32Array | null,
      oversample: 'none',
      connect: vi.fn((target: unknown) => target),
      disconnect: vi.fn(),
    })),
    createBufferSource: vi.fn(() => ({
      buffer: null as AudioBuffer | null,
      loop: false,
      connect: vi.fn((target: unknown) => target),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
  };
  return { context: context as unknown as AudioContext, contextState: context, oscillators };
}

describe('studioAudioBus', () => {
  it('aggregates per-stem curves into one bounded mix curve', () => {
    const curve = aggregateStemEq({
      lead: [1, 2, -1],
      chords: [0.5, -1, 1],
    }, 3);
    expect(curve).toEqual([0.75, 0.5, 0]);
    expect(aggregateStemEq({}, 4)).toEqual([0, 0, 0, 0]);
  });

  it('level-matches before and after so A/B compares tone', () => {
    expect(loudnessMatchGain([])).toBe(1);
    expect(loudnessMatchGain([0, 0, 0])).toBe(1);
    expect(loudnessMatchGain([6, 6, 6])).toBeLessThan(0.6);
    expect(loudnessMatchGain([-6, -6, -6])).toBeGreaterThan(1.5);
  });

  it('applies the equal-loudness contour only below the reference level', () => {
    const curve = [0, 0, 0];
    expect(listeningAdjustedCurve(curve, 85)).toEqual(curve);
    const quiet = listeningAdjustedCurve(curve, 55);
    expect(quiet).not.toEqual(curve);
    expect(quiet.every((value) => Number.isFinite(value))).toBe(true);
  });

  it('shares device, body and curve state with subscribers', () => {
    const { context } = mockContext();
    const bus = new StudioAudioBus(() => context);
    const seen: string[] = [];
    const unsubscribe = bus.subscribe((state) => seen.push(state.deviceId));

    bus.setDevice('phone');
    bus.setBody('tanpura_gourd');
    bus.setEqCurve([12, -12, 3]);
    bus.setBeforeAfter('before');
    bus.setListeningPhon(55);

    const state = bus.getState();
    expect(state.deviceId).toBe('phone');
    expect(state.bodyPreset).toBe('tanpura_gourd');
    expect(state.eqGainsDb.slice(0, 3)).toEqual([9, -9, 3]);
    expect(state.beforeAfter).toBe('before');
    expect(state.listeningPhon).toBe(55);
    expect(new Set(seen)).toEqual(new Set(['studio', 'phone']));

    unsubscribe();
    bus.dispose();
  });

  it('previews through the shared graph and degrades without Web Audio', () => {
    const { context, oscillators } = mockContext();
    const bus = new StudioAudioBus(() => context);
    bus.previewChord([60, 64, 67], 0.4);
    expect(oscillators).toHaveLength(3);
    bus.dispose();

    const silent = new StudioAudioBus(() => null);
    expect(silent.ensureContext()).toBeNull();
    expect(() => silent.previewChord([60])).not.toThrow();
    expect(silent.getState().deviceId).toBe('studio');
  });

  it('runs and stops a sustained studio loop', () => {
    const { context, oscillators } = mockContext();
    const bus = new StudioAudioBus(() => context);

    expect(
      bus.startLoop(
        [{ step: 0, midi: 60, length: 1, velocity: 0.5, voice: 'piano' }],
        120,
        8,
      ),
    ).toBe(true);
    expect(bus.isLooping).toBe(true);
    expect(bus.getState().looping).toBe(true);
    expect(oscillators.length).toBeGreaterThan(0);

    bus.stopLoop();
    expect(bus.isLooping).toBe(false);
    expect(bus.getState().looping).toBe(false);
    bus.dispose();
  });

  it('keeps a program reference for accurate matching and plays it back', () => {
    const { context } = mockContext();
    const bus = new StudioAudioBus(() => context);
    const program = new Float32Array(48_000).map((_, index) => Math.sin(index / 20) * 0.3);

    bus.setProgramReference([program], 48_000);
    expect(bus.hasProgramReference).toBe(true);
    expect(() => bus.setEqCurve([3, 0, -2])).not.toThrow();

    const buffer = {
      numberOfChannels: 1,
      sampleRate: 48_000,
      duration: 1,
      getChannelData: () => program,
    } as unknown as AudioBuffer;
    expect(bus.playReference(buffer)).toBe(true);
    expect(bus.getState().referencing).toBe(true);
    bus.stopReference();
    expect(bus.getState().referencing).toBe(false);

    bus.setProgramFromBuffer(null);
    expect(bus.hasProgramReference).toBe(false);
    bus.dispose();
  });
});
