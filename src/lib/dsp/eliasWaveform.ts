/**
 * Delta-ZigZag + Elias-Fano waveform compression.
 *
 * A min/max envelope is quantised, delta-coded across buckets, zig-zag folded
 * to unsigned integers, prefix-summed into a monotone sequence and coded with
 * Elias-Fano. Values are grouped into fixed-size blocks, each with its own
 * offset and Elias-Fano low-bit width, so random access is O(1) in track length
 * (decode one block of `blockSize` values). Optional drop/cue/loop markers ride
 * along in the same container.
 */

const MAGIC = 0x4557; // "WE"
const VERSION = 1;
const DEFAULT_BUCKETS = 192;
const DEFAULT_BLOCK_SIZE = 128;
const DEFAULT_QUANT_BITS = 5;

export type WaveMarkerKind = 0 | 1 | 2; // cue | drop | loop

export interface WaveMarker {
  bucket: number;
  kind: WaveMarkerKind;
}

export interface WaveformOptions {
  buckets?: number;
  blockSize?: number;
  quantBits?: number;
  markers?: WaveMarker[];
  /** Original sample count, used for the compression ratio. */
  originalSamples?: number;
}

export interface PackedWaveform {
  bytes: Uint8Array;
  buckets: number;
  blockSize: number;
  quantBits: number;
  markers: WaveMarker[];
  originalSamples: number;
}

class BitWriter {
  private buffer: Uint8Array;
  private length: number;
  private bitPosition = 0;

  constructor(initial = 64) {
    this.buffer = new Uint8Array(initial);
    this.length = initial;
  }

  private ensure(bits: number): void {
    const needed = Math.ceil((this.bitPosition + bits) / 8);
    if (needed <= this.length) return;
    let next = this.length;
    while (next < needed) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buffer);
    this.buffer = grown;
    this.length = next;
  }

  writeBit(bit: number): void {
    this.ensure(1);
    if (bit) this.buffer[this.bitPosition >> 3] |= 1 << (this.bitPosition & 7);
    this.bitPosition += 1;
  }

  writeBits(value: number, bits: number): void {
    for (let bit = 0; bit < bits; bit++) this.writeBit((value >>> bit) & 1);
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, Math.ceil(this.bitPosition / 8));
  }
}

class BitReader {
  private position = 0;

  constructor(private readonly bytes: Uint8Array) {}

  readBit(): number {
    const byte = this.bytes[this.position >> 3] ?? 0;
    const bit = (byte >> (this.position & 7)) & 1;
    this.position += 1;
    return bit;
  }

  readBits(bits: number): number {
    let value = 0;
    for (let bit = 0; bit < bits; bit++) value |= this.readBit() << bit;
    return value;
  }

  /** Count zeros until the terminating one. */
  readUnary(): number {
    let zeros = 0;
    while (this.readBit() === 0) zeros += 1;
    return zeros;
  }
}

export function zigZagEncode(value: number): number {
  return value >= 0 ? value << 1 : ((-value << 1) - 1) >>> 0;
}

export function zigZagDecode(value: number): number {
  return value & 1 ? -((value + 1) >>> 1) : value >>> 1;
}

export function deltaZigZagEncode(values: Int32Array): Uint32Array {
  const out = new Uint32Array(values.length);
  let previous = 0;
  for (let i = 0; i < values.length; i++) {
    out[i] = zigZagEncode(values[i] - previous);
    previous = values[i];
  }
  return out;
}

export function deltaZigZagDecode(values: Uint32Array): Int32Array {
  const out = new Int32Array(values.length);
  let previous = 0;
  for (let i = 0; i < values.length; i++) {
    previous += zigZagDecode(values[i]);
    out[i] = previous;
  }
  return out;
}

function lowBitWidth(universe: number, count: number): number {
  if (count === 0 || universe <= count) return 0;
  const width = Math.floor(Math.log2(universe / count));
  return Math.max(0, Math.min(31, width));
}

/**
 * Elias-Fano encode a monotone non-decreasing sequence.
 * Layout: magic u16 | version u8 | lowBits u8 | count u32 | payload.
 */
