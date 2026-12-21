# 05 · Constellation Fingerprinting, Listen-Along Clock Sync and Canvas Scope UI

## 1. Purpose & Audio/Bandwidth Problem Solved

Three surfaces need to agree on "where are we in the audio?" without shipping
audio around:

- **Clip identification.** A query excerpt must be matched to a reference in a
  few hundred bytes. SonaWave hashes time-frequency constellation peaks into
  32-bit combinatorial pairs, then matches with a time-offset histogram that is
  robust to one-frame drift and mild re-encoding.
- **Collaborative listen-along.** Every listener needs the host's playhead
  within 15 ms while coping with asymmetric network delay. An NTP/Cristian
  four-timestamp exchange estimates the offset; a bounded PI controller trims
  playback rate by at most ±2 %. Queue and reaction deltas are 16-byte
  Delta-CRDT frames, well under the 400-byte budget.
- **A 60 fps scope.** The UI draws a rolling log-frequency spectrogram and a
  mid/side Lissajous goniometer from `AnalyserNode` data, falling back to a
  deterministic demo groove when Web Audio or canvas is unavailable.

## 2. DSP Signal Flow Diagram

```
 PCM ──► Hann STFT ──► log magnitude ──► 2-bin/1-frame local maxima
                                                │
                                      top 5 peaks per frame
                                                │
                                  fan-out 4 pair (bin1, bin2, Δframe)
                                                │
                                  32-bit hash (10 | 10 | 12)
                                                │
                         query ──► pair key ──► postings index ──► reference
                                                │
                                 histogram of (refFrame − queryFrame)
                                                │
                                   best offset ± 1 ──► confidence, lineage

 listener ──► t0 send ──► host t1/t2 ──► t3 receive
                              │
                 offset = ((t1 − t0) + (t2 − t3)) / 2
                 delay  = (t3 − t0) − (t2 − t1)
                              │
                 best-delay filter ──► DriftLockedClock ──► ±2 % PI rate trim

 AnalyserNode ──► dB spectrum ──► log-frequency column ──┐
                                                        ├──► offscreen image ──► canvas
 split L/R ──► time domain ──► mid/side Lissajous ────────┘
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface Fingerprint {
  hashes: Uint32Array;
  times: Uint32Array;
  frames: number;
  hop: number;
  sampleRate: number;
  duration: number;
}

export interface ConstellationPeak {
  frame: number;
  bin: number;
  magnitude: number;
}

export interface MatchResult {
  trackId: string;
  offsetFrames: number;
  offsetSeconds: number;
  matchedHashes: number;
  queryHashes: number;
  confidence: number;
  lineage: 'identical' | 'remix' | 'sample' | 'none';
}

export type ListenPacket =
  | ListenQueuePacket
  | ListenReactionPacket
  | ListenClockPacket;

export interface ClockLockState {
  offsetMs: number;
  delayMs: number;
  jitterMs: number;
  samples: number;
  locked: boolean;
  rate: number;
}
```

**Constellation threshold.** Per frame, with `μ` and `σ` of the log magnitude:

```
threshold = μ + k·σ,   keep bin b if L_b ≥ threshold, L_b ≥ L_{b±1},
and no 2-bin / 1-frame neighbour is stronger; keep the top 5 survivors.
```

**32-bit combinatorial hash.**

```
hash    = (bin1 & 0x3ff) << 22 | (bin2 & 0x3ff) << 12 | (delta & 0xfff)
pairKey = (hash >>> 12) & 0xfffff        // 20-bit peak pair, delta-independent
```

**Time-offset histogram coherence (TOHC).** For every query hash `i` with query
frame `q_i` and reference posting at frame `p` with delta `δ_p`:

```
accept if |δ_p − δ_i| ≤ 2
vote[track][p − q_i] += 1
best  = argmax_votes  (ties prefer the smaller |offset|)
matched = Σ votes[offset] for |offset − best| ≤ 1
confidence = matched / queryHashCount
coverage   = matchedQueryHashes / queryHashCount
lineage    = identical if confidence ≥ 0.30
           | remix     if confidence ≥ 0.12
           | sample    if matched ≥ 5 and coverage ≥ 0.05
```

**NTP offset.**

