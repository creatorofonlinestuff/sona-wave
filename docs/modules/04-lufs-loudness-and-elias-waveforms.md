# 04 · ITU-R BS.1770 Loudness, Mastering EQ / True-Peak, Spatial Stage and Elias-Fano Waveforms

## 1. Purpose & Audio/Bandwidth Problem Solved

Four different questions converge on one doc:

1. **How loud is it?** Streaming targets are loudness-normalised, so a meter
   must implement ITU-R BS.1770-4 exactly: K-weighting, 400 ms gated blocks and
   a true-peak estimate that sees between samples.
2. **How do we make it louder without clipping?** A 6-band parametric EQ with a
   live magnitude response feeds a 4× oversampled look-ahead limiter with a
   `-1.0 dBTP` ceiling, so a bass boost cannot create an inter-sample overload.
3. **How does it feel in space?** A binaural stage needs ITD, ILD, a pinna cue,
   mid/side width and a room tail; the same room presets run offline and in Web
   Audio.
4. **How do we draw a waveform in under 350 bytes?** Envelope min/max planes are
   quantised, delta-of-delta coded, zig-zag folded, prefix-summed into a monotone
   sequence and Elias-Fano encoded with O(1) block seeks.

## 2. DSP Signal Flow Diagram

```
          ┌─────────────────────────────────────────────────────────────┐
 PCM ────►│ K-weight: high shelf 1682 Hz (+4 dB) → RLB high-pass 38 Hz │
          └───────────────────────────┬─────────────────────────────────┘
                                      ▼
                         400 ms blocks, 75 % overlap
                                      │
                     ┌────────────────┴─────────────────┐
                     ▼                                  ▼
             absolute gate −70 LUFS            relative gate −10 LU
                     └────────────────┬─────────────────┘
                                      ▼
                              integrated LUFS

 PCM ──► 4× polyphase true peak ──► lookahead sliding-min gain ──► limiter ──► dBTP verify

 source ──► ITD (Woodworth) ──► head shadow ──► pinna ──► mid/side width ──┐
                                                                         ▼
                          Schroeder: 4 damped combs ∥ → 2 allpasses ──► mix

 samples ──► min/max envelope ──► split planes ──► quantise ──► delta-of-delta
                                                                   │
                                                        zig-zag ───┤
                                                                   ▼
                                                     prefix sum ──► Elias-Fano
                                                                   │
                                                     header + block offset table
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface LoudnessStats {
  integratedLufs: number;
  truePeakDbtp: number;
  rangeDb: number;
}

export interface EqBand {
  type: 'peaking' | 'lowshelf' | 'highshelf' | 'lowpass' | 'highpass';
  frequency: number;
  gainDb: number;
  q: number;
}

export interface RoomPreset {
  id: RoomPresetId;
  label: string;
  rt60Seconds: number;
  preDelayMs: number;
  damping: number;
  roomSize: number;
  wet: number;
  width: number;
}

export interface PackedWaveform {
  bytes: Uint8Array;
  buckets: number;
  blockSize: number;
  quantBits: number;
  markers: WaveMarker[];
  originalSamples: number;
}
```

**K-weighting.** Stage 1 is an RBJ high shelf with `f0 = 1681.974450955533 Hz`,
`G = +3.999843853973347 dB`, `Q = 0.7071752369554196`; stage 2 is the RLB
high-pass with `f0 = 38.13547087602444 Hz`, `Q = 0.5003270373238773`. Both are
redesigned for every sample rate.

**Integrated loudness.**

```
z_c(block) = (1/N) Σ_{i∈block} y_c[i]²            (K-weighted channel c)
L(block)   = −0.691 + 10·log10( Σ_c G_c·z_c )     G = [1, 1, 1, 1.41, 1.41]
absolute   = { blocks : L > −70 LUFS }
relative   = mean energy of absolute blocks → gate at L_rel − 10 LU
integrated = −0.691 + 10·log10(mean energy of surviving blocks)
```

**True peak.** Interpolate 4× with a polyphase windowed-sinc kernel and take
`20·log10(max |x↑|)`; this exceeds the sample peak whenever the waveform crosses
between samples (for example a `fs/4` tone at 45°).

**Look-ahead limiter.**

