import { useMemo } from 'react';
import type { AudienceMode } from '../../lib/studio/audienceProfiles';
import {
  type AcousticBodyPreset,
  type GamakaType,
  type TrajectoryFrame,
} from '../../lib/physics/gamakaResonatorField';
import type { FrequencyCollision } from '../../lib/physics/psychoacousticMastering';
import { formatCollisionCallout } from '../../lib/studio/masteringCopyMapper';

const BODY_OPTIONS: ReadonlyArray<{ id: AcousticBodyPreset; label: string }> = [
  { id: 'tanpura_gourd', label: 'Warm gourd drone' },
  { id: 'acoustic_guitar', label: 'Wooden acoustic body' },
  { id: 'grand_piano', label: 'Concert grand soundboard' },
];

const GLIDE_OPTIONS: Record<
  AudienceMode,
  ReadonlyArray<{ id: GamakaType; label: string }>
> = {
  indian_classical: [
    { id: 'meend', label: 'Smooth note glide' },
    { id: 'andolan', label: 'Gentle pitch swing' },
    { id: 'kampita', label: 'Expressive trill wave' },
    { id: 'nokku', label: 'Crisp note stress' },
  ],
  songwriter: [
    { id: 'meend', label: 'Vocal slide' },
    { id: 'kampita', label: 'Warm vibrato' },
    { id: 'andolan', label: 'Soft scoop' },
    { id: 'nokku', label: 'Accent bend' },
  ],
  producer: [
    { id: 'meend', label: 'Portamento glide' },
    { id: 'kampita', label: 'Modulated vibrato' },
    { id: 'andolan', label: 'Slow pitch drift' },
    { id: 'nokku', label: 'Attack pitch snap' },
  ],
  student: [
    { id: 'meend', label: 'Connected slide' },
    { id: 'kampita', label: 'Even vibrato' },
    { id: 'andolan', label: 'Gentle wave' },
    { id: 'nokku', label: 'Grace accent' },
  ],
};

export interface AcousticBodyPanelProps {
  audienceMode: AudienceMode;
  body: AcousticBodyPreset;
  onBodyChange: (body: AcousticBodyPreset) => void;
  glideStyle: GamakaType;
  onGlideStyleChange: (style: GamakaType) => void;
  trajectoryFrames: readonly TrajectoryFrame[];
  collisions: readonly FrequencyCollision[];
  isSpaceCarved: boolean;
  onCarveSpace: () => void;
}

export function AcousticBodyPanel({
  audienceMode,
  body,
  onBodyChange,
  glideStyle,
  onGlideStyleChange,
  trajectoryFrames,
  collisions,
  isSpaceCarved,
  onCarveSpace,
}: AcousticBodyPanelProps) {
  const glideOptions = GLIDE_OPTIONS[audienceMode];

  const { polylinePoints, sweetSpots } = useMemo(() => {
    if (trajectoryFrames.length === 0) {
      return { polylinePoints: '', sweetSpots: [] as Array<{ x: number; y: number }> };
    }
    let minCents = Infinity;
    let maxCents = -Infinity;
    for (const frame of trajectoryFrames) {
      minCents = Math.min(minCents, frame.cents);
      maxCents = Math.max(maxCents, frame.cents);
    }
    const span = Math.max(40, maxCents - minCents);
    const maxTime = Math.max(0.01, trajectoryFrames[trajectoryFrames.length - 1].timeSec);

    const points: string[] = [];
    const pockets: Array<{ x: number; y: number }> = [];
    trajectoryFrames.forEach((frame, index) => {
      const x = 12 + (frame.timeSec / maxTime) * 296;
      const y = 76 - ((frame.cents - minCents) / span) * 60;
      points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      if (frame.isZeroBeatPocket && index % 12 === 0) pockets.push({ x, y });
    });
    return { polylinePoints: points.join(' '), sweetSpots: pockets };
  }, [trajectoryFrames]);

  const topCollision = collisions.length > 0 ? formatCollisionCallout(collisions[0]) : null;

  return (
    <section className="card acoustic-panel" aria-labelledby="studio-acoustic-heading">
      <div className="card-head">
        <div>
          <span className="eyebrow">Body · glide · separation</span>
          <h3 className="card-title" id="studio-acoustic-heading">
            Instrument body and pitch movement
          </h3>
        </div>
        <span className="acoustic-live">Live audition</span>
      </div>

      <fieldset className="acoustic-group">
        <legend>Choose instrument resonance</legend>
        <div className="acoustic-option-grid acoustic-option-grid--three">
          {BODY_OPTIONS.map((option) => (
            <label
              key={option.id}
              className={`acoustic-option${body === option.id ? ' is-active' : ''}`}
            >
              <input
                type="radio"
                name="acoustic-body"
                value={option.id}
                checked={body === option.id}
                onChange={() => onBodyChange(option.id)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="acoustic-group">
        <legend>Pitch glide and expression style</legend>
        <div className="acoustic-option-grid">
          {glideOptions.map((option) => (
            <label
              key={option.id}
              className={`acoustic-option${glideStyle === option.id ? ' is-active' : ''}`}
            >
              <input
                type="radio"
                name="acoustic-glide"
                value={option.id}
                checked={glideStyle === option.id}
                onChange={() => onGlideStyleChange(option.id)}
              />
              <span>{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="acoustic-curve">
        <svg
          viewBox="0 0 320 92"
          role="img"
          aria-labelledby="pitch-curve-title"
          className="acoustic-curve-svg"
        >
          <title id="pitch-curve-title">
            Pitch movement contour with highlighted harmonic blend points
          </title>
          <line x1="12" y1="46" x2="308" y2="46" stroke="var(--border-strong)" strokeDasharray="3 3" />
          {polylinePoints ? (
            <polyline
              fill="none"
              stroke="var(--accent-cool)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints}
            />
          ) : null}
          {sweetSpots.map((point, index) => (
            <circle
              key={index}
              cx={point.x}
              cy={point.y}
              r="3.5"
              fill="var(--accent-warm)"
              stroke="var(--bg-surface)"
              strokeWidth="1"
            />
          ))}
        </svg>
        <p className="hint">Gold dots mark moments where the melody locks cleanly into the drone.</p>
      </div>

      <div className="acoustic-clash">
        <div className="acoustic-clash-head">
          <strong>Part separation and clarity</strong>
          <span className="hint">
            {collisions.length === 0
              ? 'All parts sit cleanly'
              : `${collisions.length} crowded spot${collisions.length > 1 ? 's' : ''} found`}
          </span>
        </div>
        <p className="hint">
          {topCollision
            ? `${topCollision.title}.`
            : 'Your lead voice, chords, and bass each have clear room to breathe.'}
        </p>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={onCarveSpace}
          aria-pressed={isSpaceCarved}
          disabled={collisions.length === 0 && !isSpaceCarved}
        >
          {isSpaceCarved ? 'Space carved for lead voice' : topCollision?.actionLabel ?? 'Carve space automatically'}
        </button>
      </div>
    </section>
  );
}
