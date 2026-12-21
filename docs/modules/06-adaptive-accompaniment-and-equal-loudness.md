# 06 · Adaptive Accompaniment, ISO 226 Equal-Loudness and the Zero-Dropout Guard

## 1. Purpose & Audio Problem Solved

Three listening problems share one doc:

1. **The next chord should be idiomatic and smooth.** A Markov table alone
   jumps between unrelated roots; Neo-Riemannian moves alone wander without
   style. The accompaniment engine scores P/L/R neighbours with a
   variable-order Markov likelihood and the exact minimum voice-leading
   distance, so suggestions keep common tones and still follow the corpus.
2. **Quiet listening changes the mix.** The ear's low-frequency sensitivity
   falls faster than its midrange sensitivity as level drops, so a late-night
   headphone session sounds thin and a loud living room sounds boomy. ISO
   226:2023 gives the equal-loudness contours; inverting them at the reference
   and playback levels yields the shelf correction that preserves the
   perceived balance.
3. **A late callback is a dropout.** Look-ahead scheduling is a deadline
   problem. The guard records lateness against each block boundary, derives
   p95 jitter and a recommended lookahead, and keeps the AudioWorklet bridge
   optional so the studio still runs without it.

## 2. Signal Flow

```
 chord history ──► variable-order Markov (orders 1..N, JM backoff) ─┐
                                                                   ▼
 last triad ──► P/L/R neighbours ──► score = w_m·log P − w_v·d_VL ──► next chord
                                                                   │
                                          observe(chosen) ◄────────┘

 playback gain ──► L_f(playback phon) ─┐
 reference phon ──► L_f(reference phon) ┴─► G(f) = ΔL_f − Δphon
                                             │
                       ┌─────────────────────┴─────────────────────┐
                       ▼                                           ▼
              105 Hz low shelf                           3.2 kHz presence bell

 expected block t_k ──► lateness = actual − expected ──► ring buffer
                                                           │
                        underrun: lateness > block ◄───────┤
                        p95, σ, drift ──► recommended lookahead = p95 + 2σ + block
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
// src/lib/accompaniment.ts
export type NeoRiemannianOperation = 'P' | 'L' | 'R';

export function voiceLeadingDistance(from: number[], to: number[]): number;
export function tonnetzPath(from: number[], to: number[], maxDepth?: number): NeoRiemannianOperation[] | null;
export function generateTonnetzProgression(options: TonnetzProgressionOptions): HarmonicStep[];

export class VariableOrderMarkov {
  observe(sequence: string[]): this;
  observeTransition(history: string[], next: string): this;
  probability(history: string[], next: string): number;
  distribution(history: string[], candidates: string[]): Array<{ symbol: string; probability: number }>;
}

export class AdaptiveAccompanist {
  observe(pcs: number[]): this;
  suggest(limit?: number): AccompanimentSuggestion[];
  next(): AccompanimentSuggestion | null;
}

// src/lib/dsp/equalLoudness.ts
export function iso226Spl(phon: number, frequency: number): number;
export function iso226Phon(spl: number, frequency: number): number;
export function equalLoudnessCompensationDb(frequency: number, referencePhon: number, playbackPhon: number): number;
export function compensationFor(options?: CompensationOptions): CompensationResult;
export function createEqualLoudnessNode(context: AudioContext | null, options?: CompensationOptions): EqualLoudnessHandle | null;

// src/lib/audio/workletGuard.ts
export class SchedulingGuard {
  record(expectedTime: number, actualTime: number, options?: GuardRecordOptions): void;
  metrics(): GuardMetrics;
}
```

### 3.1 Voice-leading assignment

```
d_VL(p, q) = min_π Σ_k dist(p_k, q_π(k))
dist(a, b) = min(|a − b|, 12 − |a − b|)
```

The assignment is an injection when the sets differ in size (the smaller chord
is matched into the larger), solved by bitmask DP in `O(2^m · m)` for `m ≤ 16`
pitch classes.

