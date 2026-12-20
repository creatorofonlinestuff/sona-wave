# SonaWave Mathematical Models

Every generative, analytical and DSP model in SonaWave is deterministic and unit-tested. This document is the specification the TypeScript engines implement.

## 1. Pitch-class algebra on Z12

Pitch classes form the cyclic group Z12 = {0, 1, ..., 11}:

```
pc(n)      = ((n mod 12) + 12) mod 12
mask(S)    = OR over n in S of (1 << pc(n))
transpose  = ((mask << k) | (mask >> (12 - k))) & 0xFFF
invert     = { (12 - pc) mod 12 : pc in mask }
```

The interval-class vector counts unordered pairs by their shortest distance:

```
ICV[i] = # { (a, b) : a < b, min(d, 12 - d) = i },  d = (b - a) mod 12
```

Example: a major or minor triad has ICV `[0,0,1,1,1,0]`; a diminished triad has `[0,0,2,0,0,1]`.

Code: `src/lib/tuning.ts` (`pitchClassMask`, `maskToPcs`, `transposeMask`, `invertMask`, `intervalVector`).

## 2. 22-Shruti just intonation

A Shruti is anchored to the tonic Sa frequency:

```
f(k, octave) = f_Sa * r_k * 2^octave
r_k in { 1/1, 256/243, 16/15, 10/9, 9/8, 32/27, 6/5, 5/4, 81/64, 4/3,
         27/20, 45/32, 729/512, 3/2, 128/81, 8/5, 5/3, 27/16, 16/9,
         9/5, 15/8, 243/128 }
cents(k) = 1200 * log2(r_k)
```

The default 12-note selection chooses one Shruti per pitch class (1/1, 16/15, 9/8, 6/5, 5/4, 4/3, 45/32, 3/2, 8/5, 5/3, 9/5, 15/8). Playback computes frequencies from this table instead of `440 * 2^((n-69)/12)` when JI mode is active.

Code: `src/lib/tuning.ts` (`SHRUTI_22`, `DEFAULT_12_SHRUTI`, `frequencyForMidi`, `centsDeviation`).

## 3. Swara, Thaat and Melakarta mapping

The 12 pitch classes map to:

```
Sa, komal Re, Re, komal Ga, Ga, Ma, tivra Ma, Pa, komal Dha, Dha, komal Ni, Ni
```

Thaat matching uses bitmask overlap against the ten Hindustani parent scales. Melakarta identification uses the Carnatic structure:

```
number = 1 + 36*[M2] + 6*RiGa + DaNi
```

where `RiGa` indexes `(R1,G1) ... (R3,G3)` and `DaNi` indexes `(D1,N1) ... (D3,N3)`. Verified anchors: 15 Mayamalavagowla, 22 Kharaharapriya, 29 Dheerashankarabharanam, 65 Kalyani.

Code: `src/lib/tuning.ts` (`swaraForPc`, `matchThaat`, `melakartaNumber`, `scaleMatches`).

## 4. Roman numerals and functional analysis

Chord quality is read from the intervals above the root:

```
third  = n[1] - n[0]
fifth  = n[2] - n[0]
seventh = n[3] - n[0]  (if present)

minor  => lowercase, diminished => degree-sign, augmented => plus
7 / maj7 / 6 / b5 figures depend on the seventh
```

Secondary dominants are detected when a dominant-seventh shape is not diatonic at its degree:

```
II7 in C major -> V7/V
```

Inversions receive slash-bass notation (`I/E`). Dorian's diatonic `IV7` stays `IV7`.

Code: `src/lib/harmony.ts` (`romanAnalysis`, `functionalRoman`).

## 5. Neo-Riemannian transformations and minimal voicing

On a major triad `(0, 4, 7)` and minor `(0, 3, 7)`:

```
P (parallel)        : flip the third          (0,4,7) <-> (0,3,7)
L (leading-tone)    : move the root by 1      (0,4,7) -> (4,7,11)
R (relative)        : move the fifth by 2     (0,4,7) -> (9,0,4)
```

For an upgrade to a seventh, ninth, sus or altered chord, every octave placement of the target pitch classes is enumerated near the previous voicing and scored:

