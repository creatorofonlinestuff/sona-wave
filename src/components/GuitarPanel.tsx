import { useEffect, useState, type CSSProperties } from 'react';
import { ArrowDown, ArrowUp, RotateCcw, Sparkles } from 'lucide-react';
import { Chord, NOTE_NAMES } from '../lib/harmony';
import { GUITAR_TUNINGS, findChordVoicing, noteAtFret } from '../lib/guitar';
import { TuningConfig, centsDeviation, swaraForPc } from '../lib/tuning';
import { degreeLabelForPc } from '../lib/musicMath/pitchAlgebra';
import { Badge, Slider } from './kit';

const FRETS = 24;
const MARKERS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
const DOUBLE_MARKERS = new Set([12, 24]);

export function GuitarPanel({
  className,
  chord,
  rootMidi,
  tuningConfig,
  scaleIntervals,
  toneRoles,
  onVoicingChange,
  onStrum,
}: {
  className?: string;
  chord: Chord | null;
  rootMidi: number;
  tuningConfig: TuningConfig;
  scaleIntervals?: number[];
  toneRoles?: Map<number, 'vadi' | 'samvadi'>;
  onVoicingChange?: (notes: number[]) => void;
  onStrum: (
    notes: Array<{ midi: number; cents: number }>,
    direction: 'down' | 'up',
    velocity: number,
  ) => void;
}) {
  const [tuningId, setTuningId] = useState('standard');
  const [bend, setBend] = useState(0);
  const [velocity, setVelocity] = useState(0.75);
  const [frets, setFrets] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [lastCell, setLastCell] = useState<string | null>(null);
  const [voicingTouched, setVoicingTouched] = useState(false);

  const tuning = GUITAR_TUNINGS.find((item) => item.id === tuningId) ?? GUITAR_TUNINGS[0];
  const chordPcs = chord
    ? [...new Set(chord.notes.map((note) => ((note % 12) + 12) % 12))]
    : [];
  const rootPc = ((rootMidi % 12) + 12) % 12;
  const rows = tuning.strings.map((_, index) => tuning.strings.length - 1 - index);

  useEffect(() => {
    if (!voicingTouched) return;
    onVoicingChange?.(
      frets
        .map((fret, index) => (fret >= 0 ? tuning.strings[index] + fret : null))
        .filter((note): note is number => note !== null),
    );
  }, [frets, tuningId, voicingTouched]);

  const pluck = (stringIndex: number, fret: number) => {
    setFrets((previous) => previous.map((value, index) => (index === stringIndex ? fret : value)));
    setLastCell(`${stringIndex}-${fret}`);
    setVoicingTouched(true);
    onStrum([{ midi: tuning.strings[stringIndex] + fret, cents: bend }], 'down', velocity);
  };

  const strum = (direction: 'down' | 'up') => {
    setVoicingTouched(true);
    const notes = frets
      .map((fret, index) =>
        fret >= 0 ? { midi: tuning.strings[index] + fret, cents: bend } : null,
      )
      .filter((note): note is { midi: number; cents: number } => note !== null);
    if (notes.length > 0) onStrum(notes, direction, velocity);
  };

  const findVoicing = () => {
    if (!chord) return;
    const voicing = findChordVoicing(chordPcs, ((chord.rootMidi % 12) + 12) % 12, tuning);
    if (voicing) {
      setFrets(voicing.frets);
      setVoicingTouched(true);
    }
  };

  const lastString = lastCell ? Number(lastCell.split('-')[0]) : null;
  const lastFret = lastCell ? Number(lastCell.split('-')[1]) : null;
  const lastMidi =
    lastString !== null && lastFret !== null ? tuning.strings[lastString] + lastFret : null;
  const lastCents = lastMidi !== null ? centsDeviation(lastMidi, tuningConfig) : 0;

  return (
    <section className={`card instrument-card ${className ?? ''}`} aria-labelledby="guitar-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Physical modelling</span>
          <h2 className="card-title" id="guitar-title">
            Guitar &amp; Fretboard
          </h2>
          <p className="card-sub">
            Karplus-Strong waveguide strings with pick-position comb filtering and 24 frets.
          </p>
        </div>
        <div className="head-actions">
          <Badge variant="accent">{chord?.name ?? 'Free play'}</Badge>
          <Badge variant="outline">{tuning.name}</Badge>
        </div>
      </div>

      <div className="instrument-toolbar">
        <label className="field instrument-tune">
          <span className="field-label">Tuning</span>
          <select
            value={tuningId}
            onChange={(event) => setTuningId(event.target.value)}
            aria-label="Guitar tuning"
          >
            {GUITAR_TUNINGS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <Slider
          label="Fret bend"
          valueLabel={`${bend > 0 ? '+' : ''}${bend}¢`}
          value={[bend]}
          min={-50}
          max={50}
          step={1}
          onValueChange={([value]) => setBend(value)}
          aria-label="Fret bend in cents"
        />
        <Slider
          label="Velocity"
          valueLabel={String(Math.round(velocity * 127))}
          value={[Math.round(velocity * 127)]}
          min={20}
          max={127}
          step={1}
          onValueChange={([value]) => setVelocity(value / 127)}
          aria-label="Strum velocity"
        />
      </div>

      <div className="strum-row">
        <button type="button" className="btn btn-soft btn-sm" onClick={() => strum('down')}>
          <ArrowDown size={12} /> Strum
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => strum('up')}>
          <ArrowUp size={12} /> Up-pick
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={findVoicing}
          disabled={!chord}
        >
          <Sparkles size={12} /> Find voicing
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            setFrets([0, 0, 0, 0, 0, 0]);
            setVoicingTouched(true);
          }}
        >
          <RotateCcw size={12} /> Open
        </button>
        <span className="strum-readout mono">
          {lastMidi !== null ? (
            <>
              {NOTE_NAMES[((lastMidi % 12) + 12) % 12]}
              {Math.floor(lastMidi / 12) - 1} · {swaraForPc(lastMidi - rootMidi)}
              <em>
                {lastCents > 0 ? '+' : ''}
                {lastCents.toFixed(0)}¢
              </em>
            </>
          ) : (
            'pluck a fret to begin'
          )}
        </span>
      </div>

      <div className="string-status" aria-label="Per-string swara and cent deviation">
        {tuning.strings.map((openMidi, index) => {
          const fret = frets[index];
          const midi = openMidi + Math.max(0, fret);
          const cents = centsDeviation(midi, tuningConfig);
          return (
            <div className={`string-status-item${fret >= 0 ? '' : ' is-muted'}`} key={index}>
              <span className="string-status-name">{tuning.labels[index]}</span>
              <span className="string-status-fret mono">{fret < 0 ? '×' : fret}</span>
              <Badge variant="warm">{swaraForPc(midi - rootMidi)}</Badge>
              <Badge
                variant={Math.abs(cents) >= 20 ? 'danger' : Math.abs(cents) >= 0.5 ? 'accent' : 'outline'}
                className="mono"
              >
                {cents > 0 ? '+' : ''}
                {cents.toFixed(0)}¢
              </Badge>
            </div>
          );
        })}
      </div>

      <div className="fretboard-scroll">
        <div className="fretboard">
          <div className="fret-numbers" aria-hidden="true">
            <span className="string-name" />
            {Array.from({ length: FRETS + 1 }, (_, fret) => (
              <span key={fret} className={MARKERS.has(fret) ? 'is-marker' : ''}>
                {fret === 0 ? 'open' : fret}
              </span>
            ))}
          </div>
          {rows.map((stringIndex, rowIndex) => (
            <div
              className="guitar-string"
              key={stringIndex}
              style={{ '--string-thickness': `${0.7 + (6 - rowIndex) * 0.22}px` } as CSSProperties}
            >
              <span className="string-name">{tuning.labels[stringIndex]}</span>
              <div
                className="fret-cells"
                role="group"
                aria-label={`String ${tuning.labels[stringIndex]}`}
              >
                {Array.from({ length: FRETS + 1 }, (_, fret) => {
                  const midi = tuning.strings[stringIndex] + fret;
                  const pc = ((midi % 12) + 12) % 12;
                  const inChord = chordPcs.includes(pc);
                  const active = frets[stringIndex] === fret;
                  const isRoot = inChord && pc === rootPc;
                  const inScale = scaleIntervals
                    ? scaleIntervals.some((interval) => ((rootPc + interval) % 12) === pc)
                    : true;
                  const role = toneRoles?.get(pc);
                  return (
                    <button
                      key={fret}
                      type="button"
                      className={[
                        'fret-cell',
                        active ? 'is-active' : '',
                        inChord ? 'is-chord-tone' : '',
                        isRoot ? 'is-root' : '',
                        inScale ? 'is-in-scale' : '',
                        role ? `is-${role}` : '',
                        fret === 0 ? 'is-open' : '',
                        MARKERS.has(fret) ? 'is-marker' : '',
                        DOUBLE_MARKERS.has(fret) ? 'is-double-marker' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      onClick={() => pluck(stringIndex, fret)}
                      aria-label={`Play ${noteAtFret(tuning, stringIndex, fret)} on ${tuning.labels[stringIndex]} fret ${fret}`}
                      title={`${noteAtFret(tuning, stringIndex, fret)} · fret ${fret} · ${swaraForPc(midi - rootMidi)} · degree ${degreeLabelForPc(midi - rootMidi)}`}
                    >
                      <span className="fret-note">{NOTE_NAMES[pc]}</span>
                      {inChord ? <span className="fret-dot" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        Fret bend applies to every pluck · strumming schedules an 18 ms inter-string rake ·
        chord tones light up on the neck.
      </p>
    </section>
  );
}
