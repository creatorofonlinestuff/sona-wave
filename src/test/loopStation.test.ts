import { describe, expect, it } from 'vitest';
import {
  buildLoopWavEntries,
  buildLoopWavPack,
  clipFromEnvelope,
  createLoopStation,
  envelopeForClip,
  loopLengthSamples,
  loopPatternFromTracks,
  mixLoopTracks,
  overdubLoop,
  quantizeLoopSample,
  renderMelodyLoop,
  renderTalaLoop,
  secondsPerBeat,
  trackGainLinear,
  trackIsAudible,
  trimLoop,
} from '../lib/loopStation';

function filled() {
  const state = createLoopStation({ bpm: 120, bars: 1, sampleRate: 44100 });
  const length = loopLengthSamples(state.bpm, state.bars, state.sampleRate);
  state.tracks[0].clip = new Float32Array(length).fill(0.2);
  state.tracks[1].clip = new Float32Array(length).fill(0.1);
  state.tracks[2].clip = new Float32Array(length).fill(-0.15);
  return { state, length };
}

describe('loop station timing', () => {
  it('derives loop length from BPM, bars and sample rate', () => {
    expect(secondsPerBeat(120)).toBe(0.5);
    expect(loopLengthSamples(120, 2, 44100)).toBe(176400);
    expect(loopLengthSamples(96, 2, 44100)).toBe(220500);
    expect(loopLengthSamples(120, 1, 48000, 3)).toBe(72000);
    // Always at least one sample, even for hostile rates.
    expect(loopLengthSamples(-10, 0, 1)).toBeGreaterThanOrEqual(1);
  });

  it('quantises to the 16th-note grid', () => {
    const grid = (secondsPerBeat(120) / 4) * 44100; // 5512.5 samples
    expect(grid).toBe(5512.5);
    expect(quantizeLoopSample(0, 120, 44100)).toBe(0);
    expect(quantizeLoopSample(5600, 120, 44100)).toBe(5513);
    expect(quantizeLoopSample(10900, 120, 44100)).toBe(11025);
    expect(quantizeLoopSample(-50, 120, 44100)).toBe(0);
  });

  it('keeps four named tracks with independent mixer state', () => {
    const state = createLoopStation();
    expect(state.tracks).toHaveLength(4);
    expect(state.tracks.map((track) => track.id)).toEqual([
      'tanpura',
      'tala',
      'melody',
      'overdub',
    ]);
    expect(trackGainLinear(0)).toBe(1);
    expect(trackGainLinear(-6)).toBeCloseTo(0.501, 3);
    expect(trackGainLinear(60)).toBeCloseTo(Math.pow(10, 12 / 20), 6);
    expect(trackIsAudible(state.tracks[0], false)).toBe(true);
    expect(trackIsAudible({ ...state.tracks[0], muted: true }, false)).toBe(false);
    expect(trackIsAudible(state.tracks[1], true)).toBe(false);
    expect(trackIsAudible({ ...state.tracks[1], soloed: true }, true)).toBe(true);
  });
});

describe('loop mixing and overdub', () => {
  it('mixes audible tracks with gain and limits the result', () => {
    const { state, length } = filled();
    const mixed = mixLoopTracks(state.tracks, length);
    expect(mixed).toHaveLength(length);
    expect(mixed[0]).toBeCloseTo(0.2 + 0.1 - 0.15, 6);

    state.tracks[0].muted = true;
    const muted = mixLoopTracks(state.tracks, length);
    expect(muted[0]).toBeCloseTo(0.1 - 0.15, 6);

    state.tracks[1].soloed = true;
    const solo = mixLoopTracks(state.tracks, length);
    expect(solo[0]).toBeCloseTo(0.1, 6);

    state.tracks[1].gainDb = 12;
    const loud = mixLoopTracks([state.tracks[1]], length);
    expect(loud[0]).toBeLessThanOrEqual(1);
    expect(loud[0]).toBeCloseTo(0.1 * trackGainLinear(12), 6);
  });

  it('overdubs with wrap-around and clamps hot sums', () => {
    const base = new Float32Array([0.5, 0.5, 0.5, 0.5]);
    const input = new Float32Array([0.25, -0.25]);
    const mixed = overdubLoop(base, input, 3, 1);
    expect(Array.from(mixed)).toEqual([0.25, 0.5, 0.5, 0.75]);
    const hot = overdubLoop(new Float32Array([0.9]), new Float32Array([0.9]), 0, 1);
    expect(hot[0]).toBe(1);
    const fromScratch = overdubLoop(null, input, 0, 0.5);
    expect(Array.from(fromScratch)).toEqual([0.125, -0.125]);
  });

  it('pads and truncates clips to a new loop length', () => {
    expect(Array.from(trimLoop(new Float32Array([1, 2]), 4) ?? [])).toEqual([1, 2, 0, 0]);
    expect(Array.from(trimLoop(new Float32Array([1, 2, 3]), 2) ?? [])).toEqual([1, 2]);
    expect(trimLoop(null, 2)).toBeNull();
  });
});

