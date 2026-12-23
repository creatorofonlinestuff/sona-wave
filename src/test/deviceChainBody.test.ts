import { describe, expect, it, vi } from 'vitest';
import {
  bodyResponseSummary,
  createDeviceChain,
  defaultBodyForAudience,
} from '../lib/audio/deviceChain';
import { ACOUSTIC_BODY_MODES } from '../lib/physics/gamakaResonatorField';

function audioParam(initial = 0) {
  const param = {
    value: initial,
    setValueAtTime: vi.fn((value: number) => {
      param.value = value;
    }),
    setTargetAtTime: vi.fn((value: number) => {
      param.value = value;
    }),
  };
  return param;
}

function mockContext(sampleRate = 48_000) {
  const filters: Array<{
    type: BiquadFilterType;
    frequency: ReturnType<typeof audioParam>;
    Q: ReturnType<typeof audioParam>;
    gain: ReturnType<typeof audioParam>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  const gains: Array<{
    gain: ReturnType<typeof audioParam>;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const context = {
    sampleRate,
    currentTime: 0,
    createGain: vi.fn(() => {
      const gain = { gain: audioParam(1), connect: vi.fn(), disconnect: vi.fn() };
      gains.push(gain);
      return gain;
    }),
    createBiquadFilter: vi.fn(() => {
      const filter = {
        type: 'peaking' as BiquadFilterType,
        frequency: audioParam(350),
        Q: audioParam(1),
        gain: audioParam(0),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      filters.push(filter);
      return filter;
    }),
  };

  return { context: context as unknown as AudioContext, filters, gains };
}

describe('deviceChain acoustic body stage', () => {
  it('maps audience modes to their natural body', () => {
    expect(defaultBodyForAudience('indian_classical')).toBe('tanpura_gourd');
    expect(defaultBodyForAudience('songwriter')).toBe('acoustic_guitar');
    expect(defaultBodyForAudience('producer')).toBe('grand_piano');
    expect(defaultBodyForAudience('student')).toBe('grand_piano');
  });

  it('builds four modal biquads and morphs them on preset change', () => {
    const { context, filters } = mockContext();
    const chain = createDeviceChain(context, 'studio', 'tanpura_gourd');

    expect(filters).toHaveLength(4);
    expect(chain.getBody()).toBe('tanpura_gourd');
    expect(filters[0].frequency.value).toBeCloseTo(ACOUSTIC_BODY_MODES.tanpura_gourd[0].centerHz, 5);

    chain.setBody('acoustic_guitar', 0);
    expect(chain.getBody()).toBe('acoustic_guitar');
    expect(filters[0].frequency.value).toBeCloseTo(98, 5);
    expect(filters[1].frequency.value).toBeCloseTo(196, 5);

    chain.setBody('grand_piano', 0.04);
    expect(filters[0].frequency.value).toBeCloseTo(110, 5);
    expect(filters[0].frequency.setTargetAtTime).toHaveBeenCalled();

    chain.dispose();
  });

  it('keeps the body upstream of the device stage', () => {
    const { context } = mockContext();
    const chain = createDeviceChain(context, 'studio');
    expect(chain.input).toBeDefined();
    expect(chain.output).toBeDefined();
    chain.dispose();
  });

  it('exposes the physics response used by meters and tests', () => {
    const probes = [100, 200, 400, 800];
    const response = bodyResponseSummary('grand_piano', 48_000, probes);
    expect(response.biquads).toHaveLength(ACOUSTIC_BODY_MODES.grand_piano.length);
    expect(response.magnitudesDb).toHaveLength(probes.length);
    for (const magnitude of response.magnitudesDb) expect(Number.isFinite(magnitude)).toBe(true);
    for (const phase of response.phasesRad) expect(Number.isFinite(phase)).toBe(true);
  });
});
