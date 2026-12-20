import { useEffect, useRef } from 'react';

export function SonaWaveLogo({
  analyser,
  ratio = 1.5,
  tempo = 96,
  tonic = 261.63,
  size = 30,
}: {
  analyser: AnalyserNode | null;
  ratio?: number;
  tempo?: number;
  tonic?: number;
  size?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const signalRef = useRef({ analyser, ratio, tempo, tonic });
  signalRef.current = { analyser, ratio, tempo, tonic };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const data = new Uint8Array(1024);
    let raf = 0;
    let lastColorRead = -1;
    let accent = '#6b1d2f';
    let warm = '#b45309';

    const draw = (time: number) => {
      const second = Math.floor(time / 1000);
      if (second !== lastColorRead) {
        lastColorRead = second;
        const style = getComputedStyle(document.documentElement);
        accent = style.getPropertyValue('--accent-primary').trim() || accent;
        warm = style.getPropertyValue('--accent-warm').trim() || warm;
      }

      const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
      if (canvas.width !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, size, size);

      const { analyser: node, ratio: chordRatio, tempo: bpm, tonic: frequency } = signalRef.current;
      let rms = 0;
      if (node) {
        const count = Math.min(node.fftSize, data.length);
        node.getByteTimeDomainData(data.subarray(0, count));
        for (let i = 0; i < count; i++) {
          const value = (data[i] - 128) / 128;
          rms += value * value;
        }
        rms = Math.sqrt(rms / count);
      }

      const phase = (time / 1000) * (bpm / 60) * 1.1 + Math.log2(frequency) * 0.12;
      const numerator = Math.max(1, Math.min(5, Math.round(chordRatio * 2)));
      const denominator = Math.max(1, Math.min(5, Math.round(numerator / chordRatio)));

      ctx.lineCap = 'round';
      for (let wave = 0; wave < 2; wave++) {
        ctx.strokeStyle = wave === 0 ? accent : warm;
        ctx.globalAlpha = wave === 0 ? 0.95 : 0.55;
        ctx.lineWidth = wave === 0 ? 1.5 : 1.1;
        ctx.beginPath();
        for (let x = 0; x <= size; x += 1) {
          const t = (x / size) * Math.PI * 2;
          const y =
            size / 2 +
            Math.sin(t * (wave === 0 ? 1 : numerator / denominator) + phase * (wave === 0 ? 1 : -1)) *
              size *
              (0.2 + rms * 0.5) *
              (wave === 0 ? 1 : 0.62);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size]);

  return <canvas ref={canvasRef} width={size} height={size} className="brand-wave" aria-hidden="true" />;
}
