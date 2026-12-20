import { Arrangement, TrackNote } from './producer';
import { getScale } from './harmony';
import { swaraForPc } from './tuning';

export const BHATKHANDE_LABELS = ['S', 'r', 'R', 'g', 'G', 'm', 'M', 'P', 'd', 'D', 'n', 'N'];
export const WESTERN_LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const NATURAL_PCS = [0, 2, 4, 5, 7, 9, 11];
export const STANDARD_TUNING = [40, 45, 50, 55, 59, 64];
export const STRING_NAMES = ['E', 'A', 'D', 'G', 'B', 'e'];

export interface SwaraToken {
  step: number;
  midi: number;
  length: number;
  label: string;
  octave: number;
  text: string;
}

export interface StaffNote {
  step: number;
  midi: number;
  length: number;
  letter: string;
  accidental: number;
  octave: number;
  diatonic: number;
  swara: string;
}

export interface TabNote {
  step: number;
  midi: number;
  length: number;
  string: number;
  fret: number;
}

export interface NotationCard {
  title: string;
  bpm: number;
  scaleName: string;
  tala: string;
  tuningLabel: string;
  rootMidi: number;
  tokens: SwaraToken[];
  matras: SwaraToken[][];
  staff: StaffNote[];
  tab: TabNote[];
}

export function swaraToken(midi: number, rootMidi: number, step = 0, length = 1): SwaraToken {
  const relative = midi - rootMidi;
  const octave = Math.floor(relative / 12);
  const pc = ((relative % 12) + 12) % 12;
  const label = BHATKHANDE_LABELS[pc];
  const text = octave > 0 ? `${label}${"'".repeat(octave)}` : octave < 0 ? `${'.'.repeat(-octave)}${label}` : label;
  return { step, midi, length, label, octave, text };
}

export function spellMidi(midi: number): { letter: string; accidental: number; octave: number; diatonic: number } {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  let letterIndex = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (let index = 0; index < 7; index++) {
    let diff = pc - NATURAL_PCS[index];
    if (diff > 6) diff -= 12;
    if (diff < -6) diff += 12;
    if (Math.abs(diff) < Math.abs(bestDiff)) {
      bestDiff = diff;
      letterIndex = index;
    }
  }
  return {
    letter: WESTERN_LETTERS[letterIndex],
    accidental: bestDiff,
    octave,
    diatonic: octave * 7 + letterIndex,
  };
}

export function tabPositions(
  midi: number,
  tuning: number[] = STANDARD_TUNING,
  maxFret = 24,
): Array<{ string: number; fret: number }> {
  const positions: Array<{ string: number; fret: number }> = [];
  tuning.forEach((open, string) => {
    const fret = midi - open;
    if (fret >= 0 && fret <= maxFret) positions.push({ string, fret });
  });
  return positions.sort((a, b) => a.fret - b.fret || b.string - a.string);
}

export function assignTab(
  notes: TrackNote[],
  tuning: number[] = STANDARD_TUNING,
  maxFret = 24,
): TabNote[] {
  const sorted = [...notes].sort((a, b) => a.step - b.step || a.midi - b.midi);
  let previousFret: number | null = null;
  const usedStrings = new Map<number, number>();
  return sorted.map((note) => {
    const candidates = tabPositions(note.midi, tuning, maxFret);
    let choice = candidates[0] ?? { string: 0, fret: Math.max(0, note.midi - tuning[0]) };
    let bestScore = Number.POSITIVE_INFINITY;
    for (const candidate of candidates) {
      const distance = previousFret === null ? candidate.fret * 0.1 : Math.abs(candidate.fret - previousFret);
      const stringPenalty = usedStrings.get(candidate.string) === note.step ? 24 : 0;
      const score = distance + stringPenalty + candidate.fret * 0.05;
      if (score < bestScore) {
        bestScore = score;
        choice = candidate;
      }
    }
    previousFret = choice.fret;
    usedStrings.set(choice.string, note.step);
    return {
      step: note.step,
      midi: note.midi,
      length: note.length,
      string: choice.string,
      fret: choice.fret,
    };
  });
}

