# 02 · Identity Phase-Locked Vocoder, Constant-Q Transform and KL-NMF Stems

## 1. Purpose & Audio/Bandwidth Problem Solved

Time-stretching and pitch-shifting are the backbone of the harmonic radio,
beat-synced crossfade and stem previews, but a naive phase vocoder propagates
every bin independently. Around a spectral peak the bins drift apart and the
result acquires the metallic "phasiness" and sideband smearing that make vocals
and cymbals sound synthetic. The Laroche-Dolson **identity phase-locking**
rule fixes this by keeping the analysis phase relation rigid inside each peak
region while propagating only the peak's synthesis phase.

Two more problems share the same STFT machinery:

- **Stem separation on a budget.** A constant-Q transform (CQT) gives log-spaced
  bands that match musical pitch, and non-negative matrix factorisation with
  the KL divergence splits the magnitude spectrogram into components that can
  be labelled vocal / bass / percussion and masked cheaply.
- **Bandwidth.** Mask hints are nibble-quantised on a downsampled grid and capped
  at 1.5 KB, so a collaborator can receive the stem layout without the audio.

## 2. DSP Signal Flow Diagram

```
 PCM ──► Hann STFT ──► |X|, ∠X ──► spectral peaks
                              │
                              ▼
                 identity phase locking:
                 θ_k^syn = θ_peak^syn + (θ_k^ana − θ_peak^ana)
                              │
              spectral flux ──► onset? ──► θ^syn := θ^ana (hard reset)
                              │
                              ▼
                 overlap-add (window² normalised) ──► stretched PCM
                              │
                              └──► cubic resample at ratio ──► pitch-shifted PCM

 PCM ──► CQT kernels (per band) ──► |C| ──► KL-NMF V ≈ W H
                                              │
                                    component profiles (centroid/flux)
                                              │
                                              ▼
                                    soft masks Σm = 1 ──► stem magnitudes
                                              │
                                    nibble-quantised hints (< 1.5 KB)
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface PhaseLockedOptions {
  frameSize?: number;
  hop?: number;
  phaseLock?: boolean;
  transientReset?: boolean;
  transientSensitivity?: number;
}

export interface CqtOptions {
  binsPerOctave?: number;
  fmin?: number;
  fmax?: number;
  hop?: number;
  maxWindow?: number;
  maxBins?: number;
}

export interface NmfOptions {
  iterations?: number;
  seed?: number;
  epsilon?: number;
  onIteration?: (iteration: number, divergence: number) => void;
}

export interface StemMasks {
  vocal: Float32Array;
  bass: Float32Array;
  percussion: Float32Array;
}
```

**Identity phase locking.** With analysis phase `φ_k`, previous synthesis phase
`ψ_k`, and expected advance `ω_k = 2πkH_a/N`:

```
instantaneous advance  Δ_k = ω_k + wrap(φ_k − φ_k^{prev} − ω_k)
peak synthesis phase   ψ_{k0} += Δ_{k0} · (H_s / H_a)
region assignment      k ↦ nearest peak k0
locked phase           ψ_k = ψ_{k0} + (φ_k − φ_{k0})
```

**Transient reset.** Spectral flux is normalised by frame energy,

```
flux = Σ_k max(0, |X_k| − |X_k^{prev}|) / Σ_k |X_k|
threshold = mean(flux history) + 1.5·σ(flux history)
reset if flux > max(0.06, threshold) and frame − lastTransient ≥ 3
```

On reset, `ψ_k := φ_k` for every bin. The attack's own phase relation is the most
faithful representation of a drum hit or consonant.

**Constant-Q kernel.** For band `k` at frequency `f_k = f_min·2^{k/B}` with
quality factor `Q = 1/(2^{1/B} − 1)`, window length
`N_k = clamp(Q·f_s/f_k, 16, maxWindow)` and

```
C_k[m] = (2 / Σ_n w[n]) · Σ_n x[m + n]·w[n]·e^{−j2πf_k n/f_s}
```

**KL-NMF updates.** For `V ≥ 0`, `V ≈ WH`, the generalised KL divergence
`D(V‖WH) = Σ V log(V/WH) − V + WH` is non-increasing under

```
H ← H ⊙ (Wᵀ (V/(WH))) / (Wᵀ 1)
W ← W ⊙ ((V/(WH)) Hᵀ) / (1 Hᵀ)
```

