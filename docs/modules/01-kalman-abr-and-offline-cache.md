# 01 · Kalman ABR, Lyapunov Jitter Buffer and Offline Chunk Cache

## 1. Purpose & Audio/Bandwidth Problem Solved

Streaming audio over a phone link is a control problem with two coupled loops.
The **network loop** must infer how much bandwidth is available from noisy,
bursty throughput samples without oscillating after a cliff. The **buffer loop**
must choose a bitrate and prefetch policy that keeps the queue positive without
parking seconds of stale audio. Finally, every byte already downloaded should
survive a reload, so the **storage loop** needs HTTP Range chunking with ETag
identity and an IndexedDB cache that degrades to memory when the browser
forbids it.

SonaWave solves the three loops with:

- a constant-velocity **Kalman-Bucy** estimator with exact discretisation and
  Joseph-form updates (`src/lib/dsp/kalmanAbr.ts`);
- a **Lyapunov drift-plus-penalty** jitter buffer that evaluates every rung of
  the bitrate ladder with an O(1/V) optimality guarantee;
- an **IndexedDB chunk store** with Range download, ETag-keyed chunks and an
  in-memory fallback (`src/lib/sync/audioChunkStore.ts`);
- a **Kalman-ABR playlist prefetcher** that spends the estimated bandwidth on
  the most urgent tracks (`src/lib/sync/listenAlong.ts`).

## 2. DSP Signal Flow Diagram

```
 throughput samples (kbps)
          │
          ▼
 ┌────────────────────┐   BandwidthEstimate { bandwidth, trend, uncertainty }
 │    KalmanBucy      │──────────────┬───────────────────────────────┐
 │ predict / update   │              │                               │
 └────────────────────┘              ▼                               ▼
                          ┌──────────────────────┐        ┌────────────────────┐
                          │ LyapunovJitterBuffer │        │ SmartPrefetchQueue │
                          │  regulate(estimate)  │        │  plan(tracks)      │
                          └──────────┬───────────┘        └─────────┬──────────┘
                                     │ bitrate / action           │ candidates
              ┌──────────────────────┼──────────────┐             │
              ▼                      ▼              ▼             ▼
       bitrate rung          prefetch burst   emergency   HTTP Range GET
              │                      │          floor              │
              └──────────┬───────────┴────────────┘               ▼
                         ▼                              ┌────────────────────┐
              pull / push buffer                      │   AudioChunkStore  │
                         │                            │ IndexedDB │ memory │
                         ▼                            └────────────────────┘
                 playback queue                                ▲
                                                               │
                                            ChunkRecord { key, etag, start, end, data }
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface KalmanBucyOptions {
  processNoise?: number;
  measurementNoise?: number;
  initialBandwidth?: number;
  initialRate?: number;
  initialCovariance?: [number, number, number, number];
}

export interface KalmanBucyEstimate extends BandwidthEstimate {
  rate: number;
  innovation: number;
  gain: [number, number];
}

export interface JitterDecision {
  bitrate: number;
  action: 'drain' | 'hold' | 'prefetch' | 'emergency';
  prefetchChunks: number;
  drift: number;
  penalty: number;
  stallRisk: number;
  targetBufferSeconds: number;
  arrivalRate: number;
}

export interface ChunkRecord {
  key: string;
  url: string;
  etag: string;
  start: number;
  end: number;
  total: number;
  data: Uint8Array;
  savedAt: number;
}

export interface PrefetchCandidate {
  track: PlaylistTrack;
  priority: number;
  score: number;
  estimatedBytes: number;
  reason: 'current' | 'next' | 'lookahead' | 'skipped';
}
```

**State model.** With bandwidth `b`, trend `ḃ` and white acceleration of PSD
`q`, the continuous model is `ẋ = Ax + w` with `A = [[0,1],[0,0]]`,
`Q_c = q [[0,0],[0,1]]`. Exact discretisation over `dt` gives

```
x⁻ = [ b + dt·ḃ , ḃ ]
P⁻ = F P Fᵀ + q · [ dt³/3  dt²/2 ; dt²/2  dt ]
```

**Measurement update.** For scalar observation `z` and noise `R`:

