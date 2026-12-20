import { useEffect, useRef, useState } from 'react';
import { Chord, NOTE_NAMES, getScale } from '../lib/harmony';
import {
  intervalVector,
  matchThaat,
  melakartaNumber,
  pitchClassMask,
  scaleMatches,
} from '../lib/tuning';
import { Icon } from './Icon';

interface MusicBrainzArtist {
  id: string;
  name: string;
  country?: string;
  disambiguation?: string;
  tags?: Array<{ name: string }>;
}

type MidiMessageEvent = { data: Uint8Array };
type MidiInputLike = {
  id: string;
  name?: string | null;
  manufacturer?: string | null;
  onmidimessage: ((event: MidiMessageEvent) => void) | null;
};
type MidiAccessLike = { inputs: Map<string, MidiInputLike> };

export function DiscoveryPanel({
  className,
  chord,
  scaleId,
  onMidiNoteOn,
  onMidiNoteOff,
}: {
  className?: string;
  chord: Chord | null;
  scaleId: string;
  onMidiNoteOn: (midi: number) => void;
  onMidiNoteOff: (midi: number) => void;
}) {
  const [query, setQuery] = useState('Raag Yaman');
  const [results, setResults] = useState<MusicBrainzArtist[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [midiState, setMidiState] = useState<'idle' | 'connected' | 'unsupported' | 'error'>('idle');
  const [midiDevices, setMidiDevices] = useState<string[]>([]);
  const accessRef = useRef<MidiAccessLike | null>(null);

  const scale = getScale(scaleId);
  const scaleMask = pitchClassMask(scale.intervals);
  const thaat = matchThaat(scaleMask)[0];
  const melakarta = melakartaNumber(scaleMask);
  const chordMask = chord ? pitchClassMask(chord.notes) : 0;
  const chordMatches = chord ? scaleMatches(chordMask).slice(0, 6) : [];
  const vector = chord ? intervalVector(chordMask) : [];

  useEffect(() => {
    return () => {
      accessRef.current?.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
    };
  }, []);

  const searchMusicBrainz = async () => {
    setStatus('loading');
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const response = await fetch(
        `https://musicbrainz.org/ws/2/artist?query=${encodeURIComponent(query)}&fmt=json&limit=5`,
        { signal: controller.signal, headers: { Accept: 'application/json' } },
      );
      if (!response.ok) throw new Error(`MusicBrainz responded ${response.status}`);
      const data = (await response.json()) as { artists?: MusicBrainzArtist[] };
      setResults(data.artists ?? []);
      setStatus('ok');
    } catch {
      setResults([]);
      setStatus('error');
    } finally {
      window.clearTimeout(timer);
    }
  };

  const connectMidi = async () => {
    const request = (
      navigator as unknown as { requestMIDIAccess?: () => Promise<MidiAccessLike> }
    ).requestMIDIAccess;
    if (!request) {
      setMidiState('unsupported');
      return;
    }
    try {
      const access = await request.call(navigator);
      accessRef.current = access;
      const devices: string[] = [];
      access.inputs.forEach((input) => {
        devices.push(`${input.name ?? 'MIDI input'}${input.manufacturer ? ` · ${input.manufacturer}` : ''}`);
        input.onmidimessage = (event) => {
          const [statusByte, data1, data2] = event.data;
          const command = statusByte & 0xf0;
          if (command === 0x90 && data2 > 0) onMidiNoteOn(data1);
          else if (command === 0x80 || (command === 0x90 && data2 === 0)) onMidiNoteOff(data1);
        };
      });
      setMidiDevices(devices);
      setMidiState('connected');
    } catch {
      setMidiState('error');
    }
  };

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="discovery-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Reference · discovery</span>
          <h2 className="card-title" id="discovery-title">
            Music Library &amp; Hardware
          </h2>
          <p className="card-sub">Open musicology databases, MIDI hardware and a chord encyclopedia.</p>
        </div>
      </div>

      <div className="discovery-section">
        <p className="section-label">
          <Icon name="music" size={12} /> MusicBrainz lookup
        </p>
        <form
          className="vibe-form"
          onSubmit={(event) => {
            event.preventDefault();
            void searchMusicBrainz();
          }}
        >
          <input
            className="text-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Artist, composer or ensemble…"
            aria-label="Search MusicBrainz"
          />
          <button type="submit" className="btn btn-soft btn-sm" disabled={status === 'loading'}>
            <Icon name="activity" size={12} />
            {status === 'loading' ? 'Searching…' : 'Search'}
          </button>
        </form>
        {status === 'error' ? (
          <p className="hint">
            MusicBrainz is unreachable (offline or CORS-blocked). The local theory library below
            still works.
          </p>
        ) : null}
        {results.length > 0 ? (
          <ul className="mb-results">
            {results.map((artist) => (
              <li key={artist.id}>
                <a href={`https://musicbrainz.org/artist/${artist.id}`} target="_blank" rel="noreferrer">
                  <strong>{artist.name}</strong>
                  <Icon name="arrowUpRight" size={11} />
                </a>
                <span>
                  {[artist.country, artist.disambiguation, artist.tags?.map((tag) => tag.name).slice(0, 3).join(' · ')]
                    .filter(Boolean)
                    .join(' · ') || 'No metadata'}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <hr className="divider divider--dashed" />

      <div className="discovery-section">
        <p className="section-label">
          <Icon name="keyboard" size={12} /> Hardware MIDI
        </p>
        <div className="btn-row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void connectMidi()}>
            <Icon name="zap" size={12} />
            {midiState === 'connected' ? 'Reconnect MIDI' : 'Connect MIDI keyboard'}
          </button>
          <span className="tag">
            {midiState === 'connected'
              ? `${midiDevices.length} device${midiDevices.length === 1 ? '' : 's'}`
              : midiState === 'unsupported'
                ? 'Web MIDI unavailable'
                : midiState === 'error'
                  ? 'Permission denied'
                  : 'not connected'}
          </span>
        </div>
        {midiDevices.length > 0 ? (
          <div className="tag-row" style={{ marginTop: 6 }}>
            {midiDevices.map((device) => (
              <span className="tag tag--accent" key={device}>
                {device}
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <hr className="divider divider--dashed" />

      <div className="discovery-section">
        <p className="section-label">
          <Icon name="layers" size={12} /> Scale &amp; chord encyclopedia
        </p>
        <div className="tag-row">
          <span className="tag tag--accent">{scale.name}</span>
          <span className="tag">{thaat.name} Thaat</span>
          {melakarta ? (
            <span className="tag">
              Melakarta {melakarta.number}
              {melakarta.name.startsWith('Melakarta') ? '' : ` · ${melakarta.name}`}
            </span>
          ) : null}
          {chord ? <span className="tag">{chord.name}</span> : null}
          {chord ? <span className="tag">ICV [{vector.join('')}]</span> : null}
        </div>
        {chord ? (
          <p className="hint" style={{ marginTop: 6 }}>
            {chord.notes.map((note) => NOTE_NAMES[((note % 12) + 12) % 12]).join(' · ')}
          </p>
        ) : null}
        {chordMatches.length > 0 ? (
          <ul className="scale-matches">
            {chordMatches.map((match, index) => (
              <li key={`${match.scale.id}-${match.tonicPc}-${index}`}>
                <span>{match.scale.name}</span>
                <span className="mono">on {NOTE_NAMES[match.tonicPc]}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
