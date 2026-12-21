/**
 * Polyphonic chord and tempo-stability tracker.
 *
 * A 12-bin chromagram is matched against rotated chord templates (major,
 * minor, dominant/major/minor sevenths, sus4, diminished, augmented) with a
 * cosine score and a non-chord-tone penalty. `ChordTracker` adds hysteresis so
 * the displayed chord does not flicker, keeps a playhead-synced segment log,
 * and reports a robust median BPM with a stability score.
 */

export type ChordQuality =
  | 'major'
  | 'minor'
  | 'dominant7'
  | 'major7'
  | 'minor7'
  | 'sus4'
  | 'diminished'
  | 'augmented';

export interface ChordTemplate {
  quality: ChordQuality;
  suffix: string;
  intervals: number[];
  weights: number[];
}

export const CHORD_TEMPLATES: ChordTemplate[] = [
  { quality: 'major', suffix: '', intervals: [0, 4, 7], weights: [1, 0.9, 0.8] },
  { quality: 'minor', suffix: 'm', intervals: [0, 3, 7], weights: [1, 0.9, 0.8] },
  { quality: 'dominant7', suffix: '7', intervals: [0, 4, 7, 10], weights: [1, 0.85, 0.7, 0.55] },
  { quality: 'major7', suffix: 'maj7', intervals: [0, 4, 7, 11], weights: [1, 0.85, 0.7, 0.55] },
  { quality: 'minor7', suffix: 'm7', intervals: [0, 3, 7, 10], weights: [1, 0.85, 0.7, 0.55] },
  { quality: 'sus4', suffix: 'sus4', intervals: [0, 5, 7], weights: [1, 0.95, 0.8] },
  { quality: 'diminished', suffix: 'dim', intervals: [0, 3, 6], weights: [1, 0.9, 0.85] },
  { quality: 'augmented', suffix: 'aug', intervals: [0, 4, 8], weights: [1, 0.9, 0.85] },
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function pitchClassName(pitchClass: number): string {
  return NOTE_NAMES[((Math.round(pitchClass) % 12) + 12) % 12];
}

export function chordName(tonic: number, quality: ChordQuality): string {
  const template = CHORD_TEMPLATES.find((item) => item.quality === quality);
  return `${pitchClassName(tonic)}${template?.suffix ?? ''}`;
}

export function chordTonePcs(tonic: number, quality: ChordQuality): number[] {
  const template = CHORD_TEMPLATES.find((item) => item.quality === quality);
  return (template?.intervals ?? [0, 4, 7]).map((interval) => (tonic + interval) % 12);
}

function normalise(chroma: ArrayLike<number>): Float64Array {
  const out = new Float64Array(12);
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    out[i] = Math.max(0, chroma[i] ?? 0);
    sum += out[i];
  }
  if (sum > 0) for (let i = 0; i < 12; i++) out[i] /= sum;
  return out;
}

export interface ChordCandidate {
  tonic: number;
  quality: ChordQuality;
  name: string;
  score: number;
}

export interface ChordEstimate extends ChordCandidate {
  confidence: number;
  alternatives: ChordCandidate[];
}

/**
 * Template-match a chromagram. Score is cosine similarity minus a penalty for
 * energy outside the chord tones, which disambiguates relative major/minor.
 */
