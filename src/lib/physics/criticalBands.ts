/**
 * Critical-band helpers shared by the psychoacoustic and spectral modules.
 *
 * This file is intentionally dependency-free: it is imported by both the
 * Edge-served spectral analyzer and the complex.js resonator module, and the
 * Edge runtime cannot bundle Node-oriented libraries.
 */

/** ERB-like critical bandwidth in Hz (Glasberg-Moore approximation). */
export function criticalBandwidth(frequency: number): number {
  return 24.7 * ((4.37 * Math.max(20, frequency)) / 1000 + 1);
}

/** Classic Plomp-Levelt beating curve, maximal around 0.22 critical bands. */
export function roughnessCurve(criticalBandDistance: number): number {
  const x = Math.max(0, criticalBandDistance);
  return Math.exp(-3.5 * x) - Math.exp(-5.75 * x);
}
