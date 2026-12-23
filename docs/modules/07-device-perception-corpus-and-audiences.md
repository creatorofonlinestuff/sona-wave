# 07 · Device perception, shruti lattice, raga fields and open corpus

This pass adds four pure kernels and the product surfaces built on them. Every
kernel keeps its formal vocabulary in code and documentation; the interface
only ever speaks about sound.

| Layer | Source | Test |
| --- | --- | --- |
| Playback-device perception | `src/lib/physics/devicePerception.ts` | `src/test/devicePerception.test.ts` |
| Device audition chain | `src/lib/audio/deviceChain.ts` | `src/test/deviceChain.test.ts` |
| 22-Shruti intonation lattice | `src/lib/physics/microtonalLattice.ts` | `src/test/microtonalLattice.test.ts` |
| ERB masking and optimal transport | `src/lib/physics/optimalTransportMasking.ts` | `src/test/optimalTransportMasking.test.ts` |
| Raga grammar and metric tension | `src/lib/physics/ragaGrammarField.ts` | `src/test/ragaGrammarField.test.ts` |
| Open music reference library | `src/lib/corpus/openMusicCorpus.ts` | `src/test/openMusicCorpus.test.ts` |
| Audience profiles and prahar | `src/lib/studio/audienceProfiles.ts` | `src/test/audienceProfiles.test.ts` |
| Zero-jargon UI guard | `tests/uiJargonGuard.test.ts` | itself |

## 1. How the device shapes the song

A device is a cascade of RBJ biquads evaluated exactly at
`H(e^{jω}) = (b0 + b1 z⁻¹ + b2 z⁻²) / (a0 + a1 z⁻¹ + a2 z⁻²)` with
`z⁻¹ = e^{-jω}` (complex.js). Five profiles are modelled: phone speaker,
commuter earbuds, laptop speakers, car cabin and the flat studio reference.
On top of the linear response each profile carries a soft-clip drive, a mono
sum, a broadband noise floor with an octave tilt and a stereo crosstalk term.

The perceptual path is:

1. Each voice becomes a harmonic series with `1/h` amplitudes.
2. The device magnitude shapes every partial and the saturation stage adds
   bounded 2nd/3rd harmonics.
3. Partial sets are spread into ERB excitation patterns (Glasberg–Moore,
   asymmetric slopes) and masked against the other voices and the noise floor.
4. Audibility is the fraction of a voice's energy above the masked threshold.
5. Drift from the studio reference is the 1-D Wasserstein-1 distance between
   the normalised excitation distributions.
6. Surviving partials feed Terhardt virtual-pitch weights, so a phone that
   cannot reproduce the fundamental still explains *why* the note is heard.

The one-click shine fix is a ridge-regularised least squares over the 2nd and
3rd harmonic gains:

```
minimise ||A g − t||² + λ||g||²    ⇒    (AᵀA + λI) g = Aᵀt
```

where `A` holds the phone magnitude at each harmonic and `t` is the desired
perceived level. The solution is clamped to `[0, 0.26]` and written as soft
upper-harmonic notes, so the bass stays felt without clipping. The audition
chain (`deviceChain.ts`) applies the same stages in Web Audio while the take
plays.

## 2. Continuous 22-Shruti intonation

The lattice combines three energies:

- Sethares/Plomp–Levelt roughness between harmonic partials weighted by
  `a_h = h^{-α}`, with a Tenney-height prior `log2(pq)`.
- Erlich harmonic entropy over a Farey rational lattice,
  `H_E(x) = −Σ p_i ln p_i`, with a Gaussian window and a `1/q` simplicity prior.
- A driven-resonator response from the tanpura drone,
  `H(f) = f0² / (f0² − f² + j f f0/Q)`.

The raga target term pulls each swara toward its komal/tivra inflection
(Yaman, Darbari Kanada, Bhairavi), while pure-interval constraints couple
neighbouring swaras. The normal equations are solved with ml-matrix, clamped
to ±50 cents around each Shruti ratio, then refined on a 0.25-cent grid against
the drone roughness landscape. `RAGA_INTONATION` and `SHRUTI_22` share the same
22-ratio table as the tuning module.

