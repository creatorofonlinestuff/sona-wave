import type { CSSProperties } from 'react';
import type { ArcBar } from '../../lib/songStudioClient';

/**
 * The song's energy ribbon: one column per bar, rising with the arrangement's
 * energy. The hook bar is marked warm, bars where the middle gets crowded are
 * marked amber, and every column is a real button for keyboard and touch.
 */
export function ArcRibbon({
  bars,
  activeBar,
  onSelect,
}: {
  bars: ArcBar[];
  activeBar: number;
  onSelect: (bar: number) => void;
}) {
  if (bars.length === 0) return null;
  return (
    <div className="studio-ribbon">
      <div className="studio-ribbon-bars" role="group" aria-label="Energy and clarity by bar">
        {bars.map((bar) => {
          const crowded = bar.crowding > 0.28;
          return (
            <button
              key={bar.bar}
              type="button"
              className={[
                'studio-ribbon-bar',
                bar.isHook ? 'is-hook' : '',
                crowded ? 'is-crowded' : '',
                bar.bar === activeBar ? 'is-active' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={{ '--energy': `${Math.round(18 + bar.energy * 82)}%` } as CSSProperties}
              onClick={() => onSelect(bar.bar)}
              aria-pressed={bar.bar === activeBar}
              aria-label={`Bar ${bar.bar + 1}, ${bar.section}${bar.isHook ? ', hook' : ''}${
                crowded ? ', crowded middle' : ''
              }`}
              title={`${bar.section} · ${Math.round(bar.energy * 100)}% energy${
                crowded ? ' · crowded middle' : ''
              }`}
            >
              <span className="studio-ribbon-fill" aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div className="studio-ribbon-legend" aria-hidden="true">
        <span>
          <i className="studio-dot studio-dot--lift" /> Energy
        </span>
        <span>
          <i className="studio-dot studio-dot--hook" /> Hook
        </span>
        <span>
          <i className="studio-dot studio-dot--mud" /> Crowded middle
        </span>
      </div>
    </div>
  );
}
