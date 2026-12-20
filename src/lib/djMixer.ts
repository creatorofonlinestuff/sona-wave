export type CrossfadeCurve = 'equal-power' | 'linear';
export type DeckId = 'A' | 'B' | 'C';
export type DelayDivision = '1/16' | '1/8' | '1/8d' | '1/4';

export interface DeckParams {
  level: number;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  drive: number;
  reverb: number;
  delay: number;
}

export const DEFAULT_DECK_PARAMS: DeckParams = {
  level: 0.82,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  drive: 0.22,
  reverb: 0.32,
  delay: 0.24,
};

export const DECK_PRESETS: Record<DeckId, DeckParams> = {
  A: { ...DEFAULT_DECK_PARAMS },
  B: {
    ...DEFAULT_DECK_PARAMS,
    level: 0.78,
    eqLow: -1.2,
    eqMid: -1,
    eqHigh: 3.4,
    drive: 0.32,
    reverb: 0.44,
    delay: 0.36,
  },
  C: {
    ...DEFAULT_DECK_PARAMS,
    level: 0.7,
    eqLow: 2.6,
    eqMid: 1.2,
    eqHigh: -2,
    drive: 0.4,
    reverb: 0.22,
    delay: 0.16,
  },
};

export function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function equalPowerGains(position: number): { a: number; b: number } {
  const angle = (clamp01(position) * Math.PI) / 2;
  return { a: Math.cos(angle), b: Math.sin(angle) };
}

export function crossfadeGains(position: number, curve: CrossfadeCurve = 'equal-power'): { a: number; b: number } {
  const clamped = clamp01(position);
  if (curve === 'linear') return { a: 1 - clamped, b: clamped };
  return equalPowerGains(clamped);
}

export function deckFaderGains(
  position: number,
  curve: CrossfadeCurve = 'equal-power',
): Record<DeckId, number> {
  const { a, b } = crossfadeGains(position, curve);
  return { A: a, B: b, C: 1 };
}

export function tapeCurve(drive: number, size = 1024): Float32Array {
  const curve = new Float32Array(size);
  const amount = 1 + clamp01(drive) * 6;
  const normalizer = Math.tanh(amount);
  for (let index = 0; index < size; index++) {
    const x = (index / (size - 1)) * 2 - 1;
    curve[index] = Math.tanh(x * amount) / normalizer;
  }
  return curve;
}

export function pingPongDelaySeconds(bpm: number, division: DelayDivision = '1/8d'): number {
  const beat = 60 / Math.max(30, bpm);
  const factor: Record<DelayDivision, number> = {
    '1/16': 0.25,
    '1/8': 0.5,
    '1/8d': 0.75,
    '1/4': 1,
  };
  return beat * factor[division];
}

export function peakDb(samples: Float32Array): number {
  let peak = 0;
  for (let index = 0; index < samples.length; index++) {
    peak = Math.max(peak, Math.abs(samples[index]));
  }
  return peak > 0 ? 20 * Math.log10(peak) : Number.NEGATIVE_INFINITY;
}

export function limiterGainForPeak(peak: number, ceilingDb: number): number {
  if (peak <= 0) return 1;
  const ceiling = dbToGain(ceilingDb);
  return peak > ceiling ? ceiling / peak : 1;
}

export function deckSendLevels(params: DeckParams): { dry: number; delay: number; reverb: number } {
  return {
    dry: clamp01(params.level),
    delay: clamp01(params.delay) * 0.7,
    reverb: clamp01(params.reverb) * 0.6,
  };
}

export function describeDeck(params: DeckParams): string {
  const tilt = params.eqHigh - params.eqLow;
  const character = tilt > 3 ? 'bright' : tilt < -3 ? 'warm' : 'balanced';
  return `${character} · drive ${Math.round(params.drive * 100)}% · space ${Math.round(params.reverb * 100)}%`;
}