```
score = L1 + 0.15 * sqrt(L2) + 0.1 * |center(target) - center(previous)|
L1 = sum |note - nearest(previous)|
L2 = sum (note - nearest(previous))^2
```

Code: `src/lib/harmony.ts` (`neoRiemannian`, `minimalVoicing`, `upgradeChord`).

## 6. Plomp-Levelt sensory dissonance

For two partials at f1, f2:

```
x  = |f1 - f2| / CB(min(f1, f2))
CB(f) = 25 + 75 * (1 + 1.4 * (f/1000)^2)^0.69   (critical bandwidth, Hz)
d(x) = exp(-3.5x) - exp(-5.75x)
```

Chord roughness sums over partial pairs with amplitude 1/(p*q):

```
R = sum_{a<b} sum_{p=1..P} sum_{q=1..P} d(f_a*p, f_b*q) / (p*q)
```

Code: `src/lib/harmony.ts` (`plompLeveltDissonance`, `chordRoughness`).

## 7. Generative models

```
Markov walk:     P(d' = j | d = i) ∝ exp(-0.85 |i - j|)
Euclidean:       E(k, n) - k onsets distributed over n steps (Bjorklund)
Logistic map:    x_{n+1} = r x_n (1 - x_n),  r = 3.2 + 0.8 * chaos
L-system:        M -> M L M,  L -> R M   (M sounds, L/R bend the degree)
Golden canon:    onset_i = floor(16 * frac(i * φ)),  pitch_i = F_i mod 7
```

Code: `src/lib/mathMusic.ts`.

## 8. Key detection

A Hann-windowed STFT (4096 samples, 50% overlap) folds spectral energy into a 12-bin chromagram:

```
chroma[pc] += magnitude(bin) / sqrt(frequency)
```

The chroma vector is correlated against Krumhansl-Schmuckler major and minor profiles for all 12 tonic rotations:

```
r = sum((C - mean(C)) * (K - mean(K))) /
    sqrt(sum((C - mean(C))^2) * sum((K - mean(K))^2))
```

Code: `src/lib/analysis.ts` (`computeChroma`, `detectKey`).

## 9. Tempo estimation

An RMS envelope is differentiated into a half-wave rectified onset function. Normalized autocorrelation scores every lag corresponding to 60-200 BPM, weighted by a log-normal tempo prior centred at 120 BPM:

```
R(lag) = mean_i onset[i] * onset[i - lag]
prior  = exp(-0.5 * (log2(bpm / 120) / 0.4)^2)
```

Code: `src/lib/analysis.ts` (`detectBpm`).

## 10. Loudness (LUFS)

The meter approximates ITU-R BS.1770 with a +4 dB high shelf at 1.68 kHz, a 38 Hz high-pass biquad cascade, 400 ms blocks at 100 ms hop, an absolute -70 LUFS gate and a relative -10 LU gate:

```
loudness = -0.691 + 10 * log10(sum G_i * z_i)
```

Code: `src/lib/lufs.ts` (`computeLoudness`).

## 11. Pitch detection

YIN cumulative mean normalized difference:

```
d(tau)  = sum (x[i] - x[i+tau])^2
cmnd(tau) = d(tau) * tau / sum_{j=1..tau} d(j)
```

The first dip below 0.22 is refined with parabolic interpolation.

Code: `src/lib/pitch.ts` (`detectPitch`).

## 12. Lookahead transport

Audio is scheduled ahead of the render clock to avoid timer drift:

```
while nextTime < now + lookahead:
    schedule(step, nextTime)
    nextTime += stepDuration(step)
    step = (step + 1) mod 16
```

Swing alternates `Δt * (1 + swing)` and `Δt * (1 - swing)`. Every voice is scheduled against `AudioContext.currentTime`, never against wall-clock timers.

Code: `src/lib/audio/scheduler.ts`, `src/lib/audio/engine.ts`.

## 13. OKLCH palette synthesis

Palettes are generated in OKLCH (perceptually uniform lightness L, chroma C, hue H) and converted to sRGB through OKLab -> LMS -> linear sRGB -> gamma encoding. Every foreground is contrast-clamped:

```
contrast = (L_lighter + 0.05) / (L_darker + 0.05)      (WCAG 2.x)
ensureContrast: adjust L by +/-0.02 until contrast >= target
```

