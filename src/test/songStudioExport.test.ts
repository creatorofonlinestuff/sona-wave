import { describe, expect, it } from 'vitest';
import { clampStudioSong } from '../lib/songStudio';
import {
  STUDIO_PPQ,
  renderStudioWav,
  studioExportName,
  studioSongDurationSeconds,
  studioSongToMidi,
} from '../lib/songStudioExport';

const tiny = clampStudioSong({
  title: 'Morning Light',
  bpm: 120,
  scaleId: 'yaman',
  sections: [{ name: 'Verse', bars: 1, amplitude: 0.6, tension: 0.4, density: 0.5, hook: 0.5 }],
  tracks: [
    {
      id: 'flute',
      voice: 'bansuri',
      gainDb: 0,
      notes: [
        { step: 0, midi: 72, length: 1, velocity: 0.8 },
        { step: 2, midi: 74, length: 1, velocity: 0.7 },
      ],
    },
  ],
  lyrics: [{ section: 'Verse', text: 'morning light' }],
})!;

function findSequence(bytes: Uint8Array, needle: number[]): number {
  for (let index = 0; index + needle.length <= bytes.length; index++) {
    if (needle.every((value, offset) => bytes[index + offset] === value)) return index;
  }
  return -1;
}

describe('song studio MIDI export', () => {
  it('writes a type-1 SMF with tracks, tempo and lyric meta events', () => {
    const bytes = studioSongToMidi(tiny);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('MThd');
    const view = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(4)).toBe(6);
    expect(view.getUint16(8)).toBe(1);
    expect(view.getUint16(10)).toBe(2);
    expect(view.getUint16(12)).toBe(STUDIO_PPQ);
    expect(findSequence(bytes, [0x4d, 0x54, 0x72, 0x6b])).toBeGreaterThan(0);
    expect(findSequence(bytes, [0x90, 72, Math.round(0.8 * 127)])).toBeGreaterThan(0);

    const lyricAt = findSequence(bytes, [0xff, 0x05]);
    expect(lyricAt).toBeGreaterThan(0);
    const length = bytes[lyricAt + 2];
    const text = new TextDecoder().decode(bytes.slice(lyricAt + 3, lyricAt + 3 + length));
    expect(text).toBe('morning light');
  });
});

describe('song studio WAV export', () => {
  it('renders a valid 16-bit stereo RIFF with audible samples', async () => {
    const blob = await renderStudioWav(tiny, { sampleRate: 8000 });
    expect(blob.type).toBe('audio/wav');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...bytes.slice(8, 12))).toBe('WAVE');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint16(34, true)).toBe(16);
    const dataSize = view.getUint32(40, true);
    expect(dataSize).toBeGreaterThan(0);
    expect(dataSize).toBe(bytes.length - 44);
    let peak = 0;
    for (let offset = 44; offset + 1 < bytes.length; offset += 2) {
      peak = Math.max(peak, Math.abs(view.getInt16(offset, true)));
    }
    expect(peak).toBeGreaterThan(100);
    expect(studioSongDurationSeconds(tiny)).toBeCloseTo(2, 6);
  });

  it('supports 24-bit output', async () => {
    const blob = await renderStudioWav(tiny, { sampleRate: 8000, bitDepth: 24 });
    const view = new DataView(await blob.arrayBuffer());
    expect(view.getUint16(34, true)).toBe(24);
    expect(view.getUint32(40, true)).toBe(view.getUint16(32, true) * Math.ceil((2 + 1.2) * 8000));
  });

  it('names downloads from the song title', () => {
    expect(studioExportName(tiny, 'mid')).toBe('sonawave-morning-light.mid');
    expect(studioExportName(tiny, 'wav')).toBe('sonawave-morning-light.wav');
  });
});
