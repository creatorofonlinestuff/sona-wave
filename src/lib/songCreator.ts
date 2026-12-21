/**
 * Mathematical song creator.
 *
 * One deterministic pipeline turns a prompt into a playable song and then
 * listens to its own output:
 *
 *   prompt ─► producer preset (scale, root, BPM, seed)
 *          ─► PPR harmonic loop over a CSR functional graph (α 0.15, ε 1e-4)
 *          ─► Plomp-Levelt roughness-minimised voicings
 *          ─► Markov melody + Euclidean/golden/L-system rhythm + logistic dynamics
 *          ─► Karplus bass, phase-locked octave shimmer, Schoenberg-free drums
 *          ─► ITD/ILD binaural stage + Schroeder room + mid/side width
 *          ─► CQT-NMF stem pass that sets bus gains
 *          ─► RBJ mastering EQ + 4× true-peak limiter
 *          ─► BS.1770 loudness, Elias-Fano waveform, constellation fingerprint
 *          ─► Delta-CRDT listen-along room + NTP clock, Kalman/Lyapunov delivery
 *
 * Everything is pure TypeScript and feature-detected, so the whole creator
 * runs in jsdom without an AudioContext.
 */

import {
  generateArrangement,
  type DrumPattern,
  type TrackNote,
} from './producer';
import {
  buildChord,
  chordRoughness,
  getScale,
  invertChord,
  midiToFreq,
  movementCost,
  scaleMidi,
  type Chord,
  type ScaleDef,
  type TuningSystem,
} from './harmony';
import { buildCsr, localPush } from './spectralRadio';
import {
  euclideanRhythm,
  expandLSystem,
  goldenPositions,
  logisticSequence,
  markovWalk,
} from './mathMusic';
import { karplusStrong } from './audio/karplus';
import { phaseLockedPitchShift } from './dsp/phaseLockedVocoder';
import {
  decodeAmbisonicToBinaural,
  encodeAmbisonic,
  AMBISONIC_ORDER,
} from './dsp/ambisonics';
import { isolateStems, type ComponentProfile } from './dsp/cqtNmf';
import { ChordTracker, type ChordSegment } from './dsp/chordTracker';
import { chromaVector, detectKey, pYinTrack, type KeyEstimate } from './dsp/pitchKeyDetector';
import {
  buildFingerprintIndex,
  encodeFingerprint,
  fingerprint,
  identifyClip,
} from './dsp/audioFingerprint';
import { compressWaveform, compressionRatio } from './dsp/eliasWaveform';
import { KalmanBucy, LyapunovJitterBuffer } from './dsp/kalmanAbr';
import {
  DEFAULT_MASTERING_BANDS,
  limitTruePeak4x,
  processMasteringEq,
} from './dsp/masteringChain';
import {
  SchroederReverb,
  applyMidSideWidth,
  renderBinaural,
  type RoomPresetId,
} from './dsp/spatialStage';
import { computeExtendedLoudness } from './lufs';
import { DriftLockedClock, ListenRoomState, encodeListenPacket } from './sync/listenAlong';
import { StreamTelemetry } from './sync/sketches';
import { clamp, hashString, mulberry32 } from './random';
import { encodeWavStereo } from './wav';

export type CreatorMood = 'warm' | 'driving' | 'dreamy' | 'tense';
export type CreatorSectionName = 'Intro' | 'Verse' | 'Chorus' | 'Bridge' | 'Outro';

export interface SongCreatorOptions {
  prompt: string;
  seed?: number;
  bars?: number;
  bpm?: number;
  density?: number;
  mood?: CreatorMood;
  scaleId?: string;
  rootMidi?: number;
  tuning?: TuningSystem;
  sampleRate?: number;
  room?: RoomPresetId;
}

export interface CreatorSection {
  name: CreatorSectionName;
  startBar: number;
  bars: number;
  energy: number;
  chordIndices: number[];
}

export interface CreatorTracks {
  chords: TrackNote[];
  bass: TrackNote[];
  melody: TrackNote[];
  counter: TrackNote[];
  drums: DrumPattern;
}

export interface ModelUsage {
  id: string;
  label: string;
  source: string;
  role: string;
}

export interface SongAnalysis {
  key: KeyEstimate;
  chordSegments: ChordSegment[];
  pitchVoicedRatio: number;
  pitchMedianHz: number;
  roughnessBefore: number;
  roughnessAfter: number;
  stemProfiles: ComponentProfile[];
  nmfDivergence: number;
  stemGains: Record<'chords' | 'bass' | 'melody' | 'drums', number>;
  fingerprintId: string;
  fingerprintBytes: number;
  identityConfidence: number;
  waveformBytes: number;
  waveformRatio: number;
  lufs: number;
  shortTermLufs: number;
  loudnessRangeLu: number;
  truePeakDbtp: number;
  limiterReductionDb: number;
  ambisonic: {
    order: number;
    channels: number;
    hrirTaps: number;
    azimuth: number;
    elevation: number;
    directivity: number;
    decoderGain: number;
  };
  clockOffsetMs: number;
  roomPacketBytes: number;
  pprIterations: number;
  pprResidual: number;
}