provided the model `WH` is recomputed between the two steps. Column normalising
`W` and rescaling `H` keeps components comparable across runs.

## 4. Core Reference Implementation Code

### 4.1 Spectral-flux transient detector (`src/lib/dsp/phaseLockedVocoder.ts`)

```ts
export function detectTransients(
  samples: Float32Array,
  options: PhaseLockedOptions = {},
): TransientFrame[] {
  const frameSize = options.frameSize ?? 1024;
  const hop = options.hop ?? frameSize / 4;
  const sensitivity = options.transientSensitivity ?? 1.5;
  const bins = frameSize / 2 + 1;
  const frames = samples.length >= frameSize ? 1 + Math.floor((samples.length - frameSize) / hop) : 0;
  const window = hann(frameSize);
  const previous = new Float64Array(bins);
  const fluxHistory: number[] = [];
  const out: TransientFrame[] = [];
  let lastTransient = -99;

  for (let frame = 0; frame < frames; frame++) {
    const re = new Float64Array(frameSize);
    const im = new Float64Array(frameSize);
    const start = frame * hop;
    for (let i = 0; i < frameSize; i++) re[i] = samples[start + i] * window[i];
    fft(re, im);
    let flux = 0;
    let energy = 0;
    for (let bin = 0; bin < bins; bin++) {
      const magnitude = Math.hypot(re[bin], im[bin]);
      const rise = magnitude - previous[bin];
      if (rise > 0) flux += rise;
      energy += magnitude;
      previous[bin] = magnitude;
    }
    flux = energy > 1e-9 ? flux / energy : 0;
    fluxHistory.push(flux);
    if (fluxHistory.length > 16) fluxHistory.shift();
    const mean = fluxHistory.reduce((sum, value) => sum + value, 0) / fluxHistory.length;
    const variance = fluxHistory.reduce((sum, value) => sum + (value - mean) ** 2, 0) / fluxHistory.length;
    const threshold = mean + sensitivity * Math.sqrt(variance);
    const isTransient =
      frame - lastTransient >= 3 && (frame > 3 ? flux > Math.max(0.06, threshold) : flux > 0.2);
    if (isTransient) lastTransient = frame;
    out.push({ frame, flux, threshold, isTransient });
  }
  return out;
}
```

### 4.2 Phase-locked stretch loop (`src/lib/dsp/phaseLockedVocoder.ts`)

The setup establishes `hopA`, `hopS = round(hopA·stretch)`, the Hann window,
previous phase/magnitude, synthesis phase and the expected advance. The frame
loop below is the complete locking and overlap-add logic.

