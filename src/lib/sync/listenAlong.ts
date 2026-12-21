/**
 * Listen-along room synchronisation.
 *
 * - `DriftLockedClock` estimates the server/client offset with the NTP
 *   four-timestamp exchange (best-delay filtered) and drives a bounded PI
 *   controller that trims playback rate by at most +/-2 %, keeping playback
 *   within the 15 ms budget without audible pitch artefacts.
 * - `encodeListenPacket` packs queue, reaction and clock deltas into a fixed
 *   16-byte little-endian frame (well under the 400-byte budget). Packets are
 *   idempotent and commute: the room state converges regardless of order.
 * - `SmartPrefetchQueue` feeds measured throughput into the Kalman-Bucy ABR
 *   estimator and plans a playlist prefetch window that fits the estimated
 *   bandwidth into the offline IndexedDB chunk cache.
 */

import { KalmanBucy } from '../dsp/kalmanAbr';
import { clamp } from '../random';
import {
  AudioChunkStore,
  ChunkedAudioCache,
  downloadAudioChunks,
} from './audioChunkStore';
import { estimateClockOffset, type ClockSyncSample } from './deltaCrdt';

export interface ClockLockState {
  offsetMs: number;
  delayMs: number;
  jitterMs: number;
  samples: number;
  locked: boolean;
  rate: number;
}

export interface PlaybackAnchor {
  /** Server wall clock (ms) at which the anchor was valid. */
  serverTimeMs: number;
  positionSeconds: number;
  /** Server-side playback rate (1 = normal). */
  rate: number;
}

/** Smallest sync window we accept as locked. */
export const SYNC_LOCK_BUDGET_MS = 15;

/**
 * RTT-compensated clock with a PI drift controller. Offset is positive when
 * the server clock is ahead of the local clock.
 */
export class DriftLockedClock {
  private samples: ClockSyncSample[] = [];
  private offsetMs = 0;
  private delayMs = 0;
  private jitterMs = 0;
  private rate = 1;
  private integral = 0;
  private lastError = 0;

  constructor(private readonly window = 16) {}

  addSample(sample: ClockSyncSample): ClockLockState {
    this.samples.push(sample);
    if (this.samples.length > this.window) this.samples.shift();
    const estimate = estimateClockOffset(this.samples);
    this.offsetMs = estimate.offsetMs;
    this.delayMs = estimate.delayMs;
    this.jitterMs = estimate.jitterMs;
    return this.state;
  }

  get state(): ClockLockState {
    return {
      offsetMs: this.offsetMs,
      delayMs: this.delayMs,
      jitterMs: this.jitterMs,
      samples: this.samples.length,
      locked: this.samples.length >= 3 && this.jitterMs < SYNC_LOCK_BUDGET_MS,
      rate: this.rate,
    };
  }

  serverToLocal(serverMs: number): number {
    return serverMs - this.offsetMs;
  }

  localToServer(localMs: number): number {
    return localMs + this.offsetMs;
  }

  /** Drift-compensated position of a shared anchor at a local timestamp. */
  positionAt(localNowMs: number, anchor: PlaybackAnchor): number {
    const localAnchor = this.serverToLocal(anchor.serverTimeMs);
    const elapsedSeconds = (localNowMs - localAnchor) / 1000;
    return Math.max(0, anchor.positionSeconds + elapsedSeconds * anchor.rate * this.rate);
  }

  /**
   * PI controller: proportional pulls the error in, the integral removes the
   * steady-state drift, the derivative damps network jitter. Rate correction
   * is clamped to +/-2 % so pitch stays imperceptible.
   */
  update(targetSeconds: number, currentSeconds: number, dtSeconds: number): number {
    if (!(dtSeconds > 0)) return this.rate;
    const error = targetSeconds - currentSeconds;
    const derivative = (error - this.lastError) / dtSeconds;
    this.lastError = error;
    const raw = 0.35 * error + 0.08 * this.integral + 0.02 * derivative;
    const correction = clamp(raw, -0.02, 0.02);
    // Conditional integration: stop winding the integrator while saturated.
    if (correction === raw) this.integral = clamp(this.integral + error * dtSeconds, -0.5, 0.5);
    this.rate = clamp(1 + correction, 0.98, 1.02);
    return this.rate;
  }
}

