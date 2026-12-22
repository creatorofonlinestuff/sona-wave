/**
 * Standards-compliant MusicXML 4.0 export.
 *
 * Arrangements are 16-step (one 4/4 bar) loop units; each part is reduced to a
 * single voice so the score stays readable, simultaneous notes are emitted as
 * <chord/> members, and 22-Shruti intonation becomes fractional <alter>
 * values (cents / 100) that DAWs and notation apps can read.
 */

import { NOTE_NAMES } from './harmony';
import { Arrangement, TrackNote } from './producer';
import { SongSection } from './song';

export interface MusicXmlOptions {
  /** Cent deviation for a MIDI note (22-Shruti / just intonation hooks). */
  centsFor?: (midi: number) => number;
  composer?: string;
  divisions?: number;
  includeChordSymbols?: boolean;
}

const STEPS = 16;
const DEFAULT_DIVISIONS = 480;

const STEP_NAMES = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const STEP_ALTERS = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];

/** Diatonic spelling for a MIDI note (sharps), plus fractional microtonal alter. */
export function pitchFromMidi(
  midi: number,
  cents = 0,
): { step: string; alter: number; octave: number } {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  return {
    step: STEP_NAMES[pc],
    alter: STEP_ALTERS[pc] + cents / 100,
    octave: Math.floor(rounded / 12) - 1,
  };
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function keyFifths(rootPc: number): number {
  const fifths = ((rootPc * 7) % 12 + 12) % 12;
  return fifths > 6 ? fifths - 12 : fifths;
}

const DURATION_TYPES: Record<number, { type: string; dots: number }> = {
  1: { type: '16th', dots: 0 },
  2: { type: 'eighth', dots: 0 },
  3: { type: 'eighth', dots: 1 },
  4: { type: 'quarter', dots: 0 },
  6: { type: 'quarter', dots: 1 },
  8: { type: 'half', dots: 0 },
  12: { type: 'half', dots: 1 },
  16: { type: 'whole', dots: 0 },
};

/** Greedy decomposition into representable note values (16th = 1). */
export function decomposeDuration(steps: number): number[] {
  const units = [16, 12, 8, 6, 4, 3, 2, 1];
  const result: number[] = [];
  let remaining = Math.max(0, Math.round(steps));
  for (const unit of units) {
    while (remaining >= unit) {
      result.push(unit);
      remaining -= unit;
    }
  }
  return result;
}

function typeXml(durationSteps: number): string {
  const entry = DURATION_TYPES[durationSteps] ?? { type: '16th', dots: 0 };
  return `<type>${entry.type}</type>${'<dot/>'.repeat(entry.dots)}`;
}

export type MeasureEvent =
  | { kind: 'rest'; duration: number }
  | { kind: 'notes'; duration: number; notes: Array<{ midi: number; velocity: number }> };

/**
 * Reduce a track to ordered single-voice events. Overlapping notes are clipped
 * at the next onset; simultaneous notes become chord members.
 */
export function trackToEvents(notes: TrackNote[], steps = STEPS): MeasureEvent[] {
  const byStep = new Map<number, TrackNote[]>();
  for (const note of notes) {
    const step = ((Math.round(note.step) % steps) + steps) % steps;
    if (!byStep.has(step)) byStep.set(step, []);
    byStep.get(step)!.push(note);
  }
  const onsets = [...byStep.keys()].sort((a, b) => a - b);
  const events: MeasureEvent[] = [];
  let cursor = 0;

  while (cursor < steps) {
    const group = byStep.get(cursor);
    const nextOnset = onsets.find((onset) => onset > cursor) ?? steps;
    if (!group) {
      const gap = nextOnset - cursor;
      for (const duration of decomposeDuration(gap)) events.push({ kind: 'rest', duration });
      cursor = nextOnset;
      continue;
    }
    const longest = Math.max(...group.map((note) => Math.max(1, Math.round(note.length))));
    const duration = Math.max(1, Math.min(longest, nextOnset - cursor, steps - cursor));
    const sorted = [...group].sort((a, b) => a.midi - b.midi);
    for (const segment of decomposeDuration(duration)) {
      events.push({
        kind: 'notes',
        duration: segment,
        notes: sorted.map((note) => ({ midi: note.midi, velocity: note.velocity })),
      });
    }
    cursor += duration;
  }
  return events;
}

function harmonyXml(chord: { rootMidi: number; notes: number[]; name: string }): string {
  const rootPc = ((Math.round(chord.rootMidi) % 12) + 12) % 12;
  const rootName = NOTE_NAMES[rootPc];
  const rootStep = rootName.charAt(0);
  const rootAlter = rootName.includes('#') ? '<root-alter>1</root-alter>' : '';
  const offsets = [...new Set(chord.notes.map((note) => ((note - chord.rootMidi) % 12 + 12) % 12))].sort(
    (a, b) => a - b,
  );
  const kind = offsets.includes(3)
    ? offsets.includes(6)
      ? 'diminished'
      : 'minor'
    : offsets.includes(4)
      ? offsets.includes(8)
        ? 'augmented'
        : 'major'
      : 'major';
  return [
    '<harmony>',
    `<root><root-step>${rootStep}</root-step>${rootAlter}</root>`,
    `<kind>${kind}</kind>`,
    '</harmony>',
  ].join('');
}

function noteXml(
  midi: number,
  duration: number,
  divisions: number,
  centsFor?: (midi: number) => number,
  chord = false,
): string {
  const cents = centsFor?.(midi) ?? 0;
  const pitch = pitchFromMidi(midi, cents);
  const alter = Math.abs(pitch.alter) > 1e-9 ? `<alter>${pitch.alter.toFixed(6)}</alter>` : '';
  return [
    '<note>',
    chord ? '<chord/>' : '',
    `<pitch><step>${pitch.step}</step>${alter}<octave>${pitch.octave}</octave></pitch>`,
    `<duration>${duration * (divisions / 4)}</duration>`,
    '<voice>1</voice>',
    typeXml(duration),
    '</note>',
  ].join('');
}

function restXml(duration: number, divisions: number): string {
  return [
    '<note>',
    '<rest/>',
    `<duration>${duration * (divisions / 4)}</duration>`,
    '<voice>1</voice>',
    typeXml(duration),
    '</note>',
  ].join('');
}

interface PartSpec {
  id: string;
  name: string;
  clef: 'G' | 'F';
  midiProgram: number;
  measures: string[];
}

function partMeasures(
  notes: TrackNote[],
  options: MusicXmlOptions,
  measureOffset: number,
  includeAttributes: boolean,
  tempo: { fifths: number; bpm: number } | null,
  clef: 'G' | 'F',
  harmonyByStep?: Map<number, string>,
): string[] {
  const divisions = options.divisions ?? DEFAULT_DIVISIONS;
  const events = trackToEvents(notes);
  const measures: string[] = [];
  let cursor = 0;
  let buffer: string[] = [];
  let measureNumber = measureOffset;

  const flush = () => {
    const header: string[] = [];
    if (tempo) {
      if (includeAttributes && measures.length === 0) {
        header.push(
          '<attributes>',
          `<divisions>${divisions}</divisions>`,
          `<key><fifths>${tempo.fifths}</fifths></key>`,
          '<time><beats>4</beats><beat-type>4</beat-type></time>',
          `<clef><sign>${clef}</sign><line>${clef === 'G' ? 2 : 4}</line></clef>`,
          '</attributes>',
        );
      }
      header.push(
        '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>',
        `<per-minute>${Math.round(tempo.bpm)}</per-minute></metronome></direction-type>`,
        `<sound tempo="${Math.round(tempo.bpm)}"/></direction>`,
      );
    }
    measures.push(`<measure number="${measureNumber}">${header.join('')}${buffer.join('')}</measure>`);
    measureNumber += 1;
    buffer = [];
  };

  for (const event of events) {
    const harmony = harmonyByStep?.get(cursor);
    if (harmony) buffer.push(harmony);
    if (event.kind === 'rest') {
      buffer.push(restXml(event.duration, divisions));
    } else {
      event.notes.forEach((note, index) => {
        buffer.push(noteXml(note.midi, event.duration, divisions, options.centsFor, index > 0));
      });
    }
    cursor += event.duration;
    if (cursor >= STEPS) flush();
  }
  if (buffer.length > 0) flush();
  if (measures.length === 0) {
    buffer.push(restXml(STEPS, divisions));
    flush();
  }
  return measures;
}

function scoreXml(parts: PartSpec[], title: string, composer: string): string {
  const partList = parts
    .map(
      (part) =>
        `<score-part id="${part.id}"><part-name>${escapeXml(part.name)}</part-name>` +
        `<score-instrument id="${part.id}-I1"><instrument-name>${escapeXml(part.name)}</instrument-name></score-instrument>` +
        `<midi-instrument id="${part.id}-I1"><midi-channel>1</midi-channel><midi-program>${part.midiProgram}</midi-program></midi-instrument></score-part>`,
    )
    .join('');
  const body = parts
    .map((part) => `<part id="${part.id}">${part.measures.join('')}</part>`)
    .join('');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    `<work><work-title>${escapeXml(title)}</work-title></work>`,
    `<identification><creator type="composer">${escapeXml(composer)}</creator><encoding><software>SonaWave</software><encoding-date>${new Date().toISOString().slice(0, 10)}</encoding-date></encoding></identification>`,
    `<part-list>${partList}</part-list>`,
    body,
    '</score-partwise>',
  ].join('\n');
}

