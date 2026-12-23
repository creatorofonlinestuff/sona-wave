/**
 * Invertible studio command history.
 *
 * Every studio mutation is modelled as an invertible morphism
 * T: S_t -> S_{t+1} with an exact inverse, stored in a bounded ring buffer
 * (default capacity 32). Undo applies T^-1, redo applies T again.
 */

export interface StudioMorphism<TState> {
  readonly id: string;
  /** Plain-English label shown in the UI, e.g. "Applied warm dusk voicing". */
  readonly label: string;
  readonly timestampMs: number;
  apply(state: TState): TState;
  invert(state: TState): TState;
}

export interface CommandHistorySnapshot<TState> {
  readonly current: TState;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  readonly depth: number;
}

export class InvertibleCommandRingBuffer<TState> {
  private readonly capacity: number;
  private readonly ring: Array<StudioMorphism<TState> | undefined>;
  private head = 0;
  private count = 0;
  private cursor = 0;
  private currentState: TState;

  constructor(initialState: TState, capacity = 32) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('Command ring buffer capacity must be a positive integer.');
    }
    this.capacity = capacity;
    this.ring = new Array<StudioMorphism<TState> | undefined>(capacity);
    this.currentState = initialState;
  }

  get state(): TState {
    return this.currentState;
  }

  get canUndo(): boolean {
    return this.cursor > 0;
  }

  get canRedo(): boolean {
    return this.cursor < this.count;
  }

  get undoLabel(): string | null {
    if (!this.canUndo) return null;
    return this.ring[(this.head + this.cursor - 1) % this.capacity]?.label ?? null;
  }

  get redoLabel(): string | null {
    if (!this.canRedo) return null;
    return this.ring[(this.head + this.cursor) % this.capacity]?.label ?? null;
  }

  /** Apply a morphism, drop an invalidated redo branch and evict the oldest entry when full. */
  execute(morphism: StudioMorphism<TState>): CommandHistorySnapshot<TState> {
    const nextState = morphism.apply(this.currentState);

    for (let offset = this.cursor; offset < this.count; offset++) {
      this.ring[(this.head + offset) % this.capacity] = undefined;
    }
    this.count = this.cursor;

    if (this.count === this.capacity) {
      this.ring[this.head] = undefined;
      this.head = (this.head + 1) % this.capacity;
      this.count--;
      this.cursor--;
    }

    this.ring[(this.head + this.cursor) % this.capacity] = morphism;
    this.count++;
    this.cursor++;
    this.currentState = nextState;
    return this.snapshot();
  }

  undo(): CommandHistorySnapshot<TState> {
    if (!this.canUndo) return this.snapshot();
    const morphism = this.ring[(this.head + this.cursor - 1) % this.capacity];
    if (morphism) {
      this.currentState = morphism.invert(this.currentState);
      this.cursor--;
    }
    return this.snapshot();
  }

  redo(): CommandHistorySnapshot<TState> {
    if (!this.canRedo) return this.snapshot();
    const morphism = this.ring[(this.head + this.cursor) % this.capacity];
    if (morphism) {
      this.currentState = morphism.apply(this.currentState);
      this.cursor++;
    }
    return this.snapshot();
  }

  /** Synchronise with an external state change (for example a URL hash load). */
  reset(nextInitialState: TState): CommandHistorySnapshot<TState> {
    this.ring.fill(undefined);
    this.head = 0;
    this.count = 0;
    this.cursor = 0;
    this.currentState = nextInitialState;
    return this.snapshot();
  }

  snapshot(): CommandHistorySnapshot<TState> {
    return {
      current: this.currentState,
      canUndo: this.canUndo,
      canRedo: this.canRedo,
      undoLabel: this.undoLabel,
      redoLabel: this.redoLabel,
      depth: this.cursor,
    };
  }
}

function defaultClone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Lossless value-snapshot morphism for structural edits: the before slice is
 * captured on first application, so invert restores it exactly.
 */
export function createSliceMorphism<TState, TSlice>(params: {
  id: string;
  label: string;
  select: (state: TState) => TSlice;
  patch: (state: TState, slice: TSlice) => TState;
  nextSlice: TSlice;
  clone?: (slice: TSlice) => TSlice;
}): StudioMorphism<TState> {
  const clone = params.clone ?? defaultClone<TSlice>;
  let capturedBefore: TSlice | null = null;
  const capturedAfter = clone(params.nextSlice);

  return {
    id: params.id,
    label: params.label,
    timestampMs: Date.now(),
    apply(state: TState): TState {
      if (capturedBefore === null) capturedBefore = clone(params.select(state));
      return params.patch(state, clone(capturedAfter));
    },
    invert(state: TState): TState {
      if (capturedBefore === null) return state;
      return params.patch(state, clone(capturedBefore));
    },
  };
}
