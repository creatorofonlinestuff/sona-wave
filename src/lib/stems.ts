import { Arrangement } from './producer';
import {
  NotationCard,
  renderStaffSvg,
  renderSwaraSvg,
  renderTabSvg,
} from './notation';
import { encodeWav } from './wav';
import { encodeFlac } from './flac';
import { ZipEntry, createZip } from './zip';

export interface StemPcm {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface StemRender {
  name: string;
  pcm: StemPcm;
}

export type StemFormat = 'wav' | 'flac';

export interface StemPackOptions {
  arrangement: Arrangement;
  stems: StemRender[];
  format: StemFormat;
  card: NotationCard;
  tuningLabel?: string;
}

export function renderNotationHtml(card: NotationCard): string {
  const swara = renderSwaraSvg(card);
  const staff = renderStaffSvg(card);
  const tab = renderTabSvg(card);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${card.title} · SonaWave notation</title>
<style>
  :root { color-scheme: light; }
  body { margin: 32px; background: #faf8f5; color: #2b2118; font-family: Georgia, 'Times New Roman', serif; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p { margin: 0 0 18px; font-family: ui-monospace, monospace; font-size: 11px; opacity: 0.7; }
  section { background: #fffdf9; border: 1px solid #e0d7c9; border-radius: 10px; padding: 16px; margin-bottom: 18px; break-inside: avoid; }
  svg { width: 100%; height: auto; display: block; }
  h2 { font-size: 12px; letter-spacing: 0.12em; text-transform: uppercase; margin: 0 0 10px; color: #6b1d2f; }
  @media print { body { margin: 0; } section { border-color: #ccc; } }
</style>
</head>
<body>
<h1>${card.title}</h1>
<p>${card.scaleName} · ${card.bpm} BPM · ${card.tala} · ${card.tuningLabel}</p>
<section><h2>Bhatkhande Swara-Lipi</h2>${swara}</section>
<section><h2>Western staff</h2>${staff}</section>
<section><h2>Tablature</h2>${tab}</section>
</body>
</html>`;
}

function safeName(name: string): string {
  return name.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase();
}

export function buildStemPack(options: StemPackOptions): Uint8Array {
  const entries: ZipEntry[] = [];
  const encoder = new TextEncoder();
  for (const stem of options.stems) {
    const filename = `stems/${safeName(stem.name)}.${options.format}`;
    if (options.format === 'wav') {
      const bytes = new Uint8Array(
        encodeWav([stem.pcm.left, stem.pcm.right], stem.pcm.sampleRate),
      );
      entries.push({ name: filename, data: bytes });
    } else {
      const bytes = encodeFlac([stem.pcm.left, stem.pcm.right], {
        sampleRate: stem.pcm.sampleRate,
      });
      entries.push({ name: filename, data: bytes });
    }
  }

  const manifest = {
    app: 'SonaWave',
    title: options.arrangement.title,
    bpm: options.arrangement.bpm,
    scaleId: options.arrangement.scaleId,
    rootMidi: options.arrangement.rootMidi,
    tuning: options.tuningLabel ?? options.card.tuningLabel,
    format: options.format,
    stems: options.stems.map((stem) => ({
      name: stem.name,
      file: `stems/${safeName(stem.name)}.${options.format}`,
      sampleRate: stem.pcm.sampleRate,
      samples: stem.pcm.left.length,
    })),
    notation: {
      scale: options.card.scaleName,
      tala: options.card.tala,
      events: options.card.tokens.length,
    },
  };
  entries.push({
    name: 'manifest.json',
    data: encoder.encode(JSON.stringify(manifest, null, 2)),
  });
  entries.push({
    name: 'notation.html',
    data: encoder.encode(renderNotationHtml(options.card)),
  });
  entries.push({
    name: 'swara-lipi.txt',
    data: encoder.encode(
      options.card.matras
        .map((matra) => matra.map((token) => token.text).join(' ') || '–')
        .join(' | '),
    ),
  });
  return createZip(entries);
}
