import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Calculator, Music, Play, Sparkles, Waves } from 'lucide-react';
import { Chord, getScale } from '../../lib/harmony';
import type { TrackNote } from '../../lib/producer';
import {
  JUST_12,
  SHRUTI_22_DEGREES,
  chordDissonance,
  harmonicDistanceOfRatio,
  midiToHz,
  mod,
  nearestShrutiDegree,
} from '../../lib/musicMath/pitchAlgebra';
import {
  ALL_RAGAS,
  JANYA_RAGAS,
  MELAKARTA_RAGAS,
  RagaGraph,
  WESTERN_RAGA_GRAPHS,
  getRagaGraph,
  ragaChordCompatibility,
  rankRagasByChord,
  tonnetzDistance,
  validateRagaGraph,
} from '../../lib/musicMath/ragaHarmonyGraph';
import {
  TALAS,
  getTala,
  isMaximallyEven,
  polyrhythm,
  talaWithEuclidean,
} from '../../lib/musicMath/rhythmLattice';
import {
  LiveFixKind,
  NoteEvent,
  groupNoteEvents,
  runLiveMusicCheck,
  voiceLeadingDistance,
} from '../../lib/musicMath/liveMusicCheck';
import { Badge } from '../kit';
import { Readout, Slider } from '../ui';
import { HarmonicLissajous } from './HarmonicLissajous';
import { LiveSwaraLens } from './LiveSwaraLens';

const SCALE_TO_RAGA: Record<string, string> = {
  yaman: 'yaman',
  bhairav: 'bhairav',
  kafi: 'kafi',
  bhairavi: 'bhairavi',
  charukeshi: 'melakarta-26',
  kirwani: 'melakarta-21',
  major: 'western-major',
  dorian: 'western-dorian',
  mixolydian: 'western-mixolydian',
  'harmonic-minor': 'western-harmonic-minor',
  minor: 'western-minor',
  'melodic-minor': 'western-melodic-minor',
  lydian: 'western-lydian',
};

/** Snap a MIDI note to the closest pitch class of the active scale. */
export function nearestInScaleMidi(midi: number, scaleIntervals: number[], rootMidi: number): number {
  const allowed = new Set(scaleIntervals.map((interval) => mod(rootMidi + interval)));
  if (allowed.has(mod(midi))) return midi;
  for (let distance = 1; distance <= 6; distance++) {
    if (allowed.has(mod(midi - distance))) return midi - distance;
    if (allowed.has(mod(midi + distance))) return midi + distance;
  }
  return midi;
}

/** Lower the top voice of alternating chord groups by an octave. */
export function revoicePhrase(events: NoteEvent[], windowMs = 35): NoteEvent[] {
  const sorted = [...events].sort((a, b) => a.timeMs - b.timeMs);
  const groups: number[][] = [];
  let anchor = Number.NEGATIVE_INFINITY;
  sorted.forEach((event, index) => {
    if (event.timeMs - anchor > windowMs || groups.length === 0) {
      groups.push([]);
      anchor = event.timeMs;
    }
    groups[groups.length - 1].push(index);
  });
  const output = sorted.map((event) => ({ ...event }));
  for (let group = 1; group < groups.length; group += 2) {
    const indices = groups[group];
    if (indices.length === 0) continue;
    const highest = indices.reduce((best, index) =>
      output[index].midi > output[best].midi ? index : best,
    );
    output[highest] = { ...output[highest], midi: output[highest].midi - 12 };
  }
  return output;
}

export interface ShrutiRow {
  degreeIndex: number;
  semitone: number;
  tetCents: number;
  justLabel: string;
  justCents: number;
  shrutiLabel: string;
  shrutiDeviation: number;
}

export function shrutiRowsForScale(intervals: number[]): ShrutiRow[] {
  return intervals.map((semitone, index) => {
    const just = JUST_12[mod(semitone)];
    const nearest = nearestShrutiDegree(semitone * 100);
    return {
      degreeIndex: index,
      semitone,
      tetCents: semitone * 100,
      justLabel: just.label,
      justCents: just.cents,
      shrutiLabel: nearest.degree.label,
      shrutiDeviation: nearest.deviationCents,
    };
  });
}