```ts
const frameSize = options.frameSize ?? 1024;
const hopA = options.hop ?? frameSize / 4;
const hopS = Math.max(1, Math.round(hopA * stretch));
const bins = frameSize / 2 + 1;
const frames = Math.max(1, 1 + Math.floor((samples.length - frameSize) / hopA));
const outLength = (frames - 1) * hopS + frameSize;
const output = new Float32Array(outLength);
const norm = new Float32Array(outLength);
const window = hann(frameSize);
const previousPhase = new Float64Array(bins);
const previousMagnitude = new Float64Array(bins);
const synthesisPhase = new Float64Array(bins);
const expected = new Float64Array(bins);
for (let bin = 0; bin < bins; bin++) expected[bin] = (2 * Math.PI * bin * hopA) / frameSize;

for (let frame = 0; frame < frames; frame++) {
  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);
  const start = frame * hopA;
  for (let i = 0; i < frameSize; i++) {
    const index = start + i;
    re[i] = (index < samples.length ? samples[index] : 0) * window[i];
  }
  fft(re, im);

  const magnitude = new Float64Array(bins);
  const phase = new Float64Array(bins);
  const instantaneous = new Float64Array(bins);
  let energy = 0;
  for (let bin = 0; bin < bins; bin++) {
    magnitude[bin] = Math.hypot(re[bin], im[bin]);
    phase[bin] = Math.atan2(im[bin], re[bin]);
    const delta = wrapPhase(phase[bin] - previousPhase[bin] - expected[bin]);
    instantaneous[bin] = expected[bin] + delta;
    energy += magnitude[bin];
  }

  let flux = 0;
  if (frame > 0) {
    for (let bin = 0; bin < bins; bin++) {
      const rise = magnitude[bin] - previousMagnitude[bin];
      if (rise > 0) flux += rise;
    }
    flux = energy > 1e-9 ? flux / energy : 0;
  }
  fluxHistory.push(flux);
  if (fluxHistory.length > 16) fluxHistory.shift();
  const mean = fluxHistory.reduce((sum, value) => sum + value, 0) / fluxHistory.length;
  const variance = fluxHistory.reduce((sum, value) => sum + (value - mean) ** 2, 0) / fluxHistory.length;
  const threshold = mean + 1.5 * Math.sqrt(variance);
  const isTransient =
    transientReset &&
    frame - lastTransient >= 3 &&
    (frame > 3 ? flux > Math.max(0.06, threshold) : flux > 0.2);
  if (isTransient) lastTransient = frame;

  const peaks = findSpectralPeaks(magnitude);
  if (isTransient) {
    for (let bin = 0; bin < bins; bin++) synthesisPhase[bin] = phase[bin];
  } else if (peaks.length === 0) {
    for (let bin = 0; bin < bins; bin++) synthesisPhase[bin] += instantaneous[bin] * (hopS / hopA);
  } else {
    for (const peak of peaks) synthesisPhase[peak] += instantaneous[peak] * (hopS / hopA);
    if (phaseLock) {
      let region = 0;
      for (let bin = 0; bin < bins; bin++) {
        while (region + 1 < peaks.length && bin > (peaks[region] + peaks[region + 1]) / 2) region += 1;
        const anchor = peaks[region];
        synthesisPhase[bin] = synthesisPhase[anchor] + (phase[bin] - phase[anchor]);
      }
    } else {
      for (let bin = 0; bin < bins; bin++) synthesisPhase[bin] += instantaneous[bin] * (hopS / hopA);
    }
  }

  const outRe = new Float64Array(frameSize);
  const outIm = new Float64Array(frameSize);
  for (let bin = 0; bin < bins; bin++) {
    outRe[bin] = magnitude[bin] * Math.cos(synthesisPhase[bin]);
    outIm[bin] = magnitude[bin] * Math.sin(synthesisPhase[bin]);
    if (bin > 0 && bin < frameSize / 2) {
      outRe[frameSize - bin] = outRe[bin];
      outIm[frameSize - bin] = -outIm[bin];
    }
  }
  ifft(outRe, outIm);
  const outStart = frame * hopS;
  for (let i = 0; i < frameSize; i++) {
    output[outStart + i] += outRe[i] * window[i];
    norm[outStart + i] += window[i] * window[i];
  }

  previousPhase.set(phase);
  previousMagnitude.set(magnitude);
}

for (let i = 0; i < outLength; i++) if (norm[i] > 1e-6) output[i] /= norm[i];
return output;
```

Pitch shifting stretches by the exact ratio and then reads back at the same
ratio, rather than resampling to the original length:

```ts
export function phaseLockedPitchShift(
  samples: Float32Array,
  semitones: number,
  options: PhaseLockedOptions = {},
): Float32Array {
  if (samples.length === 0) return new Float32Array(0);
  const ratio = Math.pow(2, semitones / 12);
  if (Math.abs(ratio - 1) < 1e-4) return samples.slice();
  const stretched = phaseLockedTimeStretch(samples, ratio, options);
  return resampleByStep(stretched, ratio, samples.length);
}
```

### 4.3 Constant-Q kernels (`src/lib/dsp/cqtNmf.ts`)

```ts
const q = 1 / (Math.pow(2, 1 / binsPerOctave) - 1);
const totalBins = Math.max(1, Math.floor(binsPerOctave * Math.log2(fmax / fmin)) + 1);
const bins = Math.min(totalBins, options.maxBins ?? 64);

for (let bin = 0; bin < bins; bin++) {
  const frequency = fmin * Math.pow(2, bin / binsPerOctave);
  frequencies[bin] = frequency;
  const length = Math.max(16, Math.min(maxWindow, Math.ceil((q * sampleRate) / frequency)));
  const window = hannWindow(length);
  const cos = new Float64Array(length);
  const sin = new Float64Array(length);
  const omega = (-2 * Math.PI * frequency) / sampleRate;
  for (let n = 0; n < length; n++) {
    cos[n] = window[n] * Math.cos(omega * n);
    sin[n] = window[n] * Math.sin(omega * n);
  }
  let sum = 0;
  for (let n = 0; n < length; n++) sum += window[n];
  cosines.push(cos);
  sines.push(sin);
  norms.push(2 / Math.max(1, sum));
}
```

