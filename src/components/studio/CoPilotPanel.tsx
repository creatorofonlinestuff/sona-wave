import { useCallback, useMemo, useState } from 'react';
import { AudioLines, Music, Play, RefreshCw, Sparkles, Wand2 } from 'lucide-react';
import {
  COPILOT_PROVIDER_LABELS,
  CoPilotContext,
  CoPilotNote,
  CoPilotPatch,
  CoPilotProvider,
  CoPilotSuggestion,
  generateCoPilotSuggestions,
  requestCoPilotSuggestions,
} from '../../lib/aiCoPilot';
import { vibeBundleFromPrompt } from '../../lib/theme/vibeBundle';
import type { StudioPalette } from '../../lib/palette';
import type { TrackNote } from '../../lib/producer';
import { swaraForPc } from '../../lib/tuning';
import { Badge } from '../kit';

const PROMPT_CHIPS = ['Graha bhedam', 'Reharmonize', 'Bhairav dawn', 'Veera rasa', 'Jhaptal'];

const KIND_LABEL: Record<CoPilotSuggestion['kind'], string> = {
  'graha-bhedam': 'Graha bhedam',
  reharmonize: 'Reharmony',
  'tala-variation': 'Tala',
  patch: 'Patch',
  drone: 'Drone',
};

function toTrackNotes(notes: CoPilotNote[]): TrackNote[] {
  return notes.map((note) => ({
    step: note.step,
    midi: note.midi,
    length: note.length,
    velocity: note.velocity,
    offset: 0,
  }));
}

