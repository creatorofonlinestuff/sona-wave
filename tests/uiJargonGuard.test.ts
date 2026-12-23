import { describe, expect, it } from 'vitest';
import {
  AUDIENCE_MODES,
  AUDIENCE_PROFILES,
} from '../src/lib/studio/audienceProfiles';
import {
  DEVICE_IDS,
  DEVICE_PROFILES,
} from '../src/lib/physics/devicePerception';
import {
  OPEN_MUSIC_CORPUS,
  corpusInsights,
  matchCorpus,
} from '../src/lib/corpus/openMusicCorpus';

/**
 * Terms that must never reach a musician's eyes. The math keeps its rigorous
 * names inside the kernels; the interface speaks about sound.
 */
const BANNED = [
  'Wasserstein',
  'Kantorovich',
  'Sinkhorn',
  'Dirichlet',
  'Eigenvalue',
  'Bark',
  'ERB',
  'cents deviation',
  'Markov transition',
  'L2 norm',
  'cosine similarity',
  'FFT bin',
  'convolver impulse',
  'biquad transfer function',
  'harmonic phantom fundamental',
  'JSON schema',
  'power iteration',
  'tanh jet',
  'dispersion',
  'Parseval',
  'centroid',
  'circuit breaker',
  'schema clamping',
  'Kuramoto',
  'Lempel-Ziv',
  'minimax',
  'STFT',
  'monzo',
  'Tenney',
  'Plomp-Levelt',
  'Bjorklund',
  'Karplus-Strong',
  'entropy',
  'parameter',
  'dB',
  'Hz',
  'kHz',
  'LUFS',
  'RMS',
  'ms',
] as const;

/**
 * Stricter vocabulary enforced on the newest studio surfaces: engineering
 * units and data words are banned there even though older panels still show
 * conventional level units.
 */
const STRICT_BANNED = [
  ...BANNED,
  'dB',
  'Hz',
  'LUFS',
  'RMS',
  'JSON',
  'API',
  'Web Audio',
  'vector',
  'tensor',
  'payload',
  'schema',
  'heuristic',
  'deterministic',
  'MIDI',
] as const;

const RAW_SOURCES = {
  ...(import.meta.glob('../src/components/**/*.tsx', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>),
  ...(import.meta.glob('../src/App.tsx', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>),
  ...(import.meta.glob(
    '../src/lib/{studio,corpus}/**/*.ts',
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>),
  ...(import.meta.glob(
    '../src/lib/physics/{devicePerception,microtonalLattice,optimalTransportMasking,ragaGrammarField}.ts',
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>),
};

const STRICT_SOURCES = {
  ...(import.meta.glob(
    '../src/components/studio/{AcousticBodyPanel,MultiDeviceBalancePanel,GrooveCoachPanel,CoPilotPanel}.tsx',
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>),
  ...(import.meta.glob(
    ['../src/lib/copilot/arrangementPatchParser.ts',
     '../src/lib/musicMath/dynamicalSystems.ts',
     '../src/lib/studio/acousticTools.ts'],
    { query: '?raw', import: 'default', eager: true },
  ) as Record<string, string>),
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function bannedTermIn(text: string): string | null {
  for (const term of BANNED) {
    if (new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i').test(text)) return term;
  }
  return null;
}

function strictBannedTermIn(text: string): string | null {
  for (const term of STRICT_BANNED) {
    if (new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i').test(text)) return term;
  }
  return null;
}

/**
 * Extract only user-facing strings: quoted literals, template literals and
 * JSX text. Comments and imports are stripped first so the rigorous math
 * prose in kernel headers is free to use its proper vocabulary.
 */
export function extractUserFacing(source: string, includeJsxText = true): string[] {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ');
  const withoutImports = withoutComments
    .split('\n')
    .filter(
      (line) =>
        !/^\s*import\b/.test(line) &&
        !/^\s*export\s+(\*|\{)/.test(line) &&
        !/^\s*\} from\b/.test(line),
    )
    .join('\n');
  const output: string[] = [];
  const literals: RegExp[] = [
    /'((?:\\.|[^'\\])*)'/g,
    /"((?:\\.|[^"\\])*)"/g,
    /`((?:\\.|[^`\\])*)`/g,
  ];
  for (const pattern of literals) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(withoutImports))) output.push(match[1]);
  }
  const jsxText = />([^<>{}]+)</g;
  let match: RegExpExecArray | null;
  while (includeJsxText && (match = jsxText.exec(withoutImports))) {
    const text = match[1].replace(/\s+/g, ' ').trim();
    if (!/[a-zA-Z]/.test(text)) continue;
    if (/[;=()[\]$]/.test(text)) continue;
    if (text.length > 400) continue;
    output.push(text);
  }
  return output;
}

function allStrings(value: unknown, output: string[] = []): string[] {
  if (typeof value === 'string') output.push(value);
  else if (Array.isArray(value)) value.forEach((entry) => allStrings(entry, output));
  else if (value && typeof value === 'object') {
    for (const entry of Object.values(value)) allStrings(entry, output);
  }
  return output;
}

describe('musician UI jargon guard', () => {
  it('keeps banned technical terms out of component and kernel copy', () => {
    const offenders: string[] = [];
    for (const [path, source] of Object.entries(RAW_SOURCES)) {
      for (const text of extractUserFacing(source, path.endsWith('.tsx'))) {
        const term = bannedTermIn(text);
        if (term) offenders.push(`${path}: "${term}" inside ${text.slice(0, 90)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('keeps runtime profile, device and reference copy clean', () => {
    const runtimeStrings = [
      ...AUDIENCE_MODES.flatMap((mode) => allStrings(AUDIENCE_PROFILES[mode])),
      ...DEVICE_IDS.flatMap((id) => allStrings(DEVICE_PROFILES[id])),
      ...OPEN_MUSIC_CORPUS.records.flatMap((record) =>
        allStrings({
          title: record.title,
          artist: record.artist ?? '',
          tradition: record.tradition,
          tags: record.tags,
          license: record.license,
        }),
      ),
    ];
    const reference = OPEN_MUSIC_CORPUS.records[0];
    runtimeStrings.push(
      ...corpusInsights(reference.features, matchCorpus(reference.features, OPEN_MUSIC_CORPUS.records, 3)),
    );
    const offenders = runtimeStrings
      .map((text) => ({ text, term: bannedTermIn(text) }))
      .filter((entry) => entry.term !== null);
    expect(offenders).toEqual([]);
  });

  it('keeps strict engineering and DSP vocabulary out of the newest studio surfaces', () => {
    const offenders: string[] = [];
    for (const [path, source] of Object.entries(STRICT_SOURCES)) {
      for (const text of extractUserFacing(source, path.endsWith('.tsx'))) {
        const term = strictBannedTermIn(text);
        if (term) offenders.push(`${path}: "${term}" inside ${text.slice(0, 90)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('actually catches a planted violation', () => {
    const planted = `export const Bad = () => <p title="fft bin">The FFT bin is loud</p>;`;
    const extracted = extractUserFacing(planted);
    expect(extracted.some((text) => bannedTermIn(text) === 'FFT bin')).toBe(true);
    const clean = `export const Good = () => <p>Warm up the low-mids</p>;`;
    expect(extractUserFacing(clean).some((text) => bannedTermIn(text))).toBe(false);
  });
});