Each frame then projects onto those kernels, which costs `O(Σ N_k)` instead of
an FFT per band.

### 4.4 KL multiplicative updates (`src/lib/dsp/cqtNmf.ts`)

```ts
// WH
WH.fill(0);
for (let row = 0; row < rows; row++) {
  for (let component = 0; component < rank; component++) {
    const w = W[row * rank + component];
    for (let col = 0; col < cols; col++) WH[row * cols + col] += w * H[component * cols + col];
  }
}
for (let i = 0; i < ratio.length; i++) ratio[i] = source[i] / (WH[i] + epsilon);

// H update
numeratorH.fill(0);
denominatorH.fill(0);
for (let component = 0; component < rank; component++) {
  for (let row = 0; row < rows; row++) {
    const w = W[row * rank + component];
    for (let col = 0; col < cols; col++) numeratorH[component * cols + col] += w * ratio[row * cols + col];
  }
  for (let row = 0; row < rows; row++) {
    const w = W[row * rank + component];
    for (let col = 0; col < cols; col++) denominatorH[component * cols + col] += w;
  }
}
for (let i = 0; i < H.length; i++) H[i] *= numeratorH[i] / (denominatorH[i] + epsilon);

// Recompute the model after the H step: the W update must use the current
// residual or it is not a valid majorisation-minimisation step.
WH.fill(0);
for (let row = 0; row < rows; row++) {
  for (let component = 0; component < rank; component++) {
    const w = W[row * rank + component];
    for (let col = 0; col < cols; col++) WH[row * cols + col] += w * H[component * cols + col];
  }
}
for (let i = 0; i < ratio.length; i++) ratio[i] = source[i] / (WH[i] + epsilon);

// W update
numeratorW.fill(0);
denominatorW.fill(0);
for (let row = 0; row < rows; row++) {
  for (let component = 0; component < rank; component++) {
    for (let col = 0; col < cols; col++) {
      const h = H[component * cols + col];
      numeratorW[row * rank + component] += ratio[row * cols + col] * h;
      denominatorW[row * rank + component] += h;
    }
  }
}
for (let i = 0; i < W.length; i++) W[i] *= numeratorW[i] / (denominatorW[i] + epsilon);
```

## 5. Failure Modes, `jsdom` Guards & Vitest Invariants

| Failure | Guard / behaviour |
| --- | --- |
| Empty input | `phaseLockedTimeStretch`, `phaseLockedPitchShift` and `cqt` return zero-length / zero-filled results |
| Fewer samples than one frame | frame count is `0` and the transient detector returns `[]` |
| Silent frame | flux is forced to `0` when energy `< 1e-9`; no NaN phases |
| Hop too small / huge | CQT clamps hop to `≥ 32`; frame size is caller-provided and bounded by `maxWindow` |
| Too many CQT bands | `maxBins` caps the kernel bank (default 64) |
| Overlap-add norm near zero | division only when `norm[i] > 1e-6` |
| Phase unwrapping | `wrapPhase` maps into `(−π, π]` before accumulation |
| KL divergence oscillation | `WH` is recomputed between H and W updates; column normalisation is skipped for empty components |
| No Web Audio for `createPhaseVocoderNode` | returns `null`; the pure functions remain available |
| Mask-hint bloat | nibble quantisation on a downsampled grid, grid factor raised until `< 1.5 KB` |

**Vitest invariants**

- `src/test/phaseLockedVocoder.test.ts` — phase-locked output has higher
  main-lobe concentration than the unlocked path; an octave shift puts the
  energy in the 880 Hz lobe; a transient frame resets the accumulator.
- `src/test/cqtNmf.test.ts` — CQT frequencies are log-spaced and bounded by
  Nyquist; KL divergence is monotone across iterations; masks sum to one per
  cell; encoded hints decode and stay under the cap.
- `src/test/stems.test.ts` and `src/test/pitch.test.ts` — end-to-end stem labels
  and pitch-shift accuracy.
