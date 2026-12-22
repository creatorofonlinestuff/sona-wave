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
| **Harmony & raga** | Western modes (Major, Dorian, Mixolydian, Harmonic Minor, Natural Minor, Melodic Minor, Lydian) and Indian ragas (Yaman, Bhairav, Kafi, Bhairavi, Charukeshi, Kirwani), 12-TET and 22-Shruti just-intonation telemetry, Z12 pitch-class algebra, Thaat / Melakarta identification, interval-class vectors, voice-led progressions, Swara labels and a harmonic tension arc. The Raga × Roman workbench adds all 72 Melakarta janaka graphs, janya derivatives, Tonnetz geodesics and a weighted-Jaccard raga-chord score. |
| **Synth** | Polyphonic dual-oscillator voice tuned from the 22-Shruti ratio table in JI mode, 16 Fourier harmonic drawbars, ADSR, resonant low/high-pass filter, chorus and algorithmic reverb, plus a two-octave playable keyboard with note, Swara, scale-degree and QWERTY labels. |
| **Sequencer** | 16-step drum, bass, chord and melody lanes that are all click-editable with pitch nudge, velocity and gate controls, procedural kick/snare/hat/tabla, swing, tempo and six genre presets. Sample-accurate lookahead scheduling keeps every track locked to the Web Audio clock. |
| **Instruments** | Two-octave piano with sustain and record-to-sequencer, a 24-fret Karplus-Strong guitar with alternate tunings, chord voicing search and 18 ms strum rake, and a 12-pad drum/tabla surface with Teental, Jhaptal, Rupak and Keherwa cycles. Piano keys and frets overlay swaras, degrees and chord tones; the guitar supports fret-bend *meend*. |
| **Theory workbench** | Animated SVG Lissajous identity, 72 Melakarta + janya + Western raga selector, arohana/avarohana/vadi/samvadi/pakad graph, 22-Shruti readout, Bjorklund tala sequencer with sam/tali/khali, and live vivadi / parallel-perfect / leap diagnostics with one-click fixes. |
| **Palette Studio** | Five curated musician palettes plus an OKLCH AI palette synthesizer, an audio-feature driver (centroid → hue, RMS → chroma, consonance → lightness spread), a saved-palette library and "Sync to music"; every colour is WCAG AA verified and applied through semantic CSS variables. |
| **Music Check & IT** | Harmonic/voice-leading audit, singability, LUFS/true peak/phase/crest/spectral-balance advice, live vivadi/parallel/leap/tuning-drift/timing-jitter checks, plus Web Audio/MIDI/storage/API diagnostics with a one-click repair. |
| **Discovery** | A typed MusicBrainz / TheAudioDB / Freesound adapter with deterministic local artists, synthesized sample buffers and zero broken requests when offline or CORS-blocked, Web MIDI hardware input and a Z12 chord/scale encyclopedia. |
| **Identity** | A phase-modulated harmonic logo, an animated SVG Lissajous mark that tracks tempo and interval ratio, an opt-in ambient tanpura bed (-36 to -18 dB with automatic ducking) and toggleable UI chimes. |
| **Provenance & vault** | Keyed spread-spectrum audio watermarking (ChaCha20 + HMAC-SHA3-256 pseudo-noise), C2PA-style manifests dual-signed with Ed25519 and ML-DSA-65, and passphrase-sealed project vaults (Argon2id → AES-256-GCM + ChaCha20-Poly1305). Details in [CRYPTO_SPEC.md](docs/CRYPTO_SPEC.md). |
| **Math Music Maker** | Procedural motifs from a Markov transition matrix, Euclidean rhythms, the logistic map, an L-system grammar and golden-ratio / Fibonacci spacing - each with a "How this is calculated" breakdown. |
| **AI co-producer** | A deterministic music-theory engine turns a mood prompt into a four-part arrangement with humanised timing and velocity. The critic suggests secondary dominants, tritone substitutions and modal interchange with A/B auditioning. |
| **AI music co-pilot** | Structured, playable suggestions for graha bhedam, reharmonisation, tala variation, rasa synth patches and tanpura drones - each with Tenney distance, Plomp-Levelt roughness delta, shared pivots and raga-chord fit. A provider adapter validates remote JSON strictly and falls back to the deterministic engine. |
| **Score export** | Multi-track SMF Type-1 MIDI with per-note pitch bends, plus standards-compliant MusicXML 4.0 with fractional `<alter>` microtones, chord symbols and per-section tempo. |
| **Voice safety** | Anti-click edge ramps, DC blockers, static peak limiting and a 16-voice allocator with oldest-note stealing across the live engine. |
| **Psychoacoustics** | Plomp-Levelt critical-band roughness, stereo goniometer, FFT waterfall spectrogram and harmonic tension readings. |
| **Mastering** | Three-band EQ, glue compressor with gain-reduction meter, Haas widener, tape saturation, brickwall limiter, integrated LUFS / true peak / range readouts and A/B bypass. |
| **Live input** | Microphone tuner with hybrid YIN + harmonic-product-spectrum pitch tracking, 22-Shruti / Swara degree with cent deviation, and one-click capture into the sequencer melody - or drop an MP3/WAV to inspect its key with cent offset, estimated BPM, LUFS, true peak and spectrum. |
| **Arpeggiator** | Poly arpeggiator with Up, Down, Converge, Euclidean-gated and raga Aroha/Avaroha contour modes, octave/gate controls, and a deterministic Pakad phrase generator. |
| **Song timeline** | Chain captured patterns into repeating sections, bounce the full song to WAV/MP3/microtonal MIDI with a tempo map, and share a compact URL snapshot of the progression, tuning and palette. |
| **Exports** | 16-bit WAV master or isolated stems, 192 kbps MP3, and a standard multi-track MIDI file for FL Studio, Ableton or Logic. In 22-Shruti mode the MIDI export emits per-note pitch-bend events from each interval's exact cent deviation. |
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
npm run lint        # tsc --noEmit
npm run typecheck   # alias of lint
npm test            # Vitest + jsdom
npm run build       # typecheck + production bundle
npm run preview     # serve the production build
npm run verify:ui   # Playwright (system Edge) at 1440x900 and 390x844
npm run visual      # responsive screenshot audit into docs/visual-audit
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
| **Z12 pitch-class algebra** bitmask scales, interval vectors, inversion and transposition | Theory engine, Thaat / Melakarta matching |
| **22-Shruti just intonation** `f = f_Sa · r_k · 2^octave`, `r_k ∈ {1/1, 256/243, 16/15, … 243/128}` | Microtonal synth, Swara telemetry, MIDI bends |
| **Neo-Riemannian P/L/R** plus `argmin` L1/L2 voice movement | Upgrade My Chords |
| **Markov walk** `P(dₙ₊₁ = j | dₙ = i) ∝ e^(-0.85|i-j|)` | Math Music Maker |
| **Euclidean rhythm** `E(k, n)` | Maximal-even drum and melody gates |
| **Logistic map** `xₙ₊₁ = r xₙ(1 - xₙ)` | Chaotic pitch, dynamics and drum gates |
| **Golden ratio** `φ = (1+√5)/2`, `onsetᵢ = ⌊16·{iφ}⌋` | Golden canon |
| **Lookahead scheduling** `tₙ₊₁ = tₙ + Δt(swing)` against `AudioContext.currentTime` | Drift-free multi-track playback |
| **LUFS gating** K-weighting, 400 ms blocks, absolute/relative gates | Mastering loudness |
| **YIN pitch** cumulative mean normalized difference | Tuner and note detection |
| **Harmonic product spectrum** `HPS(k) = Πₕ |X(hk)|` | Octave-robust pitch refinement |
| **Euclidean arp gates** `E(k, n)` | Polyrhythmic arpeggiator |
| **Base64URL session snapshots** | Shareable progression / tuning / palette links |
| **Chroma + Krumhansl profiles** | Key detection for dropped audio |
| **Onset autocorrelation + tempo prior** | Tempo estimation for dropped audio |
| **Tenney harmonic distance** `HD(p/q) = log2(pq)` | Just-intonation complexity in the theory bench |
| **5-limit monzos** `r = 2^a 3^b 5^c` | JI lattice coordinates, exact cent conversion |
| **Melakarta combinatorics** `scale = [0, RG, M, 7, DN]` | All 72 janaka ragas from one generator |
| **Tonnetz geodesics** BFS over `{+7, +4}` | Shortest harmonic path between pitch classes |
| **Weighted Jaccard + interval cosine** | Raga-chord compatibility score |
| **STFT + Parseval** `Σ|x[n]|² = (1/N)Σ|X[k]|²` | Spectral centroid, flux, HNR, chromagrams |
| **Inharmonic piano** `f_n = n f0 √(1 + B n²)` | Additive piano partials |
| **All-pass fractional delay** `H(z) = (η + z⁻¹)/(1 + η z⁻¹)` | Waveguide tuning for Karplus-Strong |
| **Bjorklund grouping** | Maximally even Euclidean rhythms and tala gates |
| **OKLCH feature mapping** `θ(centroid), C(RMS), L(consonance)` | Audio-adaptive palettes, WCAG AA clamped |
| **Structured co-pilot** deterministic suggestion graph + strict remote schema validation | AI music co-pilot |
| **MusicXML microtones** `alter = diatonic alter + cents/100` | 22-Shruti score export |
| **Voice safety** cosine edge ramps · one-pole DC blocker · static peak limiter · oldest-note stealing | Click-free dense polyphony |
| **Loop station** 4 tracks locked to BPM/tala · wrapped overdub · mute/solo/gain | 16/24-bit WAV master + aligned stems |
| **Spectral worklet** 4096 FFT · 22-Shruti chroma · hysteresis + median/EMA pitch lock | Live swara / raga tracking |
| **Bansuri** variable bore delay · nonlinear jet · meend/gamak in cents | Expressive microtonal flute |
| **Sitar** jivari bridge · 13-string tarab bank tuned to the raga | Sympathetic resonance |
| **Loop-aware session links** 32-step groove envelopes · mixer · voice patch · 12 KB cap | 1-click collaboration |
| **BYOK** sessionStorage-only provider key · server keys take precedence | Live co-pilot without server keys |

