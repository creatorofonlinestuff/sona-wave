# Scenario Studio: Case-Study Imagination Model

`src/lib/scenarioEngine.ts` turns the "pleasant on the surface, dark underneath"
phenomenon into a small, trainable on-device model. A musician describes a
scene; the engine finds the nearest case study, infers the musical elements,
writes a vivid scene, and produces a brief that the Song Creator can render.

This is **online learning over a feature table**, not foundation-model
training. No weights leave the browser, and the deterministic path needs no
network at all.

## 1. Case-study corpus

Each entry annotates a song with what it *sounds* like and what it is *about*:

```ts
export interface CaseStudy {
  id: string;
  song: string;
  artist: string;
  year: number;
  surfaceMood: SurfaceMood;      // warm | sunny | romantic | playful | anthemic | gentle | groovy
  hiddenTheme: HiddenTheme;      // addiction | loss | violence | surveillance | grief | abuse | irony | social-commentary
  scene: string;                // where the irony usually lands
  instruments: string[];
  rhythmFeel: RhythmFeel;       // waltz | motown | music-hall | acoustic | synth-pop | arena | lullaby | pop-rock | folk | funk
  register: 'low' | 'mid' | 'high';
  energy: number;               // 0..1
  darkness: number;             // 0..1
  keywords: string[];
  summary: string;
}
```

The corpus is artistic annotation (mood, theme, feel, instrumentation), not
discographic measurement. Tempo and key are inferred by the engine rather than
asserted in the data.

| Song | Surface | Subtext | Where it lands |
| --- | --- | --- | --- |
| Golden Brown | warm waltz | addiction | restaurant dinner |
| Semi-Charmed Life | sunny pop | addiction | school-run carpool |
| Maxwell's Silver Hammer | music-hall | violence | campfire singalong |
| Pumped Up Kicks | breezy synth | violence | family barbecue |
| Every Breath You Take | romantic | surveillance | wedding first dance |
| Born in the U.S.A. | anthemic | social commentary | July 4th barbecue |
| Help! | upbeat | irony | kitchen radio |
| 99 Luftballons | playful | social commentary | family road trip |
| Hey Ya! | party funk | loss | wedding reception |
| MMMBop | sugar pop | loss | family karaoke |
| Good Riddance | gentle acoustic | loss | graduation slideshow |
| You Are My Sunshine | warm lullaby | loss | bedtime |
| Tears of a Clown | Motown bounce | grief | kitchen radio |
| Luka | gentle folk | abuse | quiet dinner party |

## 2. Feature extraction

`tokenize(text)` lowercases, strips punctuation, drops tokens shorter than
three characters and a stopword list, and keeps `#` so chord names survive.

A case-study document is the token set of its song, artist, moods, theme,
scene, instruments, rhythm, keywords and summary. Prompt tokens are scored
against each document:

```
cosine(study, prompt) = |tokens(prompt) ∩ doc(study)| / sqrt(|tokens| · |doc|)
score(study) = 2·cosine + 0.3·Σ_{t ∈ prompt} W[theme][t] + 0.5·bias[theme]
confidence = clamp(0.5 + margin / (|score_best| + 1), 0.5, 0.99)
```

`W` and `bias` are the learned parameters. The corpus seeds `W` with

```
W[theme][token] = log(1 + count of token across studies with that theme)
```

## 3. Learning rule

`ScenarioModel.observe(prompt, accepted)` performs one margin update:

```
accepted:  W[theme*][t] += 0.12     bias[theme*] += 0.10
rejected:  W[theme*][t] -= 0.12     bias[theme*] -= 0.10
           W[theme₂][t] += 0.06     bias[theme₂] += 0.05
element bias: bpm += ±1.5, energy += ±0.04, density += ±0.03
```

All weights are clamped (`W ∈ [-2, 2]`, `bias ∈ [-1.5, 1.5]`,
`bpm ∈ [-12, 12]`, `energy ∈ [-0.3, 0.3]`, `density ∈ [-0.2, 0.2]`) so a
misclick cannot destabilise the model. The state is persisted under
`sonawave.scenario-model.v1`:

```ts
export interface ScenarioModelState {
  version: 1;
  themeTokenWeights: Record<string, Record<string, number>>;
  themeBias: Record<string, number>;
  elementBias: { bpm: number; energy: number; density: number };
  observations: number;
}
```

Corrupt or version-mismatched JSON is ignored and a pretrained model is
returned instead.

## 4. Element inference and the musical brief

The nearest study supplies the base feel; the prompt and learned biases adjust
it:

```
energy   = clamp(study.energy + prompt dance bonus + elementBias.energy, 0.1, 1)
darkness = clamp(study.darkness + hidden-word bonus, 0.1, 1)
bpm      = clamp(RHYTHM_BPM[feel] + (energy - 0.5)·24 + elementBias.bpm, 52, 176)
density  = clamp(0.35 + 0.4·energy + 0.12·darkness + elementBias.density, 0.2, 0.95)
mode     = MODE_BY_THEME[hiddenTheme]
room     = restaurant/kitchen → intimate studio; wedding/film → concert hall;
           party/reception → club; otherwise dry headphones
```

