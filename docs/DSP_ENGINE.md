# SonaWave DSP & Streaming Engine

Browser-native, zero-cost DSP for low-bandwidth playback, analysis and UI.
Every module is pure TypeScript with no new runtime dependencies; Web Audio
objects are always feature-detected so jsdom and unsupported browsers degrade
gracefully.

| Module | Responsibility |
| --- | --- |
| `src/lib/lufs.ts` | ITU-R BS.1770-4 K-weighting, gated integrated LUFS, short-term LUFS, EBU Tech 3342 LRA, 4× true peak, look-ahead true-peak limiter |
| `src/lib/dsp/ambisonics.ts` | 3rd-order ACN/SN3D spherical harmonics, max-rE decoding, partitioned-FFT HRTF convolution, acoustic intensity |
| `src/lib/dsp/spatialStage.ts` | HRTF panner, Woodworth ITD, ILD head shadow, Schroeder/Moorer reverb, mid/side width |
| `src/lib/dsp/masteringChain.ts` | 6-band RBJ parametric EQ, analytic magnitude response, 4× oversampled true-peak limiter |
| `src/lib/sync/listenAlong.ts` | Drift-locked listen clock, 16-byte Delta-CRDT packets, Kalman-ABR playlist prefetch |
| `src/lib/dsp/kalmanAbr.ts` | Kalman-Bucy bandwidth tracker + Lyapunov drift-plus-penalty jitter buffer |
| `src/lib/dsp/phaseLockedVocoder.ts` | Laroche-Dolson identity phase-locked vocoder, transient phase reset, FFT YIN core |
| `src/lib/dsp/pitchKeyDetector.ts` | pYIN f0 tracking, Krumhansl-Schmuckler 24-key detection, tempo |
| `src/lib/dsp/cqtNmf.ts` | Constant-Q transform, KL-divergence NMF, stem masks/hints, phase-vocoder entry points |
| `src/lib/audio/beatCrossfader.ts` | Beat/downbeat grids, equal-power + resonant filter-sweep auto-crossfade |
| `src/lib/audio/liveInput.ts` | Web Audio demo/file/mic hub with mono + split-stereo AnalyserNodes |
| `src/lib/dsp/chordTracker.ts` | 12-bin chromagram template matching, chord hysteresis, tempo stability |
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

## Phase-locked vocoder, pitch and key

`phaseLockedVocoder.ts` implements the Laroche-Dolson identity phase-locking
rule around spectral magnitude peaks:

```
theta_k^syn = theta_k0^syn + (theta_k^ana - theta_k0^ana)
```

Only each peak's synthesis phase is propagated with its instantaneous
frequency; bins in the peak's region inherit the rigid analysis phase relation.
Spectral-flux onsets reset the phase accumulator to the analysis phases, so
drum attacks and vocal consonants survive stretching. Pitch shifting stretches
by the exact ratio and reads back at that same ratio (not at the original
length, which would fold the STFT remainder into a detuned ratio). The earlier
non-phase-locked caveat is resolved: the coherence test now measures main-lobe
concentration and the octave shift puts essentially all energy in the 880 Hz
lobe.

`pitchKeyDetector.ts` computes YIN's cumulative mean normalised difference
function with an exact FFT cross-correlation fast path (direct loop kept as a
tested fallback). Sparse CMNDF minima are octave-suppressed and decoded with a
Viterbi prior over log-frequency, giving pYIN. Chroma from FFT magnitudes
correlates against the 24 Krumhansl-Kessler profiles, and the winning key is
tagged on the Camelot wheel. Tempo comes from the onset-envelope
autocorrelation with harmonic summation. A YIN window runs well under 3 ms.

`beatCrossfader.ts` derives beat and downbeat phases from the same onset
envelope, aligns the incoming downbeat grid over a 4/4 bar, optionally
time-stretches the incoming track to the outgoing tempo with the phase-locked
vocoder, and renders an equal-power transition through a resonant TPT
state-variable filter sweep (outgoing low-pass closing, incoming high-pass
opening).

