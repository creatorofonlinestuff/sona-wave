import { NOTE_NAMES } from './harmony';

export interface GuitarTuning {
  id: string;
  name: string;
  strings: number[];
  labels: string[];
}

export const GUITAR_TUNINGS: GuitarTuning[] = [
  {
    id: 'standard',
    name: 'Standard · EADGBE',
    strings: [40, 45, 50, 55, 59, 64],
    labels: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  },
  {
    id: 'drop-d',
    name: 'Drop D',
    strings: [38, 45, 50, 55, 59, 64],
    labels: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  },
  {
    id: 'dadgad',
    name: 'DADGAD',
    strings: [38, 45, 50, 55, 57, 62],
    labels: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'],
  },
  {
    id: 'open-g',
    name: 'Open G',
    strings: [38, 43, 50, 55, 59, 62],
    labels: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'],
  },
  {
    id: 'sa-pa',
    name: 'Carnatic Sa–Pa',
    strings: [40, 47, 52, 59, 64, 71],
    labels: ['Sa', 'Pa', 'Sa', 'Pa', 'Sa', 'Pa'],
  },
];

export function fretMidi(tuning: GuitarTuning, stringIndex: number, fret: number): number {
  return tuning.strings[stringIndex] + fret;
}

export function noteAtFret(tuning: GuitarTuning, stringIndex: number, fret: number): string {
  const midi = fretMidi(tuning, stringIndex, fret);
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

export interface ChordVoicing {
  frets: number[];
  score: number;
  sounded: number;
}

export function findChordVoicing(
  chordPcs: number[],
  rootPc: number,
  tuning: GuitarTuning,
  maxFret = 9,
): ChordVoicing | null {
  const root = ((Math.round(rootPc) % 12) + 12) % 12;
  const target = new Set([...chordPcs.map((pc) => ((Math.round(pc) % 12) + 12) % 12), root]);
  const options = tuning.strings.map((open) => {
    const choices = [-1];
    for (let fret = 0; fret <= maxFret; fret++) {
      if (target.has(((open + fret) % 12 + 12) % 12)) choices.push(fret);
    }
    return choices;
  });

  const frets = new Array<number>(tuning.strings.length).fill(-1);
  let best: ChordVoicing | null = null;
  let visited = 0;

  const walk = (stringIndex: number, minFret: number, maxUsed: number, sounded: number) => {
    if (visited++ > 500000) return;
    if (stringIndex === tuning.strings.length) {
      if (sounded < 4) return;
      let lowestPc = -1;
      for (let i = 0; i < frets.length; i++) {
        if (frets[i] >= 0) {
          lowestPc = (((tuning.strings[i] + frets[i]) % 12) + 12) % 12;
          break;
        }
      }
      if (lowestPc !== root) return;
      const span = maxUsed - minFret;
      const openCount = frets.filter((fret) => fret === 0).length;
      const pressed = frets.filter((fret) => fret > 0).reduce((sum, fret) => sum + fret, 0);
      const score = sounded * 10 - span * 2 + openCount * 0.6 - pressed * 0.15;
      if (!best || score > best.score) best = { frets: [...frets], score, sounded };
      return;
    }

    if (sounded + (frets.length - stringIndex) < 4) return;

    for (const fret of options[stringIndex]) {
      frets[stringIndex] = fret;
      if (fret < 0) {
        walk(stringIndex + 1, minFret, maxUsed, sounded);
      } else {
        const nextMin = Math.min(minFret, fret);
        const nextMax = Math.max(maxUsed, fret);
        if (nextMax - nextMin <= 5) walk(stringIndex + 1, nextMin, nextMax, sounded + 1);
      }
    }
    frets[stringIndex] = -1;
  };

  walk(0, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0);
  return best;
}
