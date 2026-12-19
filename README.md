# SonaWave

**A browser-native music studio for harmonic composition, psychoacoustics and mastering.**

[Open the live studio](https://sona-wave.vercel.app) · [Source on GitHub](https://github.com/creatorofonlinestuff/sona-wave) · [Features](#features) · [Quick start](#quick-start) · [The math](#the-math-behind-the-sound) · [Deployment](#deployment)

SonaWave runs entirely in the browser with the native Web Audio API and Canvas. There are no sample packs to download, no paid API keys, and no heavy 3D bundles: just a warm editorial console for writing, analysing and bouncing music.

```
∿∿∿  SonaWave  ·  Harmonic & Acoustic Studio
```

## Features

| Area | What you get |
| --- | --- |
| **Harmony & raga** | Western modes (Major, Dorian, Mixolydian, Harmonic Minor, Lydian) and Indian ragas (Yaman, Bhairav, Kafi, Bhairavi, Charukeshi, Kirwani), 12-TET and just-intonation / 22-shruti telemetry, voice-led progressions, Swara labels and a harmonic tension arc. |
| **Synth** | Polyphonic dual-oscillator voice, 16 Fourier harmonic drawbars, ADSR, resonant low/high-pass filter, chorus and algorithmic reverb, plus a two-octave playable keyboard. |
| **Sequencer** | 16-step drum, bass, chord and melody lanes that are all click-editable, procedural kick/snare/hat/tabla, swing, tempo and four genre presets. |
| **Math Music Maker** | Procedural motifs from a Markov transition matrix, Euclidean rhythms, the logistic map, an L-system grammar and golden-ratio / Fibonacci spacing - each with a "How this is calculated" breakdown. |
| **AI co-producer** | A deterministic music-theory engine turns a mood prompt into a four-part arrangement with humanised timing and velocity. The critic suggests secondary dominants, tritone substitutions and modal interchange with A/B auditioning. |
| **Psychoacoustics** | Plomp-Levelt critical-band roughness, stereo goniometer, FFT waterfall spectrogram and harmonic tension readings. |
| **Mastering** | Three-band EQ, glue compressor with gain-reduction meter, Haas widener, tape saturation, brickwall limiter, integrated LUFS / true peak / range readouts and A/B bypass. |
| **Live input** | Microphone tuner with YIN-style pitch detection, cents and Hz, or drop an MP3/WAV to inspect its key, estimated BPM, LUFS, true peak and spectrum. |
| **Exports** | 16-bit WAV master or isolated stems, 192 kbps MP3, and a standard multi-track MIDI file for FL Studio, Ableton or Logic. |
| **Design system** | Archival parchment light theme and Velvet Midnight dark theme, Fraunces + Inter + JetBrains Mono, container-query layout and a `Ctrl/⌘ K` command palette. |

## Three studio densities

- **Sketch** - the calm canvas: vibe prompt, genre chips, progression, keyboard and quick bounce.
- **Producer** - sequencer, editable note lanes, Math Music Maker, input lab and arrangement critic.
- **Mastering** - the full meter bridge: LUFS chain, EQ, compressor, widener, saturation, limiter, goniometer, waterfall and stem exports.

## Quick start

Requires Node.js 20 or newer.

```bash
npm install
npm run dev
```

Open the printed local URL. Audio starts on your first interaction, as browsers require.

```bash
npm run typecheck   # tsc --noEmit
npm test            # Vitest + jsdom
npm run build       # typecheck + production bundle
npm run preview     # serve the production build
```

## Keyboard

| Keys | Action |
| --- | --- |
| `Z X C V B N M` | Lower octave white keys (C4-B4) |
| `S D G H J` | Lower octave black keys |
| `Q W E R T Y U` | Upper octave white keys (C5-B5) |
| `2 3 5 6 7` | Upper octave black keys |
| `Ctrl K` / `Cmd K` | Open the command palette |

Chord tones glow amber on the keyboard while a chord or the sequencer plays.

## The math behind the sound

| Model | Where it is used |
| --- | --- |
| **Plomp-Levelt dissonance** `d(x) = e^(-3.5x) - e^(-5.75x)`, `x = Δf / CB(f)` | Roughness meter and tension curve |
| **Just intonation** `f = f₀ · 2^oct · r`, `r ∈ {1/1, 16/15, 9/8, … 15/8}` | Shruti tuning telemetry |
| **Minimal-motion voice leading** `argmin Σ |voiceᵢ - previousᵢ|` | Chord inversions |
| **Markov walk** `P(dₙ₊₁ = j | dₙ = i) ∝ e^(-0.85|i-j|)` | Math Music Maker |
| **Euclidean rhythm** `E(k, n)` | Maximal-even drum and melody gates |
| **Logistic map** `xₙ₊₁ = r xₙ(1 - xₙ)` | Chaotic pitch, dynamics and drum gates |
| **Golden ratio** `φ = (1+√5)/2`, `onsetᵢ = ⌊16·{iφ}⌋` | Golden canon |
| **LUFS gating** K-weighting, 400 ms blocks, absolute/relative gates | Mastering loudness |
| **YIN pitch** cumulative mean normalized difference | Tuner and note detection |
| **Chroma + Krumhansl profiles** | Key detection for dropped audio |
| **Onset autocorrelation** | Tempo estimation for dropped audio |

Every insight is written in plain language first; the equations live in an optional disclosure.

## Architecture

```
src/
  components/          studio panels, keyboard, visualizers, palette, MathLab
  lib/
    harmony.ts         scales, ragas, tuning, chords, voice leading, roughness
    producer.ts        mood-to-arrangement composer and MIDI track builder
    mathMusic.ts       Markov, Euclidean, logistic, L-system, golden models
    analysis.ts        FFT, chroma key detection, BPM, spectrum
    lufs.ts            gated loudness approximation
    wav.ts / midi.ts   pure binary encoders
    persistence.ts     versioned self-healing localStorage envelopes
    audio/
      engine.ts        live Web Audio graph and procedural instruments
      offline.ts       OfflineAudioContext bounce and stem rendering
      mp3.ts           lazy-loaded lamejs MP3 encoding
  styles/              design tokens + adaptive layout
  test/                Vitest suites (jsdom)
api/
  go/                  Vercel Go harmony and psychoacoustics functions
  py/                  Vercel Python AI producer
```

The TypeScript engine is the source of truth. The Go and Python functions are optional accelerators, and every endpoint has a local fallback so the studio never blocks on the network.

## API routes

| Route | Runtime | Purpose |
| --- | --- | --- |
| `/api/go/harmony` | Go | Scale intervals, just ratios and frequencies (`?scale=yaman&root=62`) |
| `/api/go/psychoacoustics` | Go | Plomp-Levelt roughness for `?freqs=261.63,329.63,392` |
| `/api/py/ai_producer` | Python | Deterministic mood-to-arrangement composer |
| `/api/produce` | Python | Production alias of the composer |

## Environment variables

Copy `.env.example` to `.env`. Everything is optional.

| Name | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Optional LLM enrichment for the Python producer |
| `OPENROUTER_API_KEY` | Optional alternate AI gateway |
| `VITE_HARMONY_ENDPOINT` | Override the harmony endpoint URL |

## Deployment

The repo is Vercel-ready (`vercel.json` pins the Vite build):

```bash
vercel --prod
```

Vercel serves `dist/` and deploys the Go/Python functions from `api/`. Production: **https://sona-wave.vercel.app**

## Testing

The suite covers the pure engines rather than snapshots:

- Roman numeral / Swara analysis and scale intervals
- Plomp-Levelt roughness ordering and just-intonation ratios
- Voice-leading movement bounds and seeded progression determinism
- WAV RIFF headers and interleaving, MIDI type-1 chunks and events
- LUFS gating, YIN pitch detection, chroma key / BPM estimation
- Math Music Maker primitives and deterministic arrangements
- MP3 encoding through lamejs
- Safe-store corruption recovery and schema migration
- Adaptive UI: theme switching, mode morphing, palette shortcuts, sequencer editing

```bash
npm test
```

## Design language

SonaWave follows the editorial studio language shared with Papertrail · TEA: `#FAF8F5` parchment, `#12100E` warm midnight, `#6B1D2F` burgundy actions and amber telemetry. Only the primary action is filled; everything else is a quiet tinted pill. Canvas visualisers read the CSS custom properties at runtime, so switching themes re-inks the oscilloscope, spectrum and goniometer without a reload.

---

Built for late-night sessions, long progressions and the joy of hearing why a chord works.
