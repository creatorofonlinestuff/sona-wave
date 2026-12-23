import {
  AUDIENCE_MODES,
  AUDIENCE_PROFILES,
  AudienceMode,
  audienceProfile,
  praharForHour,
} from '../../lib/studio/audienceProfiles';

/**
 * One-tap audience switcher shared by Song Studio, the co-pilot and the
 * analyzer. It is a radio group so screen readers announce the active focus.
 */
export function AudienceSwitcher({
  mode,
  onChange,
  className,
  localHour,
  compact = false,
}: {
  mode: AudienceMode;
  onChange: (mode: AudienceMode) => void;
  className?: string;
  localHour?: number;
  compact?: boolean;
}) {
  const profile = audienceProfile(mode);
  const prahar = praharForHour(localHour ?? new Date().getHours());
  return (
    <div className={`audience-block ${className ?? ''}`}>
      <div
        className="audience-switcher"
        role="radiogroup"
        aria-label="Audience and focus mode"
      >
        {AUDIENCE_MODES.map((id) => {
          const option = AUDIENCE_PROFILES[id];
          const active = id === mode;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={`${option.shortLabel} ${option.blurb}`}
              title={option.blurb}
              className={`audience-option${active ? ' is-active' : ''}`}
              onClick={() => onChange(id)}
            >
              <span className="audience-option-label">{option.shortLabel}</span>
              {compact ? null : <span className="audience-option-blurb">{option.blurb}</span>}
            </button>
          );
        })}
      </div>
      <p className="audience-coach">
        <span className="audience-coach-focus">{profile.focus.join(' · ')}</span>
        {mode === 'indian_classical'
          ? ` · ${prahar.name}: ${prahar.hint} Try ${prahar.ragaHint}.`
          : ` · ${profile.feedbackHint}`}
      </p>
    </div>
  );
}
