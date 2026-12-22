import { Chord, TuningSystem, getScale } from './harmony';
import { StudioPalette } from './palette';

export interface SharedLoopTrack {
  id: string;
  muted: boolean;
  soloed: boolean;
  gainDb: number;
  /** 32-step groove envelope, each step 0..15. */
  envelope: number[] | null;
}

export interface SharedLoopPattern {
  bpm: number;
  bars: number;
  sampleRate: number;
  tracks: SharedLoopTrack[];
}

export interface SharedPatch {
  instrument: string;
  melodyVoice?: 'piano' | 'bansuri' | 'sitar';
}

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
  loop?: SharedLoopPattern;
  patch?: SharedPatch;
}

/** Hard cap so a corrupted or hostile hash cannot exhaust the URL/boot path. */
export const MAX_SESSION_TOKEN = 12000;
const LOOP_TRACK_IDS = new Set(['tanpura', 'tala', 'melody', 'overdub']);
const MAX_ENVELOPE_STEPS = 128;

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

function boundedNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value))
    : null;
}

/** Strictly validate the compact loop payload; bad fields are dropped, not fatal. */
export function decodeLoopPattern(raw: unknown): SharedLoopPattern | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  const bpm = boundedNumber(record.b, 20, 320);
  const bars = boundedNumber(record.r, 1, 8);
  const sampleRate = boundedNumber(record.s, 8000, 192000);
  if (bpm === null || bars === null || sampleRate === null) return undefined;
  const seen = new Set<string>();
  const tracks: SharedLoopTrack[] = [];
  for (const entry of Array.isArray(record.t) ? record.t.slice(0, 4) : []) {
    if (!Array.isArray(entry) || entry.length < 1) continue;
    const id = typeof entry[0] === 'string' ? entry[0].slice(0, 16) : '';
    if (!LOOP_TRACK_IDS.has(id) || seen.has(id)) continue;
    seen.add(id);
    const envelopeRaw = typeof entry[4] === 'string' ? entry[4].slice(0, MAX_ENVELOPE_STEPS) : '';
    const envelope = envelopeRaw
      ? Array.from(envelopeRaw, (character) => {
          const value = parseInt(character, 16);
          return Number.isFinite(value) ? Math.max(0, Math.min(15, value)) : 0;
        })
      : null;
    tracks.push({
      id,
      muted: entry[1] === 1,
      soloed: entry[2] === 1,
      gainDb: Math.max(-24, Math.min(6, Math.round(Number(entry[3]) || 0))),
      envelope: envelope && envelope.some((value) => value > 0) ? envelope : null,
    });
  }
  if (tracks.length === 0) return undefined;
  return { bpm, bars, sampleRate, tracks };
}

export function decodePatch(raw: unknown): SharedPatch | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  const instrument = typeof record.n === 'string' ? record.n.slice(0, 24) : 'studio';
  const melodyVoice =
    record.m === 'piano' || record.m === 'bansuri' || record.m === 'sitar'
      ? record.m
      : undefined;
  return { instrument, ...(melodyVoice ? { melodyVoice } : {}) };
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
    l: session.loop
      ? {
          b: session.loop.bpm,
          r: session.loop.bars,
          s: session.loop.sampleRate,
          t: (Array.isArray(session.loop.tracks) ? session.loop.tracks.slice(0, 4) : []).map((track) => [
            track.id,
            track.muted ? 1 : 0,
            track.soloed ? 1 : 0,
            Math.round(track.gainDb),
            track.envelope
              ? track.envelope
                  .slice(0, MAX_ENVELOPE_STEPS)
                  .map((value) => Math.max(0, Math.min(15, Math.round(value))).toString(16))
                  .join('')
              : '',
          ]),
        }
      : undefined,
    i: session.patch
      ? { n: session.patch.instrument, m: session.patch.melodyVoice }
      : undefined,
  };
  return base64UrlEncode(JSON.stringify(payload));
}

export function decodeSession(token: string): SharedSession | null {
  if (typeof token !== 'string' || token.length > MAX_SESSION_TOKEN) return null;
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

    const loop = decodeLoopPattern(parsed.l);
    const patch = decodePatch(parsed.i);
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
      ...(loop ? { loop } : {}),
      ...(patch ? { patch } : {}),
    };
  } catch {
    return null;
  }
}

export function sessionFromUrlHash(hash: string): SharedSession | null {
  const match = hash.match(/[#&]s=([^&]+)/);
  return match ? decodeSession(match[1]) : null;
}
