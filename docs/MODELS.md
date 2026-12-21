# SonaWave Model Registry

Every mathematical model in SonaWave, where it lives, and what it does. This is
the full registry: it extends the music-theory layer documented in
[`MATH_MODELS.md`](./MATH_MODELS.md) with the DSP, mastering, spatial, streaming
and collaboration models documented in [`modules/`](./modules/README.md).

All models are deterministic pure TypeScript. Randomness always flows through
`mulberry32(seed)`, so a seed pins the output. Web Audio, IndexedDB, canvas and
media devices are optional accelerators, never requirements.

## How the Song Creator uses the stack

```
prompt ──► producer preset (scale, root, BPM)
       ──► PPR harmonic loop ──► Plomp-Levelt voicing
       ──► Markov melody + Euclidean/golden/L-system rhythm + logistic dynamics
       ──► Karplus bass + phase-locked shimmer + additive pads/drums
       ──► HRTF binaural + Schroeder room + mid/side width
       ──► CQT + KL-NMF stem pass ──► bus gains
       ──► RBJ EQ + 4x true-peak limiter ──► BS.1770 loudness
       ──► Elias-Fano waveform + constellation fingerprint
       ──► Delta-CRDT room + NTP clock + Kalman/Lyapunov delivery
```

Source: `src/lib/songCreator.ts`. Every stage is listed below with its model.

## 1. Pitch, tuning and set theory

| Model | Equation / rule | Source |
| --- | --- | --- |
| Pitch-class group Z12 | `pc(n) = ((n mod 12) + 12) mod 12`; transpose/invert are rotations and reflections of a 12-bit mask | `src/lib/tuning.ts` |
| Interval-class vector | `ICV[i] = #{(a,b) : a<b, min(d,12−d)=i}` | `src/lib/tuning.ts` |
| 22-Shruti just intonation | `f(k) = f_Sa · r_k · 2^oct`, `r_k` from 1/1 … 243/128; `cents = 1200 log2 r_k` | `src/lib/tuning.ts`, `src/lib/harmony.ts` |
| Swara / Thaat / Melakarta | 12 pitch classes map to Swara names; `melakarta = 1 + 36·[M2] + 6·RiGa + DaNi` | `src/lib/tuning.ts` |
| Roman / functional analysis | chord quality from intervals above the root; secondary dominants detected when a V7 shape is not diatonic | `src/lib/harmony.ts` |

## 2. Harmonic and perceptual models

| Model | Equation / rule | Source |
| --- | --- | --- |
| Neo-Riemannian P/L/R | on `(0,4,7)`/`(0,3,7)`: flip third (P), move root by 1 (L), move fifth by 2 (R) | `src/lib/harmony.ts` |
| Octave-folded voice-leading distance | `d_VL = min_pi sum_k min(\|p_k-q_pi(k)\|, 12-\|p_k-q_pi(k)\|)`; exact injection assignment by bitmask DP | `src/lib/accompaniment.ts` |
| Tonnetz path and planner | BFS over the 24 major/minor triads through P/L/R involutions; walks scored by `sum d_VL - w sum log P` | `src/lib/accompaniment.ts` |
| Minimal voicing | `score = L1 + 0.15√L2 + 0.1·|center(target) − center(previous)|` | `src/lib/harmony.ts` |
| Plomp-Levelt roughness | `d(x) = e^{−3.5x} − e^{−5.75x}`, `x = |f1−f2|/CB(min f)`; chord sum over partial pairs `/(p·q)` | `src/lib/harmony.ts` |
| Critical bandwidth | `CB(f) = 25 + 75(1 + 1.4(f/1000)²)^{0.69}` | `src/lib/harmony.ts` |
| Tension curve | roughness + voice motion + tritone penalty | `src/lib/harmony.ts` |

## 3. Generative models

