import { useEffect, useRef, useState } from 'react';
import { Chord, chordRoughness, mediumTensionLabel } from '../lib/harmony';
import { computeLoudness, formatDb, formatLufs } from '../lib/lufs';
import type { Theme } from './ui';

interface CanvasColors {
  cool: string;
  warm: string;
  accent: string;
  muted: string;
  grid: string;
}

const FALLBACK_COLORS: CanvasColors = {
  cool: '#0f766e',
  warm: '#b45309',
  accent: '#6b1d2f',
  muted: '#8a8178',
  grid: '#e5dfd6',
};

function readColors(): CanvasColors {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') return FALLBACK_COLORS;
  const style = getComputedStyle(document.documentElement);
  const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return {
    cool: get('--accent-cool', FALLBACK_COLORS.cool),
    warm: get('--accent-warm', FALLBACK_COLORS.warm),
    accent: get('--accent-primary', FALLBACK_COLORS.accent),
    muted: get('--text-tertiary', FALLBACK_COLORS.muted),
    grid: get('--border-subtle', FALLBACK_COLORS.grid),
  };
}

type DrawFn = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  colors: CanvasColors,
  time: number,
) => void;

function useCanvas(draw: DrawFn, deps: unknown[], theme: Theme) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const colorsRef = useRef<CanvasColors>(FALLBACK_COLORS);

  useEffect(() => {
    colorsRef.current = readColors();
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0;
    let stopped = false;

    const render = (time: number) => {
      if (stopped) return;
      const parent = canvas.parentElement;
      const width = Math.max(60, parent?.clientWidth ?? canvas.clientWidth ?? 300);
      const height = Math.max(50, parent?.clientHeight ?? canvas.clientHeight ?? 120);
      const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      const pixelWidth = Math.floor(width * dpr);
      const pixelHeight = Math.floor(height * dpr);
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      drawRef.current(ctx, width, height, colorsRef.current, time);
      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return canvasRef;
}

function ratioToPair(value: number): [number, number] {
  let best: [number, number] = [3, 2];
  let error = Number.POSITIVE_INFINITY;
  for (let denominator = 1; denominator <= 7; denominator++) {
    const numerator = Math.max(1, Math.round(value * denominator));
    const distance = Math.abs(value - numerator / denominator);
    if (distance < error) {
      error = distance;
      best = [numerator, denominator];
    }
  }
  return best;
}

function drawIdleLissajous(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  colors: CanvasColors,
  time: number,
  ratio: number,
  tempo: number,
) {
  const [a, b] = ratioToPair(ratio);
  const phase = (time / 1000) * (tempo / 60) * 0.9;
  ctx.save();
  ctx.strokeStyle = colors.cool;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  const cycles = Math.max(a, b) * 2;
  for (let t = 0; t <= Math.PI * 2 * cycles; t += 0.035) {
    const x = width / 2 + Math.sin(a * t + phase) * width * 0.34;
    const y = height / 2 + Math.sin(b * t) * height * 0.34;
    if (t === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawIdleWave(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  colors: CanvasColors,
  time: number,
  amplitude = 0.18,
) {
  ctx.save();
  ctx.strokeStyle = colors.cool;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  const breathe = amplitude * (0.84 + 0.16 * Math.sin(time / 1300));
  for (let x = 0; x <= width; x += 3) {
    const y = height / 2 + Math.sin(x * 0.032 + time / 900) * height * breathe;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

export function Scope({
  analyser,
  theme,
  kind = 'wave',
  label,
  tall = false,
  ratio = 1.5,
  tempo = 96,
}: {
  analyser: AnalyserNode | null;
  theme: Theme;
  kind?: 'wave' | 'spectrum';
  label: string;
  tall?: boolean;
  ratio?: number;
  tempo?: number;
}) {
  const dataRef = useRef<Uint8Array | null>(null);

  const canvasRef = useCanvas(
    (ctx, width, height, colors, time) => {
      ctx.strokeStyle = colors.grid;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, height / 2);
      ctx.lineTo(width, height / 2);
      ctx.stroke();
      ctx.globalAlpha = 1;

      if (!analyser) {
        if (kind === 'spectrum') {
          const bars = 28;
          for (let i = 0; i < bars; i++) {
            const value =
              0.05 +
              0.05 * Math.abs(Math.sin(time / 720 + i * 0.45)) +
              0.03 * Math.abs(Math.sin(time / 1150 + i * 1.3));
            ctx.fillStyle = colors.cool;
            ctx.globalAlpha = 0.2 + value;
            const barHeight = value * (height - 14);
            ctx.fillRect((i * width) / bars + 2, height - barHeight - 5, width / bars - 3, barHeight);
          }
          ctx.globalAlpha = 1;
        } else {
          drawIdleLissajous(ctx, width, height, colors, time, ratio, tempo);
        }
        return;
      }

      if (kind === 'wave') {
        const size = analyser.fftSize;
        if (!dataRef.current || dataRef.current.length !== size) dataRef.current = new Uint8Array(size);
        analyser.getByteTimeDomainData(dataRef.current);
        const data = dataRef.current;
        ctx.strokeStyle = colors.cool;
        ctx.lineWidth = 1.6;
        ctx.shadowColor = colors.cool;
        ctx.shadowBlur = 7;
        ctx.beginPath();
        const stride = Math.max(1, Math.floor(size / width));
        for (let i = 0; i < size; i += stride) {
          const x = (i / (size - 1)) * width;
          const y = height / 2 + ((data[i] - 128) / 128) * height * 0.42;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      } else {
        const bins = analyser.frequencyBinCount;
        if (!dataRef.current || dataRef.current.length !== bins) dataRef.current = new Uint8Array(bins);
        analyser.getByteFrequencyData(dataRef.current);
        const data = dataRef.current;
        const bars = Math.max(16, Math.min(72, Math.floor(width / 6)));
        const gradient = ctx.createLinearGradient(0, height, 0, 0);
        gradient.addColorStop(0, colors.cool);
        gradient.addColorStop(1, colors.warm);
        for (let i = 0; i < bars; i++) {
          const bin = Math.floor(Math.pow(i / bars, 1.35) * bins * 0.72);
          const value = data[bin] / 255;
          const barHeight = Math.max(1, value * (height - 14));
          ctx.globalAlpha = 0.3 + value * 0.7;
          ctx.fillStyle = gradient;
          ctx.fillRect((i * width) / bars + 1, height - barHeight - 5, width / bars - 2.5, barHeight);
        }
        ctx.globalAlpha = 1;
      }
    },
    [analyser, kind, ratio, tempo],
    theme,
  );

  return (
    <div className={`viz-frame ${tall ? 'scope-frame--tall' : 'scope-frame'}`}>
      <span className="viz-label">{label}</span>
      <canvas ref={canvasRef} />
    </div>
  );
}

export function Waterfall({ analyser, theme }: { analyser: AnalyserNode | null; theme: Theme }) {
  const historyRef = useRef<number[][]>([]);
  const frameRef = useRef(0);
  const dataRef = useRef<Uint8Array | null>(null);

  const canvasRef = useCanvas(
    (ctx, width, height, colors, time) => {
      frameRef.current += 1;
      const cols = 56;
      const rows = Math.max(20, Math.floor(height / 2.4));

      if (analyser && frameRef.current % 3 === 0) {
        const bins = analyser.frequencyBinCount;
        if (!dataRef.current || dataRef.current.length !== bins) dataRef.current = new Uint8Array(bins);
        analyser.getByteFrequencyData(dataRef.current);
        const data = dataRef.current;
        const row: number[] = [];
        for (let c = 0; c < cols; c++) {
          const start = Math.floor(Math.pow(c / cols, 1.6) * bins * 0.72);
          const end = Math.max(start + 1, Math.floor(Math.pow((c + 1) / cols, 1.6) * bins * 0.72));
          let sum = 0;
          for (let i = start; i < end; i++) sum += data[i];
          row.push(sum / (end - start) / 255);
        }
        historyRef.current.unshift(row);
        if (historyRef.current.length > rows) historyRef.current.length = rows;
      }

      const cellWidth = width / cols;
      const cellHeight = height / rows;
      historyRef.current.forEach((row, rowIndex) => {
        row.forEach((value, colIndex) => {
          if (value < 0.035) return;
          ctx.globalAlpha = Math.min(1, value * 1.3);
          ctx.fillStyle = value > 0.6 ? colors.warm : colors.cool;
          ctx.fillRect(colIndex * cellWidth, rowIndex * cellHeight, Math.max(1, cellWidth - 0.5), Math.max(1, cellHeight - 0.4));
        });
      });
      ctx.globalAlpha = 1;

      if (!analyser) drawIdleWave(ctx, width, height, colors, time, 0.1);
    },
    [analyser],
    theme,
  );

  return (
    <div className="viz-frame scope-frame--tall waterfall-frame">
      <span className="viz-label">FFT waterfall</span>
      <canvas ref={canvasRef} />
    </div>
  );
}

export function Goniometer({
  left,
  right,
  theme,
}: {
  left: AnalyserNode | null;
  right: AnalyserNode | null;
  theme: Theme;
}) {
  const leftRef = useRef<Uint8Array | null>(null);
  const rightRef = useRef<Uint8Array | null>(null);

  const canvasRef = useCanvas(
    (ctx, width, height, colors) => {
      const cx = width / 2;
      const cy = height / 2;
      const radius = Math.min(width, height) * 0.44;

      ctx.strokeStyle = colors.grid;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.8;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy - radius);
      ctx.lineTo(cx, cy + radius);
      ctx.moveTo(cx - radius * 0.7, cy + radius * 0.7);
      ctx.lineTo(cx + radius * 0.7, cy - radius * 0.7);
      ctx.stroke();
      ctx.globalAlpha = 1;

      if (!left || !right) {
        ctx.strokeStyle = colors.cool;
        ctx.globalAlpha = 0.4;
        ctx.beginPath();
        ctx.moveTo(cx - radius * 0.5, cy + radius * 0.5);
        ctx.lineTo(cx + radius * 0.5, cy - radius * 0.5);
        ctx.stroke();
        ctx.globalAlpha = 1;
        return;
      }

      const size = left.fftSize;
      if (!leftRef.current || leftRef.current.length !== size) leftRef.current = new Uint8Array(size);
      if (!rightRef.current || rightRef.current.length !== size) rightRef.current = new Uint8Array(size);
      left.getByteTimeDomainData(leftRef.current);
      right.getByteTimeDomainData(rightRef.current);

      const dataL = leftRef.current;
      const dataR = rightRef.current;
      ctx.fillStyle = colors.cool;
      for (let i = 0; i < size; i += 3) {
        const l = (dataL[i] - 128) / 128;
        const r = (dataR[i] - 128) / 128;
        const x = cx + (l - r) * radius * 0.72;
        const y = cy - (l + r) * radius * 0.72;
        ctx.globalAlpha = 0.35;
        ctx.fillRect(x, y, 1.4, 1.4);
      }
      ctx.globalAlpha = 1;
    },
    [left, right],
    theme,
  );

  return (
    <div className="viz-frame scope-frame">
      <span className="viz-label">Stereo goniometer</span>
      <canvas ref={canvasRef} />
    </div>
  );
}

export function TensionArc({ chords, tension }: { chords: Chord[]; tension: number[] }) {
  const width = 320;
  const height = 92;
  const padX = 14;
  const padTop = 10;
  const padBottom = 22;

  const points = tension.map((value, index) => {
    const x =
      tension.length <= 1 ? width / 2 : padX + (index * (width - 2 * padX)) / (tension.length - 1);
    const y = padTop + (1 - value) * (height - padTop - padBottom);
    return { x, y, value };
  });

  const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const area =
    points.length > 0
      ? `${line} L${points[points.length - 1].x.toFixed(1)},${height - padBottom} L${points[0].x.toFixed(1)},${height - padBottom} Z`
      : '';

  return (
    <div className="tension-frame">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Harmonic tension arc">
        <defs>
          <linearGradient id="tension-gradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent-warm)" stopOpacity="0.34" />
            <stop offset="100%" stopColor="var(--accent-warm)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((fraction) => {
          const y = padTop + (height - padTop - padBottom) * fraction;
          return (
            <line
              key={fraction}
              x1={padX}
              x2={width - padX}
              y1={y}
              y2={y}
              stroke="var(--border-subtle)"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
          );
        })}
        {area ? <path d={area} className="tension-area" /> : null}
        {points.length > 1 ? <path d={line} className="tension-line" /> : null}
        {points.map((point, index) => (
          <g key={index}>
            <circle className="tension-dot" cx={point.x} cy={point.y} r={3} />
            <text
              x={point.x}
              y={height - 7}
              textAnchor="middle"
              fontSize="7"
              fill="var(--text-tertiary)"
              fontFamily="var(--font-mono)"
            >
              {chords[index]?.name ?? ''}
            </text>
          </g>
        ))}
      </svg>
      <div className="tension-caption">
        <span>Verse</span>
        <span>
          {mediumTensionLabel(tension[0] ?? 0)} → {mediumTensionLabel(tension[tension.length - 1] ?? 0)}
        </span>
        <span>Chorus</span>
      </div>
    </div>
  );
}

export function LevelMeter({ analyser, label }: { analyser: AnalyserNode | null; label: string }) {
  const fillRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!analyser) return;
    const data = new Uint8Array(analyser.fftSize);
    let raf = 0;
    let smoothed = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const value = (data[i] - 128) / 128;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / data.length);
      const db = 20 * Math.log10(rms + 1e-6);
      const level = Math.max(0, Math.min(1, (db + 60) / 60));
      smoothed = Math.max(level, smoothed * 0.92);
      if (fillRef.current) fillRef.current.style.width = `${(smoothed * 100).toFixed(1)}%`;
      if (valueRef.current) valueRef.current.textContent = db <= -55 ? '−∞ dB' : `${db.toFixed(1)} dB`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [analyser]);

  return (
    <div className="meter-row">
      <span>{label}</span>
      <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={0}>
        <div className="meter-fill" ref={fillRef} />
      </div>
      <span className="mono" ref={valueRef}>
        −∞ dB
      </span>
    </div>
  );
}

