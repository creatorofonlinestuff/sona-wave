/**
 * Song Studio exports.
 *
 * MIDI: a Standard MIDI File (SMF type 1) with one track per studio voice,
 * a tempo map and lyric meta events (0xFF 0x05) at each section start.
 *
 * WAV: an OfflineAudioContext render of the whole arrangement - Bansuri and
 * Sitar are synthesised with the physical waveguide models, the modal room
 * response runs through a convolver, and progress is reported per track.
 * When OfflineAudioContext is unavailable (jsdom, older browsers) a pure JS
 * mixdown of the same voices produces the identical WAV container, so export
 * never dies on a missing audio context.
 */

import { MidiLyric, MidiNote, MidiTrack, encodeMidi } from './midi';
import { StudioSong, StudioVoice, midiToHz } from './songStudio';
import { WavBitDepth, encodeWavPcm } from './wav';
import { bodyModes, modalImpulseResponse } from './physics/modalBody';
import { jetDriveBore, waveguideString } from './physics/waveguideModels';
import { clamp } from './random';

export const STUDIO_PPQ = 480;
export const STUDIO_STEPS_PER_BAR = 4;

const VOICE_LABELS: Record<StudioVoice, string> = {
  bansuri: 'Bansuri',
  sitar: 'Sitar',
  piano: 'Keys',
  bass: 'Bass',
  percussion: 'Tabla',
  tanpura: 'Tanpura',
};

/** Absolute step of each section's first bar. */
export function sectionStartSteps(song: StudioSong): number[] {
  const starts: number[] = [];
  let step = 0;
  for (const section of song.sections) {
    starts.push(step);
    step += section.bars * STUDIO_STEPS_PER_BAR;
  }
  return starts;
}

export function studioSongToMidi(song: StudioSong): Uint8Array {
  const starts = sectionStartSteps(song);
  const tracks: MidiTrack[] = song.tracks.map((track, index) => ({
    name: VOICE_LABELS[track.voice] ?? track.voice,
    channel: track.voice === 'percussion' ? 9 : index % 16,
    notes: track.notes.map(
      (note): MidiNote => ({
        midi: note.midi,
        startTick: note.step * STUDIO_PPQ,
        durationTicks: Math.max(1, note.length) * STUDIO_PPQ,
        velocity: Math.round(clamp(note.velocity, 0.02, 1) * 127),
      }),
    ),
  }));
  const lyrics: MidiLyric[] = song.lyrics.map((line) => {
    const index = song.sections.findIndex(
      (section) => section.name.toLowerCase() === line.section.toLowerCase(),
    );
    return { tick: (index >= 0 ? starts[index] : 0) * STUDIO_PPQ, text: line.text };
  });
  return encodeMidi(tracks, song.bpm, STUDIO_PPQ, undefined, lyrics);
}

export function studioSongLengthSteps(song: StudioSong): number {
  return Math.max(
    STUDIO_STEPS_PER_BAR,
    song.sections.reduce((sum, section) => sum + section.bars * STUDIO_STEPS_PER_BAR, 0),
  );
}

export function studioSongDurationSeconds(song: StudioSong): number {
  return (studioSongLengthSteps(song) * 60) / Math.max(20, song.bpm);
}

interface ScheduledNote {
  start: number;
  seconds: number;
  midi: number;
  velocity: number;
  voice: StudioVoice;
  trackIndex: number;
}

