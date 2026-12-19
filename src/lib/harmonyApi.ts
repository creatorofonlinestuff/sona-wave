import { ShrutiReading, TuningSystem, getScale, midiToFreq, shrutiTelemetry } from './harmony';

export interface HarmonyEngineResult {
  source: 'go' | 'fallback';
  scaleId: string;
  readings: ShrutiReading[];
}

function fallbackResult(scaleId: string, tuning: TuningSystem): HarmonyEngineResult {
  return { source: 'fallback', scaleId, readings: shrutiTelemetry(getScale(scaleId), tuning) };
}

export async function fetchHarmonyReadings(
  scaleId: string,
  rootMidi: number,
  tuning: TuningSystem,
): Promise<HarmonyEngineResult> {
  const endpoint = import.meta.env.VITE_HARMONY_ENDPOINT as string | undefined;
  if ((!endpoint && import.meta.env.DEV) || typeof fetch !== 'function') {
    return fallbackResult(scaleId, tuning);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1800);
  try {
    const response = await fetch(
      `${endpoint ?? '/api/go/harmony'}?scale=${encodeURIComponent(scaleId)}&root=${rootMidi}`,
      { signal: controller.signal },
    );
    if (!response.ok) throw new Error(`harmony endpoint ${response.status}`);
    const data = (await response.json()) as {
      scale?: { intervals?: number[]; ratios?: string[] };
      frequencies?: number[];
    };
    if (!data.scale?.intervals || !data.frequencies) throw new Error('malformed harmony payload');

    const scale = getScale(scaleId);
    const rootFrequency = midiToFreq(rootMidi);
    const readings: ShrutiReading[] = scale.intervals.map((semitones, index) => {
      const frequency = data.frequencies?.[index] ?? midiToFreq(rootMidi + semitones);
      return {
        degree: scale.degrees[index] ?? `deg ${index + 1}`,
        semitones,
        ratio: data.scale?.ratios?.[index] ?? '',
        cents: Math.round(1200 * Math.log2(frequency / rootFrequency)),
      };
    });
    return { source: 'go', scaleId, readings };
  } catch {
    return fallbackResult(scaleId, tuning);
  } finally {
    clearTimeout(timer);
  }
}
