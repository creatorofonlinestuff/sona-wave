import { describe, expect, it } from 'vitest';
import workletSource from '../lib/audio/worklets/spectral-processor.js?raw';
import {
  SPECTRAL_FRAME_LENGTH,
  SpectralWorkletBridge,
  decodeSpectralFrame,
  disconnectSpectralGraph,
  encodeSpectralFrame,
  frameFromSpectralSummary,
  handleSpectralMessage,
  mockSpectralFrame,
  rankRagasForFrame,
  readLiveSwara,
} from '../lib/audio/spectralWorklet';

const SA = 261.625565;

describe('spectral frame protocol', () => {
  it('encodes and decodes the fixed wire layout', () => {
    const frame = mockSpectralFrame({ pitchHz: SA * 1.5, saHz: SA, frameIndex: 7 });
    const raw = encodeSpectralFrame(frame);
    expect(raw).toHaveLength(SPECTRAL_FRAME_LENGTH);
    expect(SPECTRAL_FRAME_LENGTH).toBe(106);
    const decoded = decodeSpectralFrame(raw);
    expect(decoded).not.toBeNull();
    expect(decoded).toMatchObject({ protocol: 1, index: 7 });
    expect(decoded!.pitchHz).toBeCloseTo(SA * 1.5, 2);
    expect(decoded!.clarity).toBeCloseTo(0.92, 5);
    expect(Array.from(decoded!.pitchClassEnergy)).toEqual(Array.from(frame.pitchClassEnergy));
    expect(Array.from(decoded!.shrutiEnergy)).toEqual(Array.from(frame.shrutiEnergy));
    expect(Array.from(decoded!.spectrum)).toEqual(Array.from(frame.spectrum));
  });

  it('rejects short, wrong-version and non-finite frames', () => {
    expect(decodeSpectralFrame(new Float32Array(10))).toBeNull();
    expect(decodeSpectralFrame(null)).toBeNull();
    const frame = encodeSpectralFrame(mockSpectralFrame({ pitchHz: SA, saHz: SA }));
    const wrongVersion = frame.slice();
    wrongVersion[0] = 99;
    expect(decodeSpectralFrame(wrongVersion)).toBeNull();
    const hostile = frame.slice();
    hostile[4] = Number.NaN;
    expect(decodeSpectralFrame(hostile)).toBeNull();
  });

  it('clamps hostile values instead of trusting the audio thread', () => {
    const frame = encodeSpectralFrame(mockSpectralFrame({ pitchHz: SA, saHz: SA }));
    frame[2] = 9;
    frame[3] = -50;
    frame[7] = 500;
    frame[8] = 3;
    const decoded = decodeSpectralFrame(frame)!;
    expect(decoded.rms).toBe(1);
    expect(decoded.pitchHz).toBe(0);
    expect(decoded.hnrDb).toBe(120);
    expect(decoded.pitchClassEnergy[0]).toBe(1);
  });

  it('decodes a message once and returns the buffer for recycling', () => {
    const frame = mockSpectralFrame({ pitchHz: SA, saHz: SA });
    const raw = encodeSpectralFrame(frame);
    const received: number[] = [];
    const recycle = handleSpectralMessage({ type: 'frame', frame: raw }, (parsed) =>
      received.push(parsed.pitchHz),
    );
    expect(recycle).toBe(raw);
    expect(received).toHaveLength(1);
    expect(received[0]).toBeCloseTo(SA, 2);
    expect(handleSpectralMessage({ type: 'config' }, () => undefined)).toBeNull();
    expect(handleSpectralMessage({ type: 'frame', frame: [1, 2] }, () => undefined)).toBeNull();
  });

  it('builds a fallback frame from the main-thread STFT summary', () => {
    const summary = {
      centroidHz: 1200,
      flux: 0.2,
      hnrDb: 12,
      pitchHz: 330,
      chroma12: [1, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0],
      chroma22: new Array(22).fill(0).map((_, index) => (index === 0 ? 1 : 0)),
    };
    const frame = frameFromSpectralSummary(summary, { rms: 0.2, index: 3 });
    expect(frame).toMatchObject({ pitchHz: 330, centroidHz: 1200, rms: 0.2, index: 3 });
    expect(frame.pitchClassEnergy[0]).toBe(1);
    expect(frame.pitchClassEnergy[7]).toBeCloseTo(0.5, 6);
    expect(frame.shrutiEnergy[0]).toBe(1);
    expect(Math.max(...frame.spectrum)).toBeCloseTo(1, 6);
  });
});

