import { describe, expect, it } from 'vitest';
import { collectDueSteps } from '../lib/audio/scheduler';

describe('lookahead scheduling', () => {
  it('collects every step inside the lookahead window exactly once', () => {
    const result = collectDueSteps({ step: 0, nextTime: 0 }, 0, 0.3, () => 0.1);
    expect(result.steps.map((due) => due.time)).toEqual([0, 0.1, 0.2]);
    expect(result.steps.map((due) => due.step)).toEqual([0, 1, 2]);
    expect(result.state.nextTime).toBeCloseTo(0.3, 8);
    expect(result.state.step).toBe(3);
  });

  it('carries state across calls without drift or duplicates', () => {
    const first = collectDueSteps({ step: 0, nextTime: 0 }, 0, 0.25, () => 0.1);
    const second = collectDueSteps(first.state, 0.22, 0.2, () => 0.1);
    const times = [...first.steps, ...second.steps].map((due) => due.time);
    expect(times).toHaveLength(5);
    [0, 0.1, 0.2, 0.3, 0.4].forEach((expected, index) =>
      expect(times[index]).toBeCloseTo(expected, 6),
    );
    expect(new Set(times).size).toBe(times.length);
  });

  it('honours swing-dependent step durations', () => {
    const result = collectDueSteps({ step: 0, nextTime: 0 }, 0, 0.55, (step) =>
      step % 2 === 0 ? 0.15 : 0.1,
    );
    const times = result.steps.map((due) => due.time);
    expect(times).toHaveLength(5);
    [0, 0.15, 0.25, 0.4, 0.5].forEach((expected, index) =>
      expect(times[index]).toBeCloseTo(expected, 6),
    );
  });

  it('wraps around the bar', () => {
    const result = collectDueSteps({ step: 15, nextTime: 0 }, 0, 0.12, () => 0.1);
    expect(result.steps.map((due) => due.step)).toEqual([15, 0]);
  });
});
