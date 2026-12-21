import { useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Music, Sparkles, Waves } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Slider,
  Tooltip,
  TooltipProvider,
} from './kit';
import {
  analyzeScenario,
  briefToCreatorOptions,
  createHttpScenarioProvider,
  loadScenarioModel,
  saveScenarioModel,
  type ScenarioAiProvider,
  type ScenarioAnalysis,
} from '../lib/scenarioEngine';
import { createSong } from '../lib/songCreator';
import { downloadBlob } from '../lib/download';

function energyPath(curve: number[]): string {
  const width = 320;
  const height = 44;
  return curve
    .map((value, index) => {
      const x = (index / Math.max(1, curve.length - 1)) * width;
      const y = height - value * height;
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/**
 * Scenario studio: type a scene, get the surface/subtext analysis, a vivid
 * imagined scene, a musical brief and a rendered sketch. Feedback trains the
 * on-device model and is persisted; an AI provider can enrich the prose.
 */
export function ScenarioStudioPanel({
  className,
  aiProvider: injectedProvider,
}: {
  className?: string;
  aiProvider?: ScenarioAiProvider;
}) {
  const [prompt, setPrompt] = useState(
    'A family restaurant where the playlist is classy, sunny and secretly about something much darker',
  );
  const [bars, setBars] = useState(4);
  const [seed, setSeed] = useState(7);
  const [analysis, setAnalysis] = useState<ScenarioAnalysis | null>(null);
  const [observations, setObservations] = useState(0);
  const [renderBusy, setRenderBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [aiScene, setAiScene] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const storage = typeof window !== 'undefined' ? window.localStorage : null;
  const [model] = useState(() => loadScenarioModel(storage));

  const aiProvider = useMemo<ScenarioAiProvider | null>(() => {
    if (injectedProvider) return injectedProvider;
    const endpoint = import.meta.env.VITE_AI_ENDPOINT as string | undefined;
    if (!endpoint) return null;
    return createHttpScenarioProvider({
      endpoint,
      model: import.meta.env.VITE_AI_MODEL as string | undefined,
    });
  }, [injectedProvider]);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const imagine = (accepted?: boolean): void => {
    setError(null);
    if (accepted !== undefined) {
      model.observe(prompt, accepted);
      saveScenarioModel(storage, model);
      setObservations(model.observations);
    }
    setAnalysis(analyzeScenario(prompt, { model, bars, seed }));
    setAiScene(null);
    setAiStatus(null);
  };

  const renderSketch = async (): Promise<void> => {
    if (!analysis) return;
    setRenderBusy(true);
    setError(null);
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    try {
      const song = createSong(briefToCreatorOptions(analysis.brief, seed));
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(new Blob([song.wav], { type: 'audio/wav' }));
      urlRef.current = url;
      setAudioUrl(url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not render the sketch');
    } finally {
      setRenderBusy(false);
    }
  };

  const askAi = async (): Promise<void> => {
    if (!analysis || !aiProvider) return;
    setAiBusy(true);
    setAiStatus(null);
    const text = await aiProvider.imagine({ prompt, analysis });
    setAiScene(text);
    setAiStatus(text ? `Scene from ${aiProvider.name}` : 'AI provider unavailable · deterministic scene kept');
    setAiBusy(false);
  };

  return (
    <TooltipProvider>
      <section className={`card ${className ?? ''}`} aria-labelledby="scenario-studio-title">
        <div className="card-head">
          <div>
            <span className="eyebrow">Case-study imagination · on-device model</span>
            <h2 className="card-title" id="scenario-studio-title">
              Scenario Studio
            </h2>
            <p className="card-sub">
              Describe a scene. The engine reads the surface, the subtext and the musical elements, imagines the
              moment, and can render it as a sketch.
            </p>
          </div>
          <Badge variant="accent">
            <Activity size={10} /> {observations} feedback updates
          </Badge>
        </div>

        <form
          className="vibe-form"
          onSubmit={(event) => {
            event.preventDefault();
            imagine();
          }}
        >
          <textarea
            className="text-input"
            rows={2}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            aria-label="Describe a scenario"
            placeholder="e.g. a wedding first dance that is secretly a stalker song"
          />
          <Button type="submit" aria-label="Imagine scenario">
            <Sparkles size={14} /> Imagine
          </Button>
        </form>

        <div className="lab-stem-grid" style={{ marginTop: 10 }}>
          <Slider
            aria-label="Sketch bars"
            min={2}
            max={8}
            step={1}
            value={[bars]}
            onValueChange={([value]) => setBars(value)}
            label="Sketch length"
            valueLabel={`${bars} bars`}
          />
          <Slider
            aria-label="Scenario seed"
            min={1}
            max={64}
            step={1}
            value={[seed]}
            onValueChange={([value]) => setSeed(value)}
            label="Seed"
            valueLabel={`#${seed}`}
          />
        </div>

        {error ? (
          <p className="hint" role="alert">
            {error}
          </p>
        ) : null}

        {analysis ? (
          <div className="song-creator-result">
            <div className="badge-row">
              <Badge variant="accent">
                {analysis.match.study.song} · {analysis.match.study.artist}
              </Badge>
              <Badge variant="ok">{Math.round(analysis.match.confidence * 100)}% match</Badge>
              <Badge variant="cool">surface · {analysis.elements.surfaceMood}</Badge>
              <Badge variant="warm">subtext · {analysis.elements.hiddenTheme}</Badge>
              <Badge variant="outline">{analysis.elements.bpm} BPM</Badge>
              <Badge variant="outline">{analysis.elements.mode}</Badge>
            </div>

            <div className="tag-row">
              <span className="tag tag--accent">{analysis.elements.setting}</span>
              <span className="tag">{Math.round(analysis.elements.energy * 100)}% energy</span>
              <span className="tag">{Math.round(analysis.elements.darkness * 100)}% shadow</span>
              <span className="tag">{analysis.elements.room}</span>
              {analysis.elements.instruments.map((instrument) => (
                <span className="tag" key={instrument}>
                  {instrument}
                </span>
              ))}
            </div>

            <p className="scenario-scene">{aiScene ?? analysis.scene}</p>
            {aiStatus ? <p className="hint">{aiStatus}</p> : null}

            <Card>
              <CardHeader>
                <CardTitle>
                  <Music size={13} /> Musical brief
                </CardTitle>
                <CardDescription>{analysis.brief.rationale}</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="badge-row">
                  <Badge variant="accent">{analysis.brief.scaleId}</Badge>
                  <Badge variant="cool">{analysis.brief.bpm} BPM</Badge>
                  <Badge variant="outline">{analysis.brief.mood}</Badge>
                  <Badge variant="outline">density {Math.round(analysis.brief.density * 100)}%</Badge>
                  <Badge variant="outline">{analysis.brief.room}</Badge>
                </div>
                <div className="badge-row" aria-label="Tonnetz harmonic plan">
                  {analysis.brief.harmonicPlan.map((step, index) => (
                    <Badge
                      key={`${step.name}-${index}`}
                      variant={index === 0 ? 'accent' : index === analysis.brief.harmonicPlan.length - 1 ? 'warm' : 'outline'}
                    >
                      {index > 0 ? `${step.operation} → ` : ''}
                      {step.name}
                      {index > 0 ? ` · VL ${step.voiceLeading}` : ''}
                    </Badge>
                  ))}
                </div>
                <svg className="lab-spark" viewBox="0 0 320 44" preserveAspectRatio="none" role="img" aria-label="Section energy curve">
                  <path d={energyPath(analysis.brief.energyCurve)} />
                </svg>
              </CardContent>
            </Card>

            <div className="song-creator-transport">
              <Button size="sm" variant="soft" disabled={renderBusy} onClick={() => void renderSketch()}>
                <Waves size={12} /> {renderBusy ? 'Rendering…' : 'Render sketch'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => imagine(true)}>
                Fits the vibe
              </Button>
              <Button size="sm" variant="ghost" onClick={() => imagine(false)}>
                Not quite
              </Button>
              <Tooltip label={aiProvider ? `Ask ${aiProvider.name} for a richer scene` : 'Set VITE_AI_ENDPOINT to enable AI scenes'}>
                <Button size="sm" variant="outline" disabled={!aiProvider || aiBusy} onClick={() => void askAi()}>
                  <Sparkles size={12} /> {aiBusy ? 'Imagining…' : 'AI scene'}
                </Button>
              </Tooltip>
              {audioUrl ? (
                <audio className="song-audio" controls src={audioUrl} aria-label="Scenario sketch preview" />
              ) : null}
            </div>

            {audioUrl ? (
              <div className="badge-row">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    downloadBlob(
                      new Blob(
                        [
                          JSON.stringify(
                            {
                              prompt,
                              match: analysis.match.study.id,
                              confidence: analysis.match.confidence,
                              elements: analysis.elements,
                              brief: analysis.brief,
                              scene: aiScene ?? analysis.scene,
                            },
                            null,
                            2,
                          ),
                        ],
                        { type: 'application/json' },
                      ),
                      `scenario-${seed}.json`,
                    )
                  }
                >
                  Export brief
                </Button>
                <Badge variant="ok">sketch ready</Badge>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="hint">
            Try “a graduation slideshow where the song is a breakup”, “a wedding first dance that is secretly
            possessive”, or the restaurant classic. Every verdict updates the local model.
          </p>
        )}
      </section>
    </TooltipProvider>
  );
}
