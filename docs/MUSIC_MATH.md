# Music-Math Engine

The `src/lib/musicMath/` and `src/lib/theme/` modules form a pure, deterministic
mathematics layer under the studio. They never touch the DOM, Web Audio or the
network, so every invariant below is exercised directly in Vitest.

## File map

| Module | Responsibility |
| --- | --- |
| `musicMath/pitchAlgebra.ts` | Z12 group actions, 5-limit monzos, Tenney distance, 22-shruti table, Plomp-Levelt roughness |
| `musicMath/ragaHarmonyGraph.ts` | 72 Melakarta janaka ragas, janya/mode graphs, Roman numerals, Tonnetz geodesics, raga-chord compatibility |
| `musicMath/spectralAnalyzer.ts` | Windowed STFT, parabolic peak interpolation, centroid/flux/HNR, 12- and 22-bin chromagrams |
| `musicMath/proceduralSynth.ts` | Karplus-Strong waveguide, all-pass fractional delay, additive/FM piano, tanpura bed |
| `musicMath/rhythmLattice.ts` | Bjorklund Euclidean rhythms, tala accent vectors, polyrhythm LCM grid |
| `musicMath/liveMusicCheck.ts` | Vivadi detection, parallel perfects, leap distance, tuning drift, timing jitter |
| `theme/adaptivePalette.ts` | Audio/prompt to OKLCH, WCAG AA clamping, palette persistence |

## Pitch algebra

- **12-TET** is modelled on the cyclic group Z12: `pc = (round(n) mod 12 + 12) mod 12`.
  Transposition is addition, inversion is `pc -> 2·axis - pc`, and the shortest
  melodic distance is `min(d, 12 - d)`.
- **5-limit just intonation** is the monzo lattice `r = 2^a · 3^b · 5^c`.
  `ratioToMonzo` factors out primes 2, 3 and 5 and returns `null` for any
  interval containing a higher prime (7/4, 11/8, ...). Cents are
  `1200·(a + b·log2 3 + c·log2 5)`.
- **Tenney harmonic distance** is `HD(p/q) = log2(p·q)` after gcd reduction.
  Unison is 0, the octave is 1, and odd-prime complexity increases from there
  (fifth < major third < tritone).
- **22-Shruti** reuses the studio's ratio table (`src/lib/tuning.ts`), keeping
  the microtonal synth and the theory bench on the same source of truth.
- **Plomp-Levelt roughness** sums over partial pairs:
  `D = Σ a_m a_n (e^{-b1 s |f_m - f_n|} - e^{-b2 s |f_m - f_n|})`,
  with `s = 0.24 / (0.0207·f_min + 18.96)`, `b1 = 3.5`, `b2 = 5.75` and
  `a_m = m^{-1.2}`. Unison has coincident partials; the octave has many
  coincidences, the semitone almost none, so `D(octave) < D(fifth) < D(semitone)`.

## Raga graph

Melakarta `n` is generated combinatorially:

```
M  = n > 36 ? 6 : 5                     (M2 / M1)
RG = RI_GA_PAIRS[floor(((n-1) mod 36) / 6)]
DN = DA_NI_PAIRS[(n-1) mod 6]
scale = [0, RG[0], RG[1], M, 7, DN[0], DN[1]]
```

This reproduces the canonical 72 janaka scales (15 Mayamalavagowla,
29 Shankarabharanam, 65 Kalyani, 72 Rasikapriya). Each raga becomes a directed
multigraph: arohana edges ascend, avarohana edges descend, and pakad edges carry
a 2.2x weight. Vadi and samvadi nodes are weighted 2.5 and 1.8.

Roman numerals parse accidentals, case, quality and extensions (`bII7`, `vi`,
`V7/V`). Secondary dominants resolve through the target's structural root
(not its sorted pitch-class list), and tritone substitution transposes the
whole chord by six semitones.

The Tonnetz metric is a breadth-first shortest path over Z12 with generators
`{+7, +4, -7, -4}`, so it is a genuine graph geodesic: symmetric, zero on the
diagonal and obeying the triangle inequality for all 12x12x12 triples.

**Compatibility** combines

```
weighted Jaccard = Σ min(ragaWeight(pc), chord(pc)) / Σ max(...)
interval cosine  = cos(IV(raga), IV(chord))
score            = 0.6 · Jaccard + 0.4 · cosine
```

where the interval vector counts interval classes 1..6 of each pitch-class set.

## Spectral analyser

- Windows: Hann, Blackman-Harris and rectangular. FFT sizes are 1024, 2048 or
  4096 with a default 75% hop; zero-padding doubles the transform.
- Peaks are refined by parabolic interpolation in the **log-magnitude** domain,
  which removes most of the Hann-window bias.
- `centroid = Σ f_k |X_k| / Σ |X_k|`, `flux = ||Δ|X|||₂ / √N`, and HNR sums
  harmonic power in ±2 bins around `h·f0` versus the remaining spectrum.
- Chromagrams fold bin power into 12 equal-tempered or 22 shruti bins
  (the latter measured against a tonic).
- **Parseval**: for the unnormalised radix-2 FFT,
  `Σ |x[n]|² = (1/N) Σ |X[k]|²`. `parsevalError` asserts this to 1e-10.

## Procedural synthesis

