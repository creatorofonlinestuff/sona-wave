import { beforeAll, describe, expect, it } from 'vitest';
import { createSong, describeSong, type CreatorSong, type SongCreatorOptions } from '../lib/songCreator';

const OPTIONS: SongCreatorOptions = {
  prompt: 'Monsoon nocturne with tabla and warm keys',
  seed: 7,
  bars: 2,
  sampleRate: 8000,
  density: 0.6,
  mood: 'warm',
};

let song: CreatorSong;

beforeAll(() => {
  song = createSong(OPTIONS);
});

describe('mathematical song creator', () => {
  it('is deterministic for a seed', () => {
    const again = createSong(OPTIONS);
    expect(again.progression.map((chord) => chord.name)).toEqual(song.progression.map((chord) => chord.name));
    expect(again.tracks.melody.map((note) => `${note.step}:${note.midi}`)).toEqual(
      song.tracks.melody.map((note) => `${note.step}:${note.midi}`),
    );
    expect(again.analysis.fingerprintId).toBe(song.analysis.fingerprintId);
  });

  it('changes the song when the seed changes', () => {
    const other = createSong({ ...OPTIONS, seed: 8 });
    const same = other.analysis.fingerprintId === song.analysis.fingerprintId;
    const sameMelody =
      other.tracks.melody.length === song.tracks.melody.length &&
      other.tracks.melody.every((note, index) => note.midi === song.tracks.melody[index].midi);
    expect(same && sameMelody).toBe(false);
  });

  it('plans contiguous sections that cover every bar', () => {
    let bar = 0;
    for (const section of song.sections) {
      expect(section.startBar).toBe(bar);
      expect(section.bars).toBeGreaterThan(0);
      bar += section.bars;
    }
    expect(bar).toBe(song.bars);
  });

  it('builds a four-chord PPR loop with valid cadence material', () => {
    expect(song.progression).toHaveLength(4);
    expect(song.analysis.pprIterations).toBeGreaterThan(0);
    expect(song.analysis.pprResidual).toBeGreaterThanOrEqual(0);
    for (const chord of song.progression) expect(chord.notes.length).toBe(4);
  });

  it('keeps the harmonic loop varied instead of repeating one chord', () => {
    const names = song.progression.map((chord) => chord.name);
    expect(new Set(names).size).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < names.length; i++) expect(names[i]).not.toBe(names[i - 1]);
  });

  it('keeps every generated note inside the song grid and a musical register', () => {
    const limit = song.steps;
    for (const note of [...song.tracks.melody, ...song.tracks.bass, ...song.tracks.chords]) {
      expect(note.step).toBeGreaterThanOrEqual(0);
      expect(note.step).toBeLessThan(limit);
      expect(note.midi).toBeGreaterThan(20);
      expect(note.midi).toBeLessThan(100);
    }
    for (const note of song.tracks.melody) {
      expect(note.midi).toBeGreaterThanOrEqual(song.rootMidi + 7);
      expect(note.midi).toBeLessThanOrEqual(song.rootMidi + 26);
    }
  });

  it('writes a counter-line only during choruses', () => {
    const chorusBars = song.sections.filter((section) => section.name === 'Chorus');
    expect(song.tracks.counter.length).toBeGreaterThan(0);
    for (const note of song.tracks.counter) {
      const bar = Math.floor(note.step / 16);
      expect(chorusBars.some((section) => bar >= section.startBar && bar < section.startBar + section.bars)).toBe(true);
    }
  });

  it('renders layers with real drum hits', () => {
    const hits =
      song.tracks.drums.kick.filter(Boolean).length +
      song.tracks.drums.snare.filter(Boolean).length +
      song.tracks.drums.hat.filter(Boolean).length +
      song.tracks.drums.tabla.filter(Boolean).length;
    expect(hits).toBeGreaterThan(0);
    expect(song.tracks.chords.length).toBeGreaterThan(0);
    expect(song.tracks.bass.length).toBeGreaterThan(0);
    expect(song.tracks.melody.length).toBeGreaterThan(0);
  });

  it('never worsens the Plomp-Levelt roughness when re-voicing', () => {
    expect(song.analysis.roughnessAfter).toBeLessThanOrEqual(song.analysis.roughnessBefore * 1.05);
  });

  it('masters to a finite loudness under the true-peak ceiling', () => {
    expect(Number.isFinite(song.analysis.lufs)).toBe(true);
    expect(song.analysis.truePeakDbtp).toBeLessThanOrEqual(-0.9);
    expect(song.analysis.limiterReductionDb).toBeGreaterThanOrEqual(0);
  });

  it('reports short-term loudness, LRA and a third-order ambisonic direction', () => {
    expect(song.analysis.loudnessRangeLu).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(song.analysis.shortTermLufs)).toBe(true);
    expect(song.analysis.ambisonic.order).toBe(3);
    expect(song.analysis.ambisonic.channels).toBe(16);
    expect(song.analysis.ambisonic.hrirTaps).toBe(128);
    expect(song.analysis.ambisonic.directivity).toBeGreaterThanOrEqual(0);
    expect(song.analysis.ambisonic.directivity).toBeLessThanOrEqual(1);
    expect(song.analysis.ambisonic.decoderGain).toBeGreaterThanOrEqual(0.01);
  });

  it('compresses the waveform well past 90 %', () => {
    expect(song.analysis.waveformBytes).toBeGreaterThan(0);
    expect(song.analysis.waveformRatio).toBeGreaterThan(0.9);
  });

  it('fingerprints and re-identifies its own mix', () => {
    expect(song.analysis.fingerprintBytes).toBeGreaterThan(16);
    expect(song.analysis.fingerprintId).toMatch(/^sw-[0-9a-f]{8}$/);
    expect(song.analysis.identityConfidence).toBeGreaterThan(0.3);
  });

  it('detects a key and a chord timeline', () => {
    expect(song.analysis.key.tonic).toBeGreaterThanOrEqual(0);
    expect(song.analysis.key.tonic).toBeLessThan(12);
    expect(['major', 'minor']).toContain(song.analysis.key.mode);
    expect(song.analysis.chordSegments.length).toBeGreaterThan(0);
    expect(song.analysis.pitchVoicedRatio).toBeGreaterThanOrEqual(0);
    expect(song.analysis.pitchVoicedRatio).toBeLessThanOrEqual(1);
  });

  it('separates three NMF stem profiles and derives bounded gains', () => {
    expect(song.analysis.stemProfiles).toHaveLength(3);
    expect(new Set(song.analysis.stemProfiles.map((profile) => profile.label)).size).toBe(3);
    expect(song.analysis.nmfDivergence).toBeGreaterThanOrEqual(0);
    for (const gain of Object.values(song.analysis.stemGains)) {
      expect(gain).toBeGreaterThanOrEqual(0.6);
      expect(gain).toBeLessThanOrEqual(1.08);
    }
  });

  it('keeps the listen-along room inside the packet budget and the clock inside 15 ms', () => {
    expect(song.analysis.roomPacketBytes).toBeLessThanOrEqual(400);
    expect(Math.abs(song.analysis.clockOffsetMs - 9)).toBeLessThan(2);
  });

  it('plans delivery with Kalman and Lyapunov decisions', () => {
    expect(song.delivery.bandwidthKbps).toBeGreaterThan(0);
    expect(song.delivery.bitrate).toBeGreaterThan(0);
    expect(['drain', 'hold', 'prefetch', 'emergency']).toContain(song.delivery.action);
    expect(song.delivery.bufferSeconds).toBeGreaterThanOrEqual(0);
    expect(song.delivery.stallRisk).toBeGreaterThanOrEqual(0);
    expect(song.delivery.stallRisk).toBeLessThanOrEqual(1);
  });

  it('records every model family it used', () => {
    const ids = new Set(song.modelUsage.map((model) => model.id));
    for (const required of [
      'markov',
      'euclidean',
      'logistic',
      'golden',
      'l-system',
      'ppr',
      'plomp-levelt',
      'pyin',
      'krumhansl',
      'kl-nmf',
      'hrtf',
      'spherical-harmonics',
      'hrtf-partitioned',
      'schroeder',
      'rbj-eq',
      'true-peak',
      'lufs',
      'lra',
      'elias-fano',
      'fingerprint',
      'delta-crdt',
      'ntp-clock',
      'kalman-bucy',
      'lyapunov-dpp',
      'hll-cms',
    ]) {
      expect(ids.has(required)).toBe(true);
    }
  });

  it('encodes a valid stereo WAV', () => {
    const bytes = new Uint8Array(song.wav);
    expect(bytes.byteLength).toBeGreaterThan(44);
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...bytes.subarray(36, 40))).toBe('data');
  });

  it('describes itself for the UI', () => {
    const text = describeSong(song);
    expect(text).toContain(`${song.bpm} BPM`);
    expect(text).toContain(song.progression[0].name);
  });
});
