import { lazy, Suspense, useMemo } from 'react';
import type { StudioSong } from '../../lib/songStudio';
import {
  analyzeAndTightenPocket,
  analyzeMotifCraft,
  analyzeSpectralMasking,
  type SpectralPartial,
  type StemTimingTrack,
  type TalaGroovePreset,
} from '../../lib/musicMath/dynamicalSystems';
import { planSpaceCarving } from '../../lib/musicMath/spectralVoiceOptimizer';
import { stemProfilesFromStudioSong } from '../../lib/studio/acousticTools';

const HarmonicOrbitVisualizer = lazy(() => import('./HarmonicOrbitVisualizer'));

const TALA_PRESETS: Record<string, TalaGroovePreset> = {
  teentaal: 'teental',
  jhaptal: 'jhaptal',
  rupak: 'rupak',
  dadra: 'straight',
  keherwa: 'straight',
};

const ZONE_LABELS = {
  predictable: 'Very familiar',
  memorable: 'Catchy and clear',
  complex: 'Busy - lots of leaps',
} as const;

function partialsFor(source: readonly { midi: number; velocity: number }[]): SpectralPartial[] {
  const partials: SpectralPartial[] = [];
  for (const note of source.slice(0, 24)) {
    const f0 = 440 * Math.pow(2, (note.midi - 69) / 12);
    const velocity = Math.max(0.05, Math.min(1, note.velocity / 127));
    for (let harmonic = 1; harmonic <= 4; harmonic++) {
      const freqHz = f0 * harmonic;
      if (freqHz > 12_000) continue;
      partials.push({ freqHz, amplitude: velocity / harmonic });
    }
  }
  return partials;
}

export interface GrooveCoachPanelProps {
  song: StudioSong;
  talaId: string;
  onNudgePercussion: (stepDelta: number) => void;
  onApplySupportGain: (linearScale: number) => void;
}

export function GrooveCoachPanel({
  song,
  talaId,
  onNudgePercussion,
  onApplySupportGain,
}: GrooveCoachPanelProps) {
  const stepSeconds = 60 / Math.max(30, song.bpm);

  const pocket = useMemo(() => {
    const timingTracks: StemTimingTrack[] = song.tracks
      .filter((track) => track.notes.length > 0)
      .slice(0, 6)
      .map((track) => ({
        id: track.id,
        label: track.voice.charAt(0).toUpperCase() + track.voice.slice(1),
        onsetsSec: [...new Set(track.notes.map((note) => Number((note.step * stepSeconds).toFixed(4))))],
        anchorWeight: track.voice === 'percussion' ? 1.8 : track.voice === 'bass' ? 1.2 : 0.8,
      }));
    return analyzeAndTightenPocket(timingTracks, song.bpm, TALA_PRESETS[talaId] ?? 'straight');
  }, [song, stepSeconds, talaId]);

  const motif = useMemo(() => {
    const lead =
      song.tracks.find((track) => track.voice === 'bansuri') ??
      song.tracks.find((track) => track.voice === 'sitar') ??
      song.tracks[0];
    return analyzeMotifCraft(
      (lead?.notes ?? []).map((note) => ({
        pitch: note.midi,
        durationBeats: note.length,
      })),
    );
  }, [song]);

  const masking = useMemo(() => {
    const lead =
      song.tracks.find((track) => track.voice === 'bansuri') ??
      song.tracks.find((track) => track.voice === 'sitar') ??
      song.tracks[0];
    const support =
      song.tracks.find((track) => track.voice === 'bass') ??
      song.tracks.find((track) => track.voice === 'tanpura');
    return analyzeSpectralMasking(
      partialsFor(lead?.notes ?? []),
      partialsFor(support?.notes ?? []),
    );
  }, [song]);

  const percussion = song.tracks.find((track) => track.voice === 'percussion');
  const percussionAdjustment = percussion
    ? pocket.tracks.find((track) => track.id === percussion.id)
    : undefined;
  const stepDelta = percussionAdjustment
    ? Math.max(-2, Math.min(2, Math.round(percussionAdjustment.nudgeMs / (stepSeconds * 1000))))
    : 0;

  const spacePlan = useMemo(() => planSpaceCarving(stemProfilesFromStudioSong(song)), [song]);
  const supportTrack =
    song.tracks.find((track) => track.voice === 'bass') ??
    song.tracks.find((track) => track.voice === 'tanpura');
  const supportScale =
    spacePlan.perStemGainScale[supportTrack?.id ?? ''] ?? masking.suggestedSupportGainScale;
  const registerShift = spacePlan.registerShifts[supportTrack?.id ?? ''] ?? 0;

  return (
    <section className="card acoustic-panel" aria-labelledby="groove-coach-heading">
      <div className="card-head">
        <div>
          <span className="eyebrow">Pocket · hook · clarity</span>
          <h3 className="card-title" id="groove-coach-heading">
            Groove and hook coach
          </h3>
        </div>
        <span className="acoustic-score">{Math.round(pocket.coherence * 100)}% locked</span>
      </div>

      <Suspense fallback={<p className="hint">Drawing the orbit…</p>}>
        <HarmonicOrbitVisualizer pocket={pocket} masking={masking} />
      </Suspense>

      <div className="acoustic-clash">
        <div className="acoustic-clash-head">
          <strong>Rhythm pocket</strong>
          <span className="hint">Higher means the parts move together.</span>
        </div>
        <p className="hint">{pocket.summary}</p>
        <button
          type="button"
          className="btn btn-soft btn-sm"
          onClick={() => onNudgePercussion(stepDelta)}
          disabled={!percussion || stepDelta === 0}
        >
          Tighten pocket
        </button>
      </div>

      <div className="acoustic-clash">
        <div className="acoustic-clash-head">
          <strong>Melody hook</strong>
          <span className="hint">{ZONE_LABELS[motif.zone]}</span>
        </div>
        <p className="hint">{motif.nudge}</p>
      </div>

      <div className="acoustic-clash">
        <div className="acoustic-clash-head">
          <strong>Space around the lead</strong>
          <span className="hint">Clarity {masking.clarityScore} of 100</span>
        </div>
        <p className="hint">{masking.nudge}</p>
        {registerShift !== 0 ? (
          <p className="hint">
            The supporting part can move {registerShift > 0 ? 'up' : 'down'}{' '}
            {Math.abs(registerShift)} step{Math.abs(registerShift) === 1 ? '' : 's'} into its own
            space.
          </p>
        ) : null}
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => onApplySupportGain(supportScale)}
          disabled={supportScale >= 0.999}
        >
          Carve space automatically
        </button>
      </div>
    </section>
  );
}
