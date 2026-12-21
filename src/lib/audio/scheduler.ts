import { SchedulingGuard, type GuardMetrics } from './workletGuard';

export interface LookaheadState {
  step: number;
  nextTime: number;
}

export interface DueStep {
  step: number;
  time: number;
}

export function collectDueSteps(
  state: LookaheadState,
  now: number,
  lookahead: number,
  stepDurationFor: (step: number) => number,
  totalSteps = 16,
): { steps: DueStep[]; state: LookaheadState } {
  let { step, nextTime } = state;
  const steps: DueStep[] = [];
  let guard = 0;

  while (nextTime < now + lookahead && guard < 256) {
    steps.push({ step, time: nextTime });
    nextTime += Math.max(0.01, stepDurationFor(step));
    step = (step + 1) % totalSteps;
    guard += 1;
  }

  return { steps, state: { step, nextTime } };
}

export class LookaheadScheduler {
  private timer: number | null = null;
  private state: LookaheadState = { step: 0, nextTime: 0 };
  private readonly guard = new SchedulingGuard();

  constructor(
    private readonly getTime: () => number,
    private readonly stepDurationFor: (step: number) => number,
    private readonly onStep: (step: number, time: number) => void,
    private readonly totalSteps = 16,
    private readonly lookahead = 0.12,
    private readonly intervalMs = 25,
  ) {}

  start(): void {
    if (this.timer !== null) return;
    this.state = { step: 0, nextTime: this.getTime() + 0.06 };
    this.tick();
    this.timer = window.setInterval(() => this.tick(), this.intervalMs);
  }

  stop(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  isRunning(): boolean {
    return this.timer !== null;
  }

  /** Latency health of the scheduled steps, for the Studio HUD. */
  getGuardMetrics(): GuardMetrics {
    return this.guard.metrics();
  }

  private tick(): void {
    const now = this.getTime();
    if (this.state.nextTime < now) this.state.nextTime = now;
    const result = collectDueSteps(
      this.state,
      now,
      this.lookahead,
      this.stepDurationFor,
      this.totalSteps,
    );
    this.state = result.state;
    for (const due of result.steps) {
      this.guard.record(due.time, now, { blockDuration: this.lookahead });
      this.onStep(due.step, due.time);
    }
  }
}