```
offset = ((t1 − t0) + (t2 − t3)) / 2      positive ⇒ server ahead
delay  = (t3 − t0) − (t2 − t1)
keep samples with delay ≤ 1.5·min(delay) + 1, take the median offset
```

**PI rate control.** With error `e = target − current`, integral `I`, derivative
`D` and conditional integration to avoid wind-up:

```
raw = 0.35e + 0.08I + 0.02D
correction = clamp(raw, −0.02, +0.02)
rate = clamp(1 + correction, 0.98, 1.02)
I ← clamp(I + e·dt, −0.5, 0.5)   only while |raw| ≤ 0.02
```

**Scope mapping.** For `B` display bins between 55 Hz and
`min(5000, fs/2)`:

```
f_b = 55·(f_max/55)^{b/(B−1)}
binIndex = f_b / (fs / fftSize)      // linear-interpolated dB value
intensity = clamp((dB + 92) / 82, 0, 1)^1.25
mid = (L + R)/√2, side = (L − R)/√2
x = W/2 + side·radius, y = H/2 − mid·radius
```

## 4. Core Reference Implementation Code

### 4.1 Constellation extraction (`src/lib/dsp/audioFingerprint.ts`)

```ts
for (let frame = 0; frame < frames; frame++) {
  const base = frame * bins;
  let mean = 0;
  for (let bin = 1; bin < bins; bin++) mean += Math.log10(magnitudes[base + bin] + 1e-9);
  mean /= Math.max(1, bins - 1);
  let variance = 0;
  for (let bin = 1; bin < bins; bin++) {
    const value = Math.log10(magnitudes[base + bin] + 1e-9) - mean;
    variance += value * value;
  }
  const threshold = mean + thresholdScale * Math.sqrt(variance / Math.max(1, bins - 1));
  const framePeaks: ConstellationPeak[] = [];
  for (let bin = 2; bin < bins - 2; bin++) {
    const value = Math.log10(magnitudes[base + bin] + 1e-9);
    if (value < threshold) continue;
    if (value < Math.log10(magnitudes[base + bin - 1] + 1e-9)) continue;
    if (value < Math.log10(magnitudes[base + bin + 1] + 1e-9)) continue;
    framePeaks.push({ frame, bin, magnitude: value });
  }
  candidatesByFrame.push(framePeaks);
}

const peaks: ConstellationPeak[] = [];
for (let frame = 0; frame < frames; frame++) {
  const candidates = candidatesByFrame[frame];
  if (candidates.length === 0) continue;
  const survivors: ConstellationPeak[] = [];
  for (const candidate of candidates) {
    let dominated = false;
    for (let neighbour = Math.max(0, frame - 1); neighbour <= Math.min(frames - 1, frame + 1); neighbour++) {
      if (neighbour === frame) continue;
      for (const other of candidatesByFrame[neighbour]) {
        if (Math.abs(other.bin - candidate.bin) <= 2 && other.magnitude > candidate.magnitude) {
          dominated = true;
          break;
        }
      }
      if (dominated) break;
    }
    if (!dominated) survivors.push(candidate);
  }
  survivors.sort((a, b) => b.magnitude - a.magnitude || a.bin - b.bin);
  peaks.push(...survivors.slice(0, peaksPerFrame));
}
```

### 4.2 Hash packing (`src/lib/dsp/audioFingerprint.ts`)

```ts
export function packHash(bin1: number, bin2: number, delta: number): number {
  return (((bin1 & 0x3ff) << 22) | ((bin2 & 0x3ff) << 12) | (delta & 0xfff)) >>> 0;
}

export function unpackHash(hash: number): { bin1: number; bin2: number; delta: number } {
  return { bin1: (hash >>> 22) & 0x3ff, bin2: (hash >>> 12) & 0x3ff, delta: hash & 0xfff };
}

export function hashPairKey(hash: number): number {
  return (hash >>> 12) & 0xfffff;
}
```

### 4.3 Time-offset histogram matching (`src/lib/dsp/audioFingerprint.ts`)