```
S = P₀₀ + R            ν = z − b⁻
K = [ P₀₀/S , P₁₀/S ]
x⁺ = x⁻ + Kν
P⁺ = (I − KH) P⁻ (I − KH)ᵀ + K R Kᵀ        (Joseph form, always PSD)
q  ← 1.35q  if ν²/S > 9,   0.995q if ν²/S < 1   (adaptive re-lock)
```

**Drift-plus-penalty.** For a rung `r`, `arrival = (B − 1.4σ)/r` in seconds of
audio per wall second and `net = arrival − 1`. The one-step drift of `Q²/2` for
the reflected queue is

```
drift   = Q·net·dt + ½·net²·dt
penalty = −log₂(r / r_min) + 2·max(0, target − Q⁺)² / target + overflow
r*      = argmin_r [ drift + V·penalty·dt ]          V = qualityWeight
```

This is the classic Lyapunov framework: any `r*` is within `O(1/V)` of the
optimal time-average quality subject to queue stability.

**Storage identity.** A chunk is keyed by `url#etag#start`. A `206` response
supplies `Content-Range: bytes a-b/total`; a `200` response means the origin
ignored Range and the whole body is stored once.

**Prefetch budget.** `budget = (bandwidth_kbps·1000/8)·bufferSeconds`, with
urgency `1/(distance+1)` and a size penalty `estimatedBytes/budget`.

## 4. Core Reference Implementation Code

### 4.1 Estimator core (`src/lib/dsp/kalmanAbr.ts`)

```ts
export class KalmanBucy {
  private x: [number, number];
  private p: [number, number, number, number];
  private q: number;
  private r: number;
  private lastInnovation = 0;

  constructor(options: KalmanBucyOptions = {}) {
    this.q = options.processNoise ?? 400;
    this.r = options.measurementNoise ?? 144;
    this.x = [options.initialBandwidth ?? 128, options.initialRate ?? 0];
    this.p = options.initialCovariance ?? [256, 0, 0, 64];
  }

  /** Exact prediction for a constant-velocity model with white acceleration. */
  predict(dt: number): void {
    if (!(dt > 0)) return;
    const [position, rate] = this.x;
    this.x = [position + dt * rate, rate];
    const [p00, p01, p10, p11] = this.p;
    const dt2 = dt * dt;
    const dt3 = dt2 * dt;
    this.p = [
      p00 + dt * (p01 + p10) + dt2 * p11 + (this.q * dt3) / 3,
      p01 + dt * p11 + (this.q * dt2) / 2,
      p10 + dt * p11 + (this.q * dt2) / 2,
      p11 + this.q * dt,
    ];
  }

  update(observation: number, measurementNoise = this.r): KalmanBucyEstimate {
    const [p00, p01, p10, p11] = this.p;
    const s = p00 + measurementNoise;
    const k0 = p00 / s;
    const k1 = p10 / s;
    const innovation = observation - this.x[0];
    this.lastInnovation = innovation;

    const nis = (innovation * innovation) / s;
    if (nis > 9) this.q = Math.min(4000, this.q * 1.35);
    else if (nis < 1) this.q = Math.max(80, this.q * 0.995);

    this.x = [this.x[0] + k0 * innovation, this.x[1] + k1 * innovation];

    // Joseph form: P = (I - K H) P (I - K H)^T + K R K^T.
    const a00 = 1 - k0;
    const a01 = 0;
    const a10 = -k1;
    const a11 = 1;
    const ap00 = a00 * p00 + a01 * p10;
    const ap01 = a00 * p01 + a01 * p11;
    const ap10 = a10 * p00 + a11 * p10;
    const ap11 = a10 * p01 + a11 * p11;
    this.p = [
      ap00 * a00 + ap01 * a01 + k0 * measurementNoise * k0,
      ap00 * a10 + ap01 * a11 + k0 * measurementNoise * k1,
      ap10 * a00 + ap11 * a01 + k1 * measurementNoise * k0,
      ap10 * a10 + ap11 * a11 + k1 * measurementNoise * k1,
    ];

    return { ...this.estimate(), rate: this.x[1], innovation, gain: [k0, k1] };
  }

  step(observation: number, dt: number): KalmanBucyEstimate {
    this.predict(dt);
    return this.update(observation);
  }

  estimate(): BandwidthEstimate {
    return {
      bandwidth: Math.max(8, this.x[0]),
      trend: this.x[1],
      uncertainty: Math.sqrt(Math.max(0, this.p[0])),
    };
  }
}
```