export function LufsDisplay({ analyser, sampleRate }: { analyser: AnalyserNode | null; sampleRate: number }) {
  const [stats, setStats] = useState({
    integratedLufs: -Infinity,
    truePeakDbtp: -Infinity,
    rangeDb: 0,
  });

  useEffect(() => {
    if (!analyser || typeof window === 'undefined') return;
    const data = new Float32Array(analyser.fftSize);
    const id = window.setInterval(() => {
      analyser.getFloatTimeDomainData(data);
      setStats(computeLoudness([data], sampleRate));
    }, 320);
    return () => window.clearInterval(id);
  }, [analyser, sampleRate]);

  return (
    <div className="lufs-display">
      <div>
        <span className="eyebrow" style={{ color: 'var(--text-tertiary)' }}>
          Integrated loudness
        </span>
        <div className="lufs-primary">
          {formatLufs(stats.integratedLufs)} <span style={{ fontSize: '0.42em', letterSpacing: '0.08em' }}>LUFS</span>
        </div>
      </div>
      <div className="lufs-meta">
        <div>
          True peak
          <strong>{formatDb(stats.truePeakDbtp)} dBTP</strong>
        </div>
        <div>
          Range
          <strong>{stats.rangeDb.toFixed(1)} dB</strong>
        </div>
        <div>
          Streaming target
          <strong>−14 LUFS</strong>
        </div>
      </div>
    </div>
  );
}

export function RoughnessMeter({ freqs }: { freqs: number[] }) {
  const value = chordRoughness(freqs);
  const normalized = Math.min(1, value / 0.6);
  const label =
    value < 0.12 ? 'Smooth, consonant blend' : value < 0.3 ? 'Warm beating partials' : 'Muddy critical-band collisions';
  return (
    <div>
      <div className="meter-row">
        <span>Roughness</span>
        <div className="meter" role="meter" aria-label="Sensory roughness" aria-valuemin={0} aria-valuemax={1} aria-valuenow={Number(value.toFixed(3))}>
          <div className="meter-fill" style={{ width: `${(normalized * 100).toFixed(0)}%` }} />
        </div>
        <span className="mono">{value.toFixed(3)}</span>
      </div>
      <p className="hint" style={{ marginTop: 6 }}>
        {label}
      </p>
    </div>
  );
}
