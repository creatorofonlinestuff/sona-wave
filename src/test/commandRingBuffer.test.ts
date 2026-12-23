import { describe, expect, it } from 'vitest';
import {
  InvertibleCommandRingBuffer,
  createSliceMorphism,
} from '../lib/studio/commandRingBuffer';

describe('InvertibleCommandRingBuffer', () => {
  it('executes, undoes and redoes losslessly', () => {
    const history = new InvertibleCommandRingBuffer<number>(10, 8);
    history.execute({
      id: 'inc',
      label: 'Add one',
      timestampMs: 1,
      apply: (n) => n + 1,
      invert: (n) => n - 1,
    });

    expect(history.state).toBe(11);
    expect(history.undoLabel).toBe('Add one');
    expect(history.undo().current).toBe(10);
    expect(history.redo().current).toBe(11);
  });

  it('evicts the oldest command at capacity', () => {
    const history = new InvertibleCommandRingBuffer<number>(0, 3);
    for (let i = 1; i <= 5; i++) {
      history.execute({
        id: `inc_${i}`,
        label: `Step ${i}`,
        timestampMs: i,
        apply: (n) => n + 1,
        invert: (n) => n - 1,
      });
    }

    expect(history.state).toBe(5);
    history.undo();
    history.undo();
    history.undo();
    expect(history.state).toBe(2);
    expect(history.canUndo).toBe(false);
  });

  it('truncates the redo branch after a new command', () => {
    const history = new InvertibleCommandRingBuffer<number>(0, 8);
    const morphism = (id: string, delta: number) => ({
      id,
      label: id,
      timestampMs: 1,
      apply: (n: number) => n + delta,
      invert: (n: number) => n - delta,
    });

    history.execute(morphism('a', 1));
    history.execute(morphism('b', 2));
    history.undo();
    expect(history.canRedo).toBe(true);

    history.execute(morphism('c', 5));
    expect(history.state).toBe(6);
    expect(history.canRedo).toBe(false);
  });

  it('resets history when external state is loaded', () => {
    const history = new InvertibleCommandRingBuffer<number>(0, 4);
    history.execute({
      id: 'inc',
      label: 'Add one',
      timestampMs: 1,
      apply: (n) => n + 1,
      invert: (n) => n - 1,
    });
    const snapshot = history.reset(42);
    expect(snapshot.current).toBe(42);
    expect(snapshot.canUndo).toBe(false);
    expect(snapshot.canRedo).toBe(false);
  });

  it('captures slice snapshots so invert restores the exact before state', () => {
    interface State {
      notes: number[];
      gain: number;
    }
    const initial: State = { notes: [60, 64], gain: -3 };
    const morphism = createSliceMorphism<State, number[]>({
      id: 'voices',
      label: 'Warm voicing',
      select: (state) => state.notes,
      patch: (state, notes) => ({ ...state, notes }),
      nextSlice: [55, 59, 62],
    });

    const history = new InvertibleCommandRingBuffer<State>(initial, 8);
    history.execute(morphism);
    expect(history.state.notes).toEqual([55, 59, 62]);
    history.undo();
    expect(history.state).toEqual(initial);
  });
});
