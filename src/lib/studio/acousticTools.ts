/**
 * Glue between the studio's songs and the physics/arrangement engines.
 *
 * Everything here is pure and deterministic: MIDI notes become per-stem ERB
 * band energy, and a pair of melody notes becomes a gamaka trajectory. The UI
 * only formats the results.
 */

import { getScale } from '../harmony';
import { midiToHz, type StudioSong, type StudioVoice } from '../songStudio';
import type { Arrangement } from '../producer';
import {
  ERB_CENTER_FREQUENCIES_HZ,
  type StemBandProfile,
  type StemRole,
} from '../physics/psychoacousticMastering';
import {
  solveGamakaTrajectory,
  type GamakaConstraintSpec,
  type GamakaType,
  type TrajectoryFrame,
} from '../physics/gamakaResonatorField';

interface NoteLike {
  midi: number;
  velocity: number;
  step?: number;
}

export interface StemSource {
  id: string;
  role: StemRole;
  gainDb?: number;
  notes: readonly NoteLike[];
}

const HARMONIC_COUNT = 6;
const MIN_HZ = ERB_CENTER_FREQUENCIES_HZ[0];
const MAX_HZ = ERB_CENTER_FREQUENCIES_HZ[ERB_CENTER_FREQUENCIES_HZ.length - 1];

function nearestBand(hz: number): number {
  const clamped = Math.max(MIN_HZ, Math.min(MAX_HZ, hz));
  let best = 0;
  let bestDistance = Infinity;
  for (let index = 0; index < ERB_CENTER_FREQUENCIES_HZ.length; index++) {
    const distance = Math.abs(Math.log2(ERB_CENTER_FREQUENCIES_HZ[index] / clamped));
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return best;
}

/**
 * Approximate a stem's 24-band energy from its fundamental and first
 * harmonics. Velocities and the track gain set the level; nothing is random.
 */
export function stemProfileFromSource(source: StemSource): StemBandProfile {
  const energy = new Array<number>(ERB_CENTER_FREQUENCIES_HZ.length).fill(0);
  const trackGain = Math.pow(10, Math.max(-24, Math.min(6, source.gainDb ?? 0)) / 20);

  for (const note of source.notes) {
    if (!Number.isFinite(note.midi)) continue;
    const f0 = midiToHz(note.midi);
    const velocity = Math.max(1, Math.min(127, Math.round(note.velocity))) / 127;
    for (let harmonic = 1; harmonic <= HARMONIC_COUNT; harmonic++) {
      const hz = f0 * harmonic;
      if (hz < MIN_HZ || hz > MAX_HZ) continue;
      const amplitude = (velocity * trackGain) / harmonic;
      energy[nearestBand(hz)] += amplitude * amplitude;
    }
  }

  // -20 dB calibration puts a single strong partial near -20 dB and keeps
  // quiet harmonics above the -36 dB masking floor only when they matter.
  const bandDb = energy.map((value) =>
    value > 0 ? Math.max(-80, 10 * Math.log10(value) - 20) : -80,
  );

  return { stemId: source.id, role: source.role, bandDb };
}

const VOICE_ROLES: Record<StudioVoice, StemRole> = {
  bansuri: 'lead',
  sitar: 'lead',
  piano: 'harmony',
  bass: 'bass',
  tanpura: 'bass',
  percussion: 'percussion',
};

export function stemProfilesFromStudioSong(song: StudioSong): StemBandProfile[] {
  return song.tracks.map((track) =>
    stemProfileFromSource({
      id: track.id,
      role: VOICE_ROLES[track.voice] ?? 'harmony',
      gainDb: track.gainDb,
      notes: track.notes,
    }),
  );
}

export function stemProfilesFromArrangement(arrangement: Arrangement): StemBandProfile[] {
  const drumNotes: NoteLike[] = [];
  const drumVoices: Array<[keyof Arrangement['drums'], number]> = [
    ['kick', 36],
    ['snare', 38],
    ['hat', 42],
    ['tabla', 45],
  ];
  for (const [voice, midi] of drumVoices) {
    for (const step of arrangement.drums[voice]) {
      drumNotes.push({ step, midi, velocity: voice === 'hat' ? 64 : 96 });
    }
  }

  return [
    stemProfileFromSource({ id: 'melody', role: 'lead', notes: arrangement.melody }),
    stemProfileFromSource({ id: 'chords', role: 'harmony', notes: arrangement.chords }),
    stemProfileFromSource({ id: 'bass', role: 'bass', notes: arrangement.bass }),
    stemProfileFromSource({ id: 'drums', role: 'percussion', notes: drumNotes }),
  ];
}

/** Scale degrees in cents, plus a vadi/samvadi pair derived from the raga shape. */
export function gamakaConstraintsForScale(scaleId: string): GamakaConstraintSpec {
  const intervals = getScale(scaleId).intervals;
  const allowedCents = [...new Set(intervals.map((semitones) => semitones * 100))];
  const nearestTo = (target: number): number =>
    allowedCents.reduce((best, value) =>
      Math.abs(value - target) < Math.abs(best - target) ? value : best,
    );
  return {
    allowedCents,
    varjyaCents: [],
    vadiCents: nearestTo(700),
    samvadiCents: nearestTo(500),
  };
}

/**
 * Continuous pitch movement between two melody notes, in cents relative to Sa.
 */
export function trajectoryForNotes(
  notes: readonly NoteLike[],
  scaleId: string,
  type: GamakaType,
  rootMidi = 60,
): TrajectoryFrame[] {
  const ordered = [...notes]
    .filter((note) => Number.isFinite(note.midi))
    .sort((a, b) => (a.step ?? 0) - (b.step ?? 0));
  const distinct: number[] = [];
  for (const note of ordered) {
    if (!distinct.includes(note.midi)) distinct.push(note.midi);
    if (distinct.length === 2) break;
  }

  const [first, second] = distinct;
  const toCents = (midi: number): number => (((midi - rootMidi) % 12) + 12) % 12 * 100;
  const startCents = first === undefined ? 0 : toCents(first);
  const targetCents = second === undefined ? startCents + 700 : startCents + ((second - first) * 100);

  return solveGamakaTrajectory({
    type,
    startCents,
    targetCents,
    durationSec: 0.6,
    oscillationHz: type === 'kampita' ? 6.2 : type === 'andolan' ? 4.1 : 5.2,
    depthCents: type === 'meend' ? 12 : type === 'nokku' ? 30 : 22,
    dampingZeta: type === 'meend' ? 0.35 : 0.22,
    cubicStiffness: 0.0008,
    constraints: gamakaConstraintsForScale(scaleId),
  });
}
