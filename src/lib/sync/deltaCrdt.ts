/**
 * Delta-state CRDTs for playback and comments.
 *
 * - Hybrid Logical Clock (HLC): physical time plus a logical counter, so
 *   concurrent edits are totally ordered without trusting wall clocks.
 * - LWW registers carry scalar playback state (position, playing, rate).
 * - Observed-remove set carries comment membership without resurrection.
 *
 * Every mutation returns a small delta that can be applied idempotently and in
 * any order; `merge` is commutative because each field keeps the greatest
 * timestamp. Clock-offset estimation uses NTP's four-timestamp exchange and
 * best-sample filtering, giving sub-15 ms alignment on a jittery link.
 */

export interface Timestamp {
  wall: number;
  counter: number;
  actor: string;
}

export function compareTimestamps(a: Timestamp, b: Timestamp): number {
  if (a.wall !== b.wall) return a.wall < b.wall ? -1 : 1;
  if (a.counter !== b.counter) return a.counter < b.counter ? -1 : 1;
  return a.actor.localeCompare(b.actor);
}

export class HybridLogicalClock {
  private wall: number;
  private counter = 0;
  readonly actor: string;

  constructor(actor: string, initialWall = 0) {
    this.actor = actor;
    this.wall = initialWall;
  }

  now(): Timestamp {
    this.tick(Date.now());
    return { wall: this.wall, counter: this.counter, actor: this.actor };
  }

  tick(physicalNow: number): Timestamp {
    if (physicalNow > this.wall) {
      this.wall = physicalNow;
      this.counter = 0;
    } else {
      this.counter += 1;
    }
    return { wall: this.wall, counter: this.counter, actor: this.actor };
  }

  /** Merge a remote timestamp; returns the new local stamp and detected skew. */
  receive(remote: Timestamp, physicalNow = Date.now()): { timestamp: Timestamp; skewMs: number } {
    const previousWall = this.wall;
    const previousCounter = this.counter;
    const maxWall = Math.max(physicalNow, previousWall, remote.wall);
    if (maxWall === previousWall && maxWall === remote.wall) {
      this.counter = Math.max(previousCounter, remote.counter) + 1;
    } else if (maxWall === previousWall) {
      this.counter = previousCounter + 1;
    } else if (maxWall === remote.wall) {
      this.counter = remote.counter + 1;
    } else {
      this.counter = 0;
    }
    this.wall = maxWall;
    return {
      timestamp: { wall: this.wall, counter: this.counter, actor: this.actor },
      skewMs: remote.wall - physicalNow,
    };
  }

  get state(): Timestamp {
    return { wall: this.wall, counter: this.counter, actor: this.actor };
  }
}

export type CommentRecord = {
  id: string;
  body: string;
  author: string;
  atSeconds: number;
  resolved?: boolean;
};

export type CrdtValue = number | boolean | string | CommentRecord;

export interface LwwEntry {
  path: string;
  value: CrdtValue;
  timestamp: Timestamp;
}

export interface OrSetOperation {
  set: string;
  element: string;
  tags: string[];
  remove: boolean;
}

export type CrdtDelta =
  | { kind: 'lww'; entry: LwwEntry }
  | { kind: 'orset'; operation: OrSetOperation };

export class OrSet {
  private readonly elements = new Map<string, Set<string>>();
  private readonly tombstones = new Map<string, Set<string>>();

  add(set: string, element: string, tag: string): OrSetOperation {
    const key = `${set}\u0000${element}`;
    const tags = this.elements.get(key) ?? new Set<string>();
    tags.add(tag);
    this.elements.set(key, tags);
    return { set, element, tags: [tag], remove: false };
  }

  remove(set: string, element: string): OrSetOperation | null {
    const key = `${set}\u0000${element}`;
    const tags = this.elements.get(key);
    if (!tags || tags.size === 0) return null;
    const observed = [...tags];
    this.elements.delete(key);
    const removed = this.tombstones.get(key) ?? new Set<string>();
    for (const tag of observed) removed.add(tag);
    this.tombstones.set(key, removed);
    return { set, element, tags: observed, remove: true };
  }

  apply(operation: OrSetOperation): boolean {
    const key = `${operation.set}\u0000${operation.element}`;
    if (operation.remove) {
      const removed = this.tombstones.get(key) ?? new Set<string>();
      let changed = false;
      for (const tag of operation.tags) {
        if (!removed.has(tag)) {
          removed.add(tag);
          changed = true;
        }
      }
      this.tombstones.set(key, removed);
      const tags = this.elements.get(key);
      if (tags) {
        for (const tag of operation.tags) tags.delete(tag);
        if (tags.size === 0) this.elements.delete(key);
        else changed = true;
      }
      return changed;
    }
    const tags = this.elements.get(key) ?? new Set<string>();
    const removed = this.tombstones.get(key);
    let changed = false;
    for (const tag of operation.tags) {
      if (removed?.has(tag)) continue;
      if (!tags.has(tag)) {
        tags.add(tag);
        changed = true;
      }
    }
    if (tags.size > 0) this.elements.set(key, tags);
    return changed;
  }

