/**
 * One prompt, four synchronized outputs: an AI palette, a synth patch, a
 * tanpura drone and a tala, all derived from the structured co-pilot engine.
 */

import {
  DEFAULT_COPILOT_PATCH,
  generateCoPilotSuggestions,
  type CoPilotContext,
  type CoPilotDrone,
  type CoPilotNote,
  type CoPilotPatch,
  type CoPilotTala,
} from '../aiCoPilot';
import { SCALES } from '../harmony';
import type { StudioPalette } from '../palette';
import { adaptivePaletteFromPrompt } from './adaptivePalette';

export interface VibeBundle {
  prompt: string;
  rasa: string;
  scaleId: string;
  palette: StudioPalette;
  patch: CoPilotPatch;
  drone: CoPilotDrone;
  tala: CoPilotTala | null;
  notes: CoPilotNote[];
}

/** Match a prompt against the studio scale names, keeping the fallback otherwise. */
export function detectScaleIdFromPrompt(prompt: string, fallback = 'yaman'): string {
  const lower = prompt.toLowerCase();
  const match = SCALES.find((scale) => {
    const name = scale.name.toLowerCase().replace(/\s*\(.*\)/, '');
    return lower.includes(scale.id) || lower.includes(name);
  });
  return match?.id ?? fallback;
}

/**
 * Compose the deterministic co-pilot suggestions into an applicable bundle.
 * The palette is WCAG AA clamped and the patch/drone/tala share one seed, so
 * the same prompt always yields the same audio-visual identity.
 */
export function vibeBundleFromPrompt(prompt: string, context: CoPilotContext): VibeBundle {
  const scaleId = detectScaleIdFromPrompt(prompt, context.scaleId);
  const resolved: CoPilotContext = { ...context, scaleId };
  const suggestions = generateCoPilotSuggestions({ prompt, context: resolved });
  const patchSuggestion = suggestions.find((item) => item.kind === 'patch');
  const droneSuggestion = suggestions.find((item) => item.kind === 'drone');
  const talaSuggestion = suggestions.find((item) => item.kind === 'tala-variation');
  const grahaSuggestion = suggestions.find((item) => item.kind === 'graha-bhedam');
  return {
    prompt,
    rasa: patchSuggestion?.rasa ?? 'Neutral',
    scaleId,
    palette: adaptivePaletteFromPrompt(prompt),
    patch: patchSuggestion?.patch ?? { ...DEFAULT_COPILOT_PATCH },
    drone: droneSuggestion?.drone ?? { mode: 'sa-pa', levelDb: -32 },
    tala: talaSuggestion?.tala ?? null,
    notes: [...(grahaSuggestion?.notes ?? []), ...(patchSuggestion?.notes ?? [])].slice(0, 32),
  };
}
