/**
 * Constellation-map audio fingerprinting.
 *
 * Log-magnitude STFT -> local-max constellation peaks -> paired 32-bit
 * combinatorial hashes (anchor bin, target bin, frame delta). Matching votes
 * on a time-offset histogram per track, which identifies a 3 s clip, detects
 * remixes (partial overlap) and sample lineage (dense local reuse).
 */

import { fft } from './fft';

export interface FingerprintOptions {
  frameSize?: number;
  hop?: number;
  peaksPerFrame?: number;
  fanout?: number;
  minDeltaFrames?: number;
  maxDeltaFrames?: number;
  maxHashes?: number;
  threshold?: number;
}

export interface Fingerprint {
  hashes: Uint32Array;
  /** Anchor frame for each hash (kept in memory; the wire format is hash-only). */
  times: Uint32Array;
  frames: number;
  hop: number;
  sampleRate: number;
  duration: number;
}

export interface ConstellationPeak {
  frame: number;
  bin: number;
  magnitude: number;
}

const DEFAULTS = {
  frameSize: 1024,
  hop: 256,
  peaksPerFrame: 5,
  fanout: 4,
  minDeltaFrames: 1,
  maxDeltaFrames: 40,
  maxHashes: 4000,
  threshold: 1.1,
};

function hann(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let i = 0; i < size; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  return window;
}

