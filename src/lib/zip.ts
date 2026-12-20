export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index++) {
    crc = CRC_TABLE[(crc ^ data[index]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(): { time: number; date: number } {
  return { time: 0, date: 0x21 };
}

function writeUint16(view: DataView, offset: number, value: number): number {
  view.setUint16(offset, value & 0xffff, true);
  return offset + 2;
}

function writeUint32(view: DataView, offset: number, value: number): number {
  view.setUint32(offset, value >>> 0, true);
  return offset + 4;
}

const encoder = new TextEncoder();

export function createZip(entries: ZipEntry[]): Uint8Array {
  const { time, date } = dosDateTime();
  const prepared = entries.map((entry) => ({
    name: encoder.encode(entry.name),
    data: entry.data,
    crc: crc32(entry.data),
  }));

  const localSize = prepared.reduce(
    (sum, entry) => sum + 30 + entry.name.length + entry.data.length,
    0,
  );
  const centralSize = prepared.reduce((sum, entry) => sum + 46 + entry.name.length, 0);
  const total = localSize + centralSize + 22;
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  const offsets: number[] = [];

  for (const entry of prepared) {
    offsets.push(offset);
    offset = writeUint32(view, offset, 0x04034b50);
    offset = writeUint16(view, offset, 20);
    offset = writeUint16(view, offset, 0x0800);
    offset = writeUint16(view, offset, 0);
    offset = writeUint16(view, offset, time);
    offset = writeUint16(view, offset, date);
    offset = writeUint32(view, offset, entry.crc);
    offset = writeUint32(view, offset, entry.data.length);
    offset = writeUint32(view, offset, entry.data.length);
    offset = writeUint16(view, offset, entry.name.length);
    offset = writeUint16(view, offset, 0);
    bytes.set(entry.name, offset);
    offset += entry.name.length;
    bytes.set(entry.data, offset);
    offset += entry.data.length;
  }

  const centralStart = offset;
  prepared.forEach((entry, index) => {
    offset = writeUint32(view, offset, 0x02014b50);
    offset = writeUint16(view, offset, 20);
    offset = writeUint16(view, offset, 20);
    offset = writeUint16(view, offset, 0x0800);
    offset = writeUint16(view, offset, 0);
    offset = writeUint16(view, offset, time);
    offset = writeUint16(view, offset, date);
    offset = writeUint32(view, offset, entry.crc);
    offset = writeUint32(view, offset, entry.data.length);
    offset = writeUint32(view, offset, entry.data.length);
    offset = writeUint16(view, offset, entry.name.length);
    offset = writeUint16(view, offset, 0);
    offset = writeUint16(view, offset, 0);
    offset = writeUint16(view, offset, 0);
    offset = writeUint16(view, offset, 0);
    offset = writeUint32(view, offset, 0);
    offset = writeUint32(view, offset, offsets[index]);
    bytes.set(entry.name, offset);
    offset += entry.name.length;
  });

  const centralDirSize = offset - centralStart;
  offset = writeUint32(view, offset, 0x06054b50);
  offset = writeUint16(view, offset, 0);
  offset = writeUint16(view, offset, 0);
  offset = writeUint16(view, offset, prepared.length);
  offset = writeUint16(view, offset, prepared.length);
  offset = writeUint32(view, offset, centralDirSize);
  offset = writeUint32(view, offset, centralStart);
  writeUint16(view, offset, 0);
  return bytes;
}