function swaraCirclePosition(pc: number): { x: number; y: number } {
  const angle = -Math.PI / 2 + (mod(pc) / 12) * Math.PI * 2;
  return { x: 100 + 72 * Math.cos(angle), y: 100 + 72 * Math.sin(angle) };
}

function RagaGraphSvg({ raga }: { raga: RagaGraph }) {
  return (
    <svg
      viewBox="0 0 200 200"
      className="raga-graph"
      role="img"
      aria-label={`${raga.name} swara transition graph`}
    >
      <circle cx="100" cy="100" r="72" className="raga-ring" />
      {raga.edges.map((edge, index) => {
        const from = swaraCirclePosition(edge.from);
        const to = swaraCirclePosition(edge.to);
        return (
          <line
            key={`${edge.from}-${edge.to}-${edge.direction}-${edge.kind}-${index}`}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            className={`raga-edge raga-edge--${edge.direction} raga-edge--${edge.kind}`}
            strokeWidth={edge.kind === 'pakad' ? 1.8 : 0.8}
          />
        );
      })}
      {raga.nodes.map((node) => {
        const point = swaraCirclePosition(node.pc);
        return (
          <g key={node.pc} className={`raga-node raga-node--${node.role}`}>
            <circle cx={point.x} cy={point.y} r={node.role === 'normal' ? 7 : 8.5} />
            <text x={point.x} y={point.y + 2.6}>
              {node.swara}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

export function TheoryWorkbench({
  className,
  rootMidi,
  scaleId,
  bpm,
  chord,
  heldNotes,
  noteEvents,
  onLoadMelody,
  onLoadTabla,
}: {
  className?: string;
  rootMidi: number;
  scaleId: string;
  bpm: number;
  chord: Chord | null;
  heldNotes: number[];
  noteEvents: NoteEvent[];
  onLoadMelody: (notes: TrackNote[]) => void;
  onLoadTabla: (pattern: number[]) => void;
}) {
  const scale = getScale(scaleId);
  const [ragaId, setRagaId] = useState(
    () => SCALE_TO_RAGA[scaleId] ?? 'melakarta-29',
  );
  const [talaId, setTalaId] = useState('teental');
  const [pulses, setPulses] = useState(4);
  const [rotation, setRotation] = useState(0);
  const [phrase, setPhrase] = useState<NoteEvent[]>([]);
  const [appliedFixes, setAppliedFixes] = useState<LiveFixKind[]>([]);
  const [liveRatio, setLiveRatio] = useState<number | null>(null);

  useEffect(() => {
    setRagaId(SCALE_TO_RAGA[scaleId] ?? 'melakarta-29');
  }, [scaleId]);

  useEffect(() => {
    if (noteEvents.length > 0) {
      setPhrase(noteEvents.slice(-24));
      setAppliedFixes([]);
    }
  }, [noteEvents]);

  const raga = getRagaGraph(ragaId) ?? MELAKARTA_RAGAS[0];
  const chordPcs = chord
    ? chord.notes.map((note) => mod(note - rootMidi))
    : scale.intervals.map((interval) => mod(interval));
  const compatibility = useMemo(() => ragaChordCompatibility(raga, chordPcs), [raga, chordPcs]);
  const ranked = useMemo(() => rankRagasByChord(chordPcs, 4), [chordPcs]);
  const validation = useMemo(() => validateRagaGraph(raga), [raga]);
  const shrutiRows = useMemo(() => shrutiRowsForScale(scale.intervals), [scale]);
  const tala = getTala(talaId);
  const euclidean = talaWithEuclidean(tala, pulses, rotation);
  const poly = polyrhythm(3, 4);
  const gridMs = 60000 / Math.max(20, bpm) / 4;

  const liveIssues = useMemo(
    () =>
      runLiveMusicCheck({
        notes: phrase,
        heldNotes,
        scaleIntervals: scale.intervals,
        rootMidi,
        gridMs,
      }),
    [phrase, heldNotes, scale, rootMidi, gridMs],
  );

  const dissonance = useMemo(
    () => (chord ? chordDissonance(chord.notes.map((note) => midiToHz(note))) : 0),
    [chord],
  );
  const tenney = useMemo(() => {
    if (!chord || chord.notes.length < 2) return 0;
    return harmonicDistanceOfRatio(
      Math.pow(2, (chord.notes[chord.notes.length - 1] - chord.notes[0]) / 12),
    );
  }, [chord]);

  const harmonyRatio = chord && chord.notes.length >= 2
    ? Math.pow(2, (chord.notes[2] - chord.notes[0]) / 12)
    : Math.pow(2, (scale.intervals[4] ?? 7) / 12);

  const applyFix = (kind: LiveFixKind) => {
    setPhrase((previous) => {
      if (kind === 'snap-scale') {
        return previous.map((note) => ({
          ...note,
          midi: nearestInScaleMidi(note.midi, scale.intervals, rootMidi),
        }));
      }
      if (kind === 'quantize') {
        return previous.map((note) => ({
          ...note,
          timeMs: Math.round(note.timeMs / gridMs) * gridMs,
        }));
      }
      if (kind === 'revoice') return revoicePhrase(previous);
      return previous;
    });
    setAppliedFixes((previous) => (previous.includes(kind) ? previous : [...previous, kind]));
  };

  const phraseTracks: TrackNote[] = phrase.map((note) => ({
    step: mod(Math.round(note.timeMs / gridMs), 16),
    midi: note.midi,
    length: 1,
    velocity: Math.round((note.velocity ?? 0.8) * 127),
    offset: 0,
  }));

  const pakadTracks: TrackNote[] = raga.pakad.slice(0, 16).map((pc, step) => ({
    step,
    midi: rootMidi + pc,
    length: 1,
    velocity: 82,
    offset: 0,
  }));

  const phraseChords = useMemo(() => groupNoteEvents(phrase), [phrase]);
  const wideLeaps = useMemo(() => {
    let count = 0;
    for (let index = 1; index < phraseChords.length; index++) {
      if (voiceLeadingDistance(phraseChords[index - 1], phraseChords[index]).maxLeap > 12) count++;
    }
    return count;
  }, [phraseChords]);

  return (
    <section className={`card theory-card ${className ?? ''}`} aria-labelledby="theory-title">
      <div className="card-head theory-head">
        <div className="theory-head-main">
          <HarmonicLissajous ratio={liveRatio ?? harmonyRatio} tempo={bpm} size={72} paused={false} />
          <div>
            <span className="eyebrow">Music theory · graph workbench</span>
            <h2 className="card-title" id="theory-title">
              Raga × Roman Lattice
            </h2>
            <p className="card-sub">
              72 Melakarta janaka ragas, janya derivatives and Western modes as swara graphs -
              with live vivadi, voice-leading and tala checks.
            </p>
          </div>
        </div>
        <div className="head-actions">
          <Badge variant="accent">{raga.name}</Badge>
          <Badge variant={validation.valid ? 'ok' : 'warn'}>
            {validation.valid ? 'graph valid' : `${validation.issues.length} issues`}
          </Badge>
        </div>
      </div>

      <div className="theory-grid">
        <div className="theory-graph-block">
          <label className="field">
            <span className="field-label">Raga / mode</span>
            <select value={ragaId} onChange={(event) => setRagaId(event.target.value)} aria-label="Raga or mode">
              <optgroup label="Carnatic · 72 Melakarta">
                {MELAKARTA_RAGAS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Janya & Hindustani">
                {JANYA_RAGAS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Western modes">
                {WESTERN_RAGA_GRAPHS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
          <RagaGraphSvg raga={raga} />
          <div className="theory-graph-meta mono">
            <span>Aroha {raga.arohana.join('–')}</span>
            <span>Avaroha {raga.avarohana.join('–')}</span>
            <span>
              Vadi {raga.vadi} · Samvadi {raga.samvadi}
            </span>
          </div>
          <div className="btn-row">
            <button type="button" className="btn btn-soft btn-sm" onClick={() => onLoadMelody(pakadTracks)}>
              <Music size={12} /> Write pakad
            </button>
            <span className="hint">Tonnetz root↔vadi · {tonnetzDistance(chord ? mod(chord.rootMidi - rootMidi) : 0, raga.vadi)}</span>
          </div>
        </div>

        <div className="theory-score-block">
          <div className="theory-score">
            <span className="theory-score-value">{Math.round(compatibility.score * 100)}%</span>
            <span className="theory-score-label">Raga-chord compatibility</span>
            <div className="theory-score-bar" aria-hidden="true">
              <span style={{ width: `${compatibility.score * 100}%` }} />
            </div>
          </div>
          <div className="readout-grid">
            <Readout label="Weighted Jaccard" value={compatibility.weightedJaccard.toFixed(2)} />
            <Readout label="Interval cosine" value={compatibility.intervalCosine.toFixed(2)} />
            <Readout label="Chord coverage" value={`${Math.round(compatibility.chordCoverage * 100)}%`} />
            <Readout label="Shared pcs" value={compatibility.sharedPcs.join(' ') || '–'} />
            <Readout label="Chord roughness" value={dissonance.toFixed(2)} />
            <Readout label="Color depth" value={tenney.toFixed(2)} />
          </div>
          <p className="section-label">Closest matches for the current chord</p>
          <ul className="theory-rank-list">
            {ranked.map((entry) => (
              <li key={entry.raga.id}>
                <button type="button" onClick={() => setRagaId(entry.raga.id)}>
                  <span>{entry.raga.name}</span>
                  <span className="mono">{Math.round(entry.compatibility.score * 100)}%</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="hint">
            Score = 0.6 · weighted Jaccard + 0.4 · cosine of interval vectors.
          </p>
        </div>

        <div className="theory-shruti-block">
          <details className="theory-drawer">
            <summary>
              <span className="section-label">22-Shruti lattice · {scale.name}</span>
              <span className="hint">cents table · open</span>
            </summary>
          <div className="theory-table-wrap">
            <table className="theory-table">
              <thead>
                <tr>
                  <th scope="col">Swara</th>
                  <th scope="col">12-TET</th>
                  <th scope="col">5-limit JI</th>
                  <th scope="col">Cents</th>
                  <th scope="col">Shruti</th>
                  <th scope="col">Δ</th>
                </tr>
              </thead>
              <tbody>
                {shrutiRows.map((row) => (
                  <tr key={row.degreeIndex}>
                    <td>{scale.degrees[row.degreeIndex] ?? row.degreeIndex + 1}</td>
                    <td className="mono">{row.semitone} st</td>
                    <td className="mono">{row.justLabel}</td>
                    <td className="mono">{row.tetCents.toFixed(0)}</td>
                    <td className="mono">{row.shrutiLabel}</td>
                    <td className={`mono ${Math.abs(row.shrutiDeviation) > 10 ? 'is-warn' : ''}`}>
                      {row.shrutiDeviation > 0 ? '+' : ''}
                      {row.shrutiDeviation.toFixed(1)}¢
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hint">
            {SHRUTI_22_DEGREES.length} shrutis · just intonation monzos in the 5-limit lattice ·
            cents c = 1200 log₂(r).
          </p>
          </details>
        </div>

        <div className="theory-tala-block">
          <div className="theory-tala-controls">
            <label className="field">
              <span className="field-label">Tala</span>
              <select value={talaId} onChange={(event) => setTalaId(event.target.value)} aria-label="Tala cycle">
                {TALAS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.matras}
                  </option>
                ))}
              </select>
            </label>
            <Slider
              label="Euclidean pulses"
              value={pulses}
              min={1}
              max={tala.matras}
              onChange={setPulses}
              format={(value) => `E(${value}, ${tala.matras})`}
            />
            <Slider
              label="Rotation"
              value={rotation}
              min={0}
              max={tala.matras - 1}
              onChange={setRotation}
              format={(value) => `${value} matras`}
            />
          </div>
          <div className="tala-grid-scroll">
            <div
              className="tala-grid"
              style={{ '--matras': tala.matras } as CSSProperties}
              aria-label={`${tala.name} with Euclidean E(${pulses}, ${tala.matras})`}
            >
              {euclidean.combined.map((value, index) => (
                <span
                  key={index}
                  className={[
                    'tala-cell',
                    value > 0 ? 'is-hit' : '',
                    tala.sam === index ? 'is-sam' : '',
                    tala.khali.includes(index) ? 'is-khali' : '',
                    tala.tali.includes(index) ? 'is-tali' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{ opacity: 0.35 + value * 0.65 }}
                  title={`${index + 1} · ${tala.bols[index]}${tala.khali.includes(index) ? ' · khali' : ''}`}
                >
                  {tala.bols[index]?.slice(0, 2)}
                </span>
              ))}
            </div>
          </div>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-soft btn-sm"
              onClick={() =>
                onLoadTabla(euclidean.combined.map((value) => (value > 0 ? Math.max(0.35, value) : 0)))
              }
            >
              <Play size={12} /> Send tabla pattern
            </button>
            <Badge variant={isMaximallyEven(euclidean.euclid) ? 'ok' : 'warn'}>
              {isMaximallyEven(euclidean.euclid) ? 'maximally even' : 'uneven'}
            </Badge>
            <span className="hint mono">
              3:4 → {poly.onsetsA.join(',')} | {poly.onsetsB.join(',')}
            </span>
          </div>
        </div>

        <LiveSwaraLens className="theory-spectral-block" rootMidi={rootMidi} onRatio={setLiveRatio} />

        <div className="theory-live-block">
          <div className="theory-live-head">
            <p className="section-label">
              <Waves size={12} /> Live music check
            </p>
            <span className="hint mono">
              {heldNotes.length} held · {phrase.length} events · σ grid {gridMs < 250 ? 'fine' : gridMs < 600 ? 'steady' : 'wide'}
            </span>
          </div>
          <div className="theory-live-list">
            {liveIssues.map((issue) => (
              <article className={`diag-card diag-card--${issue.severity}`} key={issue.id}>
                <span className="diag-icon" aria-hidden="true">
                  {issue.severity === 'ok' ? <Sparkles size={13} /> : <Calculator size={13} />}
                </span>
                <div className="diag-main">
                  <div className="diag-head">
                    <strong>{issue.title}</strong>
                    <Badge
                      variant={
                        issue.severity === 'ok'
                          ? 'ok'
                          : issue.severity === 'warn'
                            ? 'warn'
                            : issue.severity === 'fix'
                              ? 'danger'
                              : 'cool'
                      }
                    >
                      {issue.severity}
                    </Badge>
                  </div>
                  <p>{issue.detail}</p>
                  {issue.fix ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={phrase.length === 0}
                      onClick={() => applyFix(issue.fix!.kind)}
                    >
                      <Sparkles size={11} /> {issue.fix.label}
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
          <div className="theory-phrase-actions">
            <span className="hint">
              {appliedFixes.length > 0 ? `Applied: ${appliedFixes.join(', ')}` : 'No fixes applied'}
              {wideLeaps > 0 ? ` · ${wideLeaps} wide leap${wideLeaps > 1 ? 's' : ''}` : ''}
            </span>
            <button
              type="button"
              className="btn btn-soft btn-sm"
              disabled={phraseTracks.length === 0}
              onClick={() => onLoadMelody(phraseTracks)}
            >
              <Music size={12} /> Write fixed phrase
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Raga options grouped for command-palette style menus. */
export function ragaGroups(): Array<{ label: string; ragas: RagaGraph[] }> {
  return [
    { label: 'Carnatic · 72 Melakarta', ragas: MELAKARTA_RAGAS },
    { label: 'Janya & Hindustani', ragas: JANYA_RAGAS },
    { label: 'Western modes', ragas: WESTERN_RAGA_GRAPHS },
  ];
}

export function allRagaCount(): number {
  return ALL_RAGAS.length;
}