export function eliasFanoEncode(values: Uint32Array): Uint8Array {
  let max = 0;
  for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
  const lowBits = lowBitWidth(max + 1, values.length);
  const lowMask = lowBits === 0 ? 0 : (1 << lowBits) - 1;
  const writer = new BitWriter(values.length * 2 + 16);
  for (let i = 0; i < values.length; i++) writer.writeBits(values[i] & lowMask, lowBits);
  let high = 0;
  for (let i = 0; i < values.length; i++) {
    const next = values[i] >>> lowBits;
    for (; high < next; high++) writer.writeBit(0);
    writer.writeBit(1);
  }
  const payload = writer.finish();
  const header = new Uint8Array(8);
  const view = new DataView(header.buffer);
  view.setUint16(0, MAGIC, true);
  header[2] = VERSION;
  header[3] = lowBits;
  view.setUint32(4, values.length, true);
  const out = new Uint8Array(header.length + payload.length);
  out.set(header);
  out.set(payload, header.length);
  return out;
}

export function eliasFanoDecode(bytes: Uint8Array): Uint32Array {
  if (bytes.length < 8) return new Uint32Array(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, true) !== MAGIC) return new Uint32Array(0);
  const lowBits = bytes[3];
  const count = view.getUint32(4, true);
  const reader = new BitReader(bytes.subarray(8));
  const lowMask = lowBits === 0 ? 0 : (1 << lowBits) - 1;
  const lows = new Uint32Array(count);
  for (let i = 0; i < count; i++) lows[i] = reader.readBits(lowBits) & lowMask;
  const out = new Uint32Array(count);
  let high = 0;
  for (let i = 0; i < count; i++) {
    high += reader.readUnary();
    out[i] = (high << lowBits) | lows[i];
  }
  return out;
}

/** Min/max envelope, interleaved as [min0, max0, min1, max1, ...] in [-1, 1]. */
export function extractEnvelope(samples: Float32Array, buckets: number): Float32Array {
  const count = Math.max(0, Math.floor(buckets));
  const envelope = new Float32Array(count * 2);
  if (samples.length === 0 || count === 0) return envelope;
  for (let bucket = 0; bucket < count; bucket++) {
    const start = Math.floor((bucket * samples.length) / count);
    const end = Math.max(start + 1, Math.floor(((bucket + 1) * samples.length) / count));
    let min = 1;
    let max = -1;
    for (let i = start; i < end && i < samples.length; i++) {
      const value = samples[i];
      if (value < min) min = value;
      if (value > max) max = value;
    }
    envelope[bucket * 2] = Math.max(-1, min);
    envelope[bucket * 2 + 1] = Math.min(1, max);
  }
  return envelope;
}

function quantMax(bits: number): number {
  return (1 << bits) - 1;
}

function quantise(value: number, bits: number): number {
  const max = quantMax(bits);
  const normalised = (Math.max(-1, Math.min(1, value)) + 1) / 2;
  return Math.round(normalised * max);
}

function dequantise(value: number, bits: number): number {
  return (value / quantMax(bits)) * 2 - 1;
}