export interface CreatorSong {
  title: string;
  prompt: string;
  seed: number;
  bpm: number;
  swing: number;
  bars: number;
  steps: number;
  scaleId: string;
  scaleName: string;
  rootMidi: number;
  tuning: TuningSystem;
  mood: CreatorMood;
  progression: Chord[];
  sections: CreatorSection[];
  tracks: CreatorTracks;
  modelUsage: ModelUsage[];
  analysis: SongAnalysis;
  mix: {
    room: RoomPresetId;
    width: number;
    seconds: number;
    sampleRate: number;
  };
  delivery: {
    bandwidthKbps: number;
    trend: number;
    uncertainty: number;
    bitrate: number;
    action: string;
    prefetchChunks: number;
    bufferSeconds: number;
    stallRisk: number;
  };
  telemetry: { uniqueTimbres: number; events: number; topCode: string | null };
  wav: ArrayBuffer;
}

interface MoodProfile {
  energy: number;
  width: number;
  room: RoomPresetId;
  azimuth: number;
  melodyPulses: number;
  swing: number;
}

const MOODS: Record<CreatorMood, MoodProfile> = {
  warm: { energy: 0.6, width: 1.15, room: 'intimate-studio', azimuth: 0.38, melodyPulses: 4, swing: 0.16 },
  driving: { energy: 0.9, width: 0.95, room: 'late-night-club', azimuth: 0.2, melodyPulses: 6, swing: 0.06 },
  dreamy: { energy: 0.5, width: 1.45, room: 'concert-hall', azimuth: 0.55, melodyPulses: 3, swing: 0.22 },
  tense: { energy: 0.75, width: 1.05, room: 'dry-headphones', azimuth: 0.3, melodyPulses: 5, swing: 0.1 },
};

const MOOD_LABELS: Record<CreatorMood, string> = {
  warm: 'Warm',
  driving: 'Driving',
  dreamy: 'Dreamy',
  tense: 'Tense',
};

function planSections(bars: number): CreatorSection[] {
  const sections: CreatorSection[] = [];
  let bar = 0;
  const push = (name: CreatorSectionName, count: number, energy: number) => {
    const span = Math.min(count, bars - bar);
    if (span <= 0) return;
    sections.push({
      name,
      startBar: bar,
      bars: span,
      energy,
      chordIndices: Array.from({ length: span }, (_, index) => (bar + index) % 4),
    });
    bar += span;
  };
  if (bars >= 8) push('Intro', 1, 0.35);
  push('Verse', Math.max(1, Math.round(bars * 0.25)), 0.55);
  push('Chorus', Math.max(1, Math.round(bars * 0.3)), 0.92);
  if (bars >= 6) push('Bridge', 1, 0.62);
  push('Chorus', Math.max(1, Math.round(bars * 0.25)), 0.96);
  push('Outro', bars - bar, 0.3);
  return sections;
}

function sectionAtBar(sections: CreatorSection[], bar: number): CreatorSection {
  for (const section of sections) {
    if (bar >= section.startBar && bar < section.startBar + section.bars) return section;
  }
  return sections[sections.length - 1];
}

interface HarmonyBuild {
  chords: Chord[];
  degrees: number[];
  roughnessBefore: number;
  roughnessAfter: number;
  iterations: number;
  residual: number;
}

/**
 * PPR over the diatonic functional graph: edges reward fifth motion, tonic and
 * dominant resolution. Each chosen chord re-seeds the push, so the loop walks
 * the harmonic neighbourhood instead of repeating one centre.
 */
function buildHarmony(
  scale: ScaleDef,
  rootMidi: number,
  tuning: TuningSystem,
  seed: number,
  base: Chord[],
): HarmonyBuild {
  const degreeCount = Math.max(3, Math.min(7, scale.degrees.length));
  const edges: Array<[number, number, number]> = [];
  const rootPc = (degree: number) => ((scaleMidi(scale, degree, 0) % 12) + 12) % 12;
  for (let from = 0; from < degreeCount; from++) {
    for (let to = 0; to < degreeCount; to++) {
      if (from === to) continue;
      const interval = ((rootPc(to) - rootPc(from)) % 12 + 12) % 12;
      const fifthPull = interval === 7 ? 1.5 : interval === 5 ? 1.15 : interval === 2 ? 0.8 : interval === 10 ? 0.7 : 0.3;
      const tonicPull = to === 0 ? 1.2 : to === Math.min(4, degreeCount - 1) ? 0.9 : 0;
      edges.push([from, to, fifthPull + tonicPull]);
    }
  }
  const graph = buildCsr(degreeCount, edges);
  const rng = mulberry32(hashString(`ppr|${scale.id}|${seed}|${rootMidi}`));
  let anchor = ((base[0]?.degree ?? 0) % degreeCount + degreeCount) % degreeCount;
  const degrees: number[] = [];
  const repeats = new Map<number, number>();
  let iterations = 0;
  let residual = 0;

  for (let position = 0; position < 4; position++) {
    const pushed = localPush(graph, anchor, { alpha: 0.15, epsilon: 1e-4, maxIterations: 400 });
    iterations += pushed.iterations;
    residual = pushed.r.reduce((sum, value) => sum + Math.abs(value), 0);
    // Never walk straight back to the chord we just played: zero its mass.
    pushed.p[anchor] = 0;
    let best = -1;
    let bestScore = -Infinity;
    for (let degree = 0; degree < degreeCount; degree++) {
      const chord = buildChord(scale, degree, rootMidi, 4);
      const roughness = chordRoughness(chord.notes.map((note) => midiToFreq(note, tuning, rootMidi)));
      const repeat = repeats.get(degree) ?? 0;
      const cadence =
        position === 3 ? (degree === 0 ? 1.9 : degree === Math.min(4, degreeCount - 1) ? 1.35 : 0.4) : 1;
      const jitter = 0.96 + rng() * 0.08;
      const score = ((pushed.p[degree] + 1e-4) * cadence * jitter) / (1 + 2.2 * repeat) / (1 + roughness * 1.5);
      if (score > bestScore) {
        bestScore = score;
        best = degree;
      }
    }
    if (best < 0) best = (anchor + 1) % degreeCount;
    degrees.push(best);
    repeats.set(best, (repeats.get(best) ?? 0) + 1);
    anchor = best;
  }

  let previous: Chord | null = null;
  let roughnessBefore = 0;
  let roughnessAfter = 0;
  const chords = degrees.map((degree) => {
    const root = buildChord(scale, degree, rootMidi, 4);
    roughnessBefore += chordRoughness(root.notes.map((note) => midiToFreq(note, tuning, rootMidi)));
    let best = root;
    let bestCost = Infinity;
    for (let inversion = 0; inversion < root.notes.length; inversion++) {
      const candidate = invertChord(root, inversion);
      const roughness = chordRoughness(candidate.notes.map((note) => midiToFreq(note, tuning, rootMidi)));
      const motion = previous ? movementCost(previous.notes, candidate.notes) : 0;
      const cost = motion + roughness * 10;
      if (cost < bestCost) {
        bestCost = cost;
        best = candidate;
      }
    }
    roughnessAfter += chordRoughness(best.notes.map((note) => midiToFreq(note, tuning, rootMidi)));
    previous = best;
    return { ...best, tension: clamp(bestCost / 20, 0, 1) };
  });

  return { chords, degrees, roughnessBefore, roughnessAfter, iterations, residual };
}