/** Export one arrangement loop as three notated parts. */
export function arrangementToMusicXml(
  arrangement: Arrangement,
  options: MusicXmlOptions = {},
): string {
  const rootPc = ((Math.round(arrangement.rootMidi) % 12) + 12) % 12;
  const fifths = keyFifths(rootPc);
  const harmonyByStep = new Map<number, string>();
  if (options.includeChordSymbols !== false) {
    arrangement.progression.forEach((chord, index) => {
      const step = (index * 4) % STEPS;
      if (!harmonyByStep.has(step)) harmonyByStep.set(step, harmonyXml(chord));
    });
  }

  const definitions: Array<{ id: string; name: string; clef: 'G' | 'F'; program: number; notes: TrackNote[]; harmony?: boolean }> = [
    { id: 'P1', name: 'Chords', clef: 'G', program: 1, notes: arrangement.chords, harmony: true },
    { id: 'P2', name: 'Bass', clef: 'F', program: 34, notes: arrangement.bass },
    { id: 'P3', name: 'Melody', clef: 'G', program: 74, notes: arrangement.melody },
  ];

  const parts: PartSpec[] = definitions.map((definition) => ({
    id: definition.id,
    name: definition.name,
    clef: definition.clef,
    midiProgram: definition.program,
    measures: partMeasures(
      definition.notes,
      options,
      1,
      true,
      { fifths, bpm: arrangement.bpm },
      definition.clef,
      definition.harmony ? harmonyByStep : undefined,
    ),
  }));

  return scoreXml(parts, arrangement.title, options.composer ?? 'SonaWave');
}