## 3. ERB masking and optimal voicing

`ERB(f) = 24.7(4.37 f_kHz + 1)` and `ERB-rate = 21.4 log10(1 + 0.00437 f)`.
Excitation spreads upward with a shallower slope than downward, reproducing
the upward spread of masking. The masked threshold is the maximum of the
absolute threshold of hearing (Terhardt) and the masker excitation minus a
just-noticeable margin.

For two normalised distributions on a line, the exact Wasserstein-1 distance
is the area between their CDFs:

```
W1(P, Q) = ∫ |F_P(x) − F_Q(x)| dx
```

`optimizeVoicing` searches octave transpositions for the assignment that
maximises the smallest pairwise `W1`, keeping the anchor voice fixed. That is
the math behind "Unmask & Balance Voices".

## 4. Raga grammar and metric tension

Melody is an order-2 Markov chain with Dirichlet smoothing:

```
P(n | a, b) ∝ count(a, b → n) + α · π(n)
```

Counts come from arohana/avarohana direction, pakad motifs and a stationary
distribution that favours vadi then samvadi; varjya notes are masked to zero.
Unseen contexts back off to order 1 with weight `λ`.

Rhythm follows a Lerdahl–Jackendoff hierarchy: sam 4, tali 3, khali 2, other
vibhag starts 1, inner matras 0.5. Teentaal (16), Jhaptal (10), Rupak (7),
Dadra (6) and Keherwa (8) are all encoded. The tension field is

```
E = Σ_t ( α · d_tonal(s_t) + β · syncopation(t) + γ · |Δp_t|² )
```

where `d_tonal` is the distance from vadi/samvadi and syncopation measures
stress displaced across a stronger beat.

## 5. Open music reference library

`data/open-music-corpus.json` is a curated, multi-tradition set of records
with three provenances: CompMusic/Dunya-style raga telemetry, TheoryTab /
Hooktheory-style progressions and AcousticBrainz/Lakh-style structural
features. Every record reduces to seven numbers:

```
harmonicTension, melodicContour, rhythmicDensity,
registerBalance, energyArc, hookRepetition, bpm
```

The importer accepts the bundled schema or native-shaped JSON from any source,
clamps every value and reports issues instead of throwing. Matching
standardises each feature by the corpus mean and spread (a diagonal
Mahalanobis distance). The UI receives only plain sentences such as "Your
chorus lifts 25% more energy than typical indie-pop tracks."

## 6. Audience modes and prahar

Four modes reshape generation, overlays and feedback:

| Mode | Focus | Overlay |
| --- | --- | --- |
| Songwriter / Creator | hook, lyric phrasing, chord shapes | chord tones |
| Indian Classical / Fusion | arohana, pakad, tala, prahar | swara, vadi/samvadi |
| Producer / Mix-Ready | separation, energy arc, pocket | chord tones |
| Student / Practice | degrees, call-and-response, fingering | degrees, swara, fingerings |

The eight three-hour prahars start at 06:00 and map a local hour to a plain
time-of-day hint and raga suggestion. The active mode travels with the song and
co-pilot requests as `context.audience` and `context.localHour`, and the API
clamps both before use.

## 7. Interface and platform invariants

- **Zero jargon.** `tests/uiJargonGuard.test.ts` extracts quoted strings, template
  literals and JSX text from components and the new kernels, and checks runtime
  copy exported by the audience, device and corpus modules. Comments and imports
  are stripped first so the kernels may keep their proper mathematical names.
- **Mobile hardening.** `env(safe-area-inset-*)`, `100dvh`, 16px inputs and
  ≥16px edge padding at ≤560px; the new grids collapse to one or two columns.
- **Permanent E2E.** `e2e/audienceCorpus.spec.ts` runs Playwright with
  `@axe-core/playwright` at 1440×900, 390×844 and 360×800, covering all four
  audience modes, the five device previews, the shine fix, open-record import
  and audition, and zero horizontal overflow.