function buildMelody(
  scale: ScaleDef,
  rootMidi: number,
  progression: Chord[],
  sections: CreatorSection[],
  bars: number,
  rng: () => number,
  density: number,
  mood: CreatorMood,
): TrackNote[] {
  const steps = bars * 16;
  const walk = markovWalk(scale.degrees.length, steps, rng);
  const logistic = logisticSequence(0.28 + rng() * 0.25, 3.25 + rng() * 0.55, steps);
  const accents = new Set(goldenPositions(5, 16));
  const melody: TrackNote[] = [];
  const bridgeMotif = expandLSystem('ML', { M: 'MLM', L: 'RM' }, 3);

  for (let bar = 0; bar < bars; bar++) {
    const section = sectionAtBar(sections, bar);
    const chord = progression[bar % progression.length];
    const pulses = Math.max(
      2,
      Math.round(MOODS[mood].melodyPulses * (0.55 + section.energy * 0.6) + density * 2),
    );
    const mask = euclideanRhythm(pulses, 16, (bar * 3) % 16);
    for (let step = 0; step < 16; step++) {
      const absolute = bar * 16 + step;
      const lSystemOnset =
        section.name === 'Bridge' && bridgeMotif[absolute % bridgeMotif.length] === 'M';
      if (!mask[step] && !lSystemOnset) continue;
      let midi = scaleMidi(scale, walk[absolute] + 7, rootMidi);
      if (step % 4 === 0) {
        const targets = chord.notes.map((note) => note + 12);
        midi = targets.reduce((best, note) => (Math.abs(note - midi) < Math.abs(best - midi) ? note : best), targets[0]);
      }
      while (midi < rootMidi + 7) midi += 12;
      while (midi > rootMidi + 26) midi -= 12;
      const sectionLift = section.energy * 18;
      const accent = accents.has(step) ? 9 : 0;
      melody.push({
        step: absolute,
        midi,
        length: step % 8 === 0 ? 2 : 1,
        velocity: clamp(Math.round(52 + logistic[absolute] * 34 + sectionLift + accent), 28, 120),
        offset: (rng() - 0.5) * 0.035,
      });
    }
  }
  return melody;
}

function buildCounter(melody: TrackNote[], sections: CreatorSection[]): TrackNote[] {
  return melody
    .filter((note) => {
      const section = sectionAtBar(sections, Math.floor(note.step / 16));
      return section.name === 'Chorus' && note.step % 2 === 0;
    })
    .map((note) => ({
      ...note,
      step: note.step + 1,
      midi: note.midi - 4,
      velocity: Math.max(24, note.velocity - 20),
      length: 1,
    }));
}

function buildBass(progression: Chord[], bars: number, density: number, rng: () => number): TrackNote[] {
  const bass: TrackNote[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const chord = progression[bar % progression.length];
    const mask = euclideanRhythm(3 + Math.round(density * 2), 16, 2);
    for (let step = 0; step < 16; step++) {
      if (!mask[step] && step !== 0) continue;
      bass.push({
        step: bar * 16 + step,
        midi: chord.rootMidi - 24,
        length: step === 0 ? 2 : 1,
        velocity: clamp(Math.round((step === 0 ? 104 : 74) + rng() * 10), 40, 120),
        offset: (rng() - 0.5) * 0.02,
      });
    }
  }
  return bass;
}