export function compressEnvelope(envelope: Float32Array, options: WaveformOptions = {}): PackedWaveform {
  const blockSize = Math.max(8, Math.min(255, options.blockSize ?? DEFAULT_BLOCK_SIZE));
  const quantBits = Math.max(2, Math.min(8, options.quantBits ?? DEFAULT_QUANT_BITS));
  const bucketCount = Math.floor(envelope.length / 2);
  const markers = (options.markers ?? [])
    .filter((marker) => Number.isFinite(marker.bucket))
    .map((marker) => ({
      bucket: Math.max(0, Math.min(Math.max(0, bucketCount - 1), Math.round(marker.bucket))),
      kind: marker.kind,
    }))
    .sort((a, b) => a.bucket - b.bucket || a.kind - b.kind);
  const buckets = bucketCount;
  const valueCount = buckets * 2;
  const quantised = new Uint16Array(valueCount);
  for (let i = 0; i < valueCount; i++) quantised[i] = quantise(envelope[i], quantBits);
  // Split the min and max planes: each is smooth, so delta mags shrink versus
  // the interleaved signal where consecutive values jump across the waveform.
  const ordered = new Uint16Array(valueCount);
  for (let bucket = 0; bucket < buckets; bucket++) {
    ordered[bucket] = quantised[bucket * 2];
    ordered[buckets + bucket] = quantised[bucket * 2 + 1];
  }

  const blockCount = Math.ceil(valueCount / blockSize);
  const offsets = new Uint32Array(blockCount + 1);
  const widths = new Uint8Array(blockCount);
  const payloads: Uint8Array[] = [];

  for (let block = 0; block < blockCount; block++) {
    const start = block * blockSize;
    const count = Math.min(blockSize, valueCount - start);
    const deltas = new Int32Array(count);
    let previous = 0;
    let previousDelta = 0;
    for (let i = 0; i < count; i++) {
      const value = ordered[start + i];
      const delta = value - previous;
      deltas[i] = delta - previousDelta;
      previous = value;
      previousDelta = delta;
    }
    const zigzag = deltaZigZagEncode(deltas);
    const cumulative = new Uint32Array(count);
    let sum = 0;
    for (let i = 0; i < count; i++) {
      sum += zigzag[i];
      cumulative[i] = sum;
    }
    const lowBits = lowBitWidth(sum + 1, count);
    widths[block] = lowBits;
    const lowMask = lowBits === 0 ? 0 : (1 << lowBits) - 1;
    const writer = new BitWriter(count * 2 + 16);
    for (let i = 0; i < count; i++) writer.writeBits(cumulative[i] & lowMask, lowBits);
    let high = 0;
    for (let i = 0; i < count; i++) {
      const next = cumulative[i] >>> lowBits;
      for (; high < next; high++) writer.writeBit(0);
      writer.writeBit(1);
    }
    payloads.push(writer.finish());
  }

  for (let block = 0; block < blockCount; block++) {
    offsets[block + 1] = offsets[block] + payloads[block].length;
  }

  const headerSize = 15;
  const indexSize = (blockCount + 1) * 4 + blockCount;
  const markerSize = markers.length * 3;
  const payloadSize = offsets[blockCount];
  const out = new Uint8Array(headerSize + indexSize + payloadSize + markerSize);
  const view = new DataView(out.buffer);
  view.setUint16(0, MAGIC, true);
  out[2] = VERSION;
  out[3] = quantBits;
  view.setUint16(4, buckets, true);
  out[6] = blockSize;
  view.setUint16(7, blockCount, true);
  view.setUint16(9, markers.length, true);
  view.setUint32(11, options.originalSamples ?? valueCount, true);

  let cursor = headerSize;
  for (let block = 0; block <= blockCount; block++) {
    view.setUint32(cursor, offsets[block], true);
    cursor += 4;
  }
  out.set(widths, cursor);
  cursor += blockCount;
  for (const payload of payloads) {
    out.set(payload, cursor);
    cursor += payload.length;
  }
  for (const marker of markers) {
    view.setUint16(cursor, marker.bucket, true);
    out[cursor + 2] = marker.kind;
    cursor += 3;
  }

  return {
    bytes: out,
    buckets,
    blockSize,
    quantBits,
    markers,
    originalSamples: options.originalSamples ?? valueCount,
  };
}

interface ParsedHeader {
  buckets: number;
  blockSize: number;
  blockCount: number;
  quantBits: number;
  markerCount: number;
  originalSamples: number;
  payloadStart: number;
  markerStart: number;
}

function parseHeader(bytes: Uint8Array): ParsedHeader | null {
  if (bytes.length < 15) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0, true) !== MAGIC) return null;
  const buckets = view.getUint16(4, true);
  const blockSize = bytes[6];
  const blockCount = view.getUint16(7, true);
  const markerCount = view.getUint16(9, true);
  const originalSamples = view.getUint32(11, true);
  const payloadStart = 15 + (blockCount + 1) * 4 + blockCount;
  const lastOffset = blockCount > 0 ? view.getUint32(15 + blockCount * 4, true) : 0;
  return {
    buckets,
    blockSize,
    blockCount,
    quantBits: bytes[3],
    markerCount,
    originalSamples,
    payloadStart,
    markerStart: payloadStart + lastOffset,
  };
}