Every insight is written in plain language first; the equations live in an optional disclosure. The full derivations and invariants for the newer music-math layer are in [docs/MUSIC_MATH.md](docs/MUSIC_MATH.md).

## Architecture

```
src/
  components/          studio panels, keyboard, visualizers, palette, MathLab
    studio/            Raga x Roman workbench, harmonic Lissajous identity, live spectral lens, loop station
  lib/
    harmony.ts         scales, ragas, chords, Neo-Riemannian, voice leading, roughness
    tuning.ts          Z12 algebra, 22-Shruti table, Swara/Thaat/Melakarta mapping
    musicMath/         pitch algebra, raga graph, STFT, procedural synth, tala, live check
    theme/             adaptive OKLCH palettes, vibe bundles and persistence
    musicApi.ts        typed MusicBrainz / TheAudioDB / Freesound adapter with offline fallback
    aiCoPilot.ts       structured suggestion engine + strict provider adapter
    musicxml.ts        MusicXML 4.0 export with microtonal alters
    dsp/voiceSafety.ts click-free ramps, DC blocker, limiter and voice allocator
    palette.ts         OKLCH synthesis, curated palettes, WCAG contrast clamping
    guitar.ts          tunings, fretboard model and chord-voicing search
    producer.ts        mood-to-arrangement composer, helpers and MIDI track builder
    mathMusic.ts       Markov, Euclidean, logistic, L-system, golden models
    arpeggiator.ts     poly arp modes, raga contours and Pakad phrases
    song.ts            song sections, duration and MIDI tempo-map assembly
    share.ts           compact URL session snapshots incl. loop grooves and voice patch
    byok.ts            sessionStorage-only provider key validation and masking
    analysis.ts        FFT, chroma key detection, BPM, HPS pitch, cents offset, spectrum
    musicCheck.ts      harmony, melody, mix and spectral audit rules
    itCheck.ts         Web Audio, MIDI, storage, API and transport diagnostics
    lufs.ts            gated K-weighted loudness
    wav.ts / midi.ts   pure 16/24-bit WAV and MIDI encoders with pitch-bend support
    loopStation.ts     4-track loop timing, wrapped overdub, mix and WAV stem pack
    persistence.ts     versioned self-healing storage with migration chains
    dsp/fft.ts         shared forward/inverse radix-2 FFT
    crypto/
      watermark.ts     masked spread-spectrum audio watermark
      provenance.ts    C2PA-style dual-signed manifests
      vault.ts         Argon2id + cascaded AEAD project vault
      bytes.ts         hex / base64 / byte helpers
    audio/
      engine.ts        microtonal Web Audio graph, drones, guitar and percussion
      karplus.ts       Karplus-Strong waveguide string model
      scheduler.ts     sample-accurate lookahead transport
      offline.ts       OfflineAudioContext bounce and stem rendering
      mp3.ts           lazy-loaded lamejs MP3 encoding
      spectralWorklet.ts  frame codec, swara/raga readings, worklet lifecycle
      worklets/spectral-processor.js  audio-thread ring buffer, FFT and chroma
  styles/              design tokens + adaptive layout
  test/                Vitest suites (jsdom)
api/
  copilot.ts           Edge AI co-pilot gateway with provider failover
  go/                  Vercel Go harmony and psychoacoustics functions
  py/                  Vercel Python AI producer
e2e/                   Playwright studio checks at 1440x900 and 390x844
```

