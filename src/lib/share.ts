import { Chord, TuningSystem, getScale } from './harmony';
import { StudioPalette } from './palette';

export interface SharedSession {
  v: 1;
  scaleId: string;
  rootMidi: number;
  tuning: TuningSystem;
  bpm: number;
  swing: number;
  seed: number;
  vibe: string;
  progression: Chord[];
  palette: StudioPalette | null;
}

interface CompactChord {
  r: number;
  q: number[];
  n: string;
  m: string;
  w: string;
  d: number;
}

function base64UrlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeSession(session: SharedSession): string {
  const payload = {
    v: 1,
    s: session.scaleId,
    r: session.rootMidi,
    t: session.tuning,
    b: session.bpm,
    w: Math.round(session.swing * 1000) / 1000,
    d: session.seed,
    m: session.vibe,
    p: session.progression.map<CompactChord>((chord) => ({
      r: chord.rootMidi,
      q: chord.notes,
      n: chord.name,
      m: chord.roman,
      w: chord.swara,
      d: chord.degree,
    })),
    c: session.palette
      ? {
          i: session.palette.id,
          n: session.palette.name,
          o: session.palette.mode,
          k: session.palette.tokens,
        }
      : null,
  };
  return base64UrlEncode(JSON.stringify(payload));
}

export function decodeSession(token: string): SharedSession | null {
  try {
    const parsed = JSON.parse(base64UrlDecode(token)) as Record<string, unknown>;
    if (parsed.v !== 1) return null;
    const scaleId = typeof parsed.s === 'string' ? parsed.s : null;
    const rootMidi = typeof parsed.r === 'number' ? parsed.r : null;
    const tuning = parsed.t === 'just' || parsed.t === '12-TET' ? parsed.t : null;
    if (!scaleId || rootMidi === null || !tuning) return null;
    getScale(scaleId);

    const progression: Chord[] = (Array.isArray(parsed.p) ? parsed.p : []).flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return [];
      const item = raw as Record<string, unknown>;
      const notes = Array.isArray(item.q)
        ? item.q.filter((value): value is number => typeof value === 'number')
        : [];
      if (notes.length === 0) return [];
      return [
        {
          degree: typeof item.d === 'number' ? item.d : 0,
          name: String(item.n ?? '?'),
          roman: String(item.m ?? 'I'),
          swara: String(item.w ?? 'Sa'),
          rootMidi: typeof item.r === 'number' ? item.r : notes[0],
          notes,
          inversion: 0,
          tension: 0,
        },
      ];
    });
    if (progression.length === 0) return null;

    const paletteRaw =
      parsed.c && typeof parsed.c === 'object' ? (parsed.c as Record<string, unknown>) : null;
    const rawTokens =
      paletteRaw && paletteRaw.k && typeof paletteRaw.k === 'object'
        ? (paletteRaw.k as Record<string, unknown>)
        : null;
    const palette: StudioPalette | null = rawTokens
      ? {
          id: String(paletteRaw?.i ?? 'shared'),
          name: String(paletteRaw?.n ?? 'Shared palette'),
          description: 'Restored from a shared SonaWave session link.',
          mode: paletteRaw?.o === 'dark' ? 'dark' : 'light',
          tokens: Object.fromEntries(
            Object.entries(rawTokens).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
          ),
        }
      : null;

    return {
      v: 1,
      scaleId,
      rootMidi,
      tuning,
      bpm: typeof parsed.b === 'number' ? parsed.b : 96,
      swing: typeof parsed.w === 'number' ? parsed.w : 0.1,
      seed: typeof parsed.d === 'number' ? parsed.d : 1,
      vibe: typeof parsed.m === 'string' ? parsed.m : 'Shared session',
      progression,
      palette,
    };
  } catch {
    return null;
  }
}

export function sessionFromUrlHash(hash: string): SharedSession | null {
  const match = hash.match(/[#&]s=([^&]+)/);
  return match ? decodeSession(match[1]) : null;
}