/** Magnitude STFT, returned as frames x bins (row major). */
export function stftMagnitudes(
  samples: Float32Array,
  frameSize: number,
  hop: number,
): { frames: number; bins: number; magnitudes: Float32Array } {
  const bins = frameSize / 2;
  const frames = samples.length >= frameSize ? 1 + Math.floor((samples.length - frameSize) / hop) : 0;
  const magnitudes = new Float32Array(frames * bins);
  const window = hann(frameSize);
  const re = new Float64Array(frameSize);
  const im = new Float64Array(frameSize);
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * hop;
    for (let i = 0; i < frameSize; i++) {
      re[i] = samples[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    const base = frame * bins;
    for (let bin = 0; bin < bins; bin++) {
      magnitudes[base + bin] = Math.hypot(re[bin], im[bin]);
    }
  }
  return { frames, bins, magnitudes };
}

/** Local-maxima constellation peaks in log-magnitude space. */
export function constellationMap(
  magnitudes: Float32Array,
  frames: number,
  bins: number,
  options: FingerprintOptions = {},
): ConstellationPeak[] {
  const peaksPerFrame = options.peaksPerFrame ?? DEFAULTS.peaksPerFrame;
  const thresholdScale = options.threshold ?? DEFAULTS.threshold;
  const candidatesByFrame: ConstellationPeak[][] = [];

  for (let frame = 0; frame < frames; frame++) {
    const base = frame * bins;
    let mean = 0;
    for (let bin = 1; bin < bins; bin++) mean += Math.log10(magnitudes[base + bin] + 1e-9);
    mean /= Math.max(1, bins - 1);
    let variance = 0;
    for (let bin = 1; bin < bins; bin++) {
      const value = Math.log10(magnitudes[base + bin] + 1e-9) - mean;
      variance += value * value;
    }
    const threshold = mean + thresholdScale * Math.sqrt(variance / Math.max(1, bins - 1));
    const framePeaks: ConstellationPeak[] = [];
    for (let bin = 2; bin < bins - 2; bin++) {
      const value = Math.log10(magnitudes[base + bin] + 1e-9);
      if (value < threshold) continue;
      if (value < Math.log10(magnitudes[base + bin - 1] + 1e-9)) continue;
      if (value < Math.log10(magnitudes[base + bin + 1] + 1e-9)) continue;
      framePeaks.push({ frame, bin, magnitude: value });
    }
    candidatesByFrame.push(framePeaks);
  }

  const peaks: ConstellationPeak[] = [];
  for (let frame = 0; frame < frames; frame++) {
    const candidates = candidatesByFrame[frame];
    if (candidates.length === 0) continue;
    const survivors: ConstellationPeak[] = [];
    for (const candidate of candidates) {
      let dominated = false;
      for (let neighbour = Math.max(0, frame - 1); neighbour <= Math.min(frames - 1, frame + 1); neighbour++) {
        if (neighbour === frame) continue;
        for (const other of candidatesByFrame[neighbour]) {
          if (Math.abs(other.bin - candidate.bin) <= 2 && other.magnitude > candidate.magnitude) {
            dominated = true;
            break;
          }
        }
        if (dominated) break;
      }
      if (!dominated) survivors.push(candidate);
    }
    survivors.sort((a, b) => b.magnitude - a.magnitude || a.bin - b.bin);
    peaks.push(...survivors.slice(0, peaksPerFrame));
  }
  return peaks;
}

export function packHash(bin1: number, bin2: number, delta: number): number {
  return (
    (((bin1 & 0x3ff) << 22) | ((bin2 & 0x3ff) << 12) | (delta & 0xfff)) >>> 0
  );
}

export function unpackHash(hash: number): { bin1: number; bin2: number; delta: number } {
  return {
    bin1: (hash >>> 22) & 0x3ff,
    bin2: (hash >>> 12) & 0x3ff,
    delta: hash & 0xfff,
  };
}

/** Stable 20-bit key for the peak pair, independent of the frame delta. */
export function hashPairKey(hash: number): number {
  return (hash >>> 12) & 0xfffff;
}

export function fingerprint(
  samples: Float32Array,
  sampleRate: number,
  options: FingerprintOptions = {},
): Fingerprint {
  const frameSize = options.frameSize ?? DEFAULTS.frameSize;
  const hop = options.hop ?? DEFAULTS.hop;
  const fanout = options.fanout ?? DEFAULTS.fanout;
  const minDelta = options.minDeltaFrames ?? DEFAULTS.minDeltaFrames;
  const maxDelta = options.maxDeltaFrames ?? DEFAULTS.maxDeltaFrames;
  const maxHashes = options.maxHashes ?? DEFAULTS.maxHashes;
  const { frames, bins, magnitudes } = stftMagnitudes(samples, frameSize, hop);
  const peaks = constellationMap(magnitudes, frames, bins, options);
  const binScale = 1024 / bins;

  // Pair each anchor with a bounded fan-out of later peaks.
  const hashes: number[] = [];
  const times: number[] = [];
  const sorted = [...peaks].sort((a, b) => a.frame - b.frame || a.bin - b.bin);
  for (let i = 0; i < sorted.length; i++) {
    const anchor = sorted[i];
    let paired = 0;
    for (let j = i + 1; j < sorted.length && paired < fanout; j++) {
      const target = sorted[j];
      const delta = target.frame - anchor.frame;
      if (delta < minDelta) continue;
      if (delta > maxDelta) break;
      const bin1 = Math.min(1023, Math.round(anchor.bin * binScale));
      const bin2 = Math.min(1023, Math.round(target.bin * binScale));
      if (bin1 === bin2) continue;
      hashes.push(packHash(bin1, bin2, delta));
      times.push(anchor.frame);
      paired += 1;
    }
    if (hashes.length >= maxHashes * 2) break;
  }

  // Deterministic thinning keeps query fingerprints inside the byte budget.
  let selected = hashes;
  let selectedTimes = times;
  if (hashes.length > maxHashes) {
    selected = [];
    selectedTimes = [];
    for (let i = 0; i < maxHashes; i++) {
      const at = Math.floor((i * hashes.length) / maxHashes);
      selected.push(hashes[at]);
      selectedTimes.push(times[at]);
    }
  }

  return {
    hashes: Uint32Array.from(selected),
    times: Uint32Array.from(selectedTimes),
    frames,
    hop,
    sampleRate,
    duration: samples.length / sampleRate,
  };
}

const FP_MAGIC = [0x53, 0x57, 0x46, 0x31]; // "SWF1"
const FP_VERSION = 1;

/** Compact wire format: 16-byte header + 4 bytes per hash. */
export function encodeFingerprint(fingerprint: Fingerprint): Uint8Array {
  const count = fingerprint.hashes.length;
  const out = new Uint8Array(16 + count * 4);
  out.set(FP_MAGIC, 0);
  out[4] = FP_VERSION;
  const view = new DataView(out.buffer);
  view.setUint16(5, fingerprint.hop, true);
  view.setUint32(7, fingerprint.sampleRate, true);
  view.setUint16(11, Math.min(65535, fingerprint.frames), true);
  view.setUint16(13, Math.min(65535, count), true);
  out[15] = 0;
  for (let i = 0; i < count; i++) view.setUint32(16 + i * 4, fingerprint.hashes[i], true);
  return out;
}

export function decodeFingerprint(bytes: Uint8Array): Fingerprint {
  if (bytes.length < 16 || bytes[0] !== FP_MAGIC[0] || bytes[1] !== FP_MAGIC[1]) {
    return { hashes: new Uint32Array(0), times: new Uint32Array(0), frames: 0, hop: 0, sampleRate: 0, duration: 0 };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const hop = view.getUint16(5, true);
  const sampleRate = view.getUint32(7, true);
  const frames = view.getUint16(11, true);
  const count = Math.min(view.getUint16(13, true), Math.floor((bytes.length - 16) / 4));
  const hashes = new Uint32Array(count);
  const times = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    hashes[i] = view.getUint32(16 + i * 4, true);
    times[i] = i; // hash order is monotone in anchor time
  }
  return { hashes, times, frames, hop, sampleRate, duration: (frames * hop) / (sampleRate || 1) };
}

export interface ReferenceFingerprint {
  trackId: string;
  fingerprint: Fingerprint;
}

interface IndexPosting {
  trackId: string;
  time: number;
  delta: number;
}

export interface FingerprintIndex {
  references: number;
  hashes: number;
  postings: Map<number, IndexPosting[]>;
}

export function buildFingerprintIndex(references: ReferenceFingerprint[]): FingerprintIndex {
  const postings = new Map<number, IndexPosting[]>();
  let hashes = 0;
  for (const reference of references) {
    const referenceHashes = reference.fingerprint.hashes;
    for (let anchorIndex = 0; anchorIndex < referenceHashes.length; anchorIndex++) {
      const hash = referenceHashes[anchorIndex];
      const { delta } = unpackHash(hash);
      const key = hashPairKey(hash);
      const list = postings.get(key) ?? [];
      list.push({
        trackId: reference.trackId,
        time: reference.fingerprint.times?.[anchorIndex] ?? anchorIndex,
        delta,
      });
      postings.set(key, list);
      hashes += 1;
    }
  }
  return { references: references.length, hashes, postings };
}

export type Lineage = 'identical' | 'remix' | 'sample' | 'none';

export interface MatchResult {
  trackId: string;
  offsetFrames: number;
  offsetSeconds: number;
  matchedHashes: number;
  queryHashes: number;
  confidence: number;
  lineage: Lineage;
}

export interface MatchOptions {
  /** Frame tolerance when comparing the anchor-to-target delta. */
  deltaTolerance?: number;
  minConfidence?: number;
}

/**
 * Match a query fingerprint against an index. Votes are binned by
 * `queryFrame - referenceFrame`, so the winning bin is the clip offset.
 */
export function matchFingerprint(
  query: Fingerprint,
  index: FingerprintIndex,
  options: MatchOptions = {},
): MatchResult[] {
  const tolerance = options.deltaTolerance ?? 2;
  const offsets = new Map<string, Map<number, number>>();
  const matchedQueryHashes = new Map<string, Set<number>>();

  for (let i = 0; i < query.hashes.length; i++) {
    const hash = query.hashes[i];
    const { bin1, bin2, delta } = unpackHash(hash);
    const queryTime = query.times?.[i] ?? i;
    // Tolerate a one-bin target drift from frame misalignment.
    const keys = [hashPairKey(hash)];
    if (bin2 > 0) keys.push((bin1 << 10) | (bin2 - 1));
    if (bin2 < 1023) keys.push((bin1 << 10) | (bin2 + 1));
    for (const key of keys) {
      const list = index.postings.get(key);
      if (!list) continue;
      for (const posting of list) {
        if (Math.abs(posting.delta - delta) > tolerance) continue;
        const offset = posting.time - queryTime;
        let trackOffsets = offsets.get(posting.trackId);
        if (!trackOffsets) {
          trackOffsets = new Map();
          offsets.set(posting.trackId, trackOffsets);
        }
        trackOffsets.set(offset, (trackOffsets.get(offset) ?? 0) + 1);
        let set = matchedQueryHashes.get(posting.trackId);
        if (!set) {
          set = new Set();
          matchedQueryHashes.set(posting.trackId, set);
        }
        set.add(i);
      }
    }
  }

  const results: MatchResult[] = [];
  for (const [trackId, histogram] of offsets) {
    let bestOffset = 0;
    let bestVotes = 0;
    for (const [offset, votes] of histogram) {
      if (votes > bestVotes || (votes === bestVotes && Math.abs(offset) < Math.abs(bestOffset))) {
        bestVotes = votes;
        bestOffset = offset;
      }
    }
    // Include neighbouring bins to tolerate one-frame drift.
    let matched = 0;
    for (const [offset, votes] of histogram) {
      if (Math.abs(offset - bestOffset) <= 1) matched += votes;
    }
    const queryHashes = Math.max(1, query.hashes.length);
    const confidence = matched / queryHashes;
    const coverage = (matchedQueryHashes.get(trackId)?.size ?? 0) / queryHashes;
    let lineage: Lineage = 'none';
    if (confidence >= 0.3) lineage = 'identical';
    else if (confidence >= 0.12) lineage = 'remix';
    else if (matched >= 5 && coverage >= 0.05) lineage = 'sample';
    if (lineage === 'none') continue;
    results.push({
      trackId,
      offsetFrames: bestOffset,
      offsetSeconds: (bestOffset * query.hop) / (query.sampleRate || 1),
      matchedHashes: matched,
      queryHashes: query.hashes.length,
      confidence,
      lineage,
    });
  }

  results.sort((a, b) => b.confidence - a.confidence || b.matchedHashes - a.matchedHashes);
  const minConfidence = options.minConfidence ?? 0;
  return results.filter((result) => result.confidence >= minConfidence);
}

export function identifyClip(query: Fingerprint, index: FingerprintIndex): MatchResult | null {
  return matchFingerprint(query, index)[0] ?? null;
}

export function fingerprintByteSize(hashCount: number): number {
  return 16 + hashCount * 4;
}