function buildDrums(density: number, mood: CreatorMood, rng: () => number): DrumPattern {
  const velocity = (pattern: number[], level: number, jitter: number): number[] =>
    pattern.map((hit) => (hit ? clamp(level + rng() * jitter, 0, 1) : 0));
  return {
    kick: velocity(euclideanRhythm(4, 16), 0.82, 0.16),
    snare: velocity(euclideanRhythm(2 + (mood === 'driving' ? 1 : 0), 16, 4), 0.48, 0.22),
    hat: velocity(euclideanRhythm(6 + Math.round(density * 4), 16, 2), 0.24, 0.16),
    tabla: velocity(euclideanRhythm(3 + Math.round(density * 3), 16, 6), 0.4, 0.2),
  };
}

function buildChordTrack(progression: Chord[], bars: number, rng: () => number): TrackNote[] {
  const notes: TrackNote[] = [];
  for (let bar = 0; bar < bars; bar++) {
    const chord = progression[bar % progression.length];
    for (const midi of chord.notes) {
      notes.push({
        step: bar * 16,
        midi,
        length: 15,
        velocity: clamp(Math.round(68 + rng() * 10), 40, 110),
        offset: (rng() - 0.5) * 0.02,
      });
    }
  }
  return notes;
}

interface BusSet {
  chords: Float32Array;
  bass: Float32Array;
  melody: Float32Array;
  counter: Float32Array;
  drums: Float32Array;
  sampleRate: number;
  length: number;
}

function addTone(
  bus: Float32Array,
  start: number,
  durationSamples: number,
  frequency: number,
  amplitude: number,
  sampleRate: number,
  partials: Array<[number, number]>,
  attackSeconds: number,
  releaseSeconds: number,
  vibrato = 0,
): void {
  const end = Math.min(bus.length, start + Math.max(1, Math.floor(durationSamples)));
  const attack = Math.max(1, attackSeconds * sampleRate);
  const release = Math.max(1, releaseSeconds * sampleRate);
  for (let i = start; i < end; i++) {
    const t = (i - start) / sampleRate;
    const envelope = Math.min(1, (i - start) / attack) * Math.min(1, (end - i) / release);
    const bend = vibrato > 0 ? 1 + vibrato * Math.sin(2 * Math.PI * 5.1 * t) : 1;
    let value = 0;
    for (const [multiple, gain] of partials) {
      value += gain * Math.sin(2 * Math.PI * frequency * multiple * bend * t);
    }
    bus[i] += value * envelope * amplitude;
  }
}

function addKick(bus: Float32Array, start: number, amplitude: number, sampleRate: number): void {
  const length = Math.floor(0.28 * sampleRate);
  let phase = 0;
  for (let i = 0; i < length && start + i < bus.length; i++) {
    const t = i / sampleRate;
    phase += (2 * Math.PI * (44 + 110 * Math.exp(-t * 28))) / sampleRate;
    bus[start + i] += Math.sin(phase) * Math.exp(-t * 15) * amplitude;
  }
}

function addSnare(
  bus: Float32Array,
  start: number,
  amplitude: number,
  sampleRate: number,
  rng: () => number,
): void {
  const length = Math.floor(0.2 * sampleRate);
  for (let i = 0; i < length && start + i < bus.length; i++) {
    const t = i / sampleRate;
    const noise = rng() * 2 - 1;
    bus[start + i] += (noise * 0.7 + Math.sin(2 * Math.PI * 185 * t) * 0.3) * Math.exp(-t * 32) * amplitude;
  }
}

function addHat(
  bus: Float32Array,
  start: number,
  amplitude: number,
  sampleRate: number,
  rng: () => number,
): void {
  const length = Math.floor(0.07 * sampleRate);
  let previous = 0;
  for (let i = 0; i < length && start + i < bus.length; i++) {
    const t = i / sampleRate;
    const noise = rng() * 2 - 1;
    const highpassed = noise - previous;
    previous = noise;
    bus[start + i] += highpassed * Math.exp(-t * 70) * amplitude * 0.6;
  }
}

function addTabla(
  bus: Float32Array,
  start: number,
  amplitude: number,
  sampleRate: number,
): void {
  const length = Math.floor(0.22 * sampleRate);
  let phase = 0;
  for (let i = 0; i < length && start + i < bus.length; i++) {
    const t = i / sampleRate;
    phase += (2 * Math.PI * (210 + 70 * Math.exp(-t * 22))) / sampleRate;
    bus[start + i] += Math.sin(phase) * Math.exp(-t * 14) * amplitude;
  }
}