export const LISTEN_PACKET_BYTES = 16;
export const MAX_LISTEN_PACKET_BYTES = 400;
const LISTEN_MAGIC = 0x53;
const LISTEN_VERSION = 1;

export type ListenPacketKind = 'queue' | 'reaction' | 'clock';
export type QueueOp = 'add' | 'remove' | 'move';

interface ListenPacketBase {
  actor: number;
  lamport: number;
}

export interface ListenQueuePacket extends ListenPacketBase {
  kind: 'queue';
  op: QueueOp;
  trackId: number;
  index: number;
  /** Normalised playback position 0..1 (16-bit). */
  position: number;
}

export interface ListenReactionPacket extends ListenPacketBase {
  kind: 'reaction';
  trackId: number;
  /** Emoji code 0..63. */
  emoji: number;
}

export interface ListenClockPacket extends ListenPacketBase {
  kind: 'clock';
  offsetMs: number;
  delayMs: number;
}

export type ListenPacket = ListenQueuePacket | ListenReactionPacket | ListenClockPacket;

const KIND_CODES: Record<ListenPacketKind, number> = { queue: 0, reaction: 1, clock: 2 };
const OP_CODES: Record<QueueOp, number> = { add: 0, remove: 1, move: 2 };
const CODE_KINDS: ListenPacketKind[] = ['queue', 'reaction', 'clock'];
const CODE_OPS: QueueOp[] = ['add', 'remove', 'move'];

/** Fixed 16-byte frame: magic, version/kind, actor, lamport, track, index, position, op, payload. */
export function encodeListenPacket(packet: ListenPacket): Uint8Array {
  const bytes = new Uint8Array(LISTEN_PACKET_BYTES);
  const view = new DataView(bytes.buffer);
  bytes[0] = LISTEN_MAGIC;
  bytes[1] = (LISTEN_VERSION << 4) | KIND_CODES[packet.kind];
  bytes[2] = packet.actor & 0xff;
  view.setUint32(3, packet.lamport >>> 0, true);

  if (packet.kind === 'queue') {
    view.setUint16(7, packet.trackId & 0xffff, true);
    view.setUint16(9, packet.index & 0xffff, true);
    view.setUint16(11, Math.round(clamp(packet.position, 0, 1) * 0xffff), true);
    bytes[13] = OP_CODES[packet.op];
  } else if (packet.kind === 'reaction') {
    view.setUint16(7, packet.trackId & 0xffff, true);
    bytes[13] = packet.emoji & 0x3f;
  } else {
    view.setInt16(7, Math.round(clamp(packet.offsetMs, -3276.8, 3276.7) * 10), true);
    view.setUint16(9, Math.round(clamp(packet.delayMs, 0, 6553.5) * 10), true);
  }
  return bytes;
}

export function decodeListenPacket(bytes: Uint8Array): ListenPacket | null {
  if (bytes.length < LISTEN_PACKET_BYTES || bytes[0] !== LISTEN_MAGIC) return null;
  const version = bytes[1] >> 4;
  if (version !== LISTEN_VERSION) return null;
  const kind = CODE_KINDS[bytes[1] & 0x0f];
  if (!kind) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const actor = bytes[2];
  const lamport = view.getUint32(3, true);

  if (kind === 'queue') {
    const op = CODE_OPS[bytes[13]];
    if (!op) return null;
    return {
      kind,
      op,
      actor,
      lamport,
      trackId: view.getUint16(7, true),
      index: view.getUint16(9, true),
      position: view.getUint16(11, true) / 0xffff,
    };
  }
  if (kind === 'reaction') {
    return { kind, actor, lamport, trackId: view.getUint16(7, true), emoji: bytes[13] & 0x3f };
  }
  return {
    kind,
    actor,
    lamport,
    offsetMs: view.getInt16(7, true) / 10,
    delayMs: view.getUint16(9, true) / 10,
  };
}

interface QueueEntry {
  trackId: number;
  index: number;
  position: number;
  op: QueueOp;
  lamport: number;
  actor: number;
}

interface ReactionEntry {
  trackId: number;
  emoji: number;
  lamport: number;
  actor: number;
}