The TypeScript engine is the source of truth. The Go and Python functions are optional accelerators, and every endpoint has a local fallback so the studio never blocks on the network.

## API routes

| Route | Runtime | Purpose |
| --- | --- | --- |
| `/api/go/harmony` | Go | Scale intervals, just ratios and frequencies (`?scale=yaman&root=62`) |
| `/api/go/psychoacoustics` | Go | Plomp-Levelt roughness for `?freqs=261.63,329.63,392` |
| `/api/py/ai_producer` | Python | Deterministic mood-to-arrangement composer |
| `/api/produce` | Python | Production alias of the composer |
| `/api/copilot` | Edge (TS) | Multi-provider AI co-pilot: OpenRouter → Gemini → OpenAI → Mistral → local engine, with `sonawave.copilot.v1` validation |

## Environment variables

Copy `.env.example` to `.env`. Everything is optional.

| Name | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Primary `/api/copilot` provider (model flexibility) |
| `GEMINI_API_KEY` | Gemini provider; also optional LLM enrichment for the Python producer |
| `OPENAI_API_KEY` | OpenAI provider in the co-pilot cascade |
| `MISTRAL_API_KEY` | Mistral provider in the co-pilot cascade |
| `OPENROUTER_MODEL`, `GEMINI_MODEL`, `OPENAI_MODEL`, `MISTRAL_MODEL` | Optional model overrides per provider |
| `VITE_HARMONY_ENDPOINT` | Override the harmony endpoint URL |
| `VITE_AI_ENDPOINT` | Optional client override for the co-pilot endpoint (defaults to `/api/copilot`; provider keys stay server-side) |
| `VITE_AI_MODEL` | Optional model hint forwarded to that endpoint |
| BYOK drawer | Optional per-tab provider key in `sessionStorage` (`sonawave.byok.v1`); a configured server key always takes precedence |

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
- Karplus-Strong plucked-string pitch and decay
- OKLCH palette conversion and WCAG contrast clamping
- Music Check harmonic, melodic and mix rules
- Studio IT diagnostics and storage health
- Hybrid YIN/HPS pitch tracking, Shruti/Swara mapping, arpeggiator modes and Pakad determinism
- Song timeline duration/MIDI offsets, tempo maps and share-link round-trips
- Spread-spectrum watermark detection, Ed25519/ML-DSA-65 manifests and vault round-trips
- Safe-store corruption recovery, schema migration and multi-version migration chains
- 72 Melakarta graph validity, Roman numeral / secondary-dominant invariants and the Tonnetz metric
- STFT Parseval conservation, sub-bin pitch tracking, HNR separation and 12/22-bin chromagrams
- Karplus-Strong waveguide tuning/decay, all-pass energy preservation, inharmonic piano and tanpura spectra
- Bjorklund maximal-evenness across every `E(k, n)` up to 24 steps, tala accent vectors and polyrhythm grids
- WCAG AA contrast across prompt- and audio-generated OKLCH palettes, plus saved-palette persistence
- Live Check vivadi, parallel-perfect, leap, tuning-drift and timing-jitter diagnostics
- MusicXML measure completeness, escaping, chord members, tempo maps and fractional microtonal alters
- Co-pilot determinism, playable-note bounds, prompt ordering and hostile remote payload clamping
- Vibe-bundle palette AA plus patch/drone/tala coherence
- Voice-safety edge ramps, DC removal, peak limiting, allocator stealing, 16-voice stress and the STFT 60 FPS per-frame budget
- Adaptive UI: theme switching, mode morphing, palette shortcuts, sequencer editing