function decodeBlock(
  bytes: Uint8Array,
  header: ParsedHeader,
  block: number,
): { values: Uint16Array; start: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offsetsAt = 15;
  const start = block * header.blockSize;
  const count = Math.min(header.blockSize, header.buckets * 2 - start);
  if (count <= 0) return { values: new Uint16Array(0), start };
  const payloadStart = header.payloadStart + view.getUint32(offsetsAt + block * 4, true);
  const payloadEnd = header.payloadStart + view.getUint32(offsetsAt + (block + 1) * 4, true);
  const lowBits = bytes[15 + (header.blockCount + 1) * 4 + block];
  const reader = new BitReader(bytes.subarray(payloadStart, payloadEnd));
  const lowMask = lowBits === 0 ? 0 : (1 << lowBits) - 1;
  const lows = new Uint32Array(count);
  for (let i = 0; i < count; i++) lows[i] = reader.readBits(lowBits) & lowMask;
  const cumulative = new Uint32Array(count);
  let high = 0;
  for (let i = 0; i < count; i++) {
    high += reader.readUnary();
    cumulative[i] = (high << lowBits) | lows[i];
  }
  const zigzag = new Uint32Array(count);
  let previous = 0;
  for (let i = 0; i < count; i++) {
    zigzag[i] = cumulative[i] - previous;
    previous = cumulative[i];
  }
  const deltas = deltaZigZagDecode(zigzag);
  const values = new Uint16Array(count);
  let value = 0;
  let delta = 0;
  for (let i = 0; i < count; i++) {
    delta += deltas[i];
    value += delta;
    values[i] = value;
  }
  return { values, start };
}

export function decompressEnvelope(packed: PackedWaveform): {
  envelope: Float32Array;
  markers: WaveMarker[];
} {
  const header = parseHeader(packed.bytes);
  if (!header) return { envelope: new Float32Array(0), markers: [] };
  const envelope = new Float32Array(header.buckets * 2);
  for (let block = 0; block < header.blockCount; block++) {
    const { values, start } = decodeBlock(packed.bytes, header, block);
    for (let i = 0; i < values.length; i++) {
      const planeIndex = start + i;
      const value = dequantise(values[i], header.quantBits);
      if (planeIndex < header.buckets) envelope[planeIndex * 2] = value;
      else envelope[(planeIndex - header.buckets) * 2 + 1] = value;
    }
  }
  const markers: WaveMarker[] = [];
  const view = new DataView(packed.bytes.buffer, packed.bytes.byteOffset, packed.bytes.byteLength);
  for (let i = 0; i < header.markerCount; i++) {
    const at = header.markerStart + i * 3;
    markers.push({ bucket: view.getUint16(at, true), kind: packed.bytes[at + 2] as WaveMarkerKind });
  }
  return { envelope, markers };
}

/** O(1) random access: decode only the block containing the requested bucket. */
export function seekWaveform(packed: PackedWaveform, bucket: number): { min: number; max: number } {
  const header = parseHeader(packed.bytes);
  if (!header || bucket < 0 || bucket >= header.buckets) return { min: 0, max: 0 };
  const read = (planeIndex: number): number => {
    const block = Math.floor(planeIndex / header.blockSize);
    const { values, start } = decodeBlock(packed.bytes, header, block);
    const offset = planeIndex - start;
    return offset >= 0 && offset < values.length ? dequantise(values[offset], header.quantBits) : 0;
  };
  return { min: read(bucket), max: read(header.buckets + bucket) };
}

export function compressWaveform(samples: Float32Array, options: WaveformOptions = {}): PackedWaveform {
  if (samples.length === 0) {
    return compressEnvelope(new Float32Array(0), { ...options, originalSamples: 0 });
  }
  const buckets = Math.max(1, Math.min(65535, options.buckets ?? DEFAULT_BUCKETS));
  const envelope = extractEnvelope(samples, buckets);
  return compressEnvelope(envelope, {
    ...options,
    buckets,
    originalSamples: options.originalSamples ?? samples.length,
  });
}

export function waveformByteSize(samples: number, buckets = DEFAULT_BUCKETS, quantBits = DEFAULT_QUANT_BITS): number {
  return Math.ceil((buckets * 2 * quantBits) / 8) + samples * 0;
}

export function compressionRatio(packed: PackedWaveform): number {
  const original = packed.originalSamples * 4;
  return original > 0 ? 1 - packed.bytes.length / original : 0;
}
