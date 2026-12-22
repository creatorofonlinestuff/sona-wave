import { useEffect, useRef, useState } from 'react';

function gcd(a: number, b: number): number {
  return b === 0 ? Math.abs(a) : gcd(b, a % b);
}

/** Snap a frequency ratio to the closest small integer pair (3/2, 5/4, ...). */
export function ratioToIntegers(ratio: number, maxInteger = 9): { a: number; b: number } {
  if (!Number.isFinite(ratio) || ratio <= 0) return { a: 1, b: 1 };
  let bestA = 1;
  let bestB = 1;
  let bestError = Number.POSITIVE_INFINITY;
  for (let b = 1; b <= maxInteger; b++) {
    const a = Math.max(1, Math.round(ratio * b));
    if (a > maxInteger) continue;
    const error = Math.abs(ratio - a / b);
    if (error < bestError - 1e-12) {
      bestError = error;
      bestA = a;
      bestB = b;
    }
  }
  return { a: bestA, b: bestB };
}

/** Number of grid nodes in the a:b Lissajous figure (a visual identity metric). */
export function lissajousNodeCount(a: number, b: number): number {
  const divisor = gcd(Math.max(1, Math.round(a)), Math.max(1, Math.round(b)));
  return Math.max(1, Math.round(a)) + Math.max(1, Math.round(b)) - divisor;
}

/** SVG path for a Lissajous curve x = sin(a t + phase), y = sin(b t). */
export function lissajousPath(
  a: number,
  b: number,
  phase = 0,
  { samples = 200, size = 100, amplitude = 38 }: { samples?: number; size?: number; amplitude?: number } = {},
): string {
  const center = size / 2;
  const points: string[] = [];
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * Math.PI * 2;
    const x = center + amplitude * Math.sin(a * t + phase);
    const y = center + amplitude * Math.sin(b * t);
    points.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(3)},${y.toFixed(3)}`);
  }
  return points.join(' ') + ' Z';
}

/**
 * Animated SVG harmonic identity. Phase advances with the master tempo and
 * the curve's integer ratio tracks the active harmonic interval, so the mark
 * literally oscillates at the interval being played.
 */
export function HarmonicLissajous({
  ratio = 1.5,
  tempo = 96,
  size = 104,
  className,
  paused = false,
}: {
  ratio?: number;
  tempo?: number;
  size?: number;
  className?: string;
  paused?: boolean;
}) {
  const [phase, setPhase] = useState(0);
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;

  useEffect(() => {
    if (paused) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      setPhase((value) => (value + delta * (tempoRef.current / 60) * Math.PI) % (Math.PI * 2));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [paused]);

  const { a, b } = ratioToIntegers(ratio);
  const nodes = lissajousNodeCount(a, b);
  const path = lissajousPath(a, b, phase, { size: 100, amplitude: 38 });

  return (
    <div className={`harmonic-lissajous ${className ?? ''}`} aria-hidden="true">
      <svg viewBox="0 0 100 100" width={size} height={size} data-nodes={nodes} data-ratio={`${a}:${b}`}>
        <circle cx="50" cy="50" r="44" className="lissajous-ring" />
        <path d={path} className="lissajous-curve" />
        <path d={lissajousPath(b, a, -phase, { size: 100, amplitude: 38 })} className="lissajous-shadow" />
        <circle cx="50" cy="50" r="2.2" className="lissajous-core" />
      </svg>
      <span className="harmonic-lissajous-label mono">
        {a}:{b} · {nodes} nodes
      </span>
    </div>
  );
}