The brief maps one-to-one onto `SongCreatorOptions` through
`briefToCreatorOptions(brief, seed)`, so the Scenario Studio can render a WAV
sketch with the same engine as the Song Creator.

## 4.1 Harmonic plan: Tonnetz, voice leading and variable-order Markov

Every brief carries a `harmonicPlan`: a short chord path that leaves the
surface-mood triad and resolves onto the subtext triad. The surface mood picks
a major triad (warm F, sunny D, romantic Bb, playful G, anthemic C, gentle Eb,
groovy A) and the hidden theme picks the shadow (addiction Am, loss Abm,
violence Dm, surveillance Bm, grief Fm, abuse C#m, irony Bb, social commentary
C).

The path is a walk on the Neo-Riemannian Tonnetz. Each step applies one of

```
P: parallel       C  → Cm
L: leading-tone   C  → Em
R: relative       C  → Am
```

and the harmonic cost of a step is the exact minimum voice-leading distance

```
d_VL(p, q) = min_pi sum_k min(|p_k - q_pi(k)|, 12 - |p_k - q_pi(k)|)
```

solved as an assignment (bitmask DP) rather than a sorted pairing. The planner
enumerates bounded P/L/R walks of the requested length, prunes with the
remaining Tonnetz distance, and scores each complete walk:

```
score = sum_k d_VL(c_{k-1}, c_k) - 1.4 * sum_k log P(c_k | c_<k)
```

`P` is a variable-order Markov model interpolating orders 1 and 2 with
Jelinek-Mercer weights. Its corpus is the case-study table itself: each study
contributes surface triad → subtext triad → the next study's surface triad.
The Tonnetz is bipartite by triad quality, so a requested length with the wrong
parity has no walk; the planner then returns the shortest real path to the
target instead of padding with a cadence that misses it. Ties are broken by a
`mulberry32` stream seeded from the two triads, the length and the user seed,
so the plan is deterministic.

The Scenario Studio prints the path as badges (`P → Cm · VL 1`), which makes
the surface-to-subtext move visible and directly playable.

## 5. Optional AI integration

The deterministic scene is always available. An AI provider can enrich it:

```ts
export interface ScenarioAiProvider {
  name: string;
  imagine(request: { prompt: string; analysis: ScenarioAnalysis }): Promise<string | null>;
}
```

`createHttpScenarioProvider` POSTs JSON to a caller-supplied endpoint:

```json
{
  "model": "…",
  "prompt": "…the cinematic-scene instruction…",
  "system": "You write vivid, concise scene descriptions for musicians.",
  "user": "…the musician's prompt…"
}
```

It accepts any of `{ "text": "…" }`, `{ "scene": "…" }` or the OpenAI-style
`{ "choices": [{ "message": { "content": "…" } }] }`. Network errors, non-2xx
responses and empty text all resolve to `null`, and the panel keeps the
deterministic scene.

Configuration lives in `.env.example` (names only):

```
VITE_AI_ENDPOINT=
VITE_AI_MODEL=
```

No API key is embedded in the bundle. Point `VITE_AI_ENDPOINT` at a proxy that
holds the secret server-side. The panel also accepts an injected
`aiProvider` prop for hosts that manage their own client.

## 6. Failure modes and guards

| Failure | Guard |
| --- | --- |
| Empty prompt | stopword-only tokens produce a neutral match; brief stays in range |
| Unknown setting | falls back to the nearest study's scene |
| Corrupt persisted state | `fromJSON` returns a fresh pretrained model |
| Storage unavailable | `loadScenarioModel(null)` and `saveScenarioModel(null, …)` are no-ops |
| AI endpoint missing | the AI button is disabled with a tooltip; deterministic scene is shown |
| AI request hangs | optional `AbortController` timeout in the HTTP provider |
| AI returns garbage/empty | resolves `null` and keeps the local scene |
| Feedback spam | all weights are clamped; each update is idempotent in direction |
| Non-determinism | the scene RNG is `mulberry32(hash(prompt|study|seed))` |

## 7. Vitest invariants

`src/test/scenarioEngine.test.ts` checks:

- unique case ids and bounded annotations;
- the restaurant/harpsichord prompt selects Golden Brown and an intimate room;
- the harmonic plan starts on the surface triad, ends on the subtext triad,
  uses only P/L/R steps with `d_VL <= 2`, and is deterministic for a prompt;
- wedding and graduation prompts select the expected references;
- analysis is deterministic for a prompt + seed and always yields a valid
  brief and creator options;
- scenes contain a surface and a subtext;
- accepted feedback raises the predicted theme bias and rejected feedback
  lowers it while crediting the runner-up;
- model JSON round-trips and corrupt state is rejected;
- persistence works through a storage shim and degrades to no-op;
- the HTTP provider parses OpenAI-style and flat payloads, and returns `null`
  on network or HTTP failure.
