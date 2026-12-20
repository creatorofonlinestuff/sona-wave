import { describe, expect, it } from 'vitest';
import { buildStemPack, renderNotationHtml } from '../lib/stems';
import { buildNotationCard } from '../lib/notation';
import { generateArrangement } from '../lib/producer';

function listZipEntries(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.length - 22;
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const names: string[] = [];
  for (let index = 0; index < count; index++) {
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    names.push(new TextDecoder().decode(bytes.slice(offset + 46, offset + 46 + nameLength)));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

const pcm = {
  left: new Float32Array([0.1, -0.2, 0.3, 0]),
  right: new Float32Array([0, 0.2, -0.1, 0.05]),
  sampleRate: 44100,
};

describe('stem pack export', () => {
  const arrangement = generateArrangement('Yaman raga fusion', 4);
  const card = buildNotationCard(arrangement);

  it('packs WAV stems with manifest and notation', () => {
    const zip = buildStemPack({
      arrangement,
      stems: [{ name: 'master', pcm }, { name: 'tabla', pcm }],
      format: 'wav',
      card,
    });
    const names = listZipEntries(zip);
    expect(names).toEqual([
      'stems/master.wav',
      'stems/tabla.wav',
      'manifest.json',
      'notation.html',
      'swara-lipi.txt',
    ]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const nameLength = view.getUint16(26, true);
    const dataStart = 30 + nameLength;
    expect(String.fromCharCode(...zip.slice(dataStart, dataStart + 4))).toBe('RIFF');
  });

  it('packs FLAC stems with the fLaC marker', () => {
    const zip = buildStemPack({
      arrangement,
      stems: [{ name: 'master', pcm }],
      format: 'flac',
      card,
    });
    const names = listZipEntries(zip);
    expect(names).toContain('stems/master.flac');
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const nameLength = view.getUint16(26, true);
    const dataStart = 30 + nameLength;
    expect(String.fromCharCode(...zip.slice(dataStart, dataStart + 4))).toBe('fLaC');
  });

  it('renders a printable notation card', () => {
    const html = renderNotationHtml(card);
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('Bhatkhande Swara-Lipi');
    expect(html).toContain('Western staff');
    expect(html).toContain('Tablature');
  });
});
