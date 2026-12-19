# SonaWave

A browser-based harmonic composition, psychoacoustic analysis and mastering studio. Everything runs locally with the native Web Audio API and Canvas: no external audio files, no paid API keys, no heavy 3D bundles.

## What it does

- **Dual-oscillator polyphonic synth** with two-octave computer keyboard (Z–M / Q–U rows), 16 Fourier harmonic drawbars, ADSR, resonant low/high-pass filter, chorus and algorithmic reverb.
- **Harmony & Raga Studio** across Western modes (Major, Dorian, Mixolydian, Harmonic Minor, Lydian) and Indian ragas (Yaman, Bhairav, Kafi, Bhairavi, Charukeshi, Kirwani), with 12-TET and just-intonation / 22-shruti telemetry, voice-led progressions and a tension arc.
- **Psychoacoustics** using Plomp–Levelt critical-band dissonance for roughness readouts, plus a stereo goniometer and FFT waterfall.
- **16-step multi-track sequencer** with procedural drums (kick, snare, hat, tabla), bass, chords and melody, four genre presets and swing.
- **AI co-producer** (deterministic local music-theory engine) that turns a mood prompt into a four-part arrangement with humanized timing/velocity, plus a "fix my progression" critic (secondary dominants, tritone substitution, modal interchange).
- **Mastering rack**: 3-band EQ, glue compressor with gain-reduction meter, Haas widener, tape saturation, brickwall limiter, integrated LUFS / true peak / range display and A/B bypass.
- **Mic / instrument input**: YIN-style autocorrelation tuner with note name, cents, Hz and a live overtone waterfall.
- **Exports**: 16-bit WAV master or individual stems via `OfflineAudioContext`, and a standard multi-track `.mid` file for any DAW.

## Stack

React 18 · Vite 6 · TypeScript · native Web Audio API · Canvas 2D · Vitest + jsdom. Go and Python serverless endpoints are included for the polyglot harmony/producer engines, with a TypeScript fallback that always works.

## Run locally

```bash
npm install
npm run dev
```

Other scripts:

```bash
npm run typecheck   # tsc --noEmit
npm test            # Vitest + jsdom
npm run build       # typecheck + production bundle
```

## Environment variables

Copy `.env.example` to `.env`. Every variable is optional:

| Name | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Optional LLM enrichment for the Python producer endpoint |
| `OPENROUTER_API_KEY` | Optional alternate AI gateway |
| `VITE_HARMONY_ENDPOINT` | Override the harmony endpoint URL (defaults to `/api/go/harmony` in production) |

## API routes

| Route | Runtime | Description |
| --- | --- | --- |
| `/api/go/harmony` | Go | Scale intervals, just ratios and frequencies (`?scale=yaman&root=62`) |
| `/api/go/psychoacoustics` | Go | Plomp–Levelt roughness for `?freqs=261.63,329.63,392` |
| `/api/py/ai_producer` | Python | Deterministic mood-to-arrangement composer |
| `/api/produce` | Python | Production alias for the composer |

The frontend falls back to the TypeScript implementation whenever an endpoint is unavailable, so the studio never blocks on the network.

## Deploy

```bash
vercel --prod
```

Vercel auto-detects Vite (`vercel.json` pins the build), deploys `dist/`, and serves the Go/Python functions from `api/`.

## Design system

The UI is a hyper-adaptive editorial system: warm parchment "Archival Studio" light theme and "Velvet Midnight" dark theme, Fraunces/Inter/JetBrains Mono typography, burgundy primary actions, amber telemetry, container-query layouts, and three workspace densities (Sketch, Producer, Mastering) with a `Ctrl/⌘ K` command palette.

## Project layout

```
src/
  components/      studio panels, keyboard, visualizers, palette
  lib/             harmony, psychoacoustics, producer, pitch, LUFS, WAV/MIDI
  lib/audio/       Web Audio engine and offline bounce
  styles/          design tokens + adaptive layout
  test/            Vitest/jsdom suites
api/
  go/              Vercel Go functions
  py/              Vercel Python function
```
