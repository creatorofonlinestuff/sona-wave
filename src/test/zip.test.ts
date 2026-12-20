import { describe, expect, it } from 'vitest';
import { createZip, crc32 } from '../lib/zip';

const encoder = new TextEncoder();

describe('zip writer', () => {
  it('matches the reference CRC32 vector', () => {
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes local headers, central directory and EOCD', () => {
    const first = encoder.encode('hello sonawave');
    const zip = createZip([
      { name: 'a.txt', data: first },
      { name: 'stems/b.bin', data: new Uint8Array([1, 2, 3, 4]) },
    ]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);

    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(14, true)).toBe(crc32(first));
    expect(view.getUint32(18, true)).toBe(first.length);
    const nameLength = view.getUint16(26, true);
    expect(new TextDecoder().decode(zip.slice(30, 30 + nameLength))).toBe('a.txt');
    expect(new TextDecoder().decode(zip.slice(30 + nameLength, 30 + nameLength + first.length))).toBe(
      'hello sonawave',
    );

    const eocd = zip.length - 22;
    expect(view.getUint32(eocd, true)).toBe(0x06054b50);
    expect(view.getUint16(eocd + 8, true)).toBe(2);
    expect(view.getUint16(eocd + 10, true)).toBe(2);
    const centralOffset = view.getUint32(eocd + 16, true);
    expect(view.getUint32(centralOffset, true)).toBe(0x02014b50);
    expect(view.getUint32(eocd + 12, true)).toBe(eocd - centralOffset);
  });

  it('round-trips an empty archive', () => {
    const zip = createZip([]);
    expect(zip.length).toBe(22);
    const view = new DataView(zip.buffer);
    expect(view.getUint32(0, true)).toBe(0x06054b50);
    expect(view.getUint16(10, true)).toBe(0);
  });
});