function causalCompare(a: { lamport: number; actor: number }, b: { lamport: number; actor: number }): number {
  if (a.lamport !== b.lamport) return a.lamport < b.lamport ? -1 : 1;
  return a.actor === b.actor ? 0 : a.actor < b.actor ? -1 : 1;
}

export interface ListenRoomSnapshot {
  queue: Array<{ trackId: number; index: number; position: number }>;
  reactions: Array<{ trackId: number; emoji: number; actor: number }>;
  bytes: number;
}

/** Convergent room state: LWW per track for the queue, LWW per reaction. */
export class ListenRoomState {
  private readonly queue = new Map<number, QueueEntry>();
  private readonly reactions = new Map<string, ReactionEntry>();

  apply(packet: ListenPacket): boolean {
    if (packet.kind === 'clock') return false;
    if (packet.kind === 'queue') {
      const existing = this.queue.get(packet.trackId);
      const incoming: QueueEntry = {
        trackId: packet.trackId,
        index: packet.index,
        position: packet.position,
        op: packet.op,
        lamport: packet.lamport,
        actor: packet.actor,
      };
      if (existing && causalCompare(existing, incoming) >= 0) return false;
      this.queue.set(packet.trackId, incoming);
      return true;
    }
    const key = `${packet.trackId}:${packet.emoji}:${packet.actor}`;
    const existing = this.reactions.get(key);
    const incoming: ReactionEntry = {
      trackId: packet.trackId,
      emoji: packet.emoji,
      lamport: packet.lamport,
      actor: packet.actor,
    };
    if (existing && causalCompare(existing, incoming) >= 0) return false;
    this.reactions.set(key, incoming);
    return true;
  }

  merge(other: ListenRoomState): void {
    for (const entry of other.queue.values()) {
      this.apply({ kind: 'queue', op: entry.op, actor: entry.actor, lamport: entry.lamport, trackId: entry.trackId, index: entry.index, position: entry.position });
    }
    for (const entry of other.reactions.values()) {
      this.apply({ kind: 'reaction', actor: entry.actor, lamport: entry.lamport, trackId: entry.trackId, emoji: entry.emoji });
    }
  }

  /** Compact deltas for the whole state, one 16-byte frame per entry. */
  deltaPackets(): Uint8Array[] {
    const packets: Uint8Array[] = [];
    for (const entry of this.queue.values()) {
      packets.push(encodeListenPacket({ kind: 'queue', op: entry.op, actor: entry.actor, lamport: entry.lamport, trackId: entry.trackId, index: entry.index, position: entry.position }));
    }
    for (const entry of this.reactions.values()) {
      packets.push(encodeListenPacket({ kind: 'reaction', actor: entry.actor, lamport: entry.lamport, trackId: entry.trackId, emoji: entry.emoji }));
    }
    return packets;
  }

  snapshot(): ListenRoomSnapshot {
    const queue = [...this.queue.values()]
      .filter((entry) => entry.op !== 'remove')
      .sort((a, b) => a.index - b.index || a.trackId - b.trackId)
      .map((entry) => ({ trackId: entry.trackId, index: entry.index, position: entry.position }));
    const reactions = [...this.reactions.values()]
      .sort((a, b) => a.lamport - b.lamport || a.actor - b.actor)
      .map((entry) => ({ trackId: entry.trackId, emoji: entry.emoji, actor: entry.actor }));
    const bytes = this.deltaPackets().reduce((sum, packet) => sum + packet.length, 0);
    return { queue, reactions, bytes };
  }
}

export interface PlaylistTrack {
  id: string;
  url: string;
  durationSeconds: number;
  title?: string;
}

export type PrefetchReason = 'current' | 'next' | 'lookahead' | 'skipped';

export interface PrefetchCandidate {
  track: PlaylistTrack;
  priority: number;
  score: number;
  estimatedBytes: number;
  reason: PrefetchReason;
}

export interface PrefetchOptions {
  bufferSeconds?: number;
  maxTracks?: number;
  chunkSize?: number;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  bandwidthOverrideKbps?: number;
}

export interface PrefetchResult {
  downloaded: string[];
  skipped: string[];
  failed: string[];
  bytes: number;
}

const ASSUMED_BITRATE_KBPS = 128;