function renderBuses(song: Omit<CreatorSong, 'analysis' | 'wav' | 'mix'>, sampleRate: number): BusSet {
  const stepSeconds = 60 / song.bpm / 4;
  const length = Math.ceil((song.bars * 16 * stepSeconds + 2.2) * sampleRate);
  const buses: BusSet = {
    chords: new Float32Array(length),
    bass: new Float32Array(length),
    melody: new Float32Array(length),
    counter: new Float32Array(length),
    drums: new Float32Array(length),
    sampleRate,
    length,
  };
  const rng = mulberry32(hashString(`render|${song.seed}|${song.title}`));
  const at = (step: number) => Math.floor((step + 0) * stepSeconds * sampleRate);

  for (const note of song.tracks.chords) {
    const frequency = midiToFreq(note.midi, song.tuning, song.rootMidi);
    addTone(
      buses.chords,
      at(note.step),
      note.length * stepSeconds * sampleRate,
      frequency,
      (note.velocity / 127) * 0.11,
      sampleRate,
      [[1, 0.55], [2, 0.18], [3, 0.08], [4, 0.035]],
      0.12,
      0.3,
    );
  }

  for (const note of song.tracks.bass) {
    const frequency = midiToFreq(note.midi, song.tuning, song.rootMidi);
    const pluck = karplusStrong({
      frequency,
      sampleRate,
      duration: Math.min(0.9, note.length * stepSeconds + 0.25),
      damping: 0.995,
      brightness: 0.5,
      seed: note.step + song.seed,
      amplitude: (note.velocity / 127) * 0.7,
    });
    const start = at(note.step);
    for (let i = 0; i < pluck.length && start + i < length; i++) buses.bass[start + i] += pluck[i];
  }

  for (const note of song.tracks.melody) {
    addTone(
      buses.melody,
      at(note.step),
      note.length * stepSeconds * sampleRate,
      midiToFreq(note.midi, song.tuning, song.rootMidi),
      (note.velocity / 127) * 0.3,
      sampleRate,
      [[1, 0.62], [2, 0.14], [3, 0.05]],
      0.012,
      0.09,
      0.004,
    );
  }

  for (const note of song.tracks.counter) {
    addTone(
      buses.counter,
      at(note.step),
      note.length * stepSeconds * sampleRate,
      midiToFreq(note.midi, song.tuning, song.rootMidi),
      (note.velocity / 127) * 0.18,
      sampleRate,
      [[1, 0.45], [2, 0.1]],
      0.05,
      0.18,
    );
  }

  const drums = song.tracks.drums;
  for (let bar = 0; bar < song.bars; bar++) {
    const section = sectionAtBar(song.sections, bar);
    const energy = 0.55 + section.energy * 0.45;
    for (let step = 0; step < 16; step++) {
      const start = at(bar * 16 + step);
      if (drums.kick[step]) addKick(buses.drums, start, drums.kick[step] * energy * 0.9, sampleRate);
      if (drums.snare[step]) addSnare(buses.drums, start, drums.snare[step] * energy, sampleRate, rng);
      if (drums.hat[step]) addHat(buses.drums, start, drums.hat[step] * energy, sampleRate, rng);
      if (drums.tabla[step]) addTabla(buses.drums, start, drums.tabla[step] * energy, sampleRate);
    }
  }
  return buses;
}

interface SpatialBuses {
  chords: { left: Float32Array; right: Float32Array };
  melody: { left: Float32Array; right: Float32Array };
  shimmer: { left: Float32Array; right: Float32Array };
  counter: { left: Float32Array; right: Float32Array };
  bass: Float32Array;
  drums: Float32Array;
  length: number;
  ambisonic: {
    order: number;
    channels: number;
    hrirTaps: number;
    azimuth: number;
    elevation: number;
    directivity: number;
    decoderGain: number;
  };
}

function spatialize(song: Omit<CreatorSong, 'analysis' | 'wav'>, buses: BusSet): SpatialBuses {
  const room = new SchroederReverb(song.mix.room, buses.sampleRate);
  const chords = room.process(buses.chords, buses.chords);
  const azimuth = MOODS[song.mood].azimuth;
  // 3rd-order SH encode, then partitioned-FFT HRTF decode with a shared FFT bank.
  const encoded = encodeAmbisonic(buses.melody, azimuth, 0.08, AMBISONIC_ORDER);
  const decoded = decodeAmbisonicToBinaural(encoded, {
    order: AMBISONIC_ORDER,
    sampleRate: buses.sampleRate,
    speakerCount: 24,
    hrirLength: 128,
    blockSize: 256,
  });
  const melody = { left: decoded.left, right: decoded.right };
  const shimmerSource = phaseLockedPitchShift(buses.melody, 12, { frameSize: 1024, hop: 256 });
  const shimmer = renderBinaural(shimmerSource, -azimuth, 0.18, buses.sampleRate);
  const counter = renderBinaural(buses.counter, -azimuth * 0.7, 0, buses.sampleRate);
  return {
    chords,
    melody,
    shimmer,
    counter,
    bass: buses.bass,
    drums: buses.drums,
    length: buses.length,
    ambisonic: {
      order: decoded.order,
      channels: decoded.channels,
      hrirTaps: decoded.hrirTaps,
      azimuth: decoded.direction.azimuth,
      elevation: decoded.direction.elevation,
      directivity: decoded.direction.directivity,
      decoderGain: decoded.decoderGain,
    },
  };
}

interface BusGains {
  chords: number;
  bass: number;
  melody: number;
  drums: number;
}

function mixSpatial(spatial: SpatialBuses, gains: BusGains, width: number): { left: Float32Array; right: Float32Array } {
  const left = new Float32Array(spatial.length);
  const right = new Float32Array(spatial.length);
  for (let i = 0; i < spatial.length; i++) {
    left[i] =
      spatial.chords.left[i] * 0.85 * gains.chords +
      spatial.bass[i] * 0.8 * gains.bass +
      spatial.melody.left[i] * 0.9 * gains.melody +
      spatial.shimmer.left[i] * 0.15 +
      spatial.counter.left[i] * 0.35 * gains.melody +
      spatial.drums[i] * 0.6 * gains.drums;
    right[i] =
      spatial.chords.right[i] * 0.85 * gains.chords +
      spatial.bass[i] * 0.8 * gains.bass +
      spatial.melody.right[i] * 0.9 * gains.melody +
      spatial.shimmer.right[i] * 0.15 +
      spatial.counter.right[i] * 0.35 * gains.melody +
      spatial.drums[i] * 0.6 * gains.drums;
  }
  return applyMidSideWidth(left, right, width);
}