```
g_req[i] = min(1, ceiling / peak4x[i])
w[i]     = min over j ∈ [i − lookahead, i] of g_req[j]      (monotonic deque)
gain[i]  = w[i] < gain[i−1] ? w[i] : gain[i−1] + (w[i] − gain[i−1])·(1 − e^{−1/release})
final trim: scale by 10^{(ceiling − measured dBTP)/20} if still above the ceiling
```

**RBJ peaking biquad.**

```
A = 10^{G/40},  ω0 = 2πf0/fs,  α = sin ω0 / (2Q)
b0 = 1 + αA,  b1 = −2 cos ω0,  b2 = 1 − αA
a0 = 1 + α/A, a1 = −2 cos ω0, a2 = 1 − α/A
|H(e^{jω})| = |b0 + b1 e^{−jω} + b2 e^{−2jω}| / |1 + a1 e^{−jω} + a2 e^{−2jω}|
```

**Binaural cues.**

```
ITD(θ) = (a/c)(θ + sin θ)          a = 0.0875 m, c = 343 m/s
ILD(θ, f) = 7.5·sin θ·min(1, f/3000) dB
L' = M + w·S,  R' = M − w·S,  M = (L+R)/2, S = (L−R)/2
```

**Schroeder / Moorer reverb.** For comb `i` with delay `n_i` samples,

```
g_i = 10^{−3·n_i/(fs·RT60)}
damped feedback: s_i ← (1 − d)·y_i + d·s_i,   buffer ← x + g_i·s_i
allpass: y = −g·x + buffer,  buffer ← x + g·buffer
```

Freeverb tunings `[1116, 1188, 1277, 1356]` (combs) and `[556, 441]` (allpasses)
are scaled by `fs/44100` and `roomSize`; the right channel adds a 23-sample
spread.

**Waveform coding.** For monotone values `v_0 ≤ … ≤ v_{n−1}` in universe `U`:

```
lowBits l = floor(log2(U / n))
low part : v_i mod 2^l packed in n·l bits
high part: unary code of v_i >> l  (0^{hi} 1)
size     ≈ n·(l + 2) bits + 8-byte header
delta-zigzag: e_i = 2Δ_i if Δ_i ≥ 0 else −2Δ_i − 1,  v_i = Σ_{j≤i} Δ_j
```

## 4. Core Reference Implementation Code

### 4.1 K-weighting (`src/lib/lufs.ts`)

```ts
function highShelf(f0: number, gainDb: number, q: number, sampleRate: number): Biquad {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = (sin / 2) * Math.sqrt(2);
  const sqrtA = Math.sqrt(A);
  const a0 = A + 1 - (A - 1) * cos + 2 * sqrtA * alpha;
  return {
    b0: (A * (A + 1 + (A - 1) * cos + 2 * sqrtA * alpha)) / a0,
    b1: (-2 * A * (A - 1 + (A + 1) * cos)) / a0,
    b2: (A * (A + 1 + (A - 1) * cos - 2 * sqrtA * alpha)) / a0,
    a1: (2 * (A - 1 - (A + 1) * cos)) / a0,
    a2: (A + 1 - (A - 1) * cos - 2 * sqrtA * alpha) / a0,
  };
}

function highpass(f0: number, q: number, sampleRate: number): Biquad {
  const w0 = (2 * Math.PI * f0) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

export function kWeight(samples: Float32Array, sampleRate: number): Float32Array {
  if (samples.length === 0 || sampleRate <= 0) return new Float32Array(0);
  const shelved = applyBiquad(samples, highShelf(1681.974450955533, 3.999843853973347, 0.7071752369554196, sampleRate));
  return applyBiquad(shelved, highpass(38.13547087602444, 0.5003270373238773, sampleRate));
}
```

### 4.2 True-peak limiter gain computer (`src/lib/lufs.ts`)

```ts
const required = new Float32Array(length);
for (let i = 0; i < length; i++) {
  required[i] = envelope[i] > ceiling ? ceiling / envelope[i] : 1;
}

// Sliding minimum over the look-ahead window (monotonic deque).
const windowMin = new Float32Array(length);
const deque: number[] = [];
for (let i = 0; i < length; i++) {
  while (deque.length > 0 && required[deque[deque.length - 1]] >= required[i]) deque.pop();
  deque.push(i);
  while (deque[0] < i - lookahead) deque.shift();
  windowMin[i] = required[deque[0]];
}

const gain = new Float32Array(length);
let current = 1;
const releaseCoefficient = 1 - Math.exp(-1 / release);
for (let i = 0; i < length; i++) {
  const target = windowMin[i];
  current = target < current ? target : current + (target - current) * releaseCoefficient;
  gain[i] = current;
}
```