```ts
for (let i = 0; i < query.hashes.length; i++) {
  const hash = query.hashes[i];
  const { bin1, bin2, delta } = unpackHash(hash);
  const queryTime = query.times?.[i] ?? i;
  const keys = [hashPairKey(hash)];
  if (bin2 > 0) keys.push((bin1 << 10) | (bin2 - 1));
  if (bin2 < 1023) keys.push((bin1 << 10) | (bin2 + 1));
  for (const key of keys) {
    const list = index.postings.get(key);
    if (!list) continue;
    for (const posting of list) {
      if (Math.abs(posting.delta - delta) > tolerance) continue;
      const offset = posting.time - queryTime;
      let trackOffsets = offsets.get(posting.trackId);
      if (!trackOffsets) {
        trackOffsets = new Map();
        offsets.set(posting.trackId, trackOffsets);
      }
      trackOffsets.set(offset, (trackOffsets.get(offset) ?? 0) + 1);
      let set = matchedQueryHashes.get(posting.trackId);
      if (!set) {
        set = new Set();
        matchedQueryHashes.set(posting.trackId, set);
      }
      set.add(i);
    }
  }
}
```

### 4.4 Delta-CRDT packet codec (`src/lib/sync/listenAlong.ts`)

```ts
export function encodeListenPacket(packet: ListenPacket): Uint8Array {
  const bytes = new Uint8Array(LISTEN_PACKET_BYTES);
  const view = new DataView(bytes.buffer);
  bytes[0] = LISTEN_MAGIC;
  bytes[1] = (LISTEN_VERSION << 4) | KIND_CODES[packet.kind];
  bytes[2] = packet.actor & 0xff;
  view.setUint32(3, packet.lamport >>> 0, true);

  if (packet.kind === 'queue') {
    view.setUint16(7, packet.trackId & 0xffff, true);
    view.setUint16(9, packet.index & 0xffff, true);
    view.setUint16(11, Math.round(clamp(packet.position, 0, 1) * 0xffff), true);
    bytes[13] = OP_CODES[packet.op];
  } else if (packet.kind === 'reaction') {
    view.setUint16(7, packet.trackId & 0xffff, true);
    bytes[13] = packet.emoji & 0x3f;
  } else {
    view.setInt16(7, Math.round(clamp(packet.offsetMs, -3276.8, 3276.7) * 10), true);
    view.setUint16(9, Math.round(clamp(packet.delayMs, 0, 6553.5) * 10), true);
  }
  return bytes;
}

export function decodeListenPacket(bytes: Uint8Array): ListenPacket | null {
  if (bytes.length < LISTEN_PACKET_BYTES || bytes[0] !== LISTEN_MAGIC) return null;
  const version = bytes[1] >> 4;
  if (version !== LISTEN_VERSION) return null;
  const kind = CODE_KINDS[bytes[1] & 0x0f];
  if (!kind) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const actor = bytes[2];
  const lamport = view.getUint32(3, true);

  if (kind === 'queue') {
    const op = CODE_OPS[bytes[13]];
    if (!op) return null;
    return {
      kind, op, actor, lamport,
      trackId: view.getUint16(7, true),
      index: view.getUint16(9, true),
      position: view.getUint16(11, true) / 0xffff,
    };
  }
  if (kind === 'reaction') {
    return { kind, actor, lamport, trackId: view.getUint16(7, true), emoji: bytes[13] & 0x3f };
  }
  return { kind, actor, lamport, offsetMs: view.getInt16(7, true) / 10, delayMs: view.getUint16(9, true) / 10 };
}
```

### 4.5 Drift-locked clock (`src/lib/sync/listenAlong.ts`)

```ts
positionAt(localNowMs: number, anchor: PlaybackAnchor): number {
  const localAnchor = this.serverToLocal(anchor.serverTimeMs);
  const elapsedSeconds = (localNowMs - localAnchor) / 1000;
  return Math.max(0, anchor.positionSeconds + elapsedSeconds * anchor.rate * this.rate);
}

update(targetSeconds: number, currentSeconds: number, dtSeconds: number): number {
  if (!(dtSeconds > 0)) return this.rate;
  const error = targetSeconds - currentSeconds;
  const derivative = (error - this.lastError) / dtSeconds;
  this.lastError = error;
  const raw = 0.35 * error + 0.08 * this.integral + 0.02 * derivative;
  const correction = clamp(raw, -0.02, 0.02);
  // Conditional integration: stop winding the integrator while saturated.
  if (correction === raw) this.integral = clamp(this.integral + error * dtSeconds, -0.5, 0.5);
  this.rate = clamp(1 + correction, 0.98, 1.02);
  return this.rate;
}
```

