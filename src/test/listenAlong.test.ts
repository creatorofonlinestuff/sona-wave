import { describe, expect, it } from 'vitest';
import {
  DriftLockedClock,
  LISTEN_PACKET_BYTES,
  ListenRoomState,
  MAX_LISTEN_PACKET_BYTES,
  SmartPrefetchQueue,
  decodeListenPacket,
  encodeListenPacket,
  type ListenPacket,
  type PlaylistTrack,
} from '../lib/sync/listenAlong';
import { AudioChunkStore } from '../lib/sync/audioChunkStore';
import type { ClockSyncSample } from '../lib/sync/deltaCrdt';

function ntpFixture(offsetMs: number, jitter = 0): ClockSyncSample[] {
  return Array.from({ length: 9 }, (_, i) => {
    const t0 = i * 100;
    const up = 20 + (i % 3);
    const down = 20 - (i % 3);
    const t1 = t0 + up + offsetMs;
    const t2 = t1 + 2;
    const t3 = t2 + down - offsetMs + ((i % 3) - 1) * jitter;
    return { t0, t1, t2, t3 };
  });
}

describe('drift-locked listen clock', () => {
  it('recovers the server offset inside the 15 ms budget', () => {
    const clock = new DriftLockedClock();
    for (const sample of ntpFixture(12, 2)) clock.addSample(sample);
    expect(Math.abs(clock.state.offsetMs - 12)).toBeLessThan(2);
    expect(clock.state.delayMs).toBeGreaterThan(0);
  });

  it('locks only after enough low-jitter samples', () => {
    const clock = new DriftLockedClock();
    clock.addSample(ntpFixture(12)[0]);
    expect(clock.state.locked).toBe(false);
    clock.addSample(ntpFixture(12)[1]);
    expect(clock.state.locked).toBe(false);
    clock.addSample(ntpFixture(12)[2]);
    expect(clock.state.locked).toBe(true);
  });

  it('round-trips server and local timestamps', () => {
    const clock = new DriftLockedClock();
    for (const sample of ntpFixture(-8)) clock.addSample(sample);
    expect(clock.serverToLocal(clock.localToServer(1234))).toBeCloseTo(1234, 6);
  });

  it('projects an anchor position with drift compensation', () => {
    const clock = new DriftLockedClock();
    for (const sample of ntpFixture(12)) clock.addSample(sample);
    const anchor = { serverTimeMs: 5000, positionSeconds: 30, rate: 1 };
    const localNow = clock.serverToLocal(5000) + 2000;
    expect(clock.positionAt(localNow, anchor)).toBeCloseTo(32, 3);
  });

  it('keeps rate corrections within +/-2 % while shrinking the error', () => {
    const clock = new DriftLockedClock();
    for (const sample of ntpFixture(12)) clock.addSample(sample);
    let target = 0;
    let current = 0.1;
    let rate = 1;
    for (let i = 0; i < 800; i++) {
      target += 0.02;
      current += rate * 0.02;
      rate = clock.update(target, current, 0.02);
      expect(rate).toBeGreaterThanOrEqual(0.98);
      expect(rate).toBeLessThanOrEqual(1.02);
    }
    expect(Math.abs(target - current)).toBeLessThan(0.02);
  });
});

describe('16-byte listen-along packets', () => {
  const packets: ListenPacket[] = [
    { kind: 'queue', op: 'move', actor: 7, lamport: 123456, trackId: 42, index: 3, position: 0.5 },
    { kind: 'reaction', actor: 3, lamport: 9, trackId: 42, emoji: 17 },
    { kind: 'clock', actor: 1, lamport: 77, offsetMs: -12.3, delayMs: 41.2 },
  ];

  it('round-trips every packet kind', () => {
    for (const packet of packets) {
      const decoded = decodeListenPacket(encodeListenPacket(packet));
      expect(decoded).not.toBeNull();
      if (packet.kind === 'queue' && decoded?.kind === 'queue') {
        expect(decoded).toMatchObject({ op: packet.op, trackId: 42, index: 3, actor: 7, lamport: 123456 });
        expect(decoded.position).toBeCloseTo(0.5, 3);
      } else if (packet.kind === 'reaction' && decoded?.kind === 'reaction') {
        expect(decoded).toEqual(packet);
      } else if (packet.kind === 'clock' && decoded?.kind === 'clock') {
        expect(decoded.offsetMs).toBeCloseTo(-12.3, 1);
        expect(decoded.delayMs).toBeCloseTo(41.2, 1);
      }
    }
  });

  it('stays far below the 400-byte budget', () => {
    for (const packet of packets) {
      expect(encodeListenPacket(packet).length).toBe(LISTEN_PACKET_BYTES);
      expect(encodeListenPacket(packet).length).toBeLessThanOrEqual(MAX_LISTEN_PACKET_BYTES);
    }
  });

  it('rejects truncated or corrupted frames', () => {
    expect(decodeListenPacket(new Uint8Array(4))).toBeNull();
    const corrupted = encodeListenPacket(packets[0]);
    corrupted[0] = 0;
    expect(decodeListenPacket(corrupted)).toBeNull();
    const wrongVersion = encodeListenPacket(packets[0]);
    wrongVersion[1] = 0xf0;
    expect(decodeListenPacket(wrongVersion)).toBeNull();
  });
});