## Live input, canvas scope and chord tracking

`liveInput.ts` owns a single Web Audio graph for the Scope. A looping demo
buffer, a decoded dropped file (MP3/WAV/FLAC/OGG via `decodeAudioData`) or
`getUserMedia` feeds an input bus connected to a mono `AnalyserNode` and a
`ChannelSplitterNode` with left/right analysers. A zero-gain sink keeps the
analyser branches pulled by the destination. Without Web Audio the async
methods return `null` and the panel keeps the deterministic demo fallback.

The canvas loop runs at 60 fps. The spectrogram is a rolling log-frequency
image: one column per frame comes from `getFloatFrequencyData` (dB mapped
through a 55 Hz-5 kHz constant-Q grid) or the fallback CQT frame, and the
goniometer strokes a mid/side Lissajous from `getFloatTimeDomainData` on the
split channels. Only an image blit and ~640 points are drawn per frame.

`chordTracker.ts` folds an FFT spectrum into 12 chroma bins and matches
rotated templates for major, minor, dominant/major/minor sevenths, sus4,
diminished and augmented chords. A hysteresis vote prevents flicker, segments
are logged against the playhead, and BPM stability is the MAD-normalised
median of recent tempo estimates.

`beatCrossfader.ts` also accepts Camelot codes and reports a harmonic score
(Camelot-wheel compatibility blended with tempo compatibility) alongside the
downbeat alignment and stretch factor.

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

`createPhaseVocoderNode` wraps the same phase-locked engine in a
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

## Ambisonics, HRTF and loudness range

`ambisonics.ts` encodes a mono source into 16 ACN/SN3D channels (3rd order) with
`B_lm(t) = s(t)·Y_l^m(θ, φ)`, azimuth measured from front toward the right and
elevation upward. A 24-point Fibonacci speaker set is decoded with max-rE
weights `g_l = P_l(cos(137.9°/(N+1)))`; each virtual speaker is rendered through
a synthetic spherical-head HRIR (Woodworth ITD, ILD head shadow, pinna
reflection) and folded into one filter per ambisonic channel and ear.
Convolution is uniform partitioned overlap-save: one forward FFT per input
block, a frequency-domain multiply against every partition, and overlap-add
reconstruction. Acoustic intensity recovers the dominant direction and a
directivity ratio (1 = plane wave, 0 = diffuse).

The loudness meter additionally reports EBU R128 short-term loudness (3 s
window, 100 ms hop) and EBU Tech 3342 loudness range: short-term values are
gated at -70 LUFS absolutely and -20 LU relative to the gated mean, and LRA is
the 95th minus 10th percentile.

## Verification

```
npx tsc --noEmit
npx vitest run --reporter=dot --silent   # 642 tests across 73 files
npm run build
```

Playwright MCP audits at 1440×900 and 390×844 are stored in
`docs/visual-audit/` and were captured with zero console errors.

## Off-main-thread spectral / swara worklet

`src/lib/audio/worklets/spectral-processor.js` is a real AudioWorkletProcessor:
the audio render thread owns a 4096-sample ring buffer, a Blackman-Harris
window `w(t) = 0.35875 - 0.48829 cos t + 0.14128 cos 2t - 0.01168 cos 3t`, a
radix-2 FFT with precomputed twiddles, harmonic-summation pitch estimation with
parabolic log-magnitude refinement, spectral centroid/flux, HNR and 12-TET plus
22-Shruti chroma accumulation. Analysis runs every 1024 samples (~43 Hz at
44.1 kHz), so the UI sees 30-60 Hz updates while the main thread never touches
the FFT.

Each frame is a transferred `Float32Array` with a fixed v1 layout (106 floats):
protocol version, frame index, RMS, pitch Hz, clarity, centroid Hz, flux, HNR
dB, 12 pitch-class energies, 22 shruti energies and 64 log-spaced spectrum
bands. The main thread (`src/lib/audio/spectralWorklet.ts`) validates version,
length and finiteness, clamps hostile values, copies the arrays and posts the
buffer back for reuse, so steady-state analysis allocates nothing on the audio
thread.