function flattenNotes(song: StudioSong): ScheduledNote[] {
  const secondsPerStep = 60 / Math.max(20, song.bpm);
  const notes: ScheduledNote[] = [];
  song.tracks.forEach((track, trackIndex) => {
    for (const note of track.notes) {
      notes.push({
        start: note.step * secondsPerStep,
        seconds: Math.max(0.05, note.length * secondsPerStep),
        midi: note.midi,
        velocity: clamp(note.velocity, 0.02, 1),
        voice: track.voice,
        trackIndex,
      });
    }
  });
  return notes.sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** Short deterministic tone for the non-physical voices. */
function simpleTone(
  frequency: number,
  seconds: number,
  sampleRate: number,
  shape: 'sine' | 'triangle' | 'noise',
  velocity: number,
): Float32Array {
  const length = Math.max(1, Math.floor(seconds * sampleRate));
  const output = new Float32Array(length);
  const decay = Math.exp(-3 / Math.max(0.1, seconds));
  let envelope = 0.35 + velocity * 0.5;
  let phase = 0;
  let noiseState = 1;
  for (let i = 0; i < length; i++) {
    phase += (2 * Math.PI * frequency) / sampleRate;
    let sample: number;
    if (shape === 'noise') {
      noiseState = (noiseState * 1103515245 + 12345) >>> 0;
      sample = (noiseState / 4294967296) * 2 - 1;
    } else if (shape === 'triangle') {
      sample = (2 / Math.PI) * Math.asin(Math.sin(phase));
    } else {
      sample = Math.sin(phase);
    }
    output[i] = sample * envelope;
    envelope *= decay;
  }
  return output;
}

/** One voice's samples for one note, using the physics models where they fit. */
export function synthesizeStudioNote(
  voice: StudioVoice,
  midi: number,
  seconds: number,
  sampleRate: number,
  velocity = 0.7,
): Float32Array {
  const frequency = midiToHz(midi);
  const duration = Math.min(4, Math.max(0.05, seconds));
  switch (voice) {
    case 'bansuri':
      return jetDriveBore({
        frequency,
        sampleRate,
        duration,
        pressure: 0.75 + velocity * 0.8,
        amplitude: 0.6,
      });
    case 'sitar':
      return waveguideString({
        frequency,
        sampleRate,
        duration,
        damping: 0.997,
        brightness: 0.72,
        stiffness: 0.5,
        amplitude: 0.6,
      });
    case 'tanpura':
      return waveguideString({
        frequency,
        sampleRate,
        duration,
        damping: 0.9985,
        brightness: 0.4,
        stiffness: 0.12,
        amplitude: 0.45,
      });
    case 'bass':
      return simpleTone(frequency, duration, sampleRate, 'sine', velocity);
    case 'piano':
      return simpleTone(frequency, duration, sampleRate, 'triangle', velocity);
    case 'percussion':
    default:
      return simpleTone(180, Math.min(0.25, duration), sampleRate, 'noise', velocity);
  }
}

export interface StudioRenderOptions {
  sampleRate?: number;
  bitDepth?: WavBitDepth;
  onProgress?: (ratio: number, label: string) => void;
}

export interface StudioPcm {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

function normalizeStereo(left: Float32Array, right: Float32Array, target = 0.89): void {
  let peak = 0;
  for (let i = 0; i < left.length; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  if (peak <= 1e-6) return;
  const scale = target / peak;
  for (let i = 0; i < left.length; i++) {
    left[i] *= scale;
    right[i] *= scale;
  }
}

/** Mix one mono buffer into the stereo bus with equal-power panning. */
function mixInto(
  left: Float32Array,
  right: Float32Array,
  source: Float32Array,
  offset: number,
  midi: number,
  gain: number,
): void {
  const pan = clamp((midi - 60) / 60, -0.6, 0.6);
  const leftGain = Math.cos(((pan + 1) * Math.PI) / 4) * gain;
  const rightGain = Math.sin(((pan + 1) * Math.PI) / 4) * gain;
  for (let i = 0; i < source.length; i++) {
    const index = offset + i;
    if (index < 0 || index >= left.length) continue;
    left[index] += source[i] * leftGain;
    right[index] += source[i] * rightGain;
  }
}

/** Light early-reflection pass standing in for the room when Web Audio is absent. */
function applyEarlyReflections(left: Float32Array, right: Float32Array, sampleRate: number): void {
  const taps: Array<[number, number]> = [
    [Math.round(sampleRate * 0.011), 0.32],
    [Math.round(sampleRate * 0.019), -0.22],
    [Math.round(sampleRate * 0.029), 0.14],
  ];
  for (const [delay, gain] of taps) {
    for (let i = left.length - 1; i >= delay; i--) {
      left[i] += left[i - delay] * gain;
      right[i] += right[i - delay] * gain * 0.9;
    }
  }
}

function pureMixdown(song: StudioSong, sampleRate: number, onProgress?: StudioRenderOptions['onProgress']): StudioPcm {
  const duration = studioSongDurationSeconds(song) + 1.2;
  const length = Math.max(1, Math.ceil(duration * sampleRate));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const notes = flattenNotes(song);
  notes.forEach((note, index) => {
    const samples = synthesizeStudioNote(note.voice, note.midi, note.seconds, sampleRate, note.velocity);
    mixInto(left, right, samples, Math.round(note.start * sampleRate), note.midi, note.velocity * 0.7);
    if (onProgress && (index % 16 === 0 || index === notes.length - 1)) {
      onProgress(0.8 * ((index + 1) / Math.max(1, notes.length)), `Mixing ${VOICE_LABELS[note.voice]}`);
    }
  });
  applyEarlyReflections(left, right, sampleRate);
  normalizeStereo(left, right);
  onProgress?.(1, 'Ready');
  return { left, right, sampleRate };
}

/**
 * Render the full arrangement. Prefers a real OfflineAudioContext graph with
 * a modal room convolver; falls back to the pure mixdown when unavailable.
 */
export async function renderStudioPcm(
  song: StudioSong,
  options: StudioRenderOptions = {},
): Promise<StudioPcm> {
  const sampleRate = Math.max(8000, Math.min(96000, Math.round(options.sampleRate ?? 44100)));
  const OfflineCtor =
    typeof window !== 'undefined'
      ? (window.OfflineAudioContext ??
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext)
      : undefined;
  if (!OfflineCtor) return pureMixdown(song, sampleRate, options.onProgress);

  const duration = studioSongDurationSeconds(song) + 1.2;
  const context = new OfflineCtor(2, Math.ceil(duration * sampleRate), sampleRate);
  const master = context.createGain();
  master.gain.value = 0.85;
  const convolver = context.createConvolver();
  const room = modalImpulseResponse(bodyModes('room-intimate'), {
    sampleRate,
    duration: 1.4,
    seed: song.seed,
    amplitude: 0.5,
  });
  const roomBuffer = context.createBuffer(1, Math.max(1, room.length), sampleRate);
  roomBuffer.copyToChannel(room, 0);
  convolver.buffer = roomBuffer;
  const dry = context.createGain();
  dry.gain.value = 0.8;
  const wet = context.createGain();
  wet.gain.value = 0.35;
  master.connect(dry).connect(context.destination);
  master.connect(convolver).connect(wet).connect(context.destination);

  const notes = flattenNotes(song);
  notes.forEach((note, index) => {
    const samples = synthesizeStudioNote(note.voice, note.midi, note.seconds, sampleRate, note.velocity);
    const buffer = context.createBuffer(1, Math.max(1, samples.length), sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = note.velocity * 0.6;
    const panner = context.createStereoPanner();
    panner.pan.value = clamp((note.midi - 60) / 60, -0.6, 0.6);
    source.connect(gain).connect(panner).connect(master);
    source.start(note.start);
    if (options.onProgress && (index % 16 === 0 || index === notes.length - 1)) {
      options.onProgress(0.8 * ((index + 1) / Math.max(1, notes.length)), `Mixing ${VOICE_LABELS[note.voice]}`);
    }
  });
  options.onProgress?.(0.85, 'Rendering');
  const rendered = await context.startRendering();
  const left = rendered.getChannelData(0).slice();
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1).slice() : left.slice();
  normalizeStereo(left, right);
  options.onProgress?.(1, 'Ready');
  return { left, right, sampleRate };
}

export async function renderStudioWav(
  song: StudioSong,
  options: StudioRenderOptions = {},
): Promise<Blob> {
  const pcm = await renderStudioPcm(song, options);
  const buffer = encodeWavPcm([pcm.left, pcm.right], pcm.sampleRate, options.bitDepth ?? 16);
  return new Blob([buffer], { type: 'audio/wav' });
}

export function studioExportName(song: StudioSong, extension: 'mid' | 'wav'): string {
  const slug =
    song.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 40) || 'song-studio';
  return `sonawave-${slug}.${extension}`;
}