### 3.2 Tonnetz operations on a triad `(r, quality)`

```
P: (r, maj) → (r, min)                 P: (r, min) → (r, maj)
L: (r, maj) → (r + 4, min)             L: (r, min) → (r + 8, maj)
R: (r, maj) → (r + 9, min)             R: (r, min) → (r + 3, maj)
```

Each operation is an involution and moves one voice by one or two semitones,
so `d_VL ∈ {1, 2}` along every Tonnetz edge.

### 3.3 Interpolated variable-order Markov

```
P_d(next | h) = count(h_d, next) / total(h_d)
λ_d           = total(h_d) / (total(h_d) + smoothing)
P_d           = λ_d · P_d + (1 − λ_d) · P_{d−1}
P_0           = unigram(next), or 1 / (|V| + 1) when unseen
```

### 3.4 ISO 226:2023

```
L_f = (10 / α_f) lg{ (p0²)^(α_r − α_f) [10^(α_r L_N / 10) − 10^(α_r T_r / 10)]
                     + 10^(α_f (T_f + L_U) / 10) } − L_U
α_r = 0.30   T_r = 2.4 dB   p0² = 4e-10 Pa²
```

`α_f`, `L_U` and `T_f` are interpolated in log-frequency from Table 1
(frequencies 20 Hz … 12.5 kHz). At 1 kHz the expression reduces to
`L_f = L_N`.

The listening correction compares the contour at the mastering reference and
at the actual playback level:

```
G(f) = [L_f(playback) − L_f(reference)] − (playback − reference)
G(1 kHz) = 0
```

The continuous correction is collapsed onto:

```
low shelf gain  = clamp(0.62 · mean_{25..120 Hz} G(f) + bassTrim,   −12, 12)
presence gain   = clamp(0.50 · mean_{2..5 kHz} G(f)  + presenceTrim,  −9,  9)
```

Scenario trims are calibration offsets, not ISO values: sealed headphones
(−2.5 dB bass, −1 dB presence), living-room speakers (−1, +1), car cabin
(+3, +1.5), studio (0, 0).

### 3.5 Scheduling guard

```
lateness_i  = actual_i − expected_i
underrun_i  = lateness_i > block duration
lookahead   = clamp(ceil(p95 + 2σ + block), 20 ms, 500 ms)
health      = starved  if any underrun or max > block
              drifting if p95 > 2·tolerance or |mean lateness| > tolerance
              locked   otherwise
```

## 4. Core Reference Implementation Notes

### 4.1 Exact assignment (`src/lib/accompaniment.ts`)

```ts
const size = 1 << targets.length;
const dp = new Float64Array(size).fill(Number.POSITIVE_INFINITY);
const choice = new Int8Array(size).fill(-1);
dp[0] = 0;
for (let mask = 0; mask < size; mask++) {
  if (!Number.isFinite(dp[mask])) continue;
  const assigned = popcount(mask);
  if (assigned >= sources.length) continue;
  for (let target = 0; target < targets.length; target++) {
    if (mask & (1 << target)) continue;
    const nextMask = mask | (1 << target);
    const cost = dp[mask] + pcDistance(sources[assigned], targets[target]);
    if (cost < dp[nextMask] - 1e-9) { dp[nextMask] = cost; choice[nextMask] = target; }
  }
}
```

The best full mask is the minimum over masks with `popcount = sources.length`;
`choice` reconstructs the pairs.

### 4.2 Tonnetz planner (`src/lib/accompaniment.ts`)

`generateTonnetzProgression` enumerates bounded P/L/R walks of exactly
`length − 1` edges, prunes with the remaining Tonnetz distance, and scores each
complete walk:

```
score = Σ_k d_VL(c_{k−1}, c_k) − w_m · Σ_k log P(c_k | c_{<k}) + ε_seed
```

The Tonnetz is bipartite by triad quality, so some start/target/length
combinations have no walk; the planner then returns the shortest real path to
the target rather than padding with a cadence that misses it.

