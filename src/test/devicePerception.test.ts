import { describe, expect, it } from 'vitest';
import type { StudioSong } from '../lib/songStudio';
import {
  DEVICE_IDS,
  DEVICE_PROFILES,
  applyDeviceToPartials,
  biquadResponse,
  deviceMagnitudeDb,
  deviceNoiseDb,
  deviceProfile,
  deviceResponseCurve,
  diagnoseDevice,
  missingFundamentalWeights,
  perceiveVoices,
  saturatePartials,
  shineFix,
  virtualFundamental,
} from '../lib/physics/devicePerception';

const SONG: StudioSong = {
  schema: 'sonawave.song.v1',
  title: 'Monsoon device test',
  prompt: '',
  bpm: 96,
  scaleId: 'yaman',
  rootMidi: 60,
  seed: 1,
  sections: [
    { name: 'Verse', bars: 4, amplitude: 0.4, tension: 0.4, density: 0.4, hook: 0.3 },
    { name: 'Chorus', bars: 4, amplitude: 0.7, tension: 0.6, density: 0.6, hook: 0.7 },
  ],
  tracks: [
    {
      id: 'bass',
      voice: 'bass',
      gainDb: -6,
      notes: [
        { step: 0, midi: 36, length: 4, velocity: 0.7 },
        { step: 4, midi: 43, length: 4, velocity: 0.7 },
      ],
    },
    {
      id: 'tanpura',
      voice: 'tanpura',
      gainDb: -14,
      notes: [{ step: 0, midi: 48, length: 8, velocity: 0.4 }],
    },
    {
      id: 'lead',
      voice: 'bansuri',
      gainDb: 0,
      notes: [
        { step: 0, midi: 72, length: 2, velocity: 0.8 },
        { step: 4, midi: 76, length: 2, velocity: 0.8 },
      ],
    },
    {
      id: 'strings',
      voice: 'sitar',
      gainDb: -4,
      notes: [{ step: 2, midi: 64, length: 2, velocity: 0.6 }],
    },
    {
      id: 'percussion',
      voice: 'percussion',
      gainDb: -8,
      notes: [{ step: 0, midi: 36, length: 1, velocity: 0.8 }],
    },
  ],
  lyrics: [{ section: 'Verse', text: 'Monsoon evening' }],
};