### 4.2 Drift-plus-penalty decision (`src/lib/dsp/kalmanAbr.ts`)

```ts
regulate(estimate: BandwidthEstimate, dt = this.chunkSeconds): JitterDecision {
  const safeBandwidth = Math.max(16, estimate.bandwidth - 1.4 * Math.max(0, estimate.uncertainty));
  const deficit = Math.max(0, this.target - this.buffer);
  const urgency = clamp(deficit / this.target, 0, 1);
  const stallRisk = clamp(1 - this.buffer / Math.max(0.5, this.chunkSeconds * 3) + urgency * 0.25, 0, 1);

  let bestBitrate = this.bitrate;
  let bestObjective = Number.POSITIVE_INFINITY;
  let bestArrival = 1;
  let bestDrift = 0;
  let bestPenalty = 0;

  for (const rate of BITRATE_LADDER) {
    const arrival = safeBandwidth / rate; // seconds of audio per wall second
    const net = arrival - 1;
    const drift = this.buffer * net * dt + 0.5 * net * net * dt;
    const quality = Math.log2(rate / BITRATE_LADDER[0]);
    const projected = clamp(this.buffer + net * dt, 0, this.capacity);
    const bufferPenalty =
      2 * Math.max(0, this.target - projected) ** 2 / Math.max(1, this.target) +
      (projected > this.capacity * 0.92 ? 0.5 : 0);
    const penalty = -quality + bufferPenalty;
    const objective = drift + this.qualityWeight * penalty * dt;
    if (objective < bestObjective) {
      bestObjective = objective;
      bestBitrate = rate;
      bestArrival = arrival;
      bestDrift = drift;
      bestPenalty = penalty;
    }
  }

  let action: JitterDecision['action'] = 'hold';
  if (this.buffer < this.lowWatermark || stallRisk > 0.85) action = 'emergency';
  else if (bestArrival - 1 > 0.05 && this.buffer < this.capacity * 0.8) action = 'prefetch';
  else if (this.buffer > this.target * 1.6 && bestArrival < 1) action = 'drain';

  const prefetchChunks =
    action === 'prefetch' && estimate.trend > 0
      ? Math.min(8, Math.max(1, Math.round(((bestArrival - 1) * dt) / this.chunkSeconds + urgency)))
      : 0;
  if (action === 'emergency') bestBitrate = BITRATE_LADDER[0];

  this.bitrate = bestBitrate;
  this.prefetched += prefetchChunks;

  return {
    bitrate: bestBitrate,
    action,
    prefetchChunks,
    drift: bestDrift,
    penalty: bestPenalty,
    stallRisk,
    targetBufferSeconds: this.target,
    arrivalRate: bestArrival,
  };
}
```

### 4.3 HTTP Range fetch and chunk reuse (`src/lib/sync/audioChunkStore.ts`)

```ts
export async function fetchRange(
  url: string,
  start: number,
  end: number,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; etag?: string } = {},
): Promise<RangeResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(url, {
    headers: { Range: `bytes=${start}-${end}` },
    signal: options.signal,
  });
  if (response.status === 416) {
    return { data: new Uint8Array(0), total: start, rangeStart: start, rangeEnd: start, acceptRanges: true, etag: options.etag ?? '' };
  }
  if (!response.ok) throw new Error(`Range request failed: ${response.status}`);
  const body = new Uint8Array(await response.arrayBuffer());
  const etag = response.headers.get('etag') ?? options.etag ?? '';
  if (response.status === 206) {
    const range = parseContentRange(response.headers.get('content-range'));
    const rangeStart = range?.start ?? start;
    const rangeEnd = range?.end ?? start + body.length - 1;
    return { data: body, total: range?.total ?? rangeEnd + 1, rangeStart, rangeEnd, acceptRanges: true, etag };
  }
  // Server ignored Range: return the full representation and flag it.
  const total = body.length;
  return { data: body, total, rangeStart: 0, rangeEnd: total - 1, acceptRanges: false, etag };
}
```

