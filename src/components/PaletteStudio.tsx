import { useEffect, useState } from 'react';
import { Check, RefreshCw, Sparkles, AudioLines } from 'lucide-react';
import { CURATED_PALETTES, StudioPalette, synthesizePalette } from '../lib/palette';
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from './kit';

const SWATCH_KEYS = [
  '--bg-canvas',
  '--bg-surface',
  '--bg-inset',
  '--accent-primary',
  '--accent-warm',
  '--accent-cool',
  '--text-primary',
];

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

  useEffect(() => {
    if (!open) setPreview(null);
  }, [open]);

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
            Curated musician palettes or an AI-synthesized OKLCH mood - applied live to every
            surface.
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
                <span className="swatch-dots" aria-hidden="true">
                  {SWATCH_KEYS.slice(0, 5).map((key) => (
                    <i key={key} style={{ background: palette.tokens[key] }} />
                  ))}
                </span>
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
                  setPreview(synthesizePalette(prompt));
                }
              }}
              placeholder="Rainy Tokyo jazz club, Bhairav dawn, 1970s Moog lab…"
              aria-label="Palette mood prompt"
            />
            <button
              type="button"
              className="btn btn-soft"
              onClick={() => setPreview(synthesizePalette(prompt))}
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
                <span>{preview.mode} · WCAG clamped</span>
              </div>
              <p className="hint">{preview.description}</p>
              <button type="button" className="btn btn-primary" onClick={() => onApply(preview)}>
                <Check size={13} />
                Apply palette
              </button>
            </div>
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