| Model | Equation / rule | Source |
| --- | --- | --- |
| Markov walk | `P(d′ = j \| d = i) ∝ e^{−0.85|i−j|} + 0.12·[j=0]` | `src/lib/mathMusic.ts` |
| Euclidean rhythm | Bjorklund / bucket distribution of `k` onsets over `n` steps | `src/lib/mathMusic.ts` |
| Logistic map | `x_{n+1} = r·x_n(1−x_n)`, `r = 3.2 + 0.8·chaos` | `src/lib/mathMusic.ts` |
| L-system | `M → MLM`, `L → RM`, bounded expansion | `src/lib/mathMusic.ts` |
| Golden canon | `onset_i = floor(16·frac(i·φ))`, Fibonacci pitch degrees | `src/lib/mathMusic.ts` |
| Variable-order Markov | `P_d = L_d P_d + (1-L_d) P_{d-1}`, `L_d = n_d/(n_d + smoothing)`; unigram base | `src/lib/accompaniment.ts` |
| Personalised PageRank | push residual while `|r_u|/d_u > ε`: `p_u += (1−α)r_u`, `r_v += α r_u A_uv/d_u`; `α = 0.15`, `ε = 1e-4` | `src/lib/spectralRadio.ts` |
| Camelot harmonic weight | same key 1.0, ±1 wheel 0.82, ±2 0.42, relative 0.76, mode change 0.5 | `src/lib/audio/spectralRadio.ts` |
| Tempo weight | `1/(1 + 3·|log2(ratio) folded|)` | `src/lib/audio/spectralRadio.ts` |

## 4. Analysis and estimation

| Model | Equation / rule | Source |
| --- | --- | --- |
| YIN difference | `d(τ) = Σ(x_j − x_{j+τ})²`, FFT cross-correlation fast path | `src/lib/dsp/pitchKeyDetector.ts` |
| CMNDF | `d′(0)=1`, `d′(τ) = d(τ)·τ / Σ_{k≤τ} d(k)` | `src/lib/dsp/pitchKeyDetector.ts` |
| pYIN | sparse CMNDF minima → Viterbi over log-frequency with octave-jump prior | `src/lib/dsp/pitchKeyDetector.ts` |
| Krumhansl-Schmuckler | Pearson correlation of rotated chroma against 24 major/minor profiles | `src/lib/dsp/pitchKeyDetector.ts` |
| Chord templates | cosine score `minus` non-chord-tone penalty over 8 chord qualities × 12 roots | `src/lib/dsp/chordTracker.ts` |
| Chord hysteresis | switch after `k` consecutive votes or confidence > 0.85 | `src/lib/dsp/chordTracker.ts` |
| Tempo autocorrelation | onset-envelope autocorrelation with harmonic summation and log-normal prior | `src/lib/dsp/pitchKeyDetector.ts` |
| Tempo stability | median BPM + MAD-based stability | `src/lib/dsp/chordTracker.ts` |
| Chroma folding | Gaussian semitone weight over 55 Hz–2.2 kHz FFT bins | `src/lib/dsp/chordTracker.ts` |

## 5. Time-frequency and source separation

| Model | Equation / rule | Source |
| --- | --- | --- |
| FFT / STFT | radix-2 Cooley-Tukey; Hann window, configurable hop | `src/lib/dsp/fft.ts` |
| Identity phase locking | `θ_k^syn = θ_k0^syn + (θ_k^ana − θ_k0^ana)` around spectral peaks | `src/lib/dsp/phaseLockedVocoder.ts` |
| Transient reset | `flux = Σ max(0, Δ|X_k|)/Σ|X_k|`; reset when `flux > max(0.06, μ + 1.5σ)` | `src/lib/dsp/phaseLockedVocoder.ts` |
| Constant-Q transform | `N_k = clamp(Q·fs/f_k, 16, maxWindow)`, per-band complex kernel | `src/lib/dsp/cqtNmf.ts` |
| KL-NMF | `H ← H⊙(Wᵀ(V/WH))/(Wᵀ1)`, `W ← W⊙((V/WH)Hᵀ)/(1Hᵀ)` | `src/lib/dsp/cqtNmf.ts` |
| Soft stem masks | component energy normalised to sum to 1 per cell | `src/lib/dsp/cqtNmf.ts` |
| Mask hints | nibble-quantised, downsampled, capped at 1.5 KB | `src/lib/dsp/cqtNmf.ts` |

## 6. Loudness and mastering