export function buildNotationCard(
  arrangement: Arrangement,
  options: { tuningLabel?: string } = {},
): NotationCard {
  const scale = getScale(arrangement.scaleId);
  const source =
    arrangement.melody.length > 0
      ? arrangement.melody
      : arrangement.chords.length > 0
        ? arrangement.chords
        : arrangement.bass;
  const tokens = [...source]
    .sort((a, b) => a.step - b.step || a.midi - b.midi)
    .map((note) => swaraToken(note.midi, arrangement.rootMidi, note.step, note.length));
  const matras: SwaraToken[][] = [];
  const stepCount = Math.max(arrangement.steps, 16);
  for (let matra = 0; matra < stepCount / 4; matra++) {
    matras.push(tokens.filter((token) => Math.floor(token.step / 4) === matra));
  }
  const staff: StaffNote[] = [...source]
    .sort((a, b) => a.step - b.step || a.midi - b.midi)
    .map((note) => {
      const spelled = spellMidi(note.midi);
      return {
        step: note.step,
        midi: note.midi,
        length: note.length,
        ...spelled,
        swara: swaraForPc(note.midi - arrangement.rootMidi),
      };
    });
  return {
    title: arrangement.title,
    bpm: arrangement.bpm,
    scaleName: scale.name,
    tala: arrangement.steps === 16 ? 'Teental · 16 matra cycle (4 shown)' : `${arrangement.steps}-step cycle`,
    tuningLabel: options.tuningLabel ?? '12-TET',
    rootMidi: arrangement.rootMidi,
    tokens,
    matras,
    staff,
    tab: assignTab(source),
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const INK = 'currentColor';
const ACCENT = 'var(--accent-primary, #6b1d2f)';

export function renderSwaraSvg(card: NotationCard): string {
  const width = 680;
  const rowHeight = 96;
  const rows = Math.max(1, card.matras.length);
  const height = 54 + rows * rowHeight;
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Bhatkhande Swara-Lipi notation">`,
    `<text x="20" y="24" font-size="13" fill="${INK}" font-family="Georgia, serif" font-weight="600">${escapeXml(card.title)} · Bhatkhande Swara-Lipi</text>`,
    `<text x="20" y="40" font-size="10" fill="${INK}" opacity="0.68" font-family="ui-monospace, monospace">${escapeXml(card.scaleName)} · ${card.bpm} BPM · ${escapeXml(card.tala)} · ${escapeXml(card.tuningLabel)}</text>`,
  );
  card.matras.forEach((matra, row) => {
    const top = 54 + row * rowHeight;
    parts.push(
      `<text x="20" y="${top + 26}" font-size="9" fill="${INK}" opacity="0.5" font-family="ui-monospace, monospace">${row + 1}</text>`,
    );
    if (row === 0) {
      parts.push(
        `<text x="20" y="${top + 46}" font-size="13" fill="${ACCENT}" font-family="Georgia, serif" font-weight="700">X</text>`,
      );
    }
    matra.forEach((token, column) => {
      const x = 48 + column * 150;
      const y = top + 46;
      parts.push(
        `<text x="${x}" y="${y}" font-size="24" fill="${INK}" font-family="Georgia, serif">${escapeXml(token.label)}</text>`,
      );
      if (token.octave > 0) {
        parts.push(`<circle cx="${x + 7}" cy="${y - 24}" r="2.2" fill="${ACCENT}" />`);
      }
      if (token.octave < 0) {
        parts.push(`<circle cx="${x + 7}" cy="${y + 8}" r="2.2" fill="${ACCENT}" />`);
      }
      parts.push(
        `<text x="${x + 26}" y="${y + 3}" font-size="8" fill="${INK}" opacity="0.5" font-family="ui-monospace, monospace">${token.midi}</text>`,
      );
    });
    parts.push(
      `<line x1="14" y1="${top + 62}" x2="${width - 20}" y2="${top + 62}" stroke="${INK}" stroke-opacity="0.18" />`,
    );
  });
  parts.push('</svg>');
  return parts.join('');
}

export function renderStaffSvg(card: NotationCard): string {
  const width = 680;
  const height = 232;
  const staffTop = 64;
  const spacing = 8;
  const bottomY = staffTop + 4 * spacing;
  const notes = card.staff;
  const xStart = 76;
  const xEnd = width - 24;
  const xStep = notes.length > 1 ? Math.min(52, (xEnd - xStart) / (notes.length - 1)) : 0;
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Western staff notation">`,
    `<text x="20" y="24" font-size="13" fill="${INK}" font-family="Georgia, serif" font-weight="600">${escapeXml(card.title)} · Staff</text>`,
    `<text x="20" y="40" font-size="10" fill="${INK}" opacity="0.68" font-family="ui-monospace, monospace">Treble clef · ${escapeXml(card.scaleName)} · ${card.bpm} BPM</text>`,
  );
  for (let line = 0; line < 5; line++) {
    const y = staffTop + line * spacing;
    parts.push(
      `<line x1="20" y1="${y}" x2="${width - 20}" y2="${y}" stroke="${INK}" stroke-opacity="0.28" />`,
    );
  }
  parts.push(
    `<text x="26" y="${bottomY + 6}" font-size="48" fill="${INK}" font-family="Georgia, serif">𝄞</text>`,
  );
  notes.forEach((note, index) => {
    const x = xStart + index * xStep;
    const y = bottomY - (note.diatonic - 30) * (spacing / 2);
    const ledger: number[] = [];
    if (y < staffTop) for (let ly = staffTop - spacing; ly >= y - 1; ly -= spacing) ledger.push(ly);
    if (y > bottomY) for (let ly = bottomY + spacing; ly <= y + 1; ly += spacing) ledger.push(ly);
    for (const ly of ledger) {
      parts.push(
        `<line x1="${x - 9}" y1="${ly}" x2="${x + 9}" y2="${ly}" stroke="${INK}" stroke-opacity="0.4" />`,
      );
    }
    parts.push(
      `<ellipse cx="${x}" cy="${y}" rx="5" ry="3.6" fill="${INK}" transform="rotate(-18 ${x} ${y})" />`,
    );
    const stemUp = y > staffTop + 2 * spacing;
    parts.push(
      `<line x1="${stemUp ? x + 4.6 : x - 4.6}" y1="${y}" x2="${stemUp ? x + 4.6 : x - 4.6}" y2="${stemUp ? y - 27 : y + 27}" stroke="${INK}" stroke-width="1.4" />`,
    );
    const flags = note.length >= 4 ? 0 : note.length >= 2 ? 1 : 2;
    for (let flag = 0; flag < flags; flag++) {
      const fy = stemUp ? y - 24 + flag * 6 : y + 24 - flag * 6;
      parts.push(
        `<path d="M${stemUp ? x + 4.6 : x - 4.6} ${fy} q 9 5 6 14" fill="none" stroke="${INK}" stroke-width="1.6" />`,
      );
    }
    if (note.accidental !== 0) {
      const symbol = note.accidental > 0 ? '♯' : '♭';
      parts.push(
        `<text x="${x - 16}" y="${y + 4}" font-size="13" fill="${INK}" font-family="Georgia, serif">${symbol}</text>`,
      );
    }
    parts.push(
      `<text x="${x}" y="${height - 30}" font-size="9" text-anchor="middle" fill="${ACCENT}" font-family="Georgia, serif">${escapeXml(note.swara)}</text>`,
      `<text x="${x}" y="${height - 17}" font-size="8" text-anchor="middle" fill="${INK}" opacity="0.55" font-family="ui-monospace, monospace">${note.letter}${note.octave}</text>`,
    );
  });
  parts.push('</svg>');
  return parts.join('');
}

