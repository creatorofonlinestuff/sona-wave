# 03 · Spectral PPR Harmonic Radio, pYIN / Krumhansl Key and Beat-Sync Crossfade

## 1. Purpose & Audio/Bandwidth Problem Solved

A DJ set is a graph walk: the next track should be harmonically compatible and
tempo-close, but "compatible" is subjective and a full PageRank over a large
catalogue is wasted work when the user only needs a short queue around one
anchor. SonaWave uses **Andersen-Chung-Lang local-push personalised PageRank**
with `α = 0.15` and `ε = 1e-4` over a CSR graph, then re-ranks the top nodes with
a Camelot-wheel key weight and a tempo weight. The solve touches only the
neighbourhood whose residual exceeds `ε`, so a 24-node pivot costs well under
2 ms.

The same harmonic data drives three analysis surfaces:

- **Chord tracking** from a 12-bin chromagram with template matching and
  hysteresis;
- **pYIN f0** and **Krumhansl-Schmuckler** 24-key detection from a chroma
  vector, tagged on the Camelot wheel;
- **beat-synchronous auto-crossfade** that aligns downbeat grids, optionally
  time-stretches the incoming track, and renders an equal-power blend through a
  resonant TPT state-variable filter sweep.

## 2. DSP Signal Flow Diagram

```
 scales/vibes ──► buildCsr(edges) ──► CsrMatrix { values, colIndices, rowPtr }
                                            │
                                  localPush(anchor, α, ε)
                                            │
                                  p (PageRank), r (residual)
                                            │
                          topNodes ──► transitionWeight(Camelot, BPM)
                                            │
                                            ▼
                                     Vibe Pivot queue

 PCM ──► STFT ──► 12-bin chroma ──► chord templates ──► hysteresis ──► chord log
                   │                                          │
                   └──► Krumhansl 24 profiles ──► key + Camelot ┘

 PCM ──► YIN difference ──► CMNDF ──► sparse minima ──► Viterbi ──► f0 track
 PCM ──► onset envelope ──► autocorrelation + harmonics ──► BPM / beat grid
                                            │
                              alignDownbeats(outgoing, incoming)
                                            │
                     equal-power gains ──► TPT SVF sweep ──► crossfade PCM
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface CsrMatrix {
  rows: number;
  values: Float32Array;
  colIndices: Int32Array;
  rowPtr: Int32Array;
}

export interface PushOptions {
  alpha?: number;
  epsilon?: number;
  maxIterations?: number;
}

export interface HarmonicNode extends RadioNode {
  camelot: string;
  bpm: number;
  energy?: number;
}

export interface ChordEstimate extends ChordCandidate {
  confidence: number;
  alternatives: ChordCandidate[];
}

export interface KeyEstimate {
  tonic: number;
  mode: MusicalMode;
  camelot: string;
  correlation: number;
  confidence: number;
  alternatives: Array<{ tonic: number; mode: MusicalMode; camelot: string; correlation: number }>;
}

export interface BeatAlignment {
  beatSeconds: number;
  barSeconds: number;
  delaySeconds: number;
  signedDelaySeconds: number;
  phaseErrorBeats: number;
  stretchFactor: number;
  incomingStartSeconds: number;
  alignedBpm: number;
}
```

**Local push.** For teleport `α` and residual `r`, the push at node `u` with
out-degree `d_u` is

```
p_u ← p_u + (1 − α)·r_u
r_u ← 0
r_v ← r_v + α·r_u·(A_uv / d_u)      for every edge u → v
```

Push node `u` only while `|r_u| / d_u > ε`. The residual mass tends to `α`, and
the result approximates the personalised PageRank vector
`p = α·e_anchor + (1 − α)·p·W` within `ε` in the degree-normalised norm.

**Harmonic re-ranking.** With wheel distance `d = min(|w_a − w_b|, 12 − |w_a − w_b|)`:

```
camelot = 1.0 same key · 0.82 same mode, d = 1 · 0.42 same mode, d = 2
        · 0.76 relative major/minor · 0.5 mode change, d = 1 · 0.12 / 0.1 far
bpm     = 1 / (1 + 3·|log2(ratio) folded into [0, 1]|)
combined = 0.65·camelot + 0.35·bpm
edge     = combined · (0.5 + target.energy)
score    = ppr · (0.35 + 0.65·combined)
```

**Chord template score.** For a normalised chroma `c`, chord-tone weights `w`:

```
dot = Σ_{degrees} c[(tonic + interval_d) mod 12] · w_d
cosine = dot / (‖w‖·‖c‖ + 1e-12)
score  = max(0, cosine − 0.2·Σ_{pc ∉ chord} c[pc])
confidence = clamp(0.6·score + 0.8·(score − second), 0, 1)
```

**pYIN.** The YIN difference function and cumulative mean normalised difference:

```
d(τ) = Σ_j (x_j − x_{j+τ})²
d′(0) = 1,     d′(τ) = d(τ)·τ / Σ_{k=1..τ} d(k)
```

Sparse local minima below a threshold become candidate states; the Viterbi
transition is a log-normal prior on semitone jumps with an octave-jump penalty:

```
transition = −0.5·(12·log2(f_k / f_j) / σ)² − 2.5·[ |Δsemitones| ≈ 12 ]
emission   = log(probability) − 2·aperiodicity
```

**Krumhansl-Schmuckler.** Rotate the chroma to each tonic, then correlate with
the major/minor profiles:

```
r = Σ(a_i − ā)(b_i − b̄) / sqrt(Σ(a_i − ā)² · Σ(b_i − b̄)²)
key = argmax over 24 rotations; confidence = r_best − r_second
```

**Beat alignment and equal power.**

```
bar = (60 / bpm)·beatsPerBar
delay = ((out.downbeat − in.downbeat) mod bar + bar) mod bar
signed = delay > bar/2 ? delay − bar : delay
stretch = incoming.bpm / outgoing.bpm
g_out(t) = cos(πt/2),   g_in(t) = sin(πt/2)
```

## 4. Core Reference Implementation Code

### 4.1 Andersen-Chung-Lang local push (`src/lib/spectralRadio.ts`)

```ts
export function localPush(
  graph: CsrMatrix,
  seeds: number | Array<{ node: number; weight: number }>,
  options: PushOptions = {},
): PushResult {
  const alpha = options.alpha ?? 0.15;
  const epsilon = options.epsilon ?? 1e-4;
  const maxIterations = options.maxIterations ?? 2000;
  const p = new Float32Array(graph.rows);
  const r = new Float32Array(graph.rows);
  const seedList = typeof seeds === 'number' ? [{ node: seeds, weight: 1 }] : seeds;
  const mass = seedList.reduce((sum, seed) => sum + Math.abs(seed.weight), 0) || 1;
  for (const seed of seedList) r[seed.node] += seed.weight / mass;

  let iterations = 0;
  while (iterations < maxIterations) {
    let best = -1;
    let bestRatio = 0;
    for (let node = 0; node < graph.rows; node++) {
      const degree = rowSum(graph, node) || 1e-9;
      const ratio = Math.abs(r[node]) / degree;
      if (ratio > epsilon && ratio > bestRatio) {
        bestRatio = ratio;
        best = node;
      }
    }
    if (best < 0) break;
    const residual = r[best];
    p[best] += (1 - alpha) * residual;
    r[best] = 0;
    const degree = rowSum(graph, best) || 1;
    for (let at = graph.rowPtr[best]; at < graph.rowPtr[best + 1]; at++) {
      r[graph.colIndices[at]] += alpha * residual * (graph.values[at] / degree);
    }
    iterations += 1;
  }
  return { p, r, iterations };
}
```

### 4.2 CSR construction (`src/lib/spectralRadio.ts`)

```ts
export function buildCsr(rows: number, edges: Array<[number, number, number]>): CsrMatrix {
  const rowPtr = new Int32Array(rows + 1);
  for (const [row] of edges) rowPtr[row + 1] += 1;
  for (let row = 1; row <= rows; row++) rowPtr[row] += rowPtr[row - 1];
  const cursor = rowPtr.slice(0, rows);
  const values = new Float32Array(edges.length);
  const colIndices = new Int32Array(edges.length);
  for (const [row, col, weight] of edges) {
    const at = cursor[row]++;
    colIndices[at] = col;
    values[at] = weight;
  }
  return { rows, values, colIndices, rowPtr };
}
```

### 4.3 Camelot compatibility (`src/lib/audio/spectralRadio.ts`)

```ts
const CAMELOT_MAJOR = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
const CAMELOT_MINOR = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];

export function camelotCode(pitchClass: number, mode: MusicalMode): string {
  const pc = ((Math.round(pitchClass) % 12) + 12) % 12;
  const wheel = mode === 'major' ? CAMELOT_MAJOR[pc] : CAMELOT_MINOR[pc];
  return `${wheel}${mode === 'major' ? 'B' : 'A'}`;
}

export function camelotWeight(from: string, to: string): number {
  const a = parseCamelot(from);
  const b = parseCamelot(to);
  if (!a || !b) return 0.1;
  if (a.wheel === b.wheel && a.mode === b.mode) return 1;
  const distance = wheelDistance(a.wheel, b.wheel);
  if (a.mode === b.mode) {
    if (distance === 1) return 0.82;
    if (distance === 2) return 0.42;
    return 0.12;
  }
  if (a.wheel === b.wheel) return 0.76; // relative major/minor
  if (distance === 1) return 0.5;
  return 0.1;
}
```