| Model | Equation / rule | Source |
| --- | --- | --- |
| ITU-R BS.1770 K-weighting | +4 dB high shelf at 1681.97 Hz then RLB high-pass at 38.14 Hz, re-derived per sample rate | `src/lib/lufs.ts` |
| Gated integrated loudness | `L = −0.691 + 10 log10(Σ G_c z_c)`; −70 LUFS absolute gate, −10 LU relative gate | `src/lib/lufs.ts` |
| True peak | 4× polyphase windowed-sinc interpolation, `20 log10 max|x↑|` | `src/lib/lufs.ts` |
| Look-ahead limiter | sliding-minimum required gain, one-pole release, verified final trim | `src/lib/lufs.ts` |
| Short-term loudness (EBU R128) | 3 s sliding K-weighted mean square, 100 ms hop | `src/lib/lufs.ts` |
| Loudness range (EBU Tech 3342) | absolute −70 LUFS gate, −20 LU relative gate, `LRA = P95 − P10` of short-term values | `src/lib/lufs.ts` |
| RBJ biquads | peaking/shelf/pass forms normalised by `a0` | `src/lib/dsp/masteringChain.ts` |
| Analytic EQ response | `|H(e^{jω})| = |b0 + b1e^{−jω} + b2e^{−2jω}| / |1 + a1e^{−jω} + a2e^{−2jω}|` | `src/lib/dsp/masteringChain.ts` |
| 4× true-peak limiter | polyphase interpolation → 4× gain computer → FIR decimation → verified trim | `src/lib/dsp/masteringChain.ts` |

| ISO 226:2023 equal-loudness | `L_f = (10/a_f) lg{(p0^2)^(a_r-a_f)[10^(a_r L_N/10)-10^(a_r T_r/10)] + 10^(a_f(T_f+L_U)/10)} - L_U`; `a_r = 0.30`, `T_r = 2.4`, `p0^2 = 4e-10` | `src/lib/dsp/equalLoudness.ts` |
| Equal-loudness compensation | `G(f) = [L_f(playback)-L_f(reference)] - (playback-reference)`; collapsed to a 105 Hz low shelf and a 3.2 kHz presence bell | `src/lib/dsp/equalLoudness.ts` |
| Listening scenario calibration | headphones `(-2.5, -1)` dB, living room `(-1, +1)`, car `(+3, +1.5)`, studio `(0, 0)` around the ISO contour | `src/lib/dsp/equalLoudness.ts` |

## 7. Spatial audio

| Model | Equation / rule | Source |
| --- | --- | --- |
| Woodworth ITD | `ITD(θ) = (a/c)(θ + sin θ)`, `a = 0.0875 m`, `c = 343 m/s` | `src/lib/dsp/spatialStage.ts` |
| ILD / head shadow | `ILD = 7.5 sin θ · min(1, f/3000)` dB, one-pole shadow filter | `src/lib/dsp/spatialStage.ts` |
| Pinna cue | short elevation-dependent reflection added to both ears | `src/lib/dsp/spatialStage.ts` |
| Schroeder-Moorer reverb | 4 parallel damped feedback combs + 2 series allpasses, `g_i = 10^{−3n_i/(fs·RT60)}` | `src/lib/dsp/spatialStage.ts` |
| Mid/side width | `L′ = M + wS`, `R′ = M − wS` | `src/lib/dsp/spatialStage.ts` |
| HRTF panner | Web Audio `PannerNode` with `panningModel = 'HRTF'` | `src/lib/dsp/spatialStage.ts` |
| Real spherical harmonics | `B_lm(t) = s(t)·Y_l^m(θ,φ)`; ACN order, SN3D, 3rd order = 16 channels | `src/lib/dsp/ambisonics.ts` |
| max-rE decoding | `g_l = P_l(r_E)`, `r_E = cos(137.9°/(N+1))` | `src/lib/dsp/ambisonics.ts` |
| Partitioned FFT HRTF convolution | UPOLS overlap-save: `Y = Σ_p X_{n−p}·H_p`, one forward FFT per input block, overlap-add reconstruction | `src/lib/dsp/ambisonics.ts` |
| Acoustic intensity | `I = ⟨W·[X,Y,Z]⟩`, `directivity = 2|I| / Σ⟨C²⟩` (1 = plane wave, 0 = diffuse) | `src/lib/dsp/ambisonics.ts` |