### 4.3 RBJ parametric EQ design (`src/lib/dsp/masteringChain.ts`)

```ts
export function designBiquad(band: EqBand, sampleRate: number): BiquadCoefficients {
  const frequency = Math.min(Math.max(band.frequency, 10), sampleRate * 0.45);
  const q = Math.max(0.05, band.q);
  const w0 = (2 * Math.PI * frequency) / sampleRate;
  const cos = Math.cos(w0);
  const sin = Math.sin(w0);
  const alpha = sin / (2 * q);
  const A = Math.pow(10, band.gainDb / 40);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (band.type) {
    case 'peaking':
      b0 = 1 + alpha * A;
      b1 = -2 * cos;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cos;
      a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const sqrtA = Math.sqrt(A);
      b0 = A * (A + 1 - (A - 1) * cos + 2 * sqrtA * alpha);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - 2 * sqrtA * alpha);
      a0 = A + 1 + (A - 1) * cos + 2 * sqrtA * alpha;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - 2 * sqrtA * alpha;
      break;
    }
    case 'highshelf': {
      const sqrtA = Math.sqrt(A);
      b0 = A * (A + 1 + (A - 1) * cos + 2 * sqrtA * alpha);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - 2 * sqrtA * alpha);
      a0 = A + 1 - (A - 1) * cos + 2 * sqrtA * alpha;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - 2 * sqrtA * alpha;
      break;
    }
    case 'lowpass':
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = (1 - cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = (1 + cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
      break;
  }

  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
```

The analytic response is evaluated per band and multiplied:

```ts
export function magnitudeResponse(band: EqBand, frequency: number, sampleRate: number): number {
  const { b0, b1, b2, a1, a2 } = designBiquad(band, sampleRate);
  const w = (2 * Math.PI * Math.min(frequency, sampleRate / 2)) / sampleRate;
  const cos1 = Math.cos(-w);
  const sin1 = Math.sin(-w);
  const cos2 = Math.cos(-2 * w);
  const sin2 = Math.sin(-2 * w);
  const numeratorReal = b0 + b1 * cos1 + b2 * cos2;
  const numeratorImag = b1 * sin1 + b2 * sin2;
  const denominatorReal = 1 + a1 * cos1 + a2 * cos2;
  const denominatorImag = a1 * sin1 + a2 * sin2;
  const numerator = Math.hypot(numeratorReal, numeratorImag);
  const denominator = Math.hypot(denominatorReal, denominatorImag);
  return denominator > 0 ? numerator / denominator : 0;
}
```

### 4.4 Schroeder/Moorer processing loop (`src/lib/dsp/spatialStage.ts`)

```ts
process(left: Float32Array, right: Float32Array): BinauralResult {
  const length = Math.min(left.length, right.length);
  const outLeft = new Float32Array(length);
  const outRight = new Float32Array(length);
  const wet = this.preset.wet;
  const dry = 1 - wet * 0.5;

  for (let i = 0; i < length; i++) {
    const delayedLeft = this.preDelayBuffers[0][this.preDelayIndex];
    const delayedRight = this.preDelayBuffers[1][this.preDelayIndex];
    this.preDelayBuffers[0][this.preDelayIndex] = left[i];
    this.preDelayBuffers[1][this.preDelayIndex] = right[i];
    this.preDelayIndex = (this.preDelayIndex + 1) % this.preDelayLength;
    const input = [(delayedLeft + delayedRight) * 0.5, (delayedLeft + delayedRight) * 0.5];

    for (let channel = 0; channel < 2; channel++) {
      let combSum = 0;
      for (let comb = 0; comb < COMB_TUNING.length; comb++) {
        const slot = channel * COMB_TUNING.length + comb;
        const buffer = this.combBuffers[slot];
        const index = this.combIndices[slot];
        const output = buffer[index];
        this.combState[slot] = output * (1 - this.damp) + this.combState[slot] * this.damp;
        buffer[index] = input[channel] + this.combState[slot] * this.combGains[slot];
        this.combIndices[slot] = (index + 1) % buffer.length;
        combSum += output;
      }
      let signal = combSum * 0.25;
      for (let stage = 0; stage < ALLPASS_TUNING.length; stage++) {
        const slot = channel * ALLPASS_TUNING.length + stage;
        const buffer = this.allpassBuffers[slot];
        const index = this.allpassIndices[slot];
        const buffered = buffer[index];
        const output = -signal + buffered;
        buffer[index] = signal + buffered * this.allpassGain;
        this.allpassIndices[slot] = (index + 1) % buffer.length;
        signal = output;
      }
      if (channel === 0) outLeft[i] = left[i] * dry + signal * wet;
      else outRight[i] = right[i] * dry + signal * wet;
    }
  }
  return { left: outLeft, right: outRight };
}
```