describe('listen-along room CRDT', () => {
  const queuePackets: ListenPacket[] = [
    { kind: 'queue', op: 'add', actor: 1, lamport: 1, trackId: 10, index: 0, position: 0 },
    { kind: 'queue', op: 'add', actor: 1, lamport: 2, trackId: 11, index: 1, position: 0 },
    { kind: 'queue', op: 'move', actor: 2, lamport: 3, trackId: 10, index: 2, position: 0.25 },
    { kind: 'queue', op: 'remove', actor: 1, lamport: 4, trackId: 11, index: 1, position: 0 },
  ];

  it('keeps the last write per track', () => {
    const room = new ListenRoomState();
    for (const packet of queuePackets) room.apply(packet);
    const snapshot = room.snapshot();
    expect(snapshot.queue).toEqual([{ trackId: 10, index: 2, position: 0.25 }]);
    expect(room.apply(queuePackets[0])).toBe(false);
  });

  it('converges regardless of delivery order', () => {
    const forward = new ListenRoomState();
    const reverse = new ListenRoomState();
    for (const packet of queuePackets) forward.apply(packet);
    for (const packet of [...queuePackets].reverse()) reverse.apply(packet);
    expect(reverse.snapshot()).toEqual(forward.snapshot());
  });

  it('merges reactions per actor without duplicates', () => {
    const a = new ListenRoomState();
    const b = new ListenRoomState();
    a.apply({ kind: 'reaction', actor: 1, lamport: 5, trackId: 3, emoji: 9 });
    b.apply({ kind: 'reaction', actor: 2, lamport: 6, trackId: 3, emoji: 9 });
    a.merge(b);
    expect(a.snapshot().reactions).toHaveLength(2);
    expect(a.snapshot().bytes).toBeLessThanOrEqual(MAX_LISTEN_PACKET_BYTES * 4);
  });

  it('ignores clock packets as room state', () => {
    const room = new ListenRoomState();
    expect(room.apply({ kind: 'clock', actor: 1, lamport: 1, offsetMs: 2, delayMs: 3 })).toBe(false);
  });
});

describe('Kalman-ABR playlist prefetch', () => {
  const tracks: PlaylistTrack[] = Array.from({ length: 6 }, (_, i) => ({
    id: `track-${i}`,
    url: `https://example.test/track-${i}.mp3`,
    durationSeconds: 180,
  }));

  function fakeFetch(payloadLength = 4096): typeof fetch {
    return (async (_url: string, init?: RequestInit) => {
      const range = (init?.headers as Record<string, string> | undefined)?.Range ?? 'bytes=0-2047';
      const match = /bytes=(\d+)-(\d+)/.exec(range);
      const start = Number(match?.[1] ?? 0);
      const end = Math.min(Number(match?.[2] ?? 2047), payloadLength - 1);
      return {
        ok: true,
        status: 206,
        headers: {
          get: (name: string) => {
            if (name.toLowerCase() === 'content-range') return `bytes ${start}-${end}/${payloadLength}`;
            if (name.toLowerCase() === 'etag') return '"fixture"';
            return null;
          },
        },
        arrayBuffer: async () => new Uint8Array(end - start + 1).fill(7).buffer,
      } as unknown as Response;
    }) as typeof fetch;
  }

  it('adapts its bandwidth estimate toward measurements', () => {
    const queue = new SmartPrefetchQueue(null as unknown as AudioChunkStore);
    for (let i = 0; i < 24; i++) queue.observeThroughput(900, 1);
    expect(queue.bandwidthKbps).toBeGreaterThan(600);
  });

  it('prefetches more tracks when bandwidth is high', () => {
    const queue = new SmartPrefetchQueue(null as unknown as AudioChunkStore);
    const fast = queue.plan(tracks, 0, { bandwidthOverrideKbps: 5000, maxTracks: 6 });
    const slow = queue.plan(tracks, 0, { bandwidthOverrideKbps: 16, maxTracks: 6 });
    expect(fast.filter((item) => item.reason !== 'skipped').length).toBeGreaterThan(
      slow.filter((item) => item.reason !== 'skipped').length,
    );
    expect(fast[0].reason).toBe('current');
    expect(fast[1].reason).toBe('next');
    expect(fast.map((item) => item.priority)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(fast[0].score).toBeGreaterThan(fast[2].score);
  });

  it('prioritises the next track even under a tiny budget', () => {
    const queue = new SmartPrefetchQueue(null as unknown as AudioChunkStore);
    const plan = queue.plan(tracks, 2, { bandwidthOverrideKbps: 16, maxTracks: 3 });
    expect(plan[0].track.id).toBe('track-2');
    expect(plan[0].reason).toBe('current');
    expect(plan[1].track.id).toBe('track-3');
    expect(plan[1].reason).toBe('next');
  });

  it('downloads into the chunk cache once, then skips cached tracks', async () => {
    const store = await AudioChunkStore.open({ memoryOnly: true });
    const queue = new SmartPrefetchQueue(store);
    const shortTracks = tracks.slice(0, 2).map((track) => ({ ...track, durationSeconds: 5 }));
    const first = await queue.prefetch(shortTracks, 0, { fetchImpl: fakeFetch(), chunkSize: 2048 });
    expect(first.downloaded).toEqual(['track-0', 'track-1']);
    expect(first.bytes).toBeGreaterThan(0);
    expect(first.failed).toEqual([]);
    const second = await queue.prefetch(shortTracks, 0, { fetchImpl: fakeFetch(), chunkSize: 2048 });
    expect(second.downloaded).toEqual([]);
    expect(second.skipped).toEqual(['track-0', 'track-1']);
    store.close();
  });

  it('reports failed downloads without rejecting the batch', async () => {
    const store = await AudioChunkStore.open({ memoryOnly: true });
    const queue = new SmartPrefetchQueue(store);
    const failing = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    const result = await queue.prefetch(tracks.slice(0, 1), 0, { fetchImpl: failing });
    expect(result.failed).toEqual(['track-0']);
    expect(result.downloaded).toEqual([]);
    store.close();
  });
});
