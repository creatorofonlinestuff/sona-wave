# SonaWave DSP & Streaming Engine

Browser-native, zero-cost DSP for low-bandwidth playback, analysis and UI.
Every module is pure TypeScript with no new runtime dependencies; Web Audio
objects are always feature-detected so jsdom and unsupported browsers degrade
gracefully.

| Module | Responsibility |
| --- | --- |
| `src/lib/lufs.ts` | ITU-R BS.1770-4 K-weighting, gated integrated LUFS, 4× true peak, look-ahead true-peak limiter |
| `src/lib/dsp/kalmanAbr.ts` | Kalman-Bucy bandwidth tracker + Lyapunov drift-plus-penalty jitter buffer |
| `src/lib/dsp/cqtNmf.ts` | Constant-Q transform, KL-divergence NMF, stem masks/hints, phase-vocoder pitch & time |
| `src/lib/audio/spectralRadio.ts` | Camelot-wheel/BPM weighted harmonic radio over the CSR local-push PPR |
| `src/lib/dsp/eliasWaveform.ts` | Delta-ZigZag + Elias-Fano waveform container with O(1) seeking and markers |
| `src/lib/dsp/audioFingerprint.ts` | Constellation peaks, 32-bit combinatorial hashes, clip ID and lineage matching |
| `src/lib/sync/audioChunkStore.ts` | IndexedDB audio/waveform chunk cache, HTTP Range downloader, telemetry facade |
| `src/lib/sync/deltaCrdt.ts` | HLC, LWW registers, observed-remove comments, NTP offset estimation |
| `src/lib/sync/sketches.ts` | MurmurHash3, HyperLogLog, Count-Min Sketch, stream telemetry |

## Loudness and true peak

K-weighting is re-derived per sample rate with the RBJ cookbook (high shelf at
1681.97 Hz, +4 dB, then the 38.14 Hz RLB high-pass). Integrated loudness uses
400 ms blocks with 75 % overlap, the -70 LUFS absolute gate and the -10 LU
relative gate. True peak uses a 4× polyphase windowed-sinc interpolator.
`limitTruePeak` uses a sliding-minimum look-ahead gain (instant attack) with a
one-pole release and a verified final trim, so the returned signal is at or
below the ceiling.

## Adaptive streaming

`KalmanBucy` integrates the Riccati equation for a constant-velocity link
model with exact process-noise discretisation and Joseph-form updates. The
process noise adapts to the normalised innovation, so it re-locks after a
bandwidth cliff without oscillating.

`LyapunovJitterBuffer` evaluates every bitrate rung with

```
objective = drift(Q²/2) + V · (−quality + buffer penalty)
```

and picks the minimum, which yields the classic O(1/V) drift-plus-penalty
trade-off. Prefetch bursts are issued when the trend is positive and the queue
has headroom; emergency mode pins the lowest rung. The hot path is
benchmarked in `src/test/dspKalman.test.ts` at < 0.05 ms/chunk.

## Stems and spectral masks

CQT bands are log-spaced (12 per octave by default) and each band has a
precomputed windowed complex kernel. NMF uses KL multiplicative updates with a
model recomputation between the H and W steps so the divergence is monotone.
Components are labelled vocal/bass/percussion by centroid, flatness and flux
with a unique greedy assignment. Masks are soft and sum to one per cell.

Mask hints are nibble-quantised on a downsampled grid (header 6 bytes, three
stems) and capped at 1.5 KB by increasing the grid factor. The STFT
resynthesis pads one frame on each side so the Hann overlap-add never divides
by a near-zero norm.

The phase vocoder propagates instantaneous frequency per bin for time
stretching, and pitch shifting is stretch-by-ratio followed by linear
resampling. `createPhaseVocoderNode` wraps the same engine in a
ScriptProcessorNode, returning `null` when Web Audio is unavailable.

## Waveform container

Envelope extraction produces interleaved min/max buckets. Min and max are
split into separate planes, quantised (5 bits by default), delta-of-delta
coded, zig-zag folded and prefix-summed into a monotone sequence that
Elias-Fano codes. Blocks are independently decodable, with a fixed offset
table, so a seek touches one block regardless of track length.

Default 192 buckets × 5 bits lands at ~300 bytes for a 4096-sample track
(> 98 % smaller than Float32) while keeping display resolution. Markers
(cue/drop/loop) are stored as bucket + kind.

## Fingerprinting

The STFT log-magnitude surface is reduced to local-maxima constellation peaks
(5 per frame, 2-bin/1-frame neighbourhood), paired with a fan-out of 4 into
32-bit hashes `(bin1:10 | bin2:10 | delta:12)`. Matching indexes the 20-bit peak
pair and tolerates ±2 frames of delta drift and ±1 bin of target drift, then
votes on `referenceTime − queryTime` per track. Confidence is matched hashes
over query hashes; lineage is classified from confidence and coverage.

A 3-second query is capped at 180 hashes: 16-byte header + 720 bytes = 736
bytes, under the 800-byte budget.

## Chunk cache and collaboration

`AudioChunkStore` uses IndexedDB when available and an in-memory map otherwise
(same async API). Range downloads key chunks by `url#etag#start`; origins that
ignore `Range` are stored as one full-body chunk. Waveforms reuse the Elias
container.

`PlaybackSync` combines LWW registers for position/playing/rate with an
observed-remove set of comments. Deltas are idempotent and merge
commutatively. `estimateClockOffset` implements the NTP four-timestamp
exchange with best-sample filtering; the test fixture recovers a 12 ms offset
well inside the 15 ms budget.

Telemetry uses HyperLogLog for unique listeners and a Count-Min Sketch for
bitrate counters; both are mergeable across sessions.

## Verification

```
npx tsc --noEmit
npm test        # 224 tests across 37 files
npm run build
```

Playwright MCP audits at 1440×900 and 390×844 are stored in
`docs/visual-audit/` and were captured with zero console errors.
