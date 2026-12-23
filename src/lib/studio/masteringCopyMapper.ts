/**
 * Plain-English copy for the multi-device balance and masking results.
 *
 * Everything the musician reads lives here: no signal-processing or
 * psychoacoustic vocabulary leaks out of the physics modules.
 */

import type {
  FrequencyCollision,
  MinimaxMasteringResult,
  PlaybackDeviceId,
  StemRole,
} from '../physics/psychoacousticMastering';

const ROLE_LABELS: Record<StemRole, string> = {
  lead: 'Lead voice',
  harmony: 'Chords and keys',
  bass: 'Bass and drone',
  percussion: 'Rhythm and drums',
};

const DEVICE_LABELS: Record<PlaybackDeviceId, string> = {
  phone: 'Phone speaker',
  earbuds: 'Earbuds',
  laptop: 'Laptop',
  car: 'Car stereo',
  studio: 'Studio reference',
};

function describeFrequencyZone(hz: number): string {
  if (hz < 180) return 'deep low end';
  if (hz < 450) return 'warm low-mids';
  if (hz < 1400) return 'center midrange';
  if (hz < 3800) return 'upper presence';
  return 'top air and shimmer';
}

export function formatCollisionCallout(collision: FrequencyCollision): {
  title: string;
  actionLabel: string;
} {
  const masker = ROLE_LABELS[collision.maskerRole];
  const masked = ROLE_LABELS[collision.maskedRole].toLowerCase();
  const zone = describeFrequencyZone(collision.centerHz);

  return {
    title: `${masker} crowds the ${masked} in the ${zone} around bar ${collision.suggestedBar}`,
    actionLabel: 'Carve space automatically',
  };
}

export function formatDeviceConsistencySummary(result: MinimaxMasteringResult): {
  badgeText: string;
  headline: string;
  weakestDeviceLabel: string;
  shineButtonLabel: string;
} {
  const devices: PlaybackDeviceId[] = ['phone', 'earbuds', 'laptop', 'car'];
  let weakest: PlaybackDeviceId = 'phone';
  let highestDrift = -1.0;

  for (const d of devices) {
    const drift = result.optimizedDeviceDrift[d];
    if (drift > highestDrift) {
      highestDrift = drift;
      weakest = d;
    }
  }

  const weakestName = DEVICE_LABELS[weakest];

  if (result.consistencyScore >= 85) {
    return {
      badgeText: `Balance score ${result.consistencyScore}/100 · Translates everywhere`,
      headline: 'Your mix holds its warmth and clarity across small speakers and headphones.',
      weakestDeviceLabel: `Closest watch: ${weakestName}`,
      shineButtonLabel: 'Refresh balance across devices',
    };
  }

  if (result.consistencyScore >= 65) {
    return {
      badgeText: `Balance score ${result.consistencyScore}/100 · Ready to polish`,
      headline: `Small adjustments will keep the low end audible on ${weakestName.toLowerCase()}.`,
      weakestDeviceLabel: `Needs lift on: ${weakestName}`,
      shineButtonLabel: 'Make it shine on every speaker',
    };
  }

  return {
    badgeText: `Balance score ${result.consistencyScore}/100 · Speaker mismatch`,
    headline: `${weakestName} loses the foundation of your take without gentle upper warmth.`,
    weakestDeviceLabel: `Biggest drop on: ${weakestName}`,
    shineButtonLabel: 'Balance and carve space now',
  };
}
