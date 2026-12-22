/**
 * Sensory consonance and resonator physics.
 *
 * Plomp-Levelt roughness is integrated over harmonic partial pairs inside
 * critical bands. complex.js evaluates second-order resonator responses
 * exactly, and tonal resolves note names to frequencies without a lookup table.
 */

import Complex from 'complex.js';
import { Note } from 'tonal';

export function hzForNote(name: string, fallback = 440): number {
  const freq = Note.get(name).freq;
  return typeof freq === 'number' && Number.isFinite(freq) ? freq : fallback;
}

export interface Resonator {
  frequency: number;
  q: number;
}

/** |H(jω)| for H(s) = ω0² / (s² + (ω0/Q)s + ω0²). */
export function resonatorResponse(resonator: Resonator, probeHz: number): number {
  const w0 = 2 * Math.PI * Math.max(1e-6, resonator.frequency);
  const q = Math.max(0.05, resonator.q);
  const w = 2 * Math.PI * Math.max(0, probeHz);
  const s = new Complex(0, w);
  const denominator = s.mul(s).add(s.mul(w0 / q)).add(w0 * w0);
  if (denominator.abs() < 1e-18) return 0;
  return new Complex(w0 * w0, 0).div(denominator).abs();
}

/** Classic Plomp-Levelt beating curve, maximal around 0.22 critical bands. */
export function roughnessCurve(criticalBandDistance: number): number {
  const x = Math.max(0, criticalBandDistance);
  return Math.exp(-3.5 * x) - Math.exp(-5.75 * x);
}

/** ERB-like critical bandwidth in Hz. */
export function criticalBandwidth(frequency: number): number {
  return 24.7 * (4.37 * Math.max(20, frequency) / 1000 + 1);
}

/** Pairwise roughness of two pure tones. */
export function toneRoughness(aHz: number, bHz: number): number {
  if (!(aHz > 0) || !(bHz > 0)) return 0;
  const mean = (aHz + bHz) / 2;
  return roughnessCurve(Math.abs(aHz - bHz) / criticalBandwidth(mean));
}

/**
 * Harmonic roughness for a set of fundamentals: partials k·f with amplitude
 * k^-α are summed pairwise. Lower is more consonant.
 */
export function plompLeveltRoughness(
  frequencies: number[],
  options: { partials?: number; rolloff?: number } = {},
): number {
  const partials = Math.max(1, Math.min(24, options.partials ?? 8));
  const rolloff = Math.max(0.2, Math.min(3, options.rolloff ?? 1.2));
  const tones = frequencies.filter((value) => Number.isFinite(value) && value > 0).slice(0, 8);
  let total = 0;
  for (let i = 0; i < tones.length; i++) {
    for (let j = i; j < tones.length; j++) {
      for (let a = 1; a <= partials; a++) {
        for (let b = 1; b <= partials; b++) {
          if (i === j) continue; // roughness is a cross-tone beating effect
          const fa = tones[i] * a;
          const fb = tones[j] * b;
          if (fa > 12000 || fb > 12000) continue;
          total +=
            roughnessCurve(Math.abs(fa - fb) / criticalBandwidth((fa + fb) / 2)) *
            Math.pow(a, -rolloff) *
            Math.pow(b, -rolloff);
        }
      }
    }
  }
  return total;
}

/** Roughness of an interval ratio above a fundamental. */
export function intervalRoughness(ratio: number, fundamental = 220): number {
  return plompLeveltRoughness([fundamental, fundamental * Math.max(1, ratio)]);
}
