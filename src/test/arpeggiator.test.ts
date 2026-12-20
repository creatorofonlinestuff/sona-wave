import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ARP_PARAMS,
  arohaContour,
  avarohaContour,
  buildArpSequence,
  euclideanGates,
  generatePakad,
} from '../lib/arpeggiator';
import { getScale } from '../lib/harmony';

const params = (patch: Partial<typeof DEFAULT_ARP_PARAMS> = {}) => ({
  ...DEFAULT_ARP_PARAMS,
  ...patch,
});

describe('arpeggiator models', () => {
  it('orders chord tones up, down and converging', () => {
    const notes = [60, 64, 67];
    expect(buildArpSequence(notes, params({ steps: 6 })).map((event) => event.midi)).toEqual([
      60, 64, 67, 60, 64, 67,
    ]);
    expect(
      buildArpSequence(notes, params({ mode: 'down', steps: 4 })).map((event) => event.midi),
    ).toEqual([67, 64, 60, 67]);
    expect(
      buildArpSequence([60, 64, 67, 72], params({ mode: 'converge', steps: 4 })).map(
        (event) => event.midi,
      ),
    ).toEqual([60, 72, 64, 67]);
  });

  it('gates a Euclidean polyrhythm evenly', () => {
    const events = buildArpSequence([60, 64, 67], params({ mode: 'euclidean', euclideanPulses: 4, steps: 16 }));
    expect(events).toHaveLength(4);
    expect(events.map((event) => event.step)).toEqual([0, 4, 8, 12]);
  });

  it('layers a second Euclidean pulse for polyrhythm', () => {
    const events = buildArpSequence(
      [60, 64, 67],
      params({ mode: 'euclidean', euclideanPulses: 4, polyPulses: 3, steps: 16 }),
    );
    const primary = euclideanGates(4, 16);
    const secondary = euclideanGates(3, 16);
    const union = primary.flatMap((on, step) => (on || secondary[step] ? [step] : []));
    expect(events.map((event) => event.step)).toEqual(union);
    expect(events.some((event) => event.velocity === 112)).toBe(true);
  });

  it('honours a custom pattern length', () => {
    const events = buildArpSequence([60, 64, 67], params({ steps: 12 }));
    expect(events).toHaveLength(12);
    expect(Math.max(...events.map((event) => event.step))).toBe(11);
  });

  it('builds ascending and descending raga contours', () => {
    const scale = getScale('yaman');
    const aroha = arohaContour(scale, 62);
    const avaroha = avarohaContour(scale, 62);
    expect(aroha).toHaveLength(8);
    expect(aroha[0]).toBe(62);
    expect(avaroha).toEqual([...aroha].reverse());
    expect(aroha.every((midi, index) => index === 0 || midi > aroha[index - 1])).toBe(true);
  });

  it('generates a deterministic pakad inside the raga', () => {
    const scale = getScale('bhairav');
    const a = generatePakad(scale, 62, 3);
    const b = generatePakad(scale, 62, 3);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(5);
    const allowed = new Set(scale.intervals);
    for (const note of a) {
      expect(note.step).toBeGreaterThanOrEqual(0);
      expect(note.step).toBeLessThan(16);
      expect(allowed.has((((note.midi - 62) % 12) + 12) % 12)).toBe(true);
    }
  });
});
