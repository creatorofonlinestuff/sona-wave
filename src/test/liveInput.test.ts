import { describe, expect, it } from 'vitest';
import {
  LiveAudioInput,
  buildDemoStereo,
  getAudioContextConstructor,
  isSupportedAudioFile,
  isWebAudioSupported,
} from '../lib/audio/liveInput';

function file(name: string, type = ''): File {
  return new File([new Uint8Array([1, 2, 3, 4])], name, { type });
}

describe('live audio input guards', () => {
  it('reports Web Audio as unavailable in jsdom', () => {
    expect(getAudioContextConstructor()).toBeNull();
    expect(isWebAudioSupported()).toBe(false);
  });

  it('accepts the mandated audio formats and rejects others', () => {
    for (const name of ['loop.mp3', 'take.wav', 'master.flac', 'bed.ogg']) {
      expect(isSupportedAudioFile({ name })).toBe(true);
    }
    expect(isSupportedAudioFile({ name: 'notes.txt' })).toBe(false);
    expect(isSupportedAudioFile({ name: 'blob', type: 'audio/webm' })).toBe(true);
  });

  it('builds a finite stereo pair from a mono groove', () => {
    const groove = Float32Array.from({ length: 512 }, (_, i) => Math.sin(i / 12) * 0.7);
    const { left, right } = buildDemoStereo(groove);
    expect(left.length).toBe(512);
    expect(right.length).toBe(512);
    expect(left).not.toEqual(right);
    for (const value of right) {
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value)).toBeLessThanOrEqual(1);
    }
  });
});

describe('LiveAudioInput without Web Audio', () => {
  it('starts with a demo snapshot and no analysers', () => {
    const input = new LiveAudioInput();
    const snapshot = input.getSnapshot();
    expect(snapshot.source).toBe('demo');
    expect(snapshot.playing).toBe(false);
    expect(input.getAnalysers()).toBeNull();
    expect(input.getFrequencyData()).toBeNull();
    expect(input.getTimeDomain('mono')).toBeNull();
    expect(input.getSampleRate()).toBe(0);
    input.dispose();
  });

  it('returns null instead of throwing for demo playback', async () => {
    const input = new LiveAudioInput();
    await expect(input.selectDemo(new Float32Array(128), 22050)).resolves.toBeNull();
    await expect(input.playBuffer(new Float32Array(128), 22050)).resolves.toBe(false);
    input.dispose();
  });

  it('rejects unsupported files and returns null for valid ones without a context', async () => {
    const input = new LiveAudioInput();
    await expect(input.loadFile(file('notes.txt', 'text/plain'))).rejects.toThrow('Unsupported audio file');
    await expect(input.loadFile(file('loop.mp3', 'audio/mpeg'))).resolves.toBeNull();
    input.dispose();
  });

  it('returns null for microphone access when mediaDevices is missing', async () => {
    const input = new LiveAudioInput();
    await expect(input.enableMic()).resolves.toBeNull();
    input.dispose();
  });

  it('disposes idempotently', () => {
    const input = new LiveAudioInput();
    expect(() => {
      input.dispose();
      input.dispose();
    }).not.toThrow();
    expect(input.getSnapshot().playing).toBe(false);
  });
});
