import { useEffect, useState } from 'react';
import { AudioLines, Check, RefreshCw, Save, Sparkles, Trash2 } from 'lucide-react';
import { CURATED_PALETTES, StudioPalette } from '../lib/palette';
import {
  adaptivePaletteFromAudio,
  adaptivePaletteFromPrompt,
  deleteSavedPalette,
  loadSavedPalettes,
  savePalette,
  type AudioPaletteFeatures,
  type SavedPalette,
} from '../lib/theme/adaptivePalette';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from './kit';
import { Slider } from './ui';

const SWATCH_KEYS = [
  '--bg-canvas',
  '--bg-surface',
  '--bg-inset',
  '--accent-primary',
  '--accent-warm',
  '--accent-cool',
  '--text-primary',
];

const DEFAULT_FEATURES: AudioPaletteFeatures = {
  spectralCentroid: 1200,
  rms: 0.25,
  consonance: 0.6,
};

function SwatchStrip({ palette }: { palette: StudioPalette }) {
  return (
    <span className="swatch-dots" aria-hidden="true">
      {SWATCH_KEYS.slice(0, 5).map((key) => (
        <i key={key} style={{ background: palette.tokens[key] }} />
      ))}
    </span>
  );
}

export function PaletteStudio({
  open,
  onClose,
  activeId,
  onApply,
  onSync,
  syncLabel,
  chimesEnabled,
  onToggleChimes,
}: {
  open: boolean;
  onClose: () => void;
  activeId: string;
  onApply: (palette: StudioPalette | null) => void;
  onSync: () => StudioPalette;
  syncLabel: string;
  chimesEnabled: boolean;
  onToggleChimes: () => void;
}) {
  const [prompt, setPrompt] = useState('Rainy Tokyo Jazz Club');
  const [preview, setPreview] = useState<StudioPalette | null>(null);
  const [features, setFeatures] = useState<AudioPaletteFeatures>(DEFAULT_FEATURES);
  const [saved, setSaved] = useState<SavedPalette[]>(() => loadSavedPalettes());

  useEffect(() => {
    if (!open) setPreview(null);
  }, [open]);

  const updateFeature = (patch: Partial<AudioPaletteFeatures>) =>
    setFeatures((previous) => ({ ...previous, ...patch }));

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetContent side="right" className="palette-studio">
        <SheetHeader>
          <span className="eyebrow">Hyper-adaptive surfaces</span>
          <SheetTitle>Palette Studio</SheetTitle>
          <SheetDescription>
            Curated musician palettes, AI-synthesized OKLCH moods, or a palette driven by live
            spectral features - every result verified at WCAG AA.
          </SheetDescription>
        </SheetHeader>

        <SheetBody>
          <p className="section-label">Curated musician palettes</p>
          <div className="palette-grid">
            {CURATED_PALETTES.map((palette) => (
              <button
                key={palette.id}
                type="button"
                className={`palette-swatch${palette.id === activeId ? ' is-active' : ''}`}
                aria-pressed={palette.id === activeId}
                onClick={() => onApply(palette)}
              >
                <SwatchStrip palette={palette} />
                <strong>{palette.name}</strong>
                <small>{palette.description}</small>
              </button>
            ))}
          </div>

          <hr className="divider" />

          <p className="section-label">AI palette synthesizer</p>
          <div className="vibe-form">
            <input
              className="text-input"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  setPreview(adaptivePaletteFromPrompt(prompt));
                }
              }}
              placeholder="Rainy Tokyo jazz club, Bhairav dawn, 1970s Moog lab…"
              aria-label="Palette mood prompt"
            />
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => setPreview(adaptivePaletteFromPrompt(prompt))}
            >
              <Sparkles size={13} />
              Synthesize
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              title="Map tonic, tempo and brightness into OKLCH"
              onClick={() => setPreview(onSync())}
            >
              <AudioLines size={13} />
              Sync to music
            </button>
          </div>

          <p className="section-label">Audio-feature palette</p>
          <p className="hint">
            tone centre → hue θ · body → chroma C · consonance → lightness spread L
          </p>
          <div className="control-grid">
            <Slider
              label="Tone centre"
              value={features.spectralCentroid}
              min={80}
              max={8000}
              step={10}
              onChange={(value) => updateFeature({ spectralCentroid: value })}
              format={(value) =>
                value < 500 ? 'warm' : value < 2000 ? 'body' : value < 5000 ? 'presence' : 'air'
              }
            />
            <Slider
              label="Body energy"
              value={features.rms}
              min={0.01}
              max={1}
              step={0.01}
              onChange={(value) => updateFeature({ rms: value })}
              format={(value) => `${Math.round(value * 100)}%`}
            />
            <Slider
              label="Consonance"
              value={features.consonance}
              min={0}
              max={1}
              step={0.01}
              onChange={(value) => updateFeature({ consonance: value })}
              format={(value) => `${Math.round(value * 100)}%`}
            />
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setPreview(adaptivePaletteFromAudio(features))}
            >
              <AudioLines size={12} />
              Generate from audio features
            </button>
          </div>

          {preview ? (
            <div className="palette-preview">
              <div className="palette-preview-strip" aria-hidden="true">
                {SWATCH_KEYS.map((key) => (
                  <span
                    key={key}
                    style={{ background: preview.tokens[key] }}
                    title={`${key}: ${preview.tokens[key]}`}
                  />
                ))}
              </div>
              <div className="palette-preview-meta">
                <strong>{preview.name}</strong>
                <span>{preview.mode} · WCAG AA verified</span>
              </div>
              <p className="hint">{preview.description}</p>
              <div className="btn-row">
                <button type="button" className="btn btn-primary" onClick={() => onApply(preview)}>
                  <Check size={13} />
                  Apply palette
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setSaved(savePalette(preview, 'prompt'))}
                >
                  <Save size={12} />
                  Save to library
                </button>
              </div>
            </div>
          ) : null}

          {saved.length > 0 ? (
            <>
              <hr className="divider" />
              <p className="section-label">Saved palettes · {saved.length}</p>
              <div className="saved-palette-list">
                {saved.map((palette) => (
                  <div className="saved-palette" key={palette.id}>
                    <button
                      type="button"
                      className={`palette-swatch${palette.id === activeId ? ' is-active' : ''}`}
                      onClick={() => onApply(palette)}
                    >
                      <SwatchStrip palette={palette} />
                      <strong>{palette.name}</strong>
                      <small>
                        {palette.mode} · {palette.source}
                      </small>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete ${palette.name}`}
                      title="Delete saved palette"
                      onClick={() => setSaved(deleteSavedPalette(palette.id))}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </SheetBody>

        <SheetFooter>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onApply(null)}>
            <RefreshCw size={12} />
            Restore Archival default
          </button>
          <label className="ab-toggle">
            <span>UI chimes</span>
            <button
              type="button"
              className="switch"
              aria-pressed={chimesEnabled}
              aria-label="Toggle UI chimes"
              onClick={onToggleChimes}
            />
          </label>
          <span className="hint">{syncLabel}</span>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