"Sync to music" maps the tonic and tempo into a seed:

```
hue    = (tonicPc * 30 + 35) mod 360
accent = (hue + 150) mod 360
mode   = bpm < 90 ? dark : light
energy = clamp(brightness, 0.25, 1)
```

Code: `src/lib/palette.ts` (`oklchToRgb`, `contrastRatio`, `ensureContrast`, `synthesizePalette`, `syncPaletteToMusic`).

## 14. Karplus-Strong plucked string

```
delay        = sampleRate / frequency
size + frac  = delay
excitation[n] = noise[n] - noise[n - pickDelay]
read          = (1 - frac) * line[i] + frac * line[i + 1]
filtered      = brightness * read + (1 - brightness) * previous
line[i]       = filtered * damping
```

The fractional read gives microtonal pitch accuracy; the pick-position comb shapes the spectrum; the one-pole loop filter and damping control decay. Code: `src/lib/audio/karplus.ts`.

## 15. Music Check rules

```
Parallel perfect intervals: two voices move in the same direction while
  interval class stays 0 (octave) or 7 (fifth).

Low-interval mud: interval class in {1,2,3,4} with the lower note < E3 (52).

Melodic span:      max(pitch) - min(pitch)
Leap-to-step ratio: count(|Δ| >= 5) / count(0 < |Δ| < 5)

Phase correlation: Pearson r between left and right windows in [-1, 1].
Crest factor:      truePeakDb - integratedLufs.
Band shares:       sub / low / mid / presence / air energy, normalized.
```

Code: `src/lib/musicCheck.ts`.

## 16. Studio IT diagnostics

A disposable localStorage key is written, read back and removed to prove storage health. Audio state, reported sample rate, `baseLatency`, Web MIDI support, network status, transport activity and API reachability are classified as ok / info / warn / fail with a plain-language fix. Code: `src/lib/itCheck.ts`.

## 17. Hybrid pitch tracking (YIN + harmonic product spectrum)

YIN gives a robust fundamental via the cumulative mean normalized difference. HPS multiplies downsampled magnitude spectra to reinforce true harmonic series:

```
HPS(k) = product over h in {1..5} of |X(floor(k*h))|
k*     = argmax HPS(k), refined by parabolic interpolation in log space
```

If YIN and HPS agree within 3% (`|log2(HPS/YIN)| < 0.03`), the estimates are averaged; otherwise YIN wins. The result is mapped to Swara/Shruti by the nearest 22-Shruti ratio to `1200 log2(f / f_Sa)`. Code: `src/lib/analysis.ts`, `src/lib/tuning.ts`.

## 18. Arpeggiator and Pakad phrases

```
Up:        sorted chord tones x octaves, cycled
Down:      reverse of Up
Converge:  low, high, low+1, high-1, ...
Euclidean: keep tone i only where E(k, n)[i] = 1
Aroha:     Sa Re Ga Ma Pa Dha Ni Sa' (ascending raga contour)
Avaroha:   reverse of Aroha
```

Pakad generation expands a vakra motif `[0,2,4,3,2,4,5,7,4,2,0]` through the raga scale with seeded octave lifts and duration variation. Code: `src/lib/arpeggiator.ts`.

## 19. Shareable sessions and song MIDI

Session snapshots serialize scale, tonic, tuning, tempo, swing, seed, progression and palette into compact JSON, then Base64URL-encode it into the URL fragment (`#s=...`). The decoder validates the schema version and note arrays before restoring state.

Song sections are concatenated on a MIDI tick grid:

```
sectionTicks = repeats * ppq * 4      (one 4/4 bar per arrangement loop)
noteTick     = sectionOffset + localTick
tempo map    = one meta event per section boundary
```

Code: `src/lib/share.ts`, `src/lib/song.ts`, `src/lib/midi.ts`.

## 20. Determinism and verification

All randomness flows through a seeded `mulberry32` generator, so the same seed, model and parameters always produce the same arrangement. The Vitest suite covers pitch-class algebra, Shruti ratios, Thaat/Melakarta anchors, Roman analysis, Neo-Riemannian moves, minimal voicing, WAV/MIDI bytes (including pitch bend), LUFS, YIN pitch, key/BPM analysis, scheduler lookahead, migrations, and the adaptive UI.