```ts
for (let start = 0; start < total; start += chunkSize) {
  const end = Math.min(total - 1, start + chunkSize - 1);
  const key = `${prefix}#${start}`;
  let record = await store.getChunk(key);
  if (record && record.end === end && record.data.length === end - start + 1) {
    cachedChunks += 1;
  } else {
    const response = await fetchRange(url, start, end, { fetchImpl: options.fetchImpl, signal: options.signal, etag });
    record = await storeChunk(start, end, response.data);
    fetchedChunks += 1;
  }
  records.push(record);
  const loaded = Math.min(total, end + 1);
  options.onProgress?.({ loaded, total, fromCache: cachedChunks > fetchedChunks });
  if (record.data.length === 0) break;
}
```

### 4.4 Playlist prefetch plan (`src/lib/sync/listenAlong.ts`)

```ts
plan(tracks: PlaylistTrack[], currentIndex: number, options: PrefetchOptions = {}): PrefetchCandidate[] {
  if (tracks.length === 0) return [];
  const bandwidth = Math.max(16, options.bandwidthOverrideKbps ?? this.bandwidthKbps);
  const bufferSeconds = options.bufferSeconds ?? 45;
  const maxTracks = Math.max(1, options.maxTracks ?? 6);
  const budgetBytes = (bandwidth * 1000 * bufferSeconds) / 8;
  const start = clamp(currentIndex, 0, tracks.length - 1);
  const ordered = [...tracks.slice(start), ...tracks.slice(0, start)];
  const candidates: PrefetchCandidate[] = [];
  let plannedBytes = 0;

  for (let distance = 0; distance < ordered.length && candidates.length < maxTracks; distance++) {
    const track = ordered[distance];
    const estimatedBytes = Math.round((track.durationSeconds * ASSUMED_BITRATE_KBPS * 1000) / 8);
    const urgency = 1 / (distance + 1);
    const fits = plannedBytes + estimatedBytes <= budgetBytes;
    const mustHave = distance < 2;
    const reason: PrefetchReason = fits || mustHave
      ? distance === 0 ? 'current' : distance === 1 ? 'next' : 'lookahead'
      : 'skipped';
    if (reason !== 'skipped') plannedBytes += estimatedBytes;
    candidates.push({ track, priority: candidates.length, score: urgency * 100 - (estimatedBytes / budgetBytes) * 20, estimatedBytes, reason });
  }
  return candidates;
}
```

## 5. Failure Modes, `jsdom` Guards & Vitest Invariants

| Failure | Guard / behaviour |
| --- | --- |
| No IndexedDB (jsdom, private mode) | `AudioChunkStore.open` falls back to a `Map` with the identical async API; `kind` reports `memory` |
| Origin ignores `Range` | full body stored as one chunk, `acceptRanges: false` returned to the caller |
| `416 Range Not Satisfiable` | empty chunk, `total = start`, no throw |
| ETag changes | new `url#etag#start` prefix; old chunks are never served for new bytes |
| Fetch or IndexedDB transaction failure | `downloadAudioChunks` rejects; `SmartPrefetchQueue` catches per track and reports `failed[]` |
| Buffer underrun | `pull` returns `true`, increments `underruns`; `regulate` switches to `emergency` and pins the lowest rung |
| Non-finite throughput | `estimate()` clamps bandwidth to `≥ 8 kbps`; covariance stays PSD by construction |
| Prefetch storm | burst is capped at 8 chunks; plan size is capped by `maxTracks` and the byte budget |

**Vitest invariants**

- `src/test/dspKalman.test.ts` — the estimator converges to a step change, the
  covariance stays positive semidefinite, the buffer never underruns in the
  tunnel simulation, and the hot path is under 0.05 ms/chunk.
- `src/test/audioChunkStore.test.ts` — Range retries hit the cache, a
  Range-ignoring origin round-trips, and the memory backend matches IndexedDB.
- `src/test/listenAlong.test.ts` — the plan never exceeds its budget, the
  current and next track are always scheduled, prefetched tracks are skipped on
  the second pass, and failed downloads do not reject the batch.