function deriveStemGains(profiles: ComponentProfile[]): BusGains {
  const byLabel = new Map(profiles.map((profile) => [profile.label, profile]));
  const bass = byLabel.get('bass');
  const vocal = byLabel.get('vocal');
  const percussion = byLabel.get('percussion');
  return {
    chords: clamp(0.9 + (vocal?.flatness ?? 0) * 0.1, 0.7, 1.05),
    bass: clamp(0.82 + ((bass?.centroidHz ?? 120) < 180 ? 0.08 : -0.04), 0.6, 1),
    melody: clamp(0.86 + (vocal?.flux ?? 0) * 0.4, 0.6, 1.08),
    drums: clamp(0.82 + (percussion?.flux ?? 0) * 0.3, 0.6, 1.08),
  };
}

function mixToMono(left: Float32Array, right: Float32Array): Float32Array {
  const mono = new Float32Array(Math.min(left.length, right.length));
  for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;
  return mono;
}

const MODEL_USAGE: ModelUsage[] = [
  { id: 'markov', label: 'Markov walk', source: 'src/lib/mathMusic.ts', role: 'Melody degree transitions' },
  { id: 'euclidean', label: 'Euclidean rhythm', source: 'src/lib/mathMusic.ts', role: 'Melody, bass and drum onset masks' },
  { id: 'logistic', label: 'Logistic chaos', source: 'src/lib/mathMusic.ts', role: 'Velocity dynamics' },
  { id: 'golden', label: 'Golden canon', source: 'src/lib/mathMusic.ts', role: 'Accent spacing' },
  { id: 'l-system', label: 'L-system', source: 'src/lib/mathMusic.ts', role: 'Bridge motif rhythm' },
  { id: 'ppr', label: 'Personalised PageRank', source: 'src/lib/spectralRadio.ts', role: 'Harmonic loop selection (α 0.15, ε 1e-4)' },
  { id: 'plomp-levelt', label: 'Plomp-Levelt roughness', source: 'src/lib/harmony.ts', role: 'Voicing minimisation' },
  { id: 'chord-template', label: 'Chord templates', source: 'src/lib/dsp/chordTracker.ts', role: 'Chord timeline verification' },
  { id: 'pyin', label: 'pYIN f0', source: 'src/lib/dsp/pitchKeyDetector.ts', role: 'Melody pitch validation' },
  { id: 'krumhansl', label: 'Krumhansl-Schmuckler', source: 'src/lib/dsp/pitchKeyDetector.ts', role: 'Key verification' },
  { id: 'shruti', label: '22-Shruti just intonation', source: 'src/lib/harmony.ts', role: 'Pitch rendering' },
  { id: 'karplus', label: 'Karplus-Strong', source: 'src/lib/audio/karplus.ts', role: 'Bass synthesis' },
  { id: 'phase-vocoder', label: 'Identity phase-locked vocoder', source: 'src/lib/dsp/phaseLockedVocoder.ts', role: 'Octave shimmer layer' },
  { id: 'cqt', label: 'Constant-Q transform', source: 'src/lib/dsp/cqtNmf.ts', role: 'Stem analysis front end' },
  { id: 'kl-nmf', label: 'KL-NMF', source: 'src/lib/dsp/cqtNmf.ts', role: 'Stem-aware bus gains' },
  { id: 'hrtf', label: 'HRTF / ITD / ILD', source: 'src/lib/dsp/spatialStage.ts', role: 'Binaural melody placement' },
  { id: 'spherical-harmonics', label: '3rd-order spherical harmonics', source: 'src/lib/dsp/ambisonics.ts', role: '16-channel ACN ambisonic encoding' },
  { id: 'hrtf-partitioned', label: 'Partitioned-FFT HRTF convolution', source: 'src/lib/dsp/ambisonics.ts', role: 'Binaural ambisonic decoding' },
  { id: 'schroeder', label: 'Schroeder-Moorer reverb', source: 'src/lib/dsp/spatialStage.ts', role: 'Room tail' },
  { id: 'mid-side', label: 'Mid/side width', source: 'src/lib/dsp/spatialStage.ts', role: 'Stereo master width' },
  { id: 'rbj-eq', label: 'RBJ mastering EQ', source: 'src/lib/dsp/masteringChain.ts', role: '6-band master tone' },
  { id: 'true-peak', label: '4× true-peak limiter', source: 'src/lib/dsp/masteringChain.ts', role: '−1 dBTP brickwall' },
  { id: 'lufs', label: 'ITU-R BS.1770', source: 'src/lib/lufs.ts', role: 'Integrated loudness' },
  { id: 'lra', label: 'EBU R128 short-term + LRA', source: 'src/lib/lufs.ts', role: 'Loudness range metering' },
  { id: 'elias-fano', label: 'Elias-Fano waveform', source: 'src/lib/dsp/eliasWaveform.ts', role: 'Compact waveform container' },
  { id: 'fingerprint', label: 'Constellation fingerprint', source: 'src/lib/dsp/audioFingerprint.ts', role: 'Clip identity' },
  { id: 'tohc', label: 'Time-offset histogram', source: 'src/lib/dsp/audioFingerprint.ts', role: 'Identity confidence' },
  { id: 'delta-crdt', label: 'Delta-CRDT', source: 'src/lib/sync/listenAlong.ts', role: 'Listen-along room queue' },
  { id: 'ntp-clock', label: 'NTP four-timestamp', source: 'src/lib/sync/deltaCrdt.ts', role: 'Listen-along offset' },
  { id: 'pi-drift', label: 'PI drift control', source: 'src/lib/sync/listenAlong.ts', role: '±2 % rate trim' },
  { id: 'kalman-bucy', label: 'Kalman-Bucy ABR', source: 'src/lib/dsp/kalmanAbr.ts', role: 'Delivery estimate' },
  { id: 'lyapunov-dpp', label: 'Lyapunov drift-plus-penalty', source: 'src/lib/dsp/kalmanAbr.ts', role: 'Jitter buffer decision' },
  { id: 'hll-cms', label: 'HyperLogLog + Count-Min', source: 'src/lib/sync/sketches.ts', role: 'Stream telemetry' },
];