## 8. Compression and identification

| Model | Equation / rule | Source |
| --- | --- | --- |
| Min/max envelope | interleaved `[min, max]` buckets over the PCM | `src/lib/dsp/eliasWaveform.ts` |
| Delta zig-zag | `z(Δ) = 2Δ` if `Δ ≥ 0` else `−2Δ−1`; prefix sum reconstructs | `src/lib/dsp/eliasWaveform.ts` |
| Elias-Fano | `l = floor(log2(U/n))` low bits packed + unary high bits | `src/lib/dsp/eliasWaveform.ts` |
| Constellation map | log-magnitude local maxima, 2-bin/1-frame neighbourhood, top 5 per frame | `src/lib/dsp/audioFingerprint.ts` |
| Combinatorial hash | `(bin1:10 \| bin2:10 \| delta:12)` → 32 bits; 20-bit pair key | `src/lib/dsp/audioFingerprint.ts` |
| Time-offset histogram coherence | votes on `refFrame − queryFrame`; ±1 frame and ±2 delta tolerance; confidence = matched/query | `src/lib/dsp/audioFingerprint.ts` |
| Lineage classifier | confidence ≥ 0.30 identical, ≥ 0.12 remix, else sample if ≥ 5 matches and coverage ≥ 5 % | `src/lib/dsp/audioFingerprint.ts` |

## 9. Streaming, delivery and collaboration

| Model | Equation / rule | Source |
| --- | --- | --- |
| Kalman-Bucy ABR | constant-velocity model, exact Riccati discretisation, Joseph update, NIS-adaptive process noise | `src/lib/dsp/kalmanAbr.ts` |
| Lyapunov drift-plus-penalty | `min_r drift(Q²/2) + V(−quality + buffer penalty)` | `src/lib/dsp/kalmanAbr.ts` |
| HTTP Range cache | `url#etag#start` chunk identity, `Content-Range` parsing, full-body fallback | `src/lib/sync/audioChunkStore.ts` |
| Hybrid logical clock | physical time + logical counter, total order without trusting wall clocks | `src/lib/sync/deltaCrdt.ts` |
| LWW register / OR-set | greatest timestamp wins; observed-remove tags prevent resurrection | `src/lib/sync/deltaCrdt.ts` |
| NTP offset | `offset = ((t1−t0)+(t2−t3))/2`, best-delay filtering, median | `src/lib/sync/deltaCrdt.ts` |
| PI drift control | `raw = 0.35e + 0.08I + 0.02D`, rate clamped to ±2 %, conditional integration | `src/lib/sync/listenAlong.ts` |
| Delta-CRDT packet | fixed 16-byte frame: magic, version/kind, actor, Lamport, track, index, position, opcode | `src/lib/sync/listenAlong.ts` |
| HyperLogLog | `E ≈ α_m·m² / Σ 2^{−M_j}` for unique counts | `src/lib/sync/sketches.ts` |
| Count-Min Sketch | `count(x) = min_j CMS[j][h_j(x)]` for heavy hitters | `src/lib/sync/sketches.ts` |

## 10. Synthesis and rendering

| Model | Equation / rule | Source |
| --- | --- | --- |
| Karplus-Strong | fractional delay line + one-pole loop filter + damping; pick-position comb excitation | `src/lib/audio/karplus.ts` |
| Additive partials | sum of sine partials with ADSR envelope | `src/lib/songCreator.ts` |
| Drum synthesis | pitch-swept sine kick, noise + tone snare, high-passed noise hat, bent sine tabla | `src/lib/songCreator.ts` |
| Look-ahead transport | schedule while `nextTime < now + lookahead`; swing alternates `Δt(1±swing)` | `src/lib/audio/scheduler.ts` |
| OKLCH palette | OKLab → LMS → linear sRGB → gamma; WCAG contrast-clamped | `src/lib/palette.ts` |

| Deadline guard | `lateness = actual - expected`; underrun when `lateness > block`; `lookahead = clamp(ceil(p95 + 2 sigma + block), 20, 500)` ms | `src/lib/audio/workletGuard.ts` |
| AudioWorklet bridge | pass-through `AudioWorkletProcessor` loaded from a Blob URL; optional, returns `null` without worklet support | `src/lib/audio/workletGuard.ts` |