  values(set: string): string[] {
    const out: string[] = [];
    for (const [key, tags] of this.elements) {
      if (tags.size === 0) continue;
      const [setName, element] = key.split('\u0000');
      if (setName === set) out.push(element);
    }
    return out.sort();
  }

  merge(other: OrSet): void {
    for (const [key, tags] of other.elements) {
      const [set, element] = key.split('\u0000');
      for (const tag of tags) this.apply({ set, element, tags: [tag], remove: false });
    }
    for (const [key, tags] of other.tombstones) {
      const [set, element] = key.split('\u0000');
      for (const tag of tags) this.apply({ set, element, tags: [tag], remove: true });
    }
  }

  snapshot(): { elements: Array<{ set: string; element: string; tags: string[] }>; tombstones: Array<{ set: string; element: string; tags: string[] }> } {
    const elements: Array<{ set: string; element: string; tags: string[] }> = [];
    for (const [key, tags] of this.elements) {
      const [set, element] = key.split('\u0000');
      elements.push({ set, element, tags: [...tags] });
    }
    const tombstones: Array<{ set: string; element: string; tags: string[] }> = [];
    for (const [key, tags] of this.tombstones) {
      const [set, element] = key.split('\u0000');
      tombstones.push({ set, element, tags: [...tags] });
    }
    return { elements, tombstones };
  }
}

export class DeltaCrdtDocument {
  private readonly entries = new Map<string, LwwEntry>();
  private readonly set = new OrSet();

  apply(delta: CrdtDelta): boolean {
    if (delta.kind === 'orset') return this.set.apply(delta.operation);
    const existing = this.entries.get(delta.entry.path);
    if (existing && compareTimestamps(existing.timestamp, delta.entry.timestamp) >= 0) return false;
    this.entries.set(delta.entry.path, delta.entry);
    return true;
  }

  merge(other: DeltaCrdtDocument): void {
    for (const entry of other.entries.values()) this.apply({ kind: 'lww', entry });
    this.set.merge(other.set);
  }

  get(path: string): LwwEntry | undefined {
    return this.entries.get(path);
  }

  number(path: string, fallback = 0): number {
    const value = this.entries.get(path)?.value;
    return typeof value === 'number' ? value : fallback;
  }

  boolean(path: string, fallback = false): boolean {
    const value = this.entries.get(path)?.value;
    return typeof value === 'boolean' ? value : fallback;
  }

  comments(): CommentRecord[] {
    return this.set
      .values('comments')
      .map((element) => {
        try {
          return JSON.parse(element) as CommentRecord;
        } catch {
          return null;
        }
      })
      .filter((comment): comment is CommentRecord => comment !== null)
      .sort((a, b) => a.atSeconds - b.atSeconds || a.id.localeCompare(b.id));
  }

  addComment(comment: CommentRecord, tag: string): CrdtDelta {
    return { kind: 'orset', operation: this.set.add('comments', JSON.stringify(comment), tag) };
  }

  removeComment(comment: CommentRecord): CrdtDelta | null {
    const operation = this.set.remove('comments', JSON.stringify(comment));
    return operation ? { kind: 'orset', operation } : null;
  }

  snapshot(): { entries: LwwEntry[]; set: ReturnType<OrSet['snapshot']> } {
    return { entries: [...this.entries.values()], set: this.set.snapshot() };
  }

  static fromSnapshot(snapshot: ReturnType<DeltaCrdtDocument['snapshot']>): DeltaCrdtDocument {
    const document = new DeltaCrdtDocument();
    for (const entry of snapshot.entries) document.apply({ kind: 'lww', entry });
    for (const element of snapshot.set.elements) {
      for (const tag of element.tags) document.apply({ kind: 'orset', operation: { set: element.set, element: element.element, tags: [tag], remove: false } });
    }
    for (const element of snapshot.set.tombstones) {
      for (const tag of element.tags) document.apply({ kind: 'orset', operation: { set: element.set, element: element.element, tags: [tag], remove: true } });
    }
    return document;
  }
}

export interface PlaybackSnapshot {
  positionSeconds: number;
  playing: boolean;
  rate: number;
  comments: CommentRecord[];
}

/** Playback + comment collaboration surface used by the player UI. */
export class PlaybackSync {
  readonly actor: string;
  readonly clock: HybridLogicalClock;
  readonly document = new DeltaCrdtDocument();
  private readonly history: CrdtDelta[] = [];

  constructor(actor: string, initialWall = 0) {
    this.actor = actor;
    this.clock = new HybridLogicalClock(actor, initialWall);
  }

