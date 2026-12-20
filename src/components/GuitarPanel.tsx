import { useState } from 'react';
import { Chord, NOTE_NAMES } from '../lib/harmony';
import { GUITAR_TUNINGS, findChordVoicing, noteAtFret } from '../lib/guitar';
import { Icon } from './Icon';
import { Slider } from './ui';

const FRETS = 24;
const MARKERS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);

export function GuitarPanel({
  className,
  chord,
  onStrum,
}: {
  className?: string;
  chord: Chord | null;
  onStrum: (notes: Array<{ midi: number; cents: number }>, direction: 'down' | 'up') => void;
}) {
  const [tuningId, setTuningId] = useState('standard');
  const [bend, setBend] = useState(0);
  const [frets, setFrets] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [lastCell, setLastCell] = useState<string | null>(null);

  const tuning = GUITAR_TUNINGS.find((item) => item.id === tuningId) ?? GUITAR_TUNINGS[0];
  const chordPcs = chord
    ? [...new Set(chord.notes.map((note) => ((note % 12) + 12) % 12))]
    : [];
  const rows = tuning.strings.map((_, index) => tuning.strings.length - 1 - index);

  const pluck = (stringIndex: number, fret: number) => {
    setFrets((previous) => previous.map((value, index) => (index === stringIndex ? fret : value)));
    setLastCell(`${stringIndex}-${fret}`);
    onStrum([{ midi: tuning.strings[stringIndex] + fret, cents: bend }], 'down');
  };

  const strum = (direction: 'down' | 'up') => {
    const notes = frets
      .map((fret, index) =>
        fret >= 0 ? { midi: tuning.strings[index] + fret, cents: bend } : null,
      )
      .filter((note): note is { midi: number; cents: number } => note !== null);
    if (notes.length > 0) onStrum(notes, direction);
  };

  const findVoicing = () => {
    if (!chord) return;
    const voicing = findChordVoicing(
      chordPcs,
      ((chord.rootMidi % 12) + 12) % 12,
      tuning,
    );
    if (voicing) setFrets(voicing.frets);
  };

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="guitar-title">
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
        <span className="tag tag--accent">{chord?.name ?? 'Free play'}</span>
      </div>

      <div className="inline-fields">
        <label className="field" style={{ flex: 2 }}>
          <span className="field-label">Tuning</span>
          <select value={tuningId} onChange={(event) => setTuningId(event.target.value)} aria-label="Guitar tuning">
            {GUITAR_TUNINGS.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <div className="field" style={{ flex: 2 }}>
          <Slider
            label="Fret bend"
            value={bend}
            min={-50}
            max={50}
            step={1}
            onChange={setBend}
            format={(value) => `${value > 0 ? '+' : ''}${value}¢`}
          />
        </div>
      </div>

      <div className="btn-row" style={{ marginTop: 10 }}>
        <button type="button" className="btn btn-soft btn-sm" onClick={() => strum('down')}>
          <Icon name="chevronDown" size={12} /> Strum down
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => strum('up')}>
          <Icon name="chevronDown" size={12} className="flip-vertical" /> Strum up
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={findVoicing} disabled={!chord}>
          <Icon name="sparkles" size={12} /> Find voicing
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFrets([0, 0, 0, 0, 0, 0])}>
          <Icon name="refresh" size={12} /> Open strings
        </button>
      </div>

      <div className="tag-row" style={{ marginTop: 10 }} aria-label="Current fret positions">
        {frets.map((fret, index) => (
          <span className="tag" key={index}>
            {tuning.labels[index]} {fret < 0 ? '×' : fret}
          </span>
        ))}
        {lastCell ? <span className="tag tag--accent">last · {lastCell}</span> : null}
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
          {rows.map((stringIndex) => (
            <div className="guitar-string" key={stringIndex}>
              <span className="string-name">{tuning.labels[stringIndex]}</span>
              <div className="fret-cells" role="group" aria-label={`String ${tuning.labels[stringIndex]}`}>
                {Array.from({ length: FRETS + 1 }, (_, fret) => {
                  const midi = tuning.strings[stringIndex] + fret;
                  const pc = ((midi % 12) + 12) % 12;
                  const inChord = chordPcs.includes(pc);
                  const active = frets[stringIndex] === fret;
                  return (
                    <button
                      key={fret}
                      type="button"
                      className={`fret-cell${active ? ' is-active' : ''}${inChord ? ' is-chord-tone' : ''}${fret === 0 ? ' is-open' : ''}${MARKERS.has(fret) ? ' is-marker' : ''}`}
                      onClick={() => pluck(stringIndex, fret)}
                      aria-label={`Play ${noteAtFret(tuning, stringIndex, fret)} on ${tuning.labels[stringIndex]} fret ${fret}`}
                      title={`${noteAtFret(tuning, stringIndex, fret)} · fret ${fret}`}
                    >
                      {NOTE_NAMES[pc]}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="hint" style={{ marginTop: 8 }}>
        Fret bend applies to every pluck. Strumming schedules an 18 ms inter-string rake.
      </p>
    </section>
  );
}