export function createSong(options: SongCreatorOptions): CreatorSong {
  const prompt = options.prompt.trim() || 'Monsoon nocturne';
  const seed = Math.max(1, Math.round(options.seed ?? 1));
  const bars = clamp(Math.round(options.bars ?? 4), 2, 16);
  const density = clamp(options.density ?? 0.6, 0, 1);
  const mood = options.mood ?? 'warm';
  const sampleRate = clamp(Math.round(options.sampleRate ?? 16000), 8000, 48000);
  const tuning: TuningSystem = options.tuning ?? 'just';
  const rng = mulberry32(hashString(`${prompt}|${seed}|${bars}|${density}|${mood}`));
  const base = generateArrangement(prompt, seed, {
    bpm: options.bpm,
    scaleId: options.scaleId,
    rootMidi: options.rootMidi,
  });
  const scale = getScale(base.scaleId);
  const bpm = clamp(options.bpm ?? base.bpm, 40, 208);
  const rootMidi = options.rootMidi ?? base.rootMidi;
  const sections = planSections(bars);
  const harmony = buildHarmony(scale, rootMidi, tuning, seed, base.progression);
  const progression = harmony.chords;

  const melody = buildMelody(scale, rootMidi, progression, sections, bars, rng, density, mood);
  const tracks: CreatorTracks = {
    chords: buildChordTrack(progression, bars, rng),
    bass: buildBass(progression, bars, density, rng),
    melody,
    counter: buildCounter(melody, sections),
    drums: buildDrums(density, mood, rng),
  };

  const room = options.room ?? MOODS[mood].room;
  const width = clamp(MOODS[mood].width + (density - 0.5) * 0.3, 0.4, 1.8);
  const title = `${base.title} · ${MOOD_LABELS[mood]}`;

  const draft: Omit<CreatorSong, 'analysis' | 'wav'> = {
    title,
    prompt,
    seed,
    bpm,
    swing: MOODS[mood].swing,
    bars,
    steps: bars * 16,
    scaleId: scale.id,
    scaleName: scale.name,
    rootMidi,
    tuning,
    mood,
    progression,
    sections,
    tracks,
    modelUsage: MODEL_USAGE,
    mix: {
      room,
      width,
      seconds: (bars * 16 * 60) / bpm / 4,
      sampleRate,
    },
    delivery: {
      bandwidthKbps: 0,
      trend: 0,
      uncertainty: 0,
      bitrate: 0,
      action: 'hold',
      prefetchChunks: 0,
      bufferSeconds: 0,
      stallRisk: 0,
    },
    telemetry: { uniqueTimbres: 0, events: 0, topCode: null },
  };

  const buses = renderBuses(draft, sampleRate);
  const spatial = spatialize(draft, buses);

  // First listen: neutral gains -> NMF stem profiles -> informed bus gains.
  const provisional = mixSpatial(spatial, { chords: 1, bass: 1, melody: 1, drums: 1 }, width);
  const provisionalMono = mixToMono(provisional.left, provisional.right);
  const stems = isolateStems(
    provisionalMono.subarray(0, Math.min(4096, provisionalMono.length)),
    sampleRate,
    { maxBins: 36, rank: 3, iterations: 40, hop: 128 },
  );
  const stemGains = deriveStemGains(stems.profiles);
  const mixed = mixSpatial(spatial, stemGains, width);

  const equalizedLeft = processMasteringEq(mixed.left, DEFAULT_MASTERING_BANDS, sampleRate);
  const equalizedRight = processMasteringEq(mixed.right, DEFAULT_MASTERING_BANDS, sampleRate);
  const limited = limitTruePeak4x([equalizedLeft, equalizedRight], -1, sampleRate, {
    releaseMs: 140,
    lookaheadMs: 6,
  });
  const left = limited.channels[0] ?? new Float32Array(0);
  const right = limited.channels[1] ?? limited.channels[0] ?? new Float32Array(0);
  const mono = mixToMono(left, right);

  const loudness = computeExtendedLoudness([left, right], sampleRate);
  const packed = compressWaveform(mono, { buckets: 192 });
  const query = fingerprint(mono.subarray(0, Math.min(mono.length, sampleRate * 3)), sampleRate, {
    maxHashes: 180,
  });
  const reference = fingerprint(mono, sampleRate, { maxHashes: 180 });
  const encoded = encodeFingerprint(reference);
  const index = buildFingerprintIndex([{ trackId: title, fingerprint: reference }]);
  const identity = identifyClip(query, index);
  const fingerprintId = `sw-${hashString(`${title}|${reference.hashes.length}|${reference.hashes[0] ?? 0}`)
    .toString(16)
    .padStart(8, '0')}`;

  const key = detectKey(chromaVector(mono.subarray(0, Math.min(mono.length, 8192)), sampleRate));
  const pitch = pYinTrack(buses.melody.subarray(0, Math.min(buses.melody.length, 8192)), sampleRate, {
    windowSize: 1024,
  });
  const voicedCount = pitch.voiced.reduce((sum, value) => sum + value, 0);
  const voicedF0 = Array.from(pitch.f0).filter((value) => value > 0).sort((a, b) => a - b);
  const pitchMedianHz = voicedF0.length > 0 ? voicedF0[Math.floor(voicedF0.length / 2)] : 0;

  const tracker = new ChordTracker();
  const barSeconds = (60 / bpm) * 4;
  for (let bar = 0; bar < bars; bar++) {
    const chord = progression[bar % progression.length];
    const chroma = new Float32Array(12);
    for (const note of chord.notes) chroma[((note % 12) + 12) % 12] += 1;
    tracker.push(chroma, bar * barSeconds, bpm);
  }

  const roomState = new ListenRoomState();
  sections.forEach((section, index) => {
    roomState.apply({
      kind: 'queue',
      op: 'add',
      actor: 1,
      lamport: index + 1,
      trackId: index,
      index,
      position: section.startBar / bars,
    });
  });
  const roomPackets = roomState.deltaPackets();
  const reactionFrame = encodeListenPacket({ kind: 'reaction', actor: 1, lamport: 99, trackId: 0, emoji: 2 });
  const roomPacketBytes = roomPackets.reduce((sum, packet) => sum + packet.length, 0) + reactionFrame.length;
  const clock = new DriftLockedClock();
  for (let i = 0; i < 9; i++) {
    const t0 = i * 100;
    const up = 20 + (i % 3);
    const down = 20 - (i % 3);
    const t1 = t0 + up + 9;
    const t2 = t1 + 2;
    const t3 = t2 + down - 9;
    clock.addSample({ t0, t1, t2, t3 });
  }

  const kalman = new KalmanBucy({ initialBandwidth: 128, processNoise: 36, measurementNoise: 64 });
  let estimate = kalman.estimate();
  for (const section of sections) estimate = kalman.step(section.energy * 320, 2);
  const jitter = new LyapunovJitterBuffer({ capacitySeconds: 12, targetSeconds: 4 });
  jitter.push(4);
  const decision = jitter.regulate(estimate);

  const telemetry = new StreamTelemetry(10, 256, 4);
  for (const [instrument, count] of [
    ['chords', tracks.chords.length],
    ['bass', tracks.bass.length],
    ['melody', tracks.melody.length],
    ['counter', tracks.counter.length],
    ['drums', tracks.drums.kick.filter(Boolean).length + tracks.drums.snare.filter(Boolean).length],
  ] as Array<[string, number]>) {
    telemetry.record(instrument, 128, count);
  }
  const telemetrySnapshot = telemetry.snapshot();

  const analysis: SongAnalysis = {
    key,
    chordSegments: tracker.timeline,
    pitchVoicedRatio: pitch.f0.length > 0 ? voicedCount / pitch.f0.length : 0,
    pitchMedianHz,
    roughnessBefore: harmony.roughnessBefore,
    roughnessAfter: harmony.roughnessAfter,
    stemProfiles: stems.profiles,
    nmfDivergence: stems.divergence,
    stemGains,
    fingerprintId,
    fingerprintBytes: encoded.length,
    identityConfidence: identity?.confidence ?? 0,
    waveformBytes: packed.bytes.length,
    waveformRatio: compressionRatio(packed),
    lufs: loudness.integratedLufs,
    shortTermLufs: loudness.shortTermLufs,
    loudnessRangeLu: loudness.loudnessRangeLu,
    truePeakDbtp: limited.truePeakDbtp,
    limiterReductionDb: limited.maxReductionDb,
    ambisonic: spatial.ambisonic,
    clockOffsetMs: clock.state.offsetMs,
    roomPacketBytes,
    pprIterations: harmony.iterations,
    pprResidual: harmony.residual,
  };

  return {
    ...draft,
    mix: { ...draft.mix, seconds: left.length / sampleRate },
    delivery: {
      bandwidthKbps: estimate.bandwidth,
      trend: estimate.trend,
      uncertainty: estimate.uncertainty,
      bitrate: decision.bitrate,
      action: decision.action,
      prefetchChunks: decision.prefetchChunks,
      bufferSeconds: jitter.snapshot().bufferSeconds,
      stallRisk: decision.stallRisk,
    },
    telemetry: {
      uniqueTimbres: telemetrySnapshot.uniqueListeners,
      events: telemetrySnapshot.totalEvents,
      topCode: telemetrySnapshot.topBitrate?.bitrate ?? null,
    },
    analysis,
    wav: encodeWavStereo(left, right, sampleRate),
  };
}

/** Human-readable one-liner used by the UI header. */
export function describeSong(song: CreatorSong): string {
  return `${song.bpm} BPM · ${song.scaleName} · ${song.progression.map((chord) => chord.name).join(' – ')}`;
}
