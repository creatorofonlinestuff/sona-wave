import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, KeyRound, Music, Play, RefreshCw, Sparkles, Undo2, Wand2 } from 'lucide-react';
import {
  COPILOT_PROVIDER_LABELS,
  CoPilotContext,
  CoPilotNote,
  CoPilotPatch,
  CoPilotProvider,
  CoPilotSuggestion,
  generateCoPilotSuggestions,
  requestCoPilotSuggestions,
  type CoPilotRemoteProvider,
} from '../../lib/aiCoPilot';
import {
  BYOK_PROVIDERS,
  ByokCredential,
  maskKey,
  parseByokCredential,
  readByok,
  writeByok,
} from '../../lib/byok';
import { vibeBundleFromPrompt } from '../../lib/theme/vibeBundle';
import type { StudioPalette } from '../../lib/palette';
import type { TrackNote } from '../../lib/producer';
import { swaraForPc } from '../../lib/tuning';
import {
  AudienceMode,
  praharForHour,
  ragaAnchorPcs,
} from '../../lib/studio/audienceProfiles';
import { AudienceSwitcher } from './AudienceSwitcher';
import { Badge } from '../kit';
import {
  InvertibleCommandRingBuffer,
  type CommandHistorySnapshot,
} from '../../lib/studio/commandRingBuffer';
import {
  buildSongPatchMorphism,
  type ValidatedArrangementPatch,
} from '../../lib/copilot/arrangementPatchParser';
import { StudioSong, studioHash, studioSongFromUrlHash } from '../../lib/songStudio';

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
  audience,
  onAudienceChange,
  localHour,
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
  audience: AudienceMode;
  onAudienceChange: (mode: AudienceMode) => void;
  localHour?: number;
}) {
  const context: CoPilotContext = useMemo(
    () => ({ scaleId, rootMidi, chordPcs, bpm, seed, audience, localHour }),
    [scaleId, rootMidi, chordPcs, bpm, seed, audience, localHour],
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
  const [byokProvider, setByokProvider] = useState<CoPilotRemoteProvider>('gemini');
  const [byokKey, setByokKey] = useState('');
  const [byokSaved, setByokSaved] = useState<ByokCredential | null>(null);
  const [byokStatus, setByokStatus] = useState<string | null>(null);
  const [arrangementPatch, setArrangementPatch] =
    useState<ValidatedArrangementPatch | null>(null);
  const [arrangementStatus, setArrangementStatus] = useState<string | null>(null);
  const [historyState, setHistoryState] = useState<
    Pick<CommandHistorySnapshot<StudioSong>, 'canUndo' | 'canRedo'>
  >({ canUndo: false, canRedo: false });
  const historyRef = useRef<InvertibleCommandRingBuffer<StudioSong> | null>(null);
  const lastHashRef = useRef('');
  const anchors = useMemo(() => ragaAnchorPcs(scaleId), [scaleId]);
  const showAnchors = audience === 'indian_classical';
  const prahar = praharForHour(localHour ?? new Date().getHours());

  useEffect(() => {
    const saved = readByok(typeof window !== 'undefined' ? window.sessionStorage : null);
    if (!saved) return;
    setByokSaved(saved);
    setByokProvider(saved.provider);
    setByokKey(saved.key);
  }, []);

  const saveByok = () => {
    const credential = parseByokCredential({ provider: byokProvider, key: byokKey });
    if (!credential) {
      setByokStatus('Enter a key of at least 8 characters.');
      return;
    }
    writeByok(window.sessionStorage, credential);
    setByokSaved(credential);
    setByokStatus(`Saved for this tab · ${maskKey(credential.key)}`);
  };

  const clearByok = () => {
    writeByok(window.sessionStorage, null);
    setByokSaved(null);
    setByokKey('');
    setByokStatus('Removed from this tab.');
  };

  const generate = useCallback(async () => {
    setLoading(true);
    setError(null);
    const response = await requestCoPilotSuggestions({
      prompt,
      context,
      byok: byokSaved ? { provider: byokSaved.provider, key: byokSaved.key } : undefined,
    });
    setSuggestions(response.suggestions);
    setSource(response.source);
    setProvider(response.provider);
    setModel(response.model ?? null);
    setLatencyMs(response.latencyMs);
    setError(response.error ?? null);
    setArrangementPatch(response.arrangementPatch ?? null);
    setArrangementStatus(null);
    setLoading(false);
  }, [prompt, context, byokSaved]);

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

  const syncHistory = useCallback((history: InvertibleCommandRingBuffer<StudioSong>) => {
    setHistoryState({ canUndo: history.canUndo, canRedo: history.canRedo });
  }, []);

  const writeHistoryHash = useCallback((history: InvertibleCommandRingBuffer<StudioSong>) => {
    const nextHash = `#${studioHash(window.location.hash, history.state)}`;
    window.location.hash = nextHash;
    lastHashRef.current = nextHash;
  }, []);

  const applyArrangement = useCallback(() => {
    if (!arrangementPatch || typeof window === 'undefined') return;
    const current = studioSongFromUrlHash(window.location.hash);
    if (!current) {
      setArrangementStatus('Write a song in Song Studio first, then apply this idea.');
      return;
    }
    if (!historyRef.current || lastHashRef.current !== window.location.hash) {
      historyRef.current = new InvertibleCommandRingBuffer(current, 32);
    }
    const history = historyRef.current;
    history.execute(buildSongPatchMorphism({ song: history.state, patch: arrangementPatch }));
    writeHistoryHash(history);
    syncHistory(history);
    setArrangementStatus('Arrangement applied to Song Studio.');
  }, [arrangementPatch, syncHistory, writeHistoryHash]);

  const stepArrangement = useCallback(
    (direction: 'undo' | 'redo') => {
      const history = historyRef.current;
      if (!history || typeof window === 'undefined') return;
      const snapshot = direction === 'undo' ? history.undo() : history.redo();
      if (!snapshot.canRedo && !snapshot.canUndo && snapshot.current === history.state) {
        return;
      }
      writeHistoryHash(history);
      syncHistory(history);
      setArrangementStatus(
        direction === 'undo' ? 'Undone - the earlier arrangement is back.' : 'Redone - the idea is back.',
      );
    },
    [syncHistory, writeHistoryHash],
  );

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
            color, blend and shared-note rationale.
          </p>
        </div>
        <div className="head-actions" aria-live="polite">
          <Badge variant={source === 'remote' ? 'ok' : 'cool'}>{badgeLabel}</Badge>
          {model ? (
            <span className="hint mono copilot-provenance">
              {model}
              {latencyMs !== undefined ? ` · ${latencyMs < 1200 ? 'quick' : 'steady'}` : ''}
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

      {arrangementPatch ? (
        <div className="copilot-arrangement" role="group" aria-label="Arrangement idea">
          <div className="copilot-arrangement-head">
            <Badge variant="accent">Arrangement</Badge>
            <strong>{arrangementPatch.headline}</strong>
          </div>
          <p className="copilot-detail">{arrangementPatch.actionSummary}</p>
          {arrangementPatch.libraryNote ? (
            <p className="hint">{arrangementPatch.libraryNote}</p>
          ) : null}
          <div className="copilot-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={applyArrangement}>
              <Music size={11} /> Apply arrangement
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => stepArrangement('undo')}
              disabled={!historyState.canUndo}
            >
              <Undo2 size={11} /> Undo change
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => stepArrangement('redo')}
              disabled={!historyState.canRedo}
            >
              Redo change
            </button>
          </div>
          {arrangementStatus ? (
            <p className="hint" role="status">
              {arrangementStatus}
            </p>
          ) : null}
        </div>
      ) : null}

      <AudienceSwitcher
        mode={audience}
        onChange={onAudienceChange}
        localHour={localHour}
        compact
      />
      {audience === 'indian_classical' ? (
        <p className="hint copilot-prahar">
          {prahar.name}: {prahar.hint} Try {prahar.ragaHint}.
        </p>
      ) : null}

      <details className="byok-drawer">
        <summary>
          <KeyRound size={12} />
          <span>AI provider key</span>
          <span className="hint">
            {byokSaved ? `session key · ${maskKey(byokSaved.key)}` : 'optional · session only'}
          </span>
        </summary>
        <div className="byok-body">
          <label className="field">
            <span className="field-label">Provider</span>
            <select
              value={byokProvider}
              onChange={(event) => setByokProvider(event.target.value as CoPilotRemoteProvider)}
              aria-label="Key provider"
            >
              {BYOK_PROVIDERS.map((provider) => (
                <option key={provider} value={provider}>
                  {COPILOT_PROVIDER_LABELS[provider]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Provider key</span>
            <input
              type="password"
              className="text-input"
              value={byokKey}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste a provider key"
              aria-label="Provider key"
              onChange={(event) => setByokKey(event.target.value)}
            />
          </label>
          <div className="btn-row">
            <button type="button" className="btn btn-soft btn-sm" onClick={saveByok}>
              <KeyRound size={11} /> Save for this tab
            </button>
            {byokSaved ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearByok}>
                Remove key
              </button>
            ) : null}
          </div>
          {byokStatus ? <p className="hint">{byokStatus}</p> : null}
          <p className="hint">
            Kept in sessionStorage only - never localStorage, disk or logs - and cleared when
            the tab closes. A server key, when configured, always takes precedence.
          </p>
        </div>
      </details>

      <div className="copilot-grid">
        {suggestions.map((suggestion) => (
          <article className={`copilot-card-item copilot-card-item--${suggestion.kind}`} key={suggestion.id}>
            <header className="copilot-item-head">
              <Badge variant="outline">{KIND_LABEL[suggestion.kind]}</Badge>
              <strong>{suggestion.title}</strong>
            </header>
            <p className="copilot-detail">{suggestion.detail}</p>

            <div className="copilot-metrics mono">
              <span>Color {suggestion.metrics.tenneyDistance.toFixed(2)}</span>
              <span>
                Blend {suggestion.metrics.roughnessDelta >= 0 ? '+' : ''}
                {suggestion.metrics.roughnessDelta.toFixed(3)}
              </span>
              <span>Shared notes {suggestion.metrics.sharedPivots.join(' ') || '–'}</span>
              <span>fit {Math.round(suggestion.metrics.compatibility * 100)}%</span>
            </div>

            <div className="copilot-notes" aria-label="Playable notes">
              {suggestion.notes.slice(0, 8).map((note, index) => {
                const pc = (((note.midi - rootMidi) % 12) + 12) % 12;
                const role =
                  showAnchors && pc === anchors.vadi
                    ? 'vadi'
                    : showAnchors && pc === anchors.samvadi
                      ? 'samvadi'
                      : '';
                return (
                  <span
                    className={`copilot-note${role ? ` is-${role}` : ''}`}
                    key={index}
                  >
                    <b>{swaraForPc(note.midi - rootMidi)}</b>
                    {role ? <em>{role === 'vadi' ? 'Va' : 'Saṃ'}</em> : null}
                    <small>{note.midi}</small>
                  </span>
                );
              })}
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