### 4.6 Canvas scope guards and frame (`src/components/RealtimeLabPanel.tsx`)

```ts
const spectrogramCanvas = spectrogramRef.current;
const goniometerCanvas = goniometerRef.current;
if (!spectrogramCanvas || !goniometerCanvas) return;
const spectrogramContext = spectrogramCanvas.getContext('2d');
const goniometerContext = goniometerCanvas.getContext('2d');
if (!spectrogramContext || !goniometerContext) return; // jsdom has no 2D context

const dpr = Math.min(2, window.devicePixelRatio || 1);
const spectrogramBox = spectrogramCanvas.getBoundingClientRect();
const width = Math.max(1, Math.round(spectrogramBox.width * dpr));
const height = Math.max(1, Math.round(spectrogramBox.height * dpr));
if (spectrogramCanvas.width !== width) spectrogramCanvas.width = width;
if (spectrogramCanvas.height !== height) spectrogramCanvas.height = height;
spectrogramContext.clearRect(0, 0, width, height);
spectrogramContext.imageSmoothingEnabled = false;
spectrogramContext.drawImage(offscreen, 0, 0, width, height);

const left = analysers ? leftBuffer : stereo.left;
const right = analysers ? rightBuffer : stereo.right;
const radius = Math.min(gWidth, gHeight) / 2 - 8 * dpr;
const length = left && right ? Math.min(left.length, right.length) : 0;
goniometerContext.beginPath();
for (let i = 0; i < points && length > 0; i++) {
  const index = analysers ? Math.floor((i / points) * length) : (offset + i) % length;
  const mid = (left![index] + right![index]) / Math.SQRT2;
  const side = (left![index] - right![index]) / Math.SQRT2;
  const x = gWidth / 2 + side * radius;
  const y = gHeight / 2 - mid * radius;
  if (i === 0) goniometerContext.moveTo(x, y);
  else goniometerContext.lineTo(x, y);
}
goniometerContext.stroke();
```

## 5. Failure Modes, `jsdom` Guards & Vitest Invariants

| Failure | Guard / behaviour |
| --- | --- |
| No peaks in a frame | frame contributes nothing; the constellation can be empty without throwing |
| Bin out of range | peaks are gathered for `2 ≤ bin < bins − 2`; hashes clamp to 10 bits |
| Hash explosion | fan-out is bounded (default 4), delta window is bounded, and deterministic thinning caps the query at `maxHashes` |
| Target drift | matching tolerates ±2 frames of delta and ±1 bin of target drift |
| Empty index / no match | returns `[]`; lineage `none` results are dropped |
| Query byte budget | 16-byte header + 4 bytes/hash; a 3 s query at 180 hashes is 736 B < 800 B |
| No canvas 2D context (jsdom) | early return before any drawing; React still renders the `<canvas>` elements |
| No `AnalyserNode` | deterministic demo stereo and CQT fallback are used |
| Huge device pixel ratio | clamped to 2; canvas dimensions are at least 1 |
| Malformed packet | magic, version, kind and length are validated; `null` is returned |
| Offset/jitter outliers | best-delay filtering plus median; lock requires ≥ 3 samples and jitter < 15 ms |
| Clock skew / network jitter | rate is clamped to ±2 %, so pitch never audibly bends |

**Vitest invariants**

- `src/test/audioFingerprint.test.ts` — pack/unpack is bijective, an encoded
  query round-trips, matching a shifted query recovers the offset, a remix
  classifies as `remix`, and the query stays under the byte budget.
- `src/test/listenAlong.test.ts` — the clock recovers a 12 ms offset within
  2 ms, locks after three samples, packets round-trip in exactly 16 bytes,
  malformed frames are rejected, room state converges in any delivery order,
  and prefetch skips cached tracks.
- `src/test/ui.test.tsx` — the lab renders in jsdom with the canvas fallback
  path, the Spatial tab mounts the EQ curve and listen-along pills, and no
  console error is emitted.