describe('playback device perception', () => {
  it('defines five real-world devices with a flat studio reference', () => {
    expect(DEVICE_IDS).toEqual(['phone', 'earbuds', 'laptop', 'car', 'studio']);
    for (const id of DEVICE_IDS) expect(DEVICE_PROFILES[id].label.length).toBeGreaterThan(3);
    for (const hz of [40, 100, 1000, 5000, 15000]) {
      expect(deviceMagnitudeDb('studio', hz)).toBeCloseTo(0, 9);
    }
    expect(deviceProfile('missing' as never).id).toBe('studio');
    expect(deviceResponseCurve('phone', [100, 1000, 3000])).toHaveLength(3);
  });

  it('models a phone speaker as a mono micro-driver', () => {
    const phone = DEVICE_PROFILES.phone;
    expect(phone.mono).toBe(true);
    expect(phone.stages.length).toBeGreaterThanOrEqual(4);
    expect(deviceMagnitudeDb('phone', 80)).toBeLessThan(-20);
    expect(deviceMagnitudeDb('phone', 3200)).toBeGreaterThan(3);
    expect(deviceMagnitudeDb('phone', 10000)).toBeLessThan(-1);
    expect(deviceMagnitudeDb('phone', 1000)).toBeGreaterThan(-6);
    expect(biquadResponse(phone.stages[0], 100)).toBeLessThan(biquadResponse(phone.stages[0], 1000));
  });

  it('models earbuds, laptop and car as distinct environments', () => {
    expect(deviceMagnitudeDb('earbuds', 90)).toBeGreaterThan(2);
    expect(deviceMagnitudeDb('earbuds', 5500)).toBeGreaterThan(3);
    expect(deviceMagnitudeDb('laptop', 100)).toBeLessThan(-6);
    expect(deviceMagnitudeDb('laptop', 650)).toBeGreaterThan(2);
    expect(deviceNoiseDb('car', 1000)).toBeGreaterThan(deviceNoiseDb('studio', 1000));
    expect(deviceNoiseDb('car', 250)).toBeGreaterThan(deviceNoiseDb('car', 1000));
  });

  it('weights missing-fundamental harmonics like the ear does', () => {
    const weights = missingFundamentalWeights(8);
    expect(weights[0].harmonic).toBe(2);
    expect(weights[weights.length - 1].harmonic).toBe(8);
    const total = weights.reduce((sum, component) => sum + component.weight, 0);
    expect(total).toBeCloseTo(1, 12);
    expect(weights[0].weight).toBeGreaterThan(weights[weights.length - 1].weight);
    const virtual = virtualFundamental([220, 330, 440, 550]);
    expect(virtual.hz).toBeCloseTo(110, 6);
    expect(virtual.score).toBeGreaterThan(0.2);
    expect(virtualFundamental([])).toEqual({ hz: 0, score: 0 });
  });

  it('adds bounded saturation harmonics', () => {
    const partials = [{ frequency: 100, levelDb: -6 }];
    const clean = saturatePartials(partials, 0);
    expect(clean).toEqual(partials);
    const driven = saturatePartials(partials, 0.5);
    expect(driven.length).toBeGreaterThan(clean.length);
    expect(driven[0].levelDb).toBeLessThanOrEqual(partials[0].levelDb);
    for (const harmonic of driven.slice(1)) {
      expect(harmonic.levelDb).toBeLessThan(driven[0].levelDb);
    }
    const shaped = applyDeviceToPartials('phone', partials);
    expect(shaped[0].levelDb).toBeLessThan(partials[0].levelDb);
  });

  it('ranks device loss for bass and vocal voices', () => {
    const bass = perceiveVoices([{ id: 'bass', fundamentalHz: 65.4, levelDb: 58 }], 'phone');
    const bassStudio = perceiveVoices([{ id: 'bass', fundamentalHz: 65.4, levelDb: 58 }], 'studio');
    expect(bass.voices[0].audibility).toBeLessThan(bassStudio.voices[0].audibility + 1e-9);
    expect(bass.overallDrift).toBeGreaterThan(0);
    expect(bass.voices[0].lossDb).toBeGreaterThanOrEqual(0);

    const vocal = perceiveVoices([{ id: 'vocal', fundamentalHz: 262, levelDb: 62 }], 'car');
    const vocalStudio = perceiveVoices([{ id: 'vocal', fundamentalHz: 262, levelDb: 62 }], 'studio');
    expect(vocal.voices[0].audibility).toBeLessThan(vocalStudio.voices[0].audibility);

    const crowded = perceiveVoices(
      [
        { id: 'a', fundamentalHz: 130.8, levelDb: 60 },
        { id: 'b', fundamentalHz: 164.8, levelDb: 60 },
        { id: 'c', fundamentalHz: 196, levelDb: 58 },
      ],
      'phone',
    );
    expect(crowded.monoCrowding).toBeGreaterThan(0);
    expect(crowded.voices.some((voice) => voice.maskedBy.length > 0)).toBe(true);
  });

  it('diagnoses each device in plain musical language', () => {
    const phone = diagnoseDevice(SONG, 'phone');
    expect(phone.length).toBeGreaterThan(0);
    expect(phone.some((finding) => finding.id === 'quiet-voices')).toBe(true);
    expect(phone.map((finding) => `${finding.title} ${finding.detail}`).join(' ')).not.toMatch(
      /Wasserstein|ERB|eigenvalue/i,
    );
    expect(diagnoseDevice(SONG, 'studio').some((finding) => finding.id === 'studio-reference')).toBe(true);
    expect(diagnoseDevice(SONG, 'car').some((finding) => finding.id === 'noise-floor')).toBe(true);
    const empty = diagnoseDevice({ ...SONG, tracks: [] }, 'phone');
    expect(empty[0].id).toBe('empty');
  });

  it('shines on phone without clipping or harming the studio mix', () => {
    const result = shineFix(SONG);
    expect(result.addedNotes).toBeGreaterThan(0);
    expect(result.bassAudibilityAfter).toBeGreaterThanOrEqual(result.bassAudibilityBefore - 1e-9);
    expect(result.summary.length).toBeGreaterThan(10);
    expect(result.song.sections).toEqual(SONG.sections);
    for (const track of result.song.tracks) {
      for (const note of track.notes) {
        expect(note.midi).toBeGreaterThanOrEqual(0);
        expect(note.midi).toBeLessThanOrEqual(127);
        expect(note.velocity).toBeGreaterThanOrEqual(0);
        expect(note.velocity).toBeLessThanOrEqual(1);
      }
    }
    const addedToBass = result.song.tracks
      .find((track) => track.voice === 'bass')!
      .notes.filter((note) => note.velocity <= 0.3 && note.midi >= 48);
    expect(addedToBass.length).toBeGreaterThan(0);
  });
});