export function CoPilotPanel({
  className,
  scaleId,
  rootMidi,
  chordPcs,
  bpm,
  seed,
  onAuditionNotes,
  onApplyNotes,
  onApplyChord,
  onApplyTala,
  onApplyPatch,
  onApplyDrone,
  onApplyPalette,
}: {
  className?: string;
  scaleId: string;
  rootMidi: number;
  chordPcs: number[];
  bpm: number;
  seed: number;
  onAuditionNotes: (notes: CoPilotNote[]) => void;
  onApplyNotes: (notes: TrackNote[]) => void;
  onApplyChord: (pcs: number[]) => void;
  onApplyTala: (pattern: number[]) => void;
  onApplyPatch: (patch: CoPilotPatch) => void;
  onApplyDrone: (drone: { mode: 'sa-pa' | 'sa-ma'; levelDb: number }) => void;
  onApplyPalette: (palette: StudioPalette) => void;
}) {
  const context: CoPilotContext = useMemo(
    () => ({ scaleId, rootMidi, chordPcs, bpm, seed }),
    [scaleId, rootMidi, chordPcs, bpm, seed],
  );
  const [prompt, setPrompt] = useState('Evening raga with a bright tala');
  const [suggestions, setSuggestions] = useState<CoPilotSuggestion[]>(() =>
    generateCoPilotSuggestions({ prompt: 'Evening raga with a bright tala', context }),
  );
  const [source, setSource] = useState<'remote' | 'fallback'>('fallback');
  const [provider, setProvider] = useState<CoPilotProvider | undefined>(undefined);
  const [model, setModel] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const generate = useCallback(async () => {
    setLoading(true);
    setError(null);
    const response = await requestCoPilotSuggestions({ prompt, context });
    setSuggestions(response.suggestions);
    setSource(response.source);
    setProvider(response.provider);
    setModel(response.model ?? null);
    setLatencyMs(response.latencyMs);
    setError(response.error ?? null);
    setLoading(false);
  }, [prompt, context]);

  const providerLabel = provider ? COPILOT_PROVIDER_LABELS[provider] : 'Provider';
  const badgeLabel =
    source === 'remote'
      ? `${providerLabel} · live`
      : provider === 'local'
        ? 'Local math fallback'
        : 'Offline engine';

  const applyVibe = useCallback(() => {
    const bundle = vibeBundleFromPrompt(prompt, context);
    onApplyPalette(bundle.palette);
    onApplyPatch(bundle.patch);
    onApplyDrone(bundle.drone);
    if (bundle.tala) onApplyTala(bundle.tala.pattern);
    onApplyNotes(toTrackNotes(bundle.notes));
  }, [prompt, context, onApplyPalette, onApplyPatch, onApplyDrone, onApplyTala, onApplyNotes]);

  return (
    <section className={`card copilot-card ${className ?? ''}`} aria-labelledby="copilot-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">AI co-pilot · structured music intelligence</span>
          <h2 className="card-title" id="copilot-title">
            Raga Modulation &amp; Sound Co-Pilot
          </h2>
          <p className="card-sub">
            Every suggestion is playable notes, chords or tala - never text-only filler - with a
            Tenney / roughness / pivot rationale.
          </p>
        </div>
        <div className="head-actions" aria-live="polite">
          <Badge variant={source === 'remote' ? 'ok' : 'cool'}>{badgeLabel}</Badge>
          {model ? (
            <span className="hint mono copilot-provenance">
              {model}
              {latencyMs !== undefined ? ` · ${Math.round(latencyMs)} ms` : ''}
            </span>
          ) : null}
        </div>
      </div>

      <div className="copilot-prompt">
        <input
          className="text-input"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void generate();
            }
          }}
          placeholder="Graha bhedam in Yaman, Veera rasa, Jhaptal variation…"
          aria-label="Co-pilot prompt"
        />
        <button type="button" className="btn btn-soft" onClick={() => void generate()} disabled={loading}>
          {loading ? <RefreshCw size={13} className="spin" /> : <Wand2 size={13} />}
          {loading ? 'Thinking…' : 'Generate'}
        </button>
        <button type="button" className="btn btn-primary" onClick={applyVibe}>
          <Sparkles size={13} /> Apply full vibe
        </button>
      </div>

      <div className="copilot-chips">
        {PROMPT_CHIPS.map((chip) => (
          <button key={chip} type="button" className="tag" onClick={() => setPrompt(chip)}>
            {chip}
          </button>
        ))}
        {error ? <span className="hint">Provider unavailable · {error}</span> : null}
      </div>

      <div className="copilot-grid">
        {suggestions.map((suggestion) => (
          <article className={`copilot-card-item copilot-card-item--${suggestion.kind}`} key={suggestion.id}>
            <header className="copilot-item-head">
              <Badge variant="outline">{KIND_LABEL[suggestion.kind]}</Badge>
              <strong>{suggestion.title}</strong>
            </header>
            <p className="copilot-detail">{suggestion.detail}</p>

            <div className="copilot-metrics mono">
              <span>Tenney {suggestion.metrics.tenneyDistance.toFixed(2)}</span>
              <span>
                Δrough {suggestion.metrics.roughnessDelta >= 0 ? '+' : ''}
                {suggestion.metrics.roughnessDelta.toFixed(3)}
              </span>
              <span>pivots {suggestion.metrics.sharedPivots.join(' ') || '–'}</span>
              <span>fit {Math.round(suggestion.metrics.compatibility * 100)}%</span>
            </div>

            <div className="copilot-notes" aria-label="Playable notes">
              {suggestion.notes.slice(0, 8).map((note, index) => (
                <span className="copilot-note" key={`${note.step}-${note.midi}-${index}`}>
                  <b>{swaraForPc(note.midi - rootMidi)}</b>
                  <small>{note.midi}</small>
                </span>
              ))}
              {suggestion.notes.length > 8 ? (
                <span className="copilot-note copilot-note--more">+{suggestion.notes.length - 8}</span>
              ) : null}
            </div>

            <div className="copilot-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onAuditionNotes(suggestion.notes)}>
                <Play size={11} /> Audition
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onApplyNotes(toTrackNotes(suggestion.notes))}>
                <Music size={11} /> Apply notes
              </button>
              {suggestion.chordPcs ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onApplyChord(suggestion.chordPcs!)}>
                  <AudioLines size={11} /> Apply harmony
                </button>
              ) : null}
              {suggestion.tala ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onApplyTala(suggestion.tala!.pattern)}>
                  <AudioLines size={11} /> Apply tala
                </button>
              ) : null}
              {suggestion.patch ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onApplyPatch(suggestion.patch!)}>
                  <AudioLines size={11} /> Apply patch
                </button>
              ) : null}
              {suggestion.drone ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => onApplyDrone(suggestion.drone!)}>
                  <AudioLines size={11} /> Apply drone
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