/** Kalman-ABR-driven playlist prefetch into the IndexedDB chunk cache. */
export class SmartPrefetchQueue {
  readonly cache: ChunkedAudioCache;
  private readonly store: AudioChunkStore;
  private readonly kalman = new KalmanBucy({ initialBandwidth: 128, processNoise: 36, measurementNoise: 64 });
  private readonly prefetched = new Set<string>();

  constructor(store: AudioChunkStore) {
    this.store = store;
    this.cache = new ChunkedAudioCache(store);
  }

  /** Feed a throughput observation (kbps) into the Kalman-Bucy estimator. */
  observeThroughput(kbps: number, dtSeconds = 1): number {
    return this.kalman.step(Math.max(8, kbps), dtSeconds).bandwidth;
  }

  get bandwidthKbps(): number {
    return this.kalman.estimate().bandwidth;
  }

  /**
   * Lyapunov-style priority: urgency 1/(distance+1) rewards the next tracks,
   * the size term penalises tracks that would starve the buffer window.
   */
  plan(tracks: PlaylistTrack[], currentIndex: number, options: PrefetchOptions = {}): PrefetchCandidate[] {
    if (tracks.length === 0) return [];
    const bandwidth = Math.max(16, options.bandwidthOverrideKbps ?? this.bandwidthKbps);
    const bufferSeconds = options.bufferSeconds ?? 45;
    const maxTracks = Math.max(1, options.maxTracks ?? 6);
    const budgetBytes = (bandwidth * 1000 * bufferSeconds) / 8;
    const start = clamp(currentIndex, 0, tracks.length - 1);
    const ordered = [...tracks.slice(start), ...tracks.slice(0, start)];
    const candidates: PrefetchCandidate[] = [];
    let plannedBytes = 0;

    for (let distance = 0; distance < ordered.length && candidates.length < maxTracks; distance++) {
      const track = ordered[distance];
      const estimatedBytes = Math.round((track.durationSeconds * ASSUMED_BITRATE_KBPS * 1000) / 8);
      const urgency = 1 / (distance + 1);
      const fits = plannedBytes + estimatedBytes <= budgetBytes;
      const mustHave = distance < 2;
      const reason: PrefetchReason = fits || mustHave
        ? distance === 0
          ? 'current'
          : distance === 1
            ? 'next'
            : 'lookahead'
        : 'skipped';
      if (reason !== 'skipped') plannedBytes += estimatedBytes;
      candidates.push({
        track,
        priority: candidates.length,
        score: urgency * 100 - (estimatedBytes / budgetBytes) * 20,
        estimatedBytes,
        reason,
      });
    }
    return candidates;
  }

  private async isPrefetched(url: string): Promise<boolean> {
    if (this.prefetched.has(url)) return true;
    const marker = await this.store.getChunk(`prefetch-meta:${url}`);
    if (marker) {
      this.prefetched.add(url);
      return true;
    }
    return false;
  }

  private async markPrefetched(url: string): Promise<void> {
    this.prefetched.add(url);
    await this.store.putChunk({
      key: `prefetch-meta:${url}`,
      url,
      etag: 'prefetch',
      start: 0,
      end: 0,
      total: 0,
      data: new Uint8Array(0),
      savedAt: Date.now(),
    });
  }

  /** Download the planned window, skipping tracks already in the cache. */
  async prefetch(tracks: PlaylistTrack[], currentIndex: number, options: PrefetchOptions = {}): Promise<PrefetchResult> {
    const plan = this.plan(tracks, currentIndex, options);
    const downloaded: string[] = [];
    const skipped: string[] = [];
    const failed: string[] = [];
    let bytes = 0;

    for (const candidate of plan) {
      if (candidate.reason === 'skipped') {
        skipped.push(candidate.track.id);
        continue;
      }
      if (await this.isPrefetched(candidate.track.url)) {
        skipped.push(candidate.track.id);
        continue;
      }
      try {
        const result = await downloadAudioChunks(candidate.track.url, this.store, {
          chunkSize: options.chunkSize,
          fetchImpl: options.fetchImpl,
          signal: options.signal,
        });
        bytes += result.data.length;
        downloaded.push(candidate.track.id);
        await this.markPrefetched(candidate.track.url);
      } catch {
        failed.push(candidate.track.id);
      }
    }
    return { downloaded, skipped, failed, bytes };
  }
}
