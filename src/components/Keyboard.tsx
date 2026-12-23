import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';

const KEY_MAP: Record<string, number> = {
  z: 60,
  s: 61,
  x: 62,
  d: 63,
  c: 64,
  v: 65,
  g: 66,
  b: 67,
  h: 68,
  n: 69,
  j: 70,
  m: 71,
  q: 72,
  '2': 73,
  w: 74,
  '3': 75,
  e: 76,
  r: 77,
  '5': 78,
  t: 79,
  '6': 80,
  y: 81,
  '7': 82,
  u: 83,
};

const NOTE_LABELS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function keyLabelFor(midi: number): string {
  const entry = Object.entries(KEY_MAP).find(([, value]) => value === midi);
  return entry ? entry[0].toUpperCase() : '';
}

function noteLabel(midi: number): string {
  return `${NOTE_LABELS[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

function centsLabel(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(0)}¢`;
}

export function Keyboard({
  activeNotes,
  chordTones,
  swaraLabels,
  centsDeviations,
  showSwara,
  degreeLabels,
  toneRoles,
  onNoteOn,
  onNoteOff,
  enabled = true,
}: {
  activeNotes: Set<number>;
  chordTones?: Set<number>;
  swaraLabels?: Map<number, string>;
  centsDeviations?: Map<number, number>;
  showSwara?: boolean;
  degreeLabels?: Map<number, string>;
  toneRoles?: Map<number, 'vadi' | 'samvadi'>;
  onNoteOn: (midi: number, velocity?: number) => void;
  onNoteOff: (midi: number) => void;
  enabled?: boolean;
}) {
  const heldRef = useRef(new Map<string, number>());
  const [lastVelocity, setLastVelocity] = useState(101);

  const strike = (midi: number, event: ReactPointerEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.65;
    const velocity = 0.4 + Math.min(1, Math.max(0, ratio)) * 0.6;
    setLastVelocity(Math.round(velocity * 127));
    onNoteOn(midi, velocity);
  };

  useEffect(() => {
    if (!enabled) return;

    const releaseAll = () => {
      for (const midi of heldRef.current.values()) onNoteOff(midi);
      heldRef.current.clear();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      const key = event.key.toLowerCase();
      const midi = KEY_MAP[key];
      if (midi === undefined || heldRef.current.has(key)) return;
      event.preventDefault();
      heldRef.current.set(key, midi);
      onNoteOn(midi);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const midi = heldRef.current.get(key);
      if (midi === undefined) return;
      heldRef.current.delete(key);
      onNoteOff(midi);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      releaseAll();
    };
  }, [enabled, onNoteOn, onNoteOff]);

  const { whites, blacks } = useMemo(() => {
    const whiteSemitones = [0, 2, 4, 5, 7, 9, 11];
    const blackAfter = [0, 1, 3, 4, 5];
    const blackSemitones = [1, 3, 6, 8, 10];
    const whitesLocal: number[] = [];
    const blacksLocal: { midi: number; left: number }[] = [];
    for (let octave = 0; octave < 2; octave++) {
      for (const semitone of whiteSemitones) whitesLocal.push(60 + octave * 12 + semitone);
      blackSemitones.forEach((semitone, index) => {
        const whiteBefore = octave * 7 + blackAfter[index];
        blacksLocal.push({
          midi: 60 + octave * 12 + semitone,
          left: ((whiteBefore + 1) / 14) * 100,
        });
      });
    }
    return { whites: whitesLocal, blacks: blacksLocal };
  }, []);

  return (
    <div className="keyboard-wrap">
      <div className="keyboard" role="group" aria-label="Two octave playable keyboard">
        {whites.map((midi) => {
          const role = toneRoles?.get(midi % 12);
          return (
          <button
            key={midi}
            type="button"
            className={`white-key${activeNotes.has(midi) ? ' is-active' : ''}${chordTones?.has(midi) ? ' is-chord-tone' : ''}${role ? ` is-${role}` : ''}`}
            title={noteLabel(midi)}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture?.(event.pointerId);
              strike(midi, event);
            }}
            onPointerUp={() => onNoteOff(midi)}
            onPointerLeave={() => onNoteOff(midi)}
            onPointerCancel={() => onNoteOff(midi)}
          >
            <span className="sr-only">Play </span>
            <span className="key-note">{noteLabel(midi)}</span>
            {showSwara ? <span className="key-swara">{swaraLabels?.get(midi)}</span> : null}
            {degreeLabels?.get(midi) ? <span className="key-degree">{degreeLabels.get(midi)}</span> : null}
            {role ? <span className="key-role">{role === 'vadi' ? 'Va' : 'Saṃ'}</span> : null}
            <span className="key-shortcut">{keyLabelFor(midi)}</span>
            {chordTones?.has(midi) && Math.abs(centsDeviations?.get(midi) ?? 0) >= 1 ? (
              <span className="key-cents">{centsLabel(centsDeviations?.get(midi) ?? 0)}</span>
            ) : null}
          </button>
          );
        })}
        {blacks.map(({ midi, left }) => {
          const role = toneRoles?.get(midi % 12);
          return (
          <button
            key={midi}
            type="button"
            className={`black-key${activeNotes.has(midi) ? ' is-active' : ''}${chordTones?.has(midi) ? ' is-chord-tone' : ''}${role ? ` is-${role}` : ''}`}
            style={{ left: `${left}%` }}
            title={noteLabel(midi)}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture?.(event.pointerId);
              strike(midi, event);
            }}
            onPointerUp={() => onNoteOff(midi)}
            onPointerLeave={() => onNoteOff(midi)}
            onPointerCancel={() => onNoteOff(midi)}
          >
            <span className="sr-only">Play </span>
            <span className="key-note">{NOTE_LABELS[midi % 12]}</span>
            {showSwara ? <span className="key-swara">{swaraLabels?.get(midi)}</span> : null}
            {degreeLabels?.get(midi) ? <span className="key-degree">{degreeLabels.get(midi)}</span> : null}
            {role ? <span className="key-role">{role === 'vadi' ? 'Va' : 'Saṃ'}</span> : null}
            <span className="key-shortcut">{keyLabelFor(midi)}</span>
            {chordTones?.has(midi) && Math.abs(centsDeviations?.get(midi) ?? 0) >= 1 ? (
              <span className="key-cents">{centsLabel(centsDeviations?.get(midi) ?? 0)}</span>
            ) : null}
          </button>
          );
        })}
      </div>
      <div className="keyboard-hint">
        <span>C4 – B5 · many notes at once · touch {lastVelocity}</span>
        <span>Z–M &amp; Q–U rows play · strike lower for more velocity</span>
      </div>
    </div>
  );
}
