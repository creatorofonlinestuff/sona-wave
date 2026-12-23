import type {
  KuramotoPocketAnalysis,
  SpectralMaskingAnalysis,
} from '../../lib/musicMath/dynamicalSystems';

export interface HarmonicOrbitVisualizerProps {
  pocket: KuramotoPocketAnalysis;
  masking: SpectralMaskingAnalysis;
}

/**
 * Lightweight SVG view: one orbiting dot per rhythmic part (phase-locked
 * position from the Kuramoto solver) and a ribbon per critical band sized by
 * how much the accompaniment overlaps the lead.
 */
export default function HarmonicOrbitVisualizer({
  pocket,
  masking,
}: HarmonicOrbitVisualizerProps) {
  const centerX = 64;
  const centerY = 64;
  const radius = 38;

  return (
    <svg
      viewBox="0 0 240 128"
      role="img"
      aria-labelledby="harmonic-orbit-title"
      className="harmonic-orbit"
    >
      <title id="harmonic-orbit-title">
        Harmonic orbit of rhythmic parts with space ribbons
      </title>

      <g className="orbit-ring">
        <circle
          cx={centerX}
          cy={centerY}
          r={radius}
          fill="none"
          stroke="var(--border-strong)"
          strokeDasharray="2 4"
        />
        {pocket.tracks.map((track, index) => (
          <circle
            key={track.id}
            cx={centerX + radius * Math.cos(track.phaseRad)}
            cy={centerY + radius * Math.sin(track.phaseRad)}
            r={3.5 + 1.6 * track.weight}
            fill={index % 2 === 0 ? 'var(--accent-cool)' : 'var(--accent-warm)'}
          />
        ))}
        <circle cx={centerX} cy={centerY} r="3" fill="var(--text-tertiary)" />
      </g>

      <g className="orbit-ribbons">
        {masking.bandOverlap.map((overlap, index) => {
          const height = Math.max(2, overlap * 86);
          return (
            <rect
              key={index}
              x={126 + index * 4.4}
              y={116 - height}
              width="3"
              height={height}
              rx="1.5"
              fill="var(--accent-cool)"
              opacity={0.2 + overlap * 0.75}
            />
          );
        })}
      </g>

      <text x="126" y="124" className="orbit-caption">
        Space ribbons
      </text>
      <text x="20" y="124" className="orbit-caption">
        Groove orbit
      </text>
    </svg>
  );
}