export function renderTabSvg(card: NotationCard): string {
  const width = 680;
  const height = 196;
  const top = 56;
  const gap = 14;
  const notes = card.tab;
  const xStart = 78;
  const xEnd = width - 24;
  const xStep = notes.length > 1 ? Math.min(52, (xEnd - xStart) / (notes.length - 1)) : 0;
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Guitar tablature">`,
    `<text x="20" y="24" font-size="13" fill="${INK}" font-family="Georgia, serif" font-weight="600">${escapeXml(card.title)} · Tablature</text>`,
    `<text x="20" y="40" font-size="10" fill="${INK}" opacity="0.68" font-family="ui-monospace, monospace">Standard tuning EADGBe · 24-fret neck · ${card.bpm} BPM</text>`,
  );
  STRING_NAMES.forEach((name, index) => {
    const y = top + index * gap;
    parts.push(
      `<line x1="20" y1="${y}" x2="${width - 20}" y2="${y}" stroke="${INK}" stroke-opacity="0.3" />`,
      `<text x="24" y="${y + 3.5}" font-size="9" fill="${INK}" opacity="0.7" font-family="ui-monospace, monospace">${name}</text>`,
    );
  });
  notes.forEach((note, index) => {
    const x = xStart + index * xStep;
    const y = top + note.string * gap;
    parts.push(
      `<rect x="${x - 8}" y="${y - 8}" width="16" height="16" rx="3" fill="var(--surface-card, #faf8f5)" stroke="${ACCENT}" stroke-width="1" />`,
      `<text x="${x}" y="${y + 3.5}" font-size="10" text-anchor="middle" fill="${INK}" font-family="ui-monospace, monospace">${note.fret}</text>`,
    );
  });
  parts.push(
    `<text x="20" y="${height - 10}" font-size="9" fill="${INK}" opacity="0.55" font-family="ui-monospace, monospace">${notes.length} events · generated by SonaWave</text>`,
    '</svg>',
  );
  return parts.join('');
}