/** Export a full song timeline with one measure block per section repeat. */
export function songToMusicXml(
  sections: SongSection[],
  options: MusicXmlOptions = {},
): string {
  const parts: PartSpec[] = [
    { id: 'P1', name: 'Chords', clef: 'G', midiProgram: 1, measures: [] },
    { id: 'P2', name: 'Bass', clef: 'F', midiProgram: 34, measures: [] },
    { id: 'P3', name: 'Melody', clef: 'G', midiProgram: 74, measures: [] },
  ];
  let measureNumber = 1;
  let first = true;

  for (const section of sections) {
    const repeats = Math.max(1, Math.round(section.repeats));
    const rootPc = ((Math.round(section.arrangement.rootMidi) % 12) + 12) % 12;
    const harmonyByStep = new Map<number, string>();
    section.arrangement.progression.forEach((chord, index) => {
      const step = (index * 4) % STEPS;
      if (!harmonyByStep.has(step)) harmonyByStep.set(step, harmonyXml(chord));
    });
    const definitions = [
      { part: parts[0], notes: section.arrangement.chords, harmony: harmonyByStep },
      { part: parts[1], notes: section.arrangement.bass, harmony: undefined },
      { part: parts[2], notes: section.arrangement.melody, harmony: undefined },
    ];
    for (let repeat = 0; repeat < repeats; repeat++) {
      for (const definition of definitions) {
        const measures = partMeasures(
          definition.notes,
          options,
          measureNumber,
          first,
          {
            fifths: keyFifths(rootPc),
            bpm: section.arrangement.bpm,
          },
          definition.part.clef,
          definition.harmony,
        );
        definition.part.measures.push(...measures);
      }
      measureNumber += 1;
      first = false;
    }
  }

  const title = sections[0]?.arrangement.title ?? 'SonaWave Song';
  return scoreXml(parts, title, options.composer ?? 'SonaWave');
}