## 11. Music Check and diagnostics

| Model | Rule | Source |
| --- | --- | --- |
| Parallel perfects | two voices move in the same direction while the interval class stays 0 or 7 | `src/lib/musicCheck.ts` |
| Low-interval mud | interval class 1–4 with the lower note below E3 | `src/lib/musicCheck.ts` |
| Melodic span | `max(pitch) − min(pitch)` | `src/lib/musicCheck.ts` |
| Leap-to-step ratio | `count(|Δ| ≥ 5) / count(0 < |Δ| < 5)` | `src/lib/musicCheck.ts` |
| Phase correlation | Pearson r between left and right windows | `src/lib/musicCheck.ts` |
| Crest factor | `truePeakDb − integratedLufs` | `src/lib/musicCheck.ts` |

## 12. Scenario and case-study model

| Model | Equation / rule | Source |
| --- | --- | --- |
| Case-study similarity | `cosine = overlap / sqrt(|tokens|·|doc|)`; `score = 2·cosine + 0.3·ΣW[theme][t] + 0.5·bias[theme]` | `src/lib/scenarioEngine.ts` |
| Online margin update | accepted `W += 0.12`, `bias += 0.10`; rejected `W -= 0.12`, `bias -= 0.10`, runner-up `+0.06 / +0.05`; all clamped | `src/lib/scenarioEngine.ts` |
| Element inference | `bpm = feelBpm + (energy−0.5)·24 + bias`, `density = 0.35 + 0.4·energy + 0.12·darkness + bias` | `src/lib/scenarioEngine.ts` |
| AI scene provider | `ScenarioAiProvider.imagine` over an OpenAI-compatible endpoint, `null` on any failure | `src/lib/scenarioEngine.ts` |

| Harmonic plan | surface-mood triad to subtext triad by a scored Tonnetz walk over the case-study Markov corpus; consecutive `d_VL <= 2` | `src/lib/scenarioEngine.ts`, `src/lib/accompaniment.ts` |

Full specification: [`SCENARIOS.md`](./SCENARIOS.md). The accompaniment,
equal-loudness and scheduling models are blueprinted in
[`modules/06-adaptive-accompaniment-and-equal-loudness.md`](./modules/06-adaptive-accompaniment-and-equal-loudness.md).

## 13. Model → creator stage map

| Creator stage | Models |
| --- | --- |
| Prompt → key/tempo | producer presets, scale/thaat mapping, seeded determinism |
| Harmony | PPR, Camelot weight, Plomp-Levelt roughness, voice leading, neo-Riemannian tension, Tonnetz P/L/R planning, exact `d_VL` assignment, variable-order Markov accompaniment |
| Melody and rhythm | Markov walk, Euclidean rhythm, logistic map, golden canon, L-system |
| Timbre | 22-Shruti tuning, additive partials, Karplus-Strong, identity phase-locked vocoder |
| Space | ITD/ILD head model, 3rd-order spherical harmonics, max-rE decoding, partitioned-FFT HRTF convolution, Schroeder-Moorer reverb, mid/side width, HRTF panner |
| Mix | CQT, KL-NMF, soft stem masks, LUFS makeup |
| Master | RBJ EQ, 4× oversampled true-peak limiter, BS.1770 meter, EBU R128 short-term, EBU Tech 3342 LRA, ISO 226:2023 equal-loudness shelves, deadline guard |
| Identity | Elias-Fano waveform, constellation fingerprint, TOHC matching |
| Collaboration | Delta-CRDT room, NTP clock, PI drift controller |
| Delivery | Kalman-Bucy ABR, Lyapunov DPP jitter buffer, HTTP Range cache, HLL/CMS telemetry |
| Scenario → sketch | case-study cosine + online margin model, element inference, AI scene provider, Tonnetz harmonic plan, brief → Song Creator |

## 14. Determinism contract

- All stochastic stages receive an explicit `mulberry32` stream derived from
  `hashString(prompt|seed|parameters)`.
- Every model has unit tests in `src/test/`; the creator's end-to-end suite is
  `src/test/songCreator.test.ts`.
- No model depends on wall-clock time, `Math.random`, device state or network
  access for its numeric output.
