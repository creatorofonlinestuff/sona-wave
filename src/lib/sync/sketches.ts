/**
 * Streaming telemetry sketches: HyperLogLog for distinct-count estimation and
 * Count-Min Sketch for heavy-hitter / per-quality counters. Both are mergeable
 * and bounded-memory, so they can be shipped as small binary blobs.
 */

/** MurmurHash3 (32-bit) with a seed, over UTF-8 bytes. */
export function murmur3(input: string | Uint8Array, seed = 0): number {
  const bytes =
    typeof input === 'string'
      ? (() => {
          const encoded = new TextEncoder().encode(input);
          return encoded;
        })()
      : input;
  const length = bytes.length;
  let h = seed >>> 0;
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  const blockCount = length >> 2;
  for (let block = 0; block < blockCount; block++) {
    const at = block * 4;
    let k = (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;
    k = Math.imul(k, c1) >>> 0;
    k = ((k << 15) | (k >>> 17)) >>> 0;
    k = Math.imul(k, c2) >>> 0;
    h ^= k;
    h = ((h << 13) | (h >>> 19)) >>> 0;
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  let tail = 0;
  const offset = blockCount * 4;
  const remainder = length & 3;
  if (remainder >= 3) tail ^= bytes[offset + 2] << 16;
  if (remainder >= 2) tail ^= bytes[offset + 1] << 8;
  if (remainder >= 1) {
    tail ^= bytes[offset];
    tail = Math.imul(tail, c1) >>> 0;
    tail = ((tail << 15) | (tail >>> 17)) >>> 0;
    tail = Math.imul(tail, c2) >>> 0;
    h ^= tail;
  }
  h ^= length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

export class HyperLogLog {
  readonly precision: number;
  readonly registers: Uint8Array;

  constructor(precision = 14) {
    this.precision = Math.max(4, Math.min(16, Math.round(precision)));
    this.registers = new Uint8Array(1 << this.precision);
  }

  add(value: string | number): void {
    const hash = murmur3(String(value), 0x9747b28c);
    const index = hash >>> (32 - this.precision);
    const remaining = (hash << this.precision) | (1 << (this.precision - 1));
    const rank = Math.clz32(remaining) + 1;
    if (rank > this.registers[index]) this.registers[index] = rank;
  }

  merge(other: HyperLogLog): void {
    const length = Math.min(this.registers.length, other.registers.length);
    for (let i = 0; i < length; i++) {
      if (other.registers[i] > this.registers[i]) this.registers[i] = other.registers[i];
    }
  }

  count(): number {
    const m = this.registers.length;
    const alpha = m === 16 ? 0.673 : m === 32 ? 0.697 : m === 64 ? 0.709 : 0.7213 / (1 + 1.079 / m);
    let sum = 0;
    let zeros = 0;
    for (let i = 0; i < m; i++) {
      sum += Math.pow(2, -this.registers[i]);
      if (this.registers[i] === 0) zeros += 1;
    }
    let estimate = (alpha * m * m) / sum;
    if (estimate <= 2.5 * m && zeros > 0) {
      estimate = m * Math.log(m / zeros);
    } else if (estimate > (1 / 30) * 4294967296) {
      estimate = -4294967296 * Math.log(1 - estimate / 4294967296);
    }
    return estimate;
  }

  toBytes(): Uint8Array {
    const out = new Uint8Array(1 + this.registers.length);
    out[0] = this.precision;
    out.set(this.registers, 1);
    return out;
  }

  static fromBytes(bytes: Uint8Array): HyperLogLog {
    const sketch = new HyperLogLog(bytes[0] || 14);
    sketch.registers.set(bytes.subarray(1, 1 + sketch.registers.length));
    return sketch;
  }
}

export class CountMinSketch {
  readonly width: number;
  readonly depth: number;
  readonly counters: Uint32Array;
  private events = 0;

  constructor(width = 2048, depth = 5) {
    this.width = Math.max(8, Math.round(width));
    this.depth = Math.max(1, Math.round(depth));
    this.counters = new Uint32Array(this.width * this.depth);
  }

  private hashes(key: string): number[] {
    const out: number[] = [];
    for (let row = 0; row < this.depth; row++) {
      out.push(murmur3(key, Math.imul(row + 1, 0x9e3779b1)) % this.width);
    }
    return out;
  }

  add(key: string, count = 1): void {
    if (count <= 0) return;
    const columns = this.hashes(key);
    for (let row = 0; row < this.depth; row++) {
      this.counters[columns[row] * this.depth + row] += count;
    }
    this.events += count;
  }

  /** Conservative update: only the minimum counter row is incremented. */
  addConservative(key: string, count = 1): void {
    const columns = this.hashes(key);
    let minimum = Number.POSITIVE_INFINITY;
    for (let row = 0; row < this.depth; row++) {
      minimum = Math.min(minimum, this.counters[columns[row] * this.depth + row]);
    }
    for (let row = 0; row < this.depth; row++) {
      const at = columns[row] * this.depth + row;
      if (this.counters[at] <= minimum + count) this.counters[at] += count;
    }
    this.events += count;
  }

  estimate(key: string): number {
    const columns = this.hashes(key);
    let minimum = Number.POSITIVE_INFINITY;
    for (let row = 0; row < this.depth; row++) {
      minimum = Math.min(minimum, this.counters[columns[row] * this.depth + row]);
    }
    return minimum === Number.POSITIVE_INFINITY ? 0 : minimum;
  }

  merge(other: CountMinSketch): void {
    if (other.width !== this.width || other.depth !== this.depth) return;
    for (let i = 0; i < this.counters.length; i++) this.counters[i] += other.counters[i];
    this.events += other.events;
  }

  decay(factor = 0.5): void {
    for (let i = 0; i < this.counters.length; i++) {
      this.counters[i] = Math.floor(this.counters[i] * factor);
    }
    this.events = Math.floor(this.events * factor);
  }

  get total(): number {
    return this.events;
  }

  toBytes(): Uint8Array {
    const out = new Uint8Array(8 + this.counters.length * 4);
    const view = new DataView(out.buffer);
    view.setUint32(0, this.width, true);
    view.setUint32(4, this.depth, true);
    for (let i = 0; i < this.counters.length; i++) view.setUint32(8 + i * 4, this.counters[i], true);
    return out;
  }

  static fromBytes(bytes: Uint8Array): CountMinSketch {
    if (bytes.length < 8) return new CountMinSketch();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(0, true);
    const depth = view.getUint32(4, true);
    const sketch = new CountMinSketch(width, depth);
    for (let i = 0; i < sketch.counters.length && 8 + i * 4 + 4 <= bytes.length; i++) {
      sketch.counters[i] = view.getUint32(8 + i * 4, true);
    }
    return sketch;
  }
}

export interface TelemetrySnapshot {
  uniqueListeners: number;
  totalEvents: number;
  topBitrate: { bitrate: string; count: number } | null;
}

/** Bounded-memory stream telemetry: unique listeners + per-bitrate counters. */
export class StreamTelemetry {
  readonly listeners: HyperLogLog;
  readonly bitrates: CountMinSketch;
  private events = 0;
  private lastBitrate: string | null = null;

  constructor(listenerPrecision = 12, width = 1024, depth = 4) {
    this.listeners = new HyperLogLog(listenerPrecision);
    this.bitrates = new CountMinSketch(width, depth);
  }

  record(listenerId: string, bitrate: number, bytes = 0): void {
    this.listeners.add(listenerId);
    const key = String(Math.round(bitrate));
    this.bitrates.addConservative(key, Math.max(1, bytes));
    this.lastBitrate = key;
    this.events += 1;
  }

  snapshot(): TelemetrySnapshot {
    return {
      uniqueListeners: Math.round(this.listeners.count()),
      totalEvents: this.events,
      topBitrate: this.lastBitrate
        ? { bitrate: this.lastBitrate, count: this.bitrates.estimate(this.lastBitrate) }
        : null,
    };
  }

  merge(other: StreamTelemetry): void {
    this.listeners.merge(other.listeners);
    this.bitrates.merge(other.bitrates);
    this.events += other.events;
  }
}