### 4.3 Scenario harmonic plan (`src/lib/scenarioEngine.ts`)

Every case study contributes `surface triad → subtext triad → next surface` to
the planner corpus. A prompt's musical brief then carries:

```ts
interface HarmonicStep {
  pcs: number[];
  name: string;
  operation: 'P' | 'L' | 'R' | 'start';
  voiceLeading: number;
}
```

The Scenario Studio renders the plan as badges (`P → Cm · VL 1`), so the
surface-to-subtext move is visible and playable.

### 4.4 ISO 226 parameters (`src/lib/dsp/equalLoudness.ts`)

Table values are interpolated in log-frequency:

```ts
const t = Math.log10(f / f0) / Math.log10(f1 / f0);
const alpha = alpha0 + (alpha1 - alpha0) * t;
```

The forward and inverse forms share `parametersAt`, so
`iso226Phon(iso226Spl(phon, f), f) = phon` holds across the table.

### 4.5 Live Web Audio shelves (`src/lib/dsp/equalLoudness.ts`)

`createEqualLoudnessNode` builds `Gain → low shelf (105 Hz) → presence bell
(3.2 kHz) → output gain`. `setPlaybackGainDb` and `setScenario` recompute the
bands and ramp with `setTargetAtTime(…, 0.05)`, which avoids zipper noise while
the user drags the slider. Without `AudioContext` it returns `null`.

### 4.6 Guard and worklet bridge (`src/lib/audio/workletGuard.ts`)

`SchedulingGuard` keeps a bounded ring of lateness samples and derives all
metrics from it. `LookaheadScheduler.getGuardMetrics()` feeds the HUD.
`createWorkletGuard` loads a pass-through `AudioWorkletProcessor` from a Blob
URL; it returns `null` when `audioWorklet`, `AudioWorkletNode`, `Blob` or
`URL.createObjectURL` is missing, so jsdom and older browsers keep the
main-thread queue.

## 5. Failure Modes, `jsdom` Guards & Vitest Invariants

| Failure | Guard |
| --- | --- |
| Non-triad input to P/L/R | `identifyTriad` returns `null`; the planner skips the branch |
| Unequal chord sizes | injection assignment; unmatched target voices are free |
| Empty pitch-class set | maximal cost `12 · max(|p|, |q|)`, never `NaN` |
| No exact-length Tonnetz walk | shortest real path to the target is returned |
| Unseen Markov context | Jelinek-Mercer backoff to unigram, never zero |
| Corrupt Markov JSON | `fromJSON` returns a fresh model |
| Frequency outside 20 Hz–12.5 kHz | clamped to the table range |
| Extreme phon or gain | clamped to 0–100 phon, −48…+12 dB |
| No Web Audio in jsdom | `createEqualLoudnessNode(null)` and `createWorkletGuard(null)` return `null` |
| Worklet module failure | caught; the main-thread lookahead path continues |
| Timer lateness spike | underrun flagged, lookahead recommendation bounded at 500 ms |

Vitest suites:

- `src/test/accompaniment.test.ts` — triad identification (24 unique triads),
  P/L/R involutions, shortest paths, exact assignment vs sorted pairing,
  Markov backoff and snapshot round-trip, deterministic accompaniment,
  fixed-length Tonnetz plans that land on the target, seed variation.
- `src/test/equalLoudness.test.ts` — 1 kHz phon identity, forward/inverse
  round-trip across the table, monotonicity, zero compensation at 1 kHz,
  greater bass lift at lower playback, bounded shelves, scenario presets,
  `null` without Web Audio.
- `src/test/workletGuard.test.ts` — millisecond lateness, underrun/starved
  classification, bounded ring buffer, deterministic HUD trace, processor
  source registration, `null` without Web Audio.
- `src/test/scenarioEngine.test.ts` — the planned surface→subtext path is
  smooth, ends on the subtext triad and is deterministic.