Swara tracking folds the Sa-relative cents `c = 1200 log2(f/Sa) mod 1200` onto
the nearest 22-Shruti degree by circular cents distance, names the Carnatic
pitch class and reports the signed deviation. Raga ranking feeds the strongest
pitch classes into the same weighted-Jaccard + interval-cosine scorer used by
the theory graph.

Lifecycle invariants: the Blob module URL is revoked after `addModule`, the
message port is closed, and `source.disconnect(node)`, `node.disconnect()` and
`sink.disconnect()` run exactly once on dispose. Without worklet support the
component falls back to a throttled main-thread STFT and labels that path in
the UI instead of pretending it is off-thread.

## Loop station and lossless WAV delivery

The loop length is exact: `L = round(60/bpm × beatsPerBar × bars × sampleRate)`.
A 16th-note grid is `g = (60/bpm)/4 × sampleRate`, and recorded/quantised
positions snap to `round(sample/g)·g`. Overdubs wrap with
`out[(offset + i) mod L] += input[i]·gain` and are limited to [-1, 1]; mute,
solo and gain are applied only at mix time, never to the stored clips, so the
same take can be re-mixed without destruction. Playback is one looping
`AudioBufferSourceNode` at exactly `L` samples, which keeps every track
sample-aligned.

`encodeWavPcm` writes RIFF/WAVE PCM at 16 or 24 bits. The 24-bit path stores
three little-endian bytes of `round(x·(2^23−1))` for `x ≥ 0` and
`round(x·2^23)` for `x < 0`, so −1.0 is exactly representable; the 16-bit path
keeps its historical truncation semantics. The loop ZIP contains `master.wav`,
one stereo stem per captured track, `loop.json` and a README, all sharing the
same length, sample rate and bit depth for drag-and-drop into a DAW.

## Bansuri and Sitar physical models

**Bansuri** is a jet-drive bore waveguide. The bore is a delay line of
`D(t) = fs / f(t)` samples with linear fractional read, where
`f(t) = f0 · 2^((meend(t) + gamak(t))/1200)`, `meend(t)` decays from its start
offset to zero over the glide time and `gamak(t)` is a raised-sine vibrato.
The loop is `y[n] = 0.32·tanh(k(d[n] + b[n])) + 0.68·LP(d[n])·0.995`, with
`LP` a one-pole damping filter and `b[n]` low-passed breath noise. Because the
delay length changes every sample, meend is a true portamento rather than a
pitch envelope on a fixed oscillator.

**Sitar** starts from the Karplus-Strong baj string, then passes it through a
jivari bridge `j(x) = tanh(Dx) − tanh(0.55x)` mixed with its high-passed
derivative. Thirteen sympathetic tarab strings are tuned by
`tarabStringFrequencies(root, ragaPcs)` (raga pitch classes repeated across
octaves, folded into 90–7000 Hz). Each string's excitation is the windowed
Goertzel correlation `E_k = |Σ x[n]w[n]e^(−iω_k n)| / N` of the pluck, and it
rings as `E_k · e^(−t/τ_k) · (0.65 sin ω_k t + 0.2 sin 2ω_k t · e^(−1.4t))`.
Strings that match harmonics of the played note therefore receive more
excitation and ring louder, which is the defining tarab behaviour.

## Bounded session sharing

`share.ts` keeps `v: 1` and adds optional `loop` and `patch` fields. Loop clips
are reduced to 32-step 4-bit RMS envelopes (`0..15`, square-root compressed),
plus mute/solo/gain and the loop's BPM/bars/sample rate; raw PCM never enters a
URL. The compact form is a hex string per track, so four tracks cost at most
128 characters. Decoding clamps BPM to 20–320, bars to 1–8, sample rate to
8–192 kHz, gain to −24..+6 dB, drops unknown or duplicate track ids and rejects
tokens above 12 KB. A malformed loop field is dropped while the harmonic
session still restores.