export function detectChord(chroma: ArrayLike<number>): ChordEstimate {
  const values = normalise(chroma);
  const candidates: ChordCandidate[] = [];

  for (let tonic = 0; tonic < 12; tonic++) {
    for (const template of CHORD_TEMPLATES) {
      let dot = 0;
      let templateEnergy = 0;
      const inChord = new Array<number>(12).fill(0);
      for (let degree = 0; degree < template.intervals.length; degree++) {
        const pc = (tonic + template.intervals[degree]) % 12;
        const weight = template.weights[degree];
        inChord[pc] = Math.max(inChord[pc], weight);
        dot += values[pc] * weight;
        templateEnergy += weight * weight;
      }
      let chromaEnergy = 0;
      let outside = 0;
      for (let pc = 0; pc < 12; pc++) {
        chromaEnergy += values[pc] * values[pc];
        if (inChord[pc] === 0) outside += values[pc];
      }
      const cosine = dot / (Math.sqrt(templateEnergy) * Math.sqrt(chromaEnergy) + 1e-12);
      const score = Math.max(0, cosine - outside * 0.2);
      candidates.push({ tonic, quality: template.quality, name: chordName(tonic, template.quality), score });
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.tonic - b.tonic);
  const best = candidates[0];
  const second = candidates[1];
  const margin = Math.max(0, best.score - second.score);
  return {
    ...best,
    confidence: Math.max(0, Math.min(1, best.score * 0.6 + margin * 0.8)),
    alternatives: candidates.slice(1, 5),
  };
}

/**
 * Fold a linear FFT magnitude spectrum (dB) into 12 chroma bins with a
 * semitone-centred Gaussian weight. Bins outside 55-2200 Hz are ignored.
 */
export function chromaFromSpectrum(
  spectrumDb: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
  options: { minFrequency?: number; maxFrequency?: number } = {},
): Float32Array {
  const chroma = new Float64Array(12);
  if (spectrumDb.length === 0 || sampleRate <= 0 || fftSize <= 0) return new Float32Array(12);
  const minFrequency = options.minFrequency ?? 55;
  const maxFrequency = options.maxFrequency ?? 2200;
  const binHz = sampleRate / fftSize;
  for (let bin = 1; bin < spectrumDb.length; bin++) {
    const frequency = bin * binHz;
    if (frequency < minFrequency || frequency > maxFrequency) continue;
    const db = spectrumDb[bin];
    if (!Number.isFinite(db)) continue;
    const power = Math.pow(10, db / 10);
    if (power < 1e-12) continue;
    const midi = 69 + 12 * Math.log2(frequency / 440);
    const nearest = Math.round(midi);
    const deviation = midi - nearest;
    const weight = Math.exp(-0.5 * (deviation / 0.35) ** 2);
    chroma[((nearest % 12) + 12) % 12] += power * weight;
  }
  let sum = 0;
  for (const value of chroma) sum += value;
  return Float32Array.from(chroma, (value) => (sum > 0 ? value / sum : 0));
}

export function detectChordFromSpectrum(
  spectrumDb: ArrayLike<number>,
  sampleRate: number,
  fftSize: number,
): ChordEstimate {
  return detectChord(chromaFromSpectrum(spectrumDb, sampleRate, fftSize));
}

export interface TempoStability {
  bpm: number;
  stability: number;
  spread: number;
}

/** Median BPM plus a MAD-based stability score in [0, 1]. */
export function tempoStability(bpms: ArrayLike<number>): TempoStability {
  const valid = Array.from(bpms).filter((bpm) => Number.isFinite(bpm) && bpm > 0);
  if (valid.length === 0) return { bpm: 0, stability: 0, spread: 0 };
  const sorted = [...valid].sort((a, b) => a - b);
  const median =
    sorted.length % 2 === 1
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const deviations = valid.map((bpm) => Math.abs(bpm - median)).sort((a, b) => a - b);
  const mad =
    deviations.length % 2 === 1
      ? deviations[(deviations.length - 1) / 2]
      : (deviations[deviations.length / 2 - 1] + deviations[deviations.length / 2]) / 2;
  const stability = Math.max(0, Math.min(1, 1 - (mad / Math.max(1, median)) * 4));
  return { bpm: median, stability, spread: mad };
}

export interface ChordSegment {
  atSeconds: number;
  name: string;
  confidence: number;
}

export interface ChordTrackerOptions {
  history?: number;
  switchVotes?: number;
}

export interface TrackedChord {
  chord: ChordEstimate;
  stable: boolean;
  votes: number;
  bpm: number;
  bpmStability: number;
  segments: ChordSegment[];
}

/**
 * Hysteresis tracker: a new chord must win `switchVotes` consecutive frames
 * (or be very confident) before it replaces the displayed one.
 */
export class ChordTracker {
  private readonly options: Required<ChordTrackerOptions>;
  private current: ChordEstimate | null = null;
  private candidateKey: string | null = null;
  private candidateVotes = 0;
  private readonly bpmHistory: number[] = [];
  private readonly segments: ChordSegment[] = [];

  constructor(options: ChordTrackerOptions = {}) {
    this.options = { history: options.history ?? 8, switchVotes: options.switchVotes ?? 3 };
  }

  get chord(): ChordEstimate | null {
    return this.current;
  }

  get timeline(): ChordSegment[] {
    return [...this.segments];
  }

  push(chroma: ArrayLike<number>, timeSeconds: number, bpm?: number): TrackedChord {
    const estimate = detectChord(chroma);
    if (bpm && Number.isFinite(bpm) && bpm > 0) {
      this.bpmHistory.push(bpm);
      if (this.bpmHistory.length > this.options.history) this.bpmHistory.shift();
    }
    const tempo = tempoStability(this.bpmHistory);
    const key = `${estimate.tonic}:${estimate.quality}`;

    let stable = false;
    if (!this.current) {
      this.current = estimate;
      this.segments.push({ atSeconds: timeSeconds, name: estimate.name, confidence: estimate.confidence });
      stable = true;
    } else {
      const currentKey = `${this.current.tonic}:${this.current.quality}`;
      if (key === currentKey) {
        this.current = { ...estimate, name: this.current.name };
        this.candidateKey = null;
        this.candidateVotes = 0;
        stable = true;
      } else {
        if (this.candidateKey === key) this.candidateVotes += 1;
        else {
          this.candidateKey = key;
          this.candidateVotes = 1;
        }
        if (this.candidateVotes >= this.options.switchVotes || estimate.confidence > 0.85) {
          this.current = estimate;
          this.segments.push({ atSeconds: timeSeconds, name: estimate.name, confidence: estimate.confidence });
          if (this.segments.length > 32) this.segments.shift();
          this.candidateKey = null;
          this.candidateVotes = 0;
          stable = true;
        }
      }
    }

    return {
      chord: this.current,
      stable,
      votes: this.candidateVotes,
      bpm: tempo.bpm,
      bpmStability: tempo.stability,
      segments: [...this.segments],
    };
  }

  reset(): void {
    this.current = null;
    this.candidateKey = null;
    this.candidateVotes = 0;
    this.bpmHistory.length = 0;
    this.segments.length = 0;
  }
}