describe('loop groove snapshots', () => {
  it('quantises clips into bounded 0..15 envelopes', () => {
    const clip = new Float32Array(1024);
    for (let i = 0; i < 512; i++) clip[i] = 0.5;
    for (let i = 512; i < 1024; i++) clip[i] = 0.05;
    const envelope = envelopeForClip(clip, 8)!;
    expect(envelope).toHaveLength(8);
    expect(envelope.slice(0, 4).every((value) => value === 15)).toBe(true);
    expect(envelope.slice(4).every((value) => value >= 0 && value < 15)).toBe(true);
    expect(envelopeForClip(new Float32Array(64), 8)).toEqual(new Array(8).fill(0));
    expect(envelopeForClip(null)).toBeNull();
  });

  it('snapshots track metadata and rebuilds a deterministic groove', () => {
    const { state } = filled();
    const pattern = loopPatternFromTracks(state.tracks, 120, 1, 44100, 16);
    expect(pattern).toMatchObject({ bpm: 120, bars: 1, sampleRate: 44100 });
    expect(pattern.tracks).toHaveLength(4);
    expect(pattern.tracks[0].envelope).not.toBeNull();
    expect(pattern.tracks[3].envelope).toBeNull();

    const length = loopLengthSamples(120, 1, 44100);
    const a = clipFromEnvelope('melody', [15, 0, 7, 0, 3], length, 44100)!;
    const b = clipFromEnvelope('melody', [15, 0, 7, 0, 3], length, 44100)!;
    expect(a).toHaveLength(length);
    expect(Array.from(a.slice(0, 256))).toEqual(Array.from(b.slice(0, 256)));
    let peak = 0;
    for (const value of a) {
      expect(Number.isFinite(value)).toBe(true);
      peak = Math.max(peak, Math.abs(value));
    }
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(0.6001);
    expect(clipFromEnvelope('tala', null, length, 44100)).toBeNull();
  });
});

describe('deterministic loop generators', () => {
  it('renders a bounded, repeatable tala loop', () => {
    const pattern = [1, 0, 0.5, 0, 1, 0, 0.5, 0];
    const a = renderTalaLoop(pattern, 96, 1, 44100);
    const b = renderTalaLoop(pattern, 96, 1, 44100);
    expect(a).toHaveLength(loopLengthSamples(96, 1, 44100));
    expect(Array.from(a.slice(0, 64))).toEqual(Array.from(b.slice(0, 64)));
    let peak = 0;
    for (const value of a) {
      expect(Number.isFinite(value)).toBe(true);
      peak = Math.max(peak, Math.abs(value));
    }
    expect(peak).toBeLessThanOrEqual(0.8001);
    expect(peak).toBeGreaterThan(0.5);
  });

  it('renders a deterministic melody confined to the loop length', () => {
    const a = renderMelodyLoop([0, 2, 4, 7], 60, 120, 1, 44100);
    const b = renderMelodyLoop([0, 2, 4, 7], 60, 120, 1, 44100);
    expect(a).toHaveLength(loopLengthSamples(120, 1, 44100));
    expect(Array.from(a.slice(2000, 2200))).toEqual(Array.from(b.slice(2000, 2200)));
    expect(a.some((value) => value !== 0)).toBe(true);
  });

  it('voices the melody as bansuri or sitar without changing the loop length', () => {
    const length = loopLengthSamples(120, 1, 44100);
    const piano = renderMelodyLoop([0, 2, 4, 7], 60, 120, 1, 44100, 'piano');
    const flute = renderMelodyLoop([0, 2, 4, 7], 60, 120, 1, 44100, 'bansuri');
    const strings = renderMelodyLoop([0, 2, 4, 7], 60, 120, 1, 44100, 'sitar');
    expect(flute).toHaveLength(length);
    expect(strings).toHaveLength(length);
    expect(Array.from(flute.slice(0, 512))).not.toEqual(Array.from(piano.slice(0, 512)));
    expect(Array.from(strings.slice(0, 512))).not.toEqual(Array.from(flute.slice(0, 512)));
    expect(flute.some((value) => value !== 0)).toBe(true);
    expect(strings.some((value) => value !== 0)).toBe(true);
  });
});

describe('lossless loop pack', () => {
  it('contains a 24-bit master, stems and a matching manifest', () => {
    const { state } = filled();
    const entries = buildLoopWavEntries({ state, bitDepth: 24, title: 'Test Loop' });
    const names = entries.map((entry) => entry.name);
    expect(names).toContain('master.wav');
    expect(names).toContain('stems/tanpura.wav');
    expect(names).toContain('stems/melody.wav');
    expect(names).not.toContain('stems/overdub.wav');
    expect(names).toContain('loop.json');
    expect(names).toContain('README.txt');

    const master = entries.find((entry) => entry.name === 'master.wav')!;
    const view = new DataView(master.data.buffer, master.data.byteOffset, master.data.byteLength);
    expect(String.fromCharCode(...master.data.subarray(0, 4))).toBe('RIFF');
    expect(view.getUint16(34, true)).toBe(24);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(44100);
    expect(view.getUint32(40, true)).toBe(88200 * 2 * 3);

    const manifest = JSON.parse(
      new TextDecoder().decode(entries.find((entry) => entry.name === 'loop.json')!.data),
    );
    expect(manifest).toMatchObject({
      schema: 'sonawave.loop.v1',
      bpm: 120,
      bars: 1,
      sampleRate: 44100,
      bitDepth: 24,
      lengthSamples: 88200,
      lengthSeconds: 2,
    });
    expect(manifest.tracks).toHaveLength(4);
    expect(manifest.tracks.filter((track: { captured: boolean }) => track.captured)).toHaveLength(3);
  });

  it('honours 16-bit export and produces a real ZIP container', () => {
    const { state } = filled();
    const entries = buildLoopWavEntries({ state, bitDepth: 16 });
    const master = entries.find((entry) => entry.name === 'master.wav')!;
    const view = new DataView(master.data.buffer, master.data.byteOffset, master.data.byteLength);
    expect(view.getUint16(34, true)).toBe(16);
    const pack = buildLoopWavPack({ state, bitDepth: 16 });
    expect(pack.length).toBeGreaterThan(1000);
    expect(String.fromCharCode(pack[0], pack[1])).toBe('PK');
  });
});