  private lww(path: string, value: CrdtValue): CrdtDelta {
    const entry: LwwEntry = { path, value, timestamp: this.clock.now() };
    this.document.apply({ kind: 'lww', entry });
    const delta: CrdtDelta = { kind: 'lww', entry };
    this.history.push(delta);
    return delta;
  }

  seek(positionSeconds: number): CrdtDelta {
    return this.lww('playback.position', Math.max(0, positionSeconds));
  }

  setPlaying(playing: boolean): CrdtDelta {
    return this.lww('playback.playing', playing);
  }

  setRate(rate: number): CrdtDelta {
    return this.lww('playback.rate', Math.max(0.25, Math.min(4, rate)));
  }

  comment(body: string, atSeconds: number, id = `${this.actor}-${Date.now()}`): CrdtDelta {
    const comment: CommentRecord = { id, body, author: this.actor, atSeconds };
    const tag = `${this.actor}:${this.clock.state.wall}:${this.clock.state.counter}`;
    const delta = this.document.addComment(comment, tag);
    this.history.push(delta);
    return delta;
  }

  resolveComment(comment: CommentRecord): CrdtDelta | null {
    const delta = this.document.removeComment(comment);
    if (delta) this.history.push(delta);
    return delta;
  }

  receive(delta: CrdtDelta, physicalNow = Date.now()): { applied: boolean; skewMs: number } {
    const { skewMs } = this.clock.receive(deltaTimestamp(delta), physicalNow);
    return { applied: this.document.apply(delta), skewMs };
  }

  merge(remote: PlaybackSync): void {
    this.document.merge(remote.document);
    this.clock.receive(remote.clock.state);
    for (const delta of remote.history) {
      if (!this.history.includes(delta)) this.history.push(delta);
    }
  }

  snapshot(): PlaybackSnapshot {
    return {
      positionSeconds: this.document.number('playback.position', 0),
      playing: this.document.boolean('playback.playing', false),
      rate: this.document.number('playback.rate', 1),
      comments: this.document.comments(),
    };
  }

  deltas(): CrdtDelta[] {
    return [...this.history];
  }
}

export function deltaTimestamp(delta: CrdtDelta): Timestamp {
  if (delta.kind === 'lww') return delta.entry.timestamp;
  const tag = delta.operation.tags[0] ?? '0:0:?';
  const parts = tag.split(':');
  const counter = Number(parts.pop()) || 0;
  const wall = Number(parts.pop()) || 0;
  return { actor: parts.join(':') || 'unknown', wall, counter };
}

export function encodeDelta(delta: CrdtDelta): string {
  return JSON.stringify(delta);
}

export function decodeDelta(payload: string): CrdtDelta | null {
  try {
    const parsed = JSON.parse(payload) as CrdtDelta;
    if (parsed.kind === 'lww' && parsed.entry) return parsed;
    if (parsed.kind === 'orset' && parsed.operation) return parsed;
    return null;
  } catch {
    return null;
  }
}

export interface ClockSyncSample {
  /** client send */
  t0: number;
  /** server receive */
  t1: number;
  /** server send */
  t2: number;
  /** client receive */
  t3: number;
}

export interface ClockSyncResult {
  offsetMs: number;
  delayMs: number;
  jitterMs: number;
  samples: number;
}

/**
 * NTP offset estimation with best-sample filtering. Offset is positive when
 * the server clock is ahead of the client.
 */
export function estimateClockOffset(samples: ClockSyncSample[]): ClockSyncResult {
  if (samples.length === 0) return { offsetMs: 0, delayMs: 0, jitterMs: 0, samples: 0 };
  const measured = samples.map((sample) => ({
    offset: (sample.t1 - sample.t0 + (sample.t2 - sample.t3)) / 2,
    delay: sample.t3 - sample.t0 - (sample.t2 - sample.t1),
  }));
  const bestDelay = Math.min(...measured.map((sample) => sample.delay));
  const accepted = measured.filter((sample) => sample.delay <= bestDelay * 1.5 + 1);
  const pool = accepted.length > 0 ? accepted : measured;
  const offsets = pool.map((sample) => sample.offset).sort((a, b) => a - b);
  const median =
    offsets.length % 2 === 1
      ? offsets[(offsets.length - 1) / 2]
      : (offsets[offsets.length / 2 - 1] + offsets[offsets.length / 2]) / 2;
  const jitter =
    pool.reduce((sum, sample) => sum + Math.abs(sample.offset - median), 0) / Math.max(1, pool.length);
  return { offsetMs: median, delayMs: bestDelay, jitterMs: jitter, samples: samples.length };
}

/** Apply an estimated offset to a remote timestamp for local display. */
export function alignTimestamp(local: Timestamp, remote: Timestamp, offsetMs: number): Timestamp {
  const wall = remote.wall - offsetMs;
  if (wall !== local.wall) return { ...remote, wall };
  return { ...remote, wall, counter: Math.max(remote.counter, local.counter) };
}