### 4.4 Chord template matching (`src/lib/dsp/chordTracker.ts`)

```ts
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
```

### 4.5 Krumhansl-Schmuckler key detection (`src/lib/dsp/pitchKeyDetector.ts`)

```ts
export const KRUMHANSL_MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
export const KRUMHANSL_MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export function detectKey(chroma: Float32Array): KeyEstimate {
  const scores: Array<{ tonic: number; mode: MusicalMode; camelot: string; correlation: number }> = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    const aligned = new Float64Array(12);
    for (let degree = 0; degree < 12; degree++) aligned[degree] = chroma[(degree + tonic) % 12];
    scores.push({ tonic, mode: 'major', camelot: camelotCode(tonic, 'major'), correlation: correlation(aligned, KRUMHANSL_MAJOR) });
    scores.push({ tonic, mode: 'minor', camelot: camelotCode(tonic, 'minor'), correlation: correlation(aligned, KRUMHANSL_MINOR) });
  }
  scores.sort((a, b) => b.correlation - a.correlation);
  const best = scores[0];
  const second = scores[1];
  return {
    tonic: best.tonic,
    mode: best.mode,
    camelot: best.camelot,
    correlation: best.correlation,
    confidence: Math.max(0, best.correlation - second.correlation),
    alternatives: scores.slice(1, 5),
  };
}
```

### 4.6 Downbeat alignment and equal-power gains (`src/lib/audio/beatCrossfader.ts`)

```ts
export function alignDownbeats(
  outgoing: BeatGrid,
  incoming: BeatGrid,
  beatsPerBar = outgoing.beatsPerBar,
): BeatAlignment {
  const beatSeconds = 60 / (outgoing.bpm || 120);
  const barSeconds = beatSeconds * beatsPerBar;
  const raw = outgoing.downbeatOffset - incoming.downbeatOffset;
  const delaySeconds = ((raw % barSeconds) + barSeconds) % barSeconds;
  const signedDelaySeconds = delaySeconds > barSeconds / 2 ? delaySeconds - barSeconds : delaySeconds;
  const stretchFactor = incoming.bpm > 0 && outgoing.bpm > 0 ? incoming.bpm / outgoing.bpm : 1;
  return {
    beatSeconds,
    barSeconds,
    delaySeconds,
    signedDelaySeconds,
    phaseErrorBeats: signedDelaySeconds / beatSeconds,
    stretchFactor,
    incomingStartSeconds: incoming.downbeatOffset,
    alignedBpm: outgoing.bpm,
  };
}

export function equalPowerGains(progress: number): { outgoing: number; incoming: number } {
  const t = Math.max(0, Math.min(1, progress));
  return { outgoing: Math.cos((t * Math.PI) / 2), incoming: Math.sin((t * Math.PI) / 2) };
}
```

## 5. Failure Modes, `jsdom` Guards & Vitest Invariants

| Failure | Guard / behaviour |
| --- | --- |
| Anchor not in graph | `harmonicRadioQueue` returns an empty queue with zero elapsed time |
| Isolated node (`d_u = 0`) | residual criterion uses `1e-9`, push divides by `1` |
| Push never converges | `maxIterations` (default 400 in the radio, 2000 in the core) bounds work |
| Malformed Camelot code | `parseCamelot` returns `null`, weight falls back to `0.1` |
| Zero chroma | `normalise` leaves all zeros; scores are `0` rather than `NaN` |
| No pitch candidate | `yinPitch` returns `{ frequency: 0, voiced: false, aperiodicity: 1 }` |
| Unvoiced frame in pYIN | emitted as a zero-frequency state, Viterbi segments split at unvoiced gaps |
| Invalid BPM history | filtered to finite positive values; median/MAD of an empty set is `0` |
| Very short beat grids | `barSeconds <= 0` guards the next-downbeat calculation |
| No Web Audio | the crossfade still plans and renders offline; only live playback is skipped |

**Vitest invariants**

- `src/test/spectralRadio.test.ts` — PPR mass is conserved within `α`, the
  queue is sorted and excludes the anchor, and the CSR structure matches a
  dense reference.
- `src/test/chordTracker.test.ts` — a synthetic C-major triad yields `C`, the
  hysteresis needs consecutive votes to switch, and the tempo stability is 1
  for a constant BPM.
- `src/test/pitchKeyDetector.test.ts` and `src/test/pitch.test.ts` — a 440 Hz
  tone tracks to A4 within a cent, an octave-shifted input does not flip the
  track, and a C-major profile maps to the expected Camelot code.
- `src/test/beatCrossfader.test.ts` and `src/test/djMixer.test.ts` — aligned
  downbeats minimise `phaseErrorBeats`, equal-power gains sum to unit power,
  and the rendered crossfade has no discontinuity at the seam.
