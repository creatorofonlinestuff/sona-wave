import { useMemo } from 'react';
import { JugalbandiAnswer, JugalbandiMode } from '../lib/jugalbandi';
import { TrackNote } from '../lib/producer';
import { swaraToken } from '../lib/notation';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger, ToggleGroup, ToggleGroupItem } from './kit';
import { Icon } from './Icon';

function groupByStep(notes: TrackNote[]): Map<number, TrackNote[]> {
  const grouped = new Map<number, TrackNote[]>();
  for (const note of notes) {
    const list = grouped.get(note.step) ?? [];
    list.push(note);
    grouped.set(note.step, list);
  }
  return grouped;
}

function StepGrid({
  call,
  answer,
  rootMidi,
}: {
  call: TrackNote[];
  answer: TrackNote[];
  rootMidi: number;
}) {
  const callMap = useMemo(() => groupByStep(call), [call]);
  const answerMap = useMemo(() => groupByStep(answer), [answer]);
  return (
    <div className="jg-grid" role="img" aria-label="Four bar call and response grid">
      {Array.from({ length: 64 }, (_, step) => {
        const callNotes = callMap.get(step) ?? [];
        const answerNotes = answerMap.get(step) ?? [];
        const callLabel = callNotes
          .map((note) => swaraToken(note.midi, rootMidi).text)
          .join(' ');
        const answerLabel = answerNotes
          .map((note) => swaraToken(note.midi, rootMidi).text)
          .join(' ');
        const title = [
          `Step ${step + 1}`,
          callLabel ? `call ${callLabel}` : '',
          answerLabel ? `answer ${answerLabel}` : '',
        ]
          .filter(Boolean)
          .join(' · ');
        return (
          <div
            key={step}
            className={`jg-cell${step % 4 === 0 ? ' is-beat' : ''}${step % 16 === 0 ? ' is-bar' : ''}${
              callNotes.length > 0 ? ' is-call' : ''
            }${answerNotes.length > 0 ? ' is-answer' : ''}`}
            title={title}
          >
            {callNotes.length > 0 ? <span className="jg-dot jg-dot--call" /> : null}
            {answerNotes.length > 0 ? <span className="jg-dot jg-dot--answer" /> : null}
          </div>
        );
      })}
    </div>
  );
}

export function JugalbandiPanel({
  className,
  call,
  answer,
  armed,
  mode,
  scaleName,
  thaatName,
  rootMidi,
  onArmToggle,
  onClear,
  onMode,
  onGenerate,
  onPlay,
  onCommit,
}: {
  className?: string;
  call: TrackNote[];
  answer: JugalbandiAnswer | null;
  armed: boolean;
  mode: JugalbandiMode;
  scaleName: string;
  thaatName: string;
  rootMidi: number;
  onArmToggle: () => void;
  onClear: () => void;
  onMode: (mode: JugalbandiMode) => void;
  onGenerate: () => void;
  onPlay: () => void;
  onCommit: () => void;
}) {
  const callText = call
    .slice()
    .sort((a, b) => a.step - b.step)
    .map((note) => swaraToken(note.midi, rootMidi).text)
    .join(' ');
  const answerText = (answer?.phrase ?? [])
    .map((note) => swaraToken(note.midi, rootMidi).text)
    .join(' ');

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="jugalbandi-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Co-pilot · jugalbandi</span>
          <h2 className="card-title" id="jugalbandi-title">
            Call &amp; Response
          </h2>
          <p className="card-sub">
            Play a four-bar phrase on piano, guitar, MIDI or mic - SonaWave answers in the raga.
          </p>
        </div>
        <div className="badge-row">
          <Badge variant="accent">{scaleName}</Badge>
          <Badge variant="outline">Thaat {thaatName}</Badge>
        </div>
      </div>

      <div className="btn-row">
        <button
          type="button"
          className={`btn btn-sm ${armed ? 'btn-primary' : 'btn-ghost'}`}
          aria-pressed={armed}
          onClick={onArmToggle}
        >
          <Icon name="mic" size={12} /> {armed ? 'Listening… stop' : 'Arm 4-bar call'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onClear} disabled={call.length === 0}>
          <Icon name="x" size={12} /> Clear
        </button>
        <ToggleGroup
          type="single"
          value={mode}
          onValueChange={(value) => {
            if (value) onMode(value as JugalbandiMode);
          }}
          aria-label="Response mode"
        >
          <ToggleGroupItem value="answer">Raga answer</ToggleGroupItem>
          <ToggleGroupItem value="tihai">Tihai</ToggleGroupItem>
        </ToggleGroup>
      </div>

      <Tabs defaultValue="grid" style={{ marginTop: 10 }}>
        <TabsList aria-label="Jugalbandi views">
          <TabsTrigger value="grid">Phrase grid</TabsTrigger>
          <TabsTrigger value="swara">Swara view</TabsTrigger>
        </TabsList>
        <TabsContent value="grid">
          <StepGrid call={call} answer={answer?.phrase ?? []} rootMidi={rootMidi} />
          <div className="jg-legend">
            <span><i className="jg-dot jg-dot--call" /> Call</span>
            <span><i className="jg-dot jg-dot--answer" /> Answer</span>
            <span className="hint">{call.length}/64 call events</span>
          </div>
        </TabsContent>
        <TabsContent value="swara">
          <div className="jg-swara">
            <p>
              <span className="eyebrow">Call</span>
              <span className="mono">{callText || '–'}</span>
            </p>
            <p>
              <span className="eyebrow">Answer</span>
              <span className="mono">{answerText || '–'}</span>
            </p>
          </div>
        </TabsContent>
      </Tabs>

      <div className="btn-row" style={{ marginTop: 10 }}>
        <button type="button" className="btn btn-primary btn-sm" onClick={onGenerate} disabled={armed}>
          <Icon name="sparkles" size={12} /> {mode === 'tihai' ? 'Compose tihai' : 'Improvise answer'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onPlay} disabled={!answer}>
          <Icon name="play" size={12} /> Hear answer
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCommit} disabled={!answer}>
          <Icon name="layers" size={12} /> Send to melody lane
        </button>
      </div>
      {answer ? (
        <p className="hint" style={{ marginTop: 8 }}>
          {answer.summary}
        </p>
      ) : (
        <p className="hint" style={{ marginTop: 8 }}>
          Arm the call, play 64 sixteenths (piano, guitar, MIDI or mic), then improvise.
        </p>
      )}
    </section>
  );
}
