export interface FlacOptions {
  sampleRate?: number;
  bitsPerSample?: 16;
  blockSize?: number;
}

const CRC8_TABLE = (() => {
  const table = new Uint8Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 0x80 ? ((value << 1) ^ 0x07) & 0xff : (value << 1) & 0xff;
    table[index] = value;
  }
  return table;
})();

function crc8(data: Uint8Array): number {
  let crc = 0;
  for (let index = 0; index < data.length; index++) crc = CRC8_TABLE[crc ^ data[index]];
  return crc;
}

function crc16(data: Uint8Array): number {
  let crc = 0;
  for (let index = 0; index < data.length; index++) {
    crc ^= data[index] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

class BitWriter {
  private bytes: number[] = [];
  private acc = 0;
  private bits = 0;

  write(value: number, count: number): void {
    for (let index = count - 1; index >= 0; index--) this.writeBit((value >>> index) & 1);
  }

  writeSigned(value: number, count: number): void {
    this.write(value & ((1 << count) - 1), count);
  }

  writeUnary(quotient: number): void {
    for (let index = 0; index < quotient; index++) this.writeBit(0);
    this.writeBit(1);
  }

  writeBytes(data: Uint8Array): void {
    this.align();
    for (const byte of data) this.bytes.push(byte & 0xff);
  }

  align(): void {
    if (this.bits > 0) this.write(0, 8 - this.bits);
  }

  private writeBit(bit: number): void {
    this.acc = (this.acc << 1) | (bit & 1);
    this.bits += 1;
    if (this.bits === 8) {
      this.bytes.push(this.acc & 0xff);
      this.acc = 0;
      this.bits = 0;
    }
  }

  toBytes(): Uint8Array {
    this.align();
    return Uint8Array.from(this.bytes);
  }
}

function utf8Number(value: number): number[] {
  if (value < 0x80) return [value];
  const count = value < 0x800 ? 2 : value < 0x10000 ? 3 : value < 0x200000 ? 4 : value < 0x4000000 ? 5 : 6;
  const out = new Array<number>(count).fill(0);
  let remaining = value;
  for (let index = count - 1; index >= 1; index--) {
    out[index] = 0x80 | (remaining & 0x3f);
    remaining = Math.floor(remaining / 64);
  }
  out[0] = [0, 0, 0xc0, 0xe0, 0xf0, 0xf8, 0xfc][count] | remaining;
  return out;
}

function toInt16(samples: Float32Array): Int32Array {
  const out = new Int32Array(samples.length);
  for (let index = 0; index < samples.length; index++) {
    const value = Math.max(-1, Math.min(1, samples[index] ?? 0));
    out[index] = Math.max(-32768, Math.min(32767, Math.round(value * 32767)));
  }
  return out;
}

function fixedResidual(samples: Int32Array, index: number, order: number): number {
  if (order === 0) return samples[index];
  if (order === 1) return samples[index] - samples[index - 1];
  return samples[index] - 2 * samples[index - 1] + samples[index - 2];
}

function bestOrder(samples: Int32Array, length: number, maxOrder: number): number {
  let best = 0;
  let bestCost = Number.POSITIVE_INFINITY;
  for (let order = 0; order <= maxOrder; order++) {
    if (length <= order + 1) break;
    let cost = 0;
    for (let index = order; index < length && cost < bestCost; index++) {
      cost += Math.abs(fixedResidual(samples, index, order));
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = order;
    }
  }
  return best;
}

function riceParameter(samples: Int32Array, length: number, order: number): number {
  const residuals: number[] = [];
  for (let index = order; index < length; index++) {
    const value = fixedResidual(samples, index, order);
    residuals.push(value >= 0 ? value * 2 : -value * 2 - 1);
  }
  let best = 0;
  let bestBits = Number.POSITIVE_INFINITY;
  for (let k = 0; k <= 14; k++) {
    let bits = 0;
    for (const value of residuals) bits += (value >>> k) + 1 + k;
    if (bits < bestBits) {
      bestBits = bits;
      best = k;
    }
  }
  return best;
}

function writeSubframe(writer: BitWriter, samples: Int32Array, length: number, bps: number): void {
  const order = bestOrder(samples, length, Math.min(2, bps > 16 ? 4 : 2));
  writer.write(0, 1);
  writer.write(8 + order, 6);
  writer.write(0, 1);
  for (let index = 0; index < order; index++) writer.writeSigned(samples[index], bps);
  writer.write(0, 2);
  writer.write(0, 4);
  const k = riceParameter(samples, length, order);
  writer.write(k, 4);
  for (let index = order; index < length; index++) {
    const residual = fixedResidual(samples, index, order);
    const mapped = residual >= 0 ? residual * 2 : -residual * 2 - 1;
    writer.writeUnary(mapped >>> k);
    writer.write(mapped & ((1 << k) - 1), k);
  }
}

export function encodeFlac(channels: Float32Array[], options: FlacOptions = {}): Uint8Array {
  const sampleRate = options.sampleRate ?? 44100;
  const bps = 16;
  const blockSize = options.blockSize ?? 4096;
  const channelCount = Math.max(1, Math.min(8, channels.length));
  const totalSamples = channels[0]?.length ?? 0;
  const pcm = channels.map(toInt16);

  const streamInfo = new BitWriter();
  streamInfo.write(blockSize, 16);
  streamInfo.write(blockSize, 16);
  streamInfo.write(0, 24);
  streamInfo.write(0, 24);
  streamInfo.write(sampleRate, 20);
  streamInfo.write(channelCount - 1, 3);
  streamInfo.write(bps - 1, 5);
  streamInfo.write(Math.floor(totalSamples / 0x100000000), 4);
  streamInfo.write(totalSamples >>> 0, 32);
  for (let index = 0; index < 16; index++) streamInfo.write(0, 8);
  const streamInfoBytes = streamInfo.toBytes();

  const output: Uint8Array[] = [new TextEncoder().encode('fLaC')];
  const metadata = new Uint8Array(4 + streamInfoBytes.length);
  metadata[0] = 0x80;
  metadata[1] = 0;
  metadata[2] = 0;
  metadata[3] = streamInfoBytes.length;
  metadata.set(streamInfoBytes, 4);
  output.push(metadata);

  let frameIndex = 0;
  for (let start = 0; start < totalSamples; start += blockSize, frameIndex++) {
    const length = Math.min(blockSize, totalSamples - start);
    const header = new BitWriter();
    header.write(0x3ffe, 14);
    header.write(0, 1);
    header.write(0, 1);
    header.write(7, 4);
    header.write(0, 4);
    header.write(channelCount - 1, 4);
    header.write(0, 3);
    header.write(0, 1);
    for (const byte of utf8Number(frameIndex)) header.write(byte, 8);
    header.write(length - 1, 16);
    const headerBytes = header.toBytes();

    const frame = new BitWriter();
    frame.writeBytes(headerBytes);
    frame.write(crc8(headerBytes), 8);
    for (let channel = 0; channel < channelCount; channel++) {
      writeSubframe(frame, pcm[channel].subarray(start, start + length), length, bps);
    }
    const frameBytes = frame.toBytes();
    const checksum = crc16(frameBytes);
    const complete = new Uint8Array(frameBytes.length + 2);
    complete.set(frameBytes, 0);
    complete[frameBytes.length] = (checksum >> 8) & 0xff;
    complete[frameBytes.length + 1] = checksum & 0xff;
    output.push(complete);
  }

  const size = output.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(size);
  let offset = 0;
  for (const part of output) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
