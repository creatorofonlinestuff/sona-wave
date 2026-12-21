# SonaWave DSP Module Blueprints

Five self-contained, code-complete references for the browser-native DSP and
streaming engine. Each document follows the same structure: the audio or
bandwidth problem, the signal flow, the public TypeScript surface with governing
equations, the production implementation, and the failure modes / `jsdom`
guards / Vitest invariants that keep it honest.

| # | Blueprint | Source modules | Core topics |
| --- | --- | --- | --- |
| 01 | [Kalman ABR and offline cache](./01-kalman-abr-and-offline-cache.md) | `src/lib/dsp/kalmanAbr.ts`, `src/lib/sync/audioChunkStore.ts`, `src/lib/sync/listenAlong.ts` | Kalman-Bucy bandwidth tracking, Lyapunov drift-plus-penalty jitter buffer, IndexedDB HTTP Range chunk cache, playlist prefetch |
| 02 | [Phase-locked vocoder and CQT-NMF](./02-phase-locked-vocoder-and-cqt-nmf.md) | `src/lib/dsp/phaseLockedVocoder.ts`, `src/lib/dsp/cqtNmf.ts` | Laroche-Dolson identity phase locking, transient reset, constant-Q transform, KL-NMF stem separation |
| 03 | [Spectral PPR radio and pitch/key](./03-spectral-ppr-radio-and-pitch-key.md) | `src/lib/spectralRadio.ts`, `src/lib/audio/spectralRadio.ts`, `src/lib/dsp/chordTracker.ts`, `src/lib/dsp/pitchKeyDetector.ts`, `src/lib/audio/beatCrossfader.ts` | Andersen-Chung-Lang local push (α 0.15, ε 1e-4), CSR Camelot graph, pYIN f0, Krumhansl-Schmuckler key, beat-sync crossfade |
| 04 | [LUFS, mastering, spatial and waveforms](./04-lufs-loudness-and-elias-waveforms.md) | `src/lib/lufs.ts`, `src/lib/dsp/masteringChain.ts`, `src/lib/dsp/spatialStage.ts`, `src/lib/dsp/eliasWaveform.ts` | ITU-R BS.1770 K-weighting, true-peak limiting, 6-band RBJ EQ, HRTF/Schroeder stage, Elias-Fano waveforms |
| 05 | [Constellation fingerprint and scope UI](./05-constellation-fingerprint-and-scope-ui.md) | `src/lib/dsp/audioFingerprint.ts`, `src/lib/sync/listenAlong.ts`, `src/components/RealtimeLabPanel.tsx` | 32-bit combinatorial hashing, time-offset histogram coherence, Delta-CRDT clock sync, 60 fps canvas CQ-mel + Lissajous scope |

## Dependency direction

```
fft.ts ──► phaseLockedVocoder.ts ──► cqtNmf.ts
   │                                  │
   └──► pitchKeyDetector.ts ◄─────────┘
              │
spectralRadio.ts ──► audio/spectralRadio.ts ──► chordTracker.ts
                                   │
kalmanAbr.ts ◄── listenAlong.ts ──► audioChunkStore.ts ──► sketches.ts
     ▲                 │
     └─────────────────┘
lufs.ts ◄── masteringChain.ts
random.ts ◄── spatialStage.ts
```

Every arrow points one way. There are no cycles: `lufs.ts` and `fft.ts` are
leaves, `masteringChain.ts` and `listenAlong.ts` are facades over them, and the
UI imports the facades only.

## Shared conventions

- **Pure first.** DSP is plain TypeScript over `Float32Array` / `Float64Array`;
  Web Audio objects are optional accelerators.
- **Feature detection, never assumptions.** `AudioContext`, `OfflineAudioContext`,
  `indexedDB`, `getUserMedia`, canvas 2D contexts and `ScriptProcessorNode` are
  all probed. jsdom gets the deterministic fallback path, not an exception.
- **Deterministic randomness.** Anything stochastic uses `mulberry32(seed)` from
  `src/lib/random.ts`, so a test can pin the output.
- **Bounded work.** Frame counts, ladder sizes, iterations, fan-out, packet
  sizes and prefetch windows all have explicit caps.

## Verification

```bash
npx tsc --noEmit
npx vitest run --reporter=dot --silent   # 347 tests across 45 files
npm run build
```

The per-module invariant lists in each blueprint name the suites that enforce
them, for example `src/test/dspKalman.test.ts`, `src/test/phaseLockedVocoder.test.ts`,
`src/test/spatialStage.test.ts`, `src/test/masteringChain.test.ts` and
`src/test/listenAlong.test.ts`.
