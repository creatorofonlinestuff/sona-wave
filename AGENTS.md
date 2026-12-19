# SonaWave - Project Instructions

A zero-cost, browser-native music studio: React + Vite + TypeScript + Web Audio + Canvas, with polyglot Vercel functions in `api/go` and `api/py`.

## Commands

```bash
npm install
npm run dev
npm run typecheck        # tsc --noEmit
npm test                 # vitest run (jsdom)
npm run build            # typecheck + vite build
go test ./...            # only where Go is installed (api/go)
vercel --prod            # production deploy
```

## Routes

- `/` - single-page studio (Sketch / Producer / Mastering modes)
- `/api/go/harmony` - scale intervals, just ratios, frequencies
- `/api/go/psychoacoustics` - Plomp-Levelt chord roughness
- `/api/py/ai_producer` - deterministic mood-to-arrangement composer
- `/api/produce` - production alias of the composer

## Environment variable names

`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `VITE_HARMONY_ENDPOINT` (all optional). Real values belong in `.env` only; `.env.example` lists names.

## Conventions

- TypeScript strict mode; no `any` unless unavoidable.
- All DSP must degrade gracefully: guard `AudioContext`, `OfflineAudioContext`, `getUserMedia` and canvas contexts (jsdom has none of them).
- The TS music-theory engine is the source of truth; Go/Python endpoints are optional accelerators with fallbacks.
- Pure binary encoders (WAV/MIDI), LUFS math, harmony and producer logic must keep unit tests in `src/test`.
- Design tokens live in `src/styles/tokens.css`; layout in `src/styles/app.css`. Never hardcode theme colors in components - use CSS custom properties (canvas reads them via `getComputedStyle`).
- No secrets in code, markdown or commits.