- **Karplus-Strong waveguide**: integer delay line plus a first-order all-pass
  `H(z) = (η + z^-1)/(1 + η z^-1)` for the fractional tuning delay, with
  `η = (1-d)/(1+d)`. A one-pole low-pass and loop gain `g ∈ (0,1)` provide
  damping. The excitation is pick-position comb-shaped noise.
- **Additive piano**: inharmonic partials `f_n = n·f0·√(1 + B·n²)` with
  velocity-mapped `B`, exponential per-partial decay and an attack/release ADSR.
- **FM electric piano**: two operators with an exponentially decaying index.
- **Tanpura**: harmonic series on `{1, 3/2, 2, 3}` (Sa-Pa) or
  `{1, 4/3, 2, 8/3}` (Sa-Ma), slow phase-offset swells and a small chorus
  detune.

## Rhythm lattice

Bjorklund's grouping algorithm repeatedly pairs the shortest groups:

```
E(k, n): start with k [1] groups and n-k [0] groups
while remainder > 1: pair min(a, b) groups, keep the leftover tail
```

It always returns exactly `k` onsets in `n` steps and the cyclic gaps differ by
at most one (`isMaximallyEven`). Talas add a sam/tali/khali accent vector
(1 / 0.72 / 0.45 / 0.22) on top of Teental 16, Jhoomra 14, Rupak 7,
Jhaptal 10 and Dadra 6. Polyrhythms are placed on their LCM grid.

## Adaptive palettes

Audio features map directly onto OKLCH:

```
hue        θ = log-mapped spectral centroid
chroma     C = 0.035 + RMS · 0.16
lightness  L spread = 0.15 + consonance · 0.85
```

Prompt palettes reuse the deterministic OKLCH mood synthesizer. Every result is
post-processed by `enforcePaletteAA`: text-on-canvas, text-on-surface,
accent-on-canvas and on-accent pairs are nudged toward white or black until
`contrastRatio >= 4.5`. Saved palettes round-trip through
`localStorage` (`sonawave.palettes.saved.v1`).

## Live music check

| Diagnostic | Definition |
| --- | --- |
| Vivadi | pitch class absent from the tonic-transposed scale set |
| Parallel fifths/octaves | two voices moving in the same direction while preserving interval 7 or 0 |
| Leap distance | `max |next[i] - previous[i]|` after sorting voicings |
| Tuning drift | `Δc = 1200 log2(f_measured / f_expected)` |
| Timing jitter | `σ(t_event - nearest grid line)` |

## AI co-pilot

`src/lib/aiCoPilot.ts` produces five structured suggestions - graha bhedam,
reharmonisation, tala variation, rasa patch and drone - each carrying playable
`{ step, midi, length, velocity }` notes plus a rationale:

| Field | Meaning |
| --- | --- |
| `tenneyDistance` | `HD(p/q)` of the pivot or root motion |
| `roughnessBefore/After` | Plomp-Levelt chord roughness before and after the move |
| `roughnessDelta` | `After - Before` |
| `sharedPivots` | Pitch classes common to the old and new collections |
| `compatibility` | Raga-chord score from `ragaHarmonyGraph.ts` |

The deterministic engine is seeded by
`hash(prompt, scaleId, rootMidi, chordPcs, seed)`, so the same prompt and context
always produce the same playable phrase. A remote provider is optional: a POST
to `VITE_AI_ENDPOINT` (default `/api/produce`) is parsed by
`parseCoPilotResponse`, which whitelists kinds and waves, clamps MIDI to
`0..127`, steps to `0..63`, durations to `1..16` and drops any suggestion with no
notes. Network, timeout, non-OK, malformed or empty responses fall back to the
local engine without throwing. API keys live on the server, never in the client.

`src/lib/theme/vibeBundle.ts` composes the same suggestions into one prompt
bundle: palette + patch + drone + tala + notes.

## MusicXML export

`src/lib/musicxml.ts` writes MusicXML 4.0 `score-partwise` for three parts
(chords, bass, melody), one 4/4 measure per 16-step loop:

- each track is reduced to a single voice; simultaneous notes become
  `<chord/>` members and overlapping notes are clipped at the next onset,
- durations are decomposed into notatable values (`16, 12, 8, 6, 4, 3, 2, 1`
  sixteenths) so every `<type>` is valid,
- 22-Shruti intonation is written as fractional
  `<alter> = diatonic alter + cents / 100</alter>`,
- chord symbols become `<harmony>` elements, and `songToMusicXml` repeats
  section measures with a tempo direction per section.

## Voice safety

`src/lib/dsp/voiceSafety.ts` provides cosine edge ramps, a one-pole DC blocker
`y[n] = x[n] - x[n-1] + R y[n-1]` with `R = e^{-2π fc/fs}`, a static peak limiter
and a fixed-size allocator that steals the oldest note at the polyphony ceiling.
The live engine plays `safePluck` (ramp → DC block → limit), caps voices at 16,
disconnects pluck nodes on `ended`, and offers Sa-Pa / Sa-Ma drone modes.

## Verification

```bash
npm run lint      # tsc --noEmit
npm test          # Vitest, includes every invariant above
npm run build     # typecheck + Vite bundle
npm run verify:ui # Playwright (system Edge) at 1440x900 and 390x844
npm run visual    # responsive screenshot audit
```