### 4.5 Delta-zigzag and Elias-Fano (`src/lib/dsp/eliasWaveform.ts`)

```ts
export function zigZagEncode(value: number): number {
  return value >= 0 ? value << 1 : ((-value << 1) - 1) >>> 0;
}

export function zigZagDecode(value: number): number {
  return value & 1 ? -((value + 1) >>> 1) : value >>> 1;
}

export function deltaZigZagEncode(values: Int32Array): Uint32Array {
  const out = new Uint32Array(values.length);
  let previous = 0;
  for (let i = 0; i < values.length; i++) {
    out[i] = zigZagEncode(values[i] - previous);
    previous = values[i];
  }
  return out;
}

export function eliasFanoEncode(values: Uint32Array): Uint8Array {
  let max = 0;
  for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
  const lowBits = lowBitWidth(max + 1, values.length);
  const lowMask = lowBits === 0 ? 0 : (1 << lowBits) - 1;
  const writer = new BitWriter(values.length * 2 + 16);
  for (let i = 0; i < values.length; i++) writer.writeBits(values[i] & lowMask, lowBits);
  let high = 0;
  for (let i = 0; i < values.length; i++) {
    const next = values[i] >>> lowBits;
    for (; high < next; high++) writer.writeBit(0);
    writer.writeBit(1);
  }
  const payload = writer.finish();
  const header = new Uint8Array(8);
  const view = new DataView(header.buffer);
  view.setUint16(0, MAGIC, true);
  header[2] = VERSION;
  header[3] = lowBits;
  view.setUint32(4, values.length, true);
  const out = new Uint8Array(header.length + payload.length);
  out.set(header);
  out.set(payload, header.length);
  return out;
}
```

## 5. Failure Modes, `jsdom` Guards & Vitest Invariants

| Failure | Guard / behaviour |
| --- | --- |
| Empty / silent input | LUFS and dBTP return `−Infinity`, formatted as `−∞`; no NaN |
| Very short signal | one centred block is measured so a 50 ms click still has a loudness |
| Sample rate mismatch | all biquads are re-derived per sample rate; `f0` is clamped below Nyquist |
| Inter-sample peak survives the limiter | up to three verified trims after the gain stage |
| Denormal tails in biquads | `|z| < 1e-24` flushed to zero in the TDF-II state |
| EQ gain 0 | band skipped entirely (identity), so the chain is cheap when flat |
| No Web Audio / ScriptProcessor | `createMasteringChainNode` / `createSpatialChain` return `null`; offline functions still work |
| Reverb feedback instability | comb gain is derived from RT60 and delay, always `< 1` for positive RT60 |
| Negative or zero sample rate | constructors throw for reverb; loudness returns `−Infinity` |
| Waveform marker out of range | markers are clamped to the bucket count on decode |
| Elias-Fano truncated payload | decoder returns an empty array instead of throwing |

**Vitest invariants**

- `src/test/lufs.test.ts` — a 1 kHz tone measures within 0.5 LU of the analytic
  value, silence gates to `−Infinity`, an `fs/4` tone at 45° shows a true peak
  above its sample peak, and the limiter output is under the ceiling.
- `src/test/masteringChain.test.ts` — a peaking band hits its centre gain,
  shelves are flat far from their corner, 4× up/down round-trips within 0.03,
  and the limiter holds `−1 dBTP`.
- `src/test/spatialStage.test.ts` — ITD is zero at 0° and symmetric at ±90°,
  width 0 collapses to mono, the hall tail outlasts the studio, and the reverb
  is block-invariant.
- `src/test/eliasWaveform.test.ts` and `src/test/analysis.test.ts` — zig-zag is
  bijective on `Int32`, Elias-Fano round-trips a monotone sequence, random
  access decodes one block, and the default packing stays under 350 bytes for
  the demo buffer.