describe('live swara and raga reading', () => {
  it('tracks Sa, Re1 and Pa against the tonic', () => {
    expect(readLiveSwara(SA, SA)).toMatchObject({ swara: 'Sa', pitchClass: 0 });
    expect(readLiveSwara(SA * Math.pow(2, 1 / 12), SA)).toMatchObject({ swara: 'Re1', pitchClass: 1 });
    const pa = readLiveSwara(SA * 1.5, SA);
    expect(pa?.swara).toBe('Pa');
    expect(pa?.centsFromSa).toBeCloseTo(701.96, 1);
    expect(Math.abs(pa?.deviationCents ?? 99)).toBeLessThan(5);
  });

  it('folds octaves and rejects invalid frequencies', () => {
    const octave = readLiveSwara(SA * 2, SA);
    expect(octave?.centsFromSa).toBeCloseTo(0, 5);
    expect(readLiveSwara(0, SA)).toBeNull();
    expect(readLiveSwara(SA, 0)).toBeNull();
    expect(readLiveSwara(Number.NaN, SA)).toBeNull();
  });

  it('ranks unique ragas from pitch-class energy', () => {
    const frame = mockSpectralFrame({ pitchHz: SA, saHz: SA });
    const ragas = rankRagasForFrame(frame, 3);
    expect(ragas).toHaveLength(3);
    expect(new Set(ragas.map((raga) => raga.id)).size).toBe(3);
    for (const raga of ragas) {
      expect(raga.score).toBeGreaterThanOrEqual(0);
      expect(raga.score).toBeLessThanOrEqual(1);
      expect(raga.name.length).toBeGreaterThan(0);
    }
    const silent = { ...frame, pitchClassEnergy: new Float32Array(12) };
    expect(rankRagasForFrame(silent)).toEqual([]);
  });
});

describe('worklet lifecycle', () => {
  it('ships a self-contained processor with the documented DSP', () => {
    expect(workletSource).toContain("registerProcessor('sona-spectral'");
    expect(workletSource).toContain('extends AudioWorkletProcessor');
    expect(workletSource).toContain('const FFT_SIZE = 4096');
    expect(workletSource).toContain('const HOP_SIZE = 1024');
    expect(workletSource).toContain('Blackman-Harris');
    expect(workletSource).toContain("[frame.buffer]");
    expect(workletSource).not.toMatch(/^\s*import\s/m);
  });

  it('severs every edge exactly once on disposal', () => {
    const log: string[] = [];
    const source = {
      disconnect: (target?: unknown) => log.push(target ? 'source:node' : 'source:all'),
    } as unknown as AudioNode;
    const node = {
      port: {
        onmessage: (() => undefined) as ((event: MessageEvent) => void) | null,
        close: () => log.push('port:close'),
      },
      disconnect: () => log.push('node:disconnect'),
    } as unknown as AudioWorkletNode;
    const sink = { disconnect: () => log.push('sink:disconnect') } as unknown as AudioNode;
    disconnectSpectralGraph({ source, node, sink });
    expect(node.port.onmessage).toBeNull();
    expect(log).toEqual(['port:close', 'source:node', 'node:disconnect', 'sink:disconnect']);
    disconnectSpectralGraph({});
  });

  it('returns null instead of throwing when AudioWorklet is unavailable', async () => {
    const bridge = await SpectralWorkletBridge.create({
      context: {} as AudioContext,
      source: {} as AudioNode,
      saHz: SA,
      onFrame: () => undefined,
    });
    expect(bridge).toBeNull();
  });
});