```bash
npm test
```

## Cryptographic provenance

The Mastering workspace can watermark a bounce and emit a signed provenance manifest, or seal the whole session into a passphrase vault. Everything runs locally with `@noble` primitives. Read the threat model, envelope formats and the explicit AEGIS/Serpent substitution note in [docs/CRYPTO_SPEC.md](docs/CRYPTO_SPEC.md).

## Visual audit & design system

Responsive screenshots at 1440×900 and 390×844 for Sketch, Instruments, Music Check and Palette Studio live in [`docs/visual-audit/`](docs/visual-audit/) and are regenerated with `npm run visual` against a running preview. `npm run verify:ui` runs the Playwright gate at both sizes (no horizontal overflow, no console errors, note playback, diagnostics and palette persistence).

The UI system is mirrored in Figma as [SonaWave · Harmonic & Acoustic Studio UI System](https://www.figma.com/design/jkwHXzg3lK8NhYC36vCGug). Saved version `2435829851918952362` (v1.0) documents the adaptive light/dark OKLCH tokens, the HarmonicLissajous identity, the TheoryWorkbench (72 Melakarta graph, 22-Shruti table, tala grid) and the desktop/mobile studio shells. The editable source board is [`docs/figma/sonawave-ui-system.html`](docs/figma/sonawave-ui-system.html).

## Design language

SonaWave follows the editorial studio language shared with Papertrail · TEA: `#FAF8F5` parchment, `#12100E` warm midnight, `#6B1D2F` burgundy actions and amber telemetry. Only the primary action is filled; everything else is a quiet tinted pill. Canvas visualisers read the CSS custom properties at runtime, so switching themes re-inks the oscilloscope, spectrum and goniometer without a reload.

---

Built for late-night sessions, long progressions and the joy of hearing why a chord works.
