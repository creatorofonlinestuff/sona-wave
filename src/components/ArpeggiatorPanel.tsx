import {
  ARP_MODES,
  ArpMode,
  ArpParams,
  arohaContour,
  avarohaContour,
  buildArpSequence,
  generatePakad,
} from '../lib/arpeggiator';
import { Chord, NOTE_NAMES, getScale } from '../lib/harmony';
import { TrackNote } from '../lib/producer';
import { Icon } from './Icon';
import { Slider } from './ui';

export function ArpeggiatorPanel({
  className,
  chord,
  heldNotes,
  voicingNotes,
  scaleId,
  rootMidi,
  params,
  onParamsChange,
  arpOn,
  onToggle,
  currentStep,
  onLoadPakad,
}: {
  className?: string;
  chord: Chord | null;
  heldNotes: number[];
  voicingNotes: number[];
  scaleId: string;
  rootMidi: number;
  params: ArpParams;
  onParamsChange: (patch: Partial<ArpParams>) => void;
  arpOn: boolean;
  onToggle: () => void;
  currentStep: number;
  onLoadPakad: (notes: TrackNote[]) => void;
}) {
  const scale = getScale(scaleId);
  const sourceLabel =
    heldNotes.length > 0
      ? 'held keys'
      : voicingNotes.length > 0
        ? 'guitar voicing'
        : chord?.name ?? 'none';
  const sourceNotes =
    heldNotes.length > 0 ? heldNotes : voicingNotes.length > 0 ? voicingNotes : chord?.notes ?? [];
  const contour =
    params.mode === 'aroha'
      ? arohaContour(scale, rootMidi)
      : params.mode === 'avaroha'
        ? avarohaContour(scale, rootMidi)
        : sourceNotes;
  const sequence = buildArpSequence(contour, params);
  const byStep = new Map(sequence.map((event) => [event.step, event]));

  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="arp-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Performance · polyrhythm</span>
          <h2 className="card-title" id="arp-title">
            Arpeggiator &amp; Pakad
          </h2>
          <p className="card-sub">Latch held keys or the selected chord into a live pattern.</p>
        </div>
        <button
          type="button"
          className={`btn btn-sm ${arpOn ? 'btn-soft' : 'btn-primary'}`}
          aria-pressed={arpOn}
          onClick={onToggle}
        >
          <Icon name={arpOn ? 'stop' : 'play'} size={12} />
          {arpOn ? 'Arp running' : 'Start arp'}
        </button>
      </div>

      <div className="tag-row" role="group" aria-label="Arpeggiator mode">
        {ARP_MODES.map((mode) => (
          <button
            key={mode.id}
            type="button"
            className={`chip-btn${params.mode === mode.id ? ' is-active' : ''}`}
            aria-pressed={params.mode === mode.id}
            title={mode.blurb}
            onClick={() => onParamsChange({ mode: mode.id as ArpMode })}
          >
            {mode.label}
          </button>
        ))}
      </div>

      <div className="steps" style={{ marginTop: 10 }} aria-label="Arpeggiator pattern preview">
        {Array.from({ length: params.steps }, (_, step) => {
          const event = byStep.get(step);
          return (
            <div
              key={step}
              className={`step${step % 4 === 0 ? ' is-downbeat' : ''}${event ? ' is-active' : ''}${event && event.velocity >= 100 ? ' is-accent' : ''}${arpOn && currentStep === step ? ' is-current' : ''}`}
              title={event ? `${NOTE_NAMES[((event.midi % 12) + 12) % 12]} · MIDI ${event.midi} · vel ${event.velocity}` : 'rest'}
            />
          );
        })}
      </div>

      <div className="control-grid" style={{ marginTop: 10 }}>
        <Slider
          label="Octaves"
          value={params.octaves}
          min={1}
          max={3}
          step={1}
          onChange={(value) => onParamsChange({ octaves: value })}
        />
        <Slider
          label="Gate"
          value={params.gate}
          min={0.1}
          max={1}
          step={0.01}
          onChange={(value) => onParamsChange({ gate: value })}
          format={(value) => `${Math.round(value * 100)}%`}
        />
        <Slider
          label="Steps"
          value={params.steps}
          min={4}
          max={32}
          step={1}
          onChange={(value) => onParamsChange({ steps: value })}
        />
        <Slider
          label="Euclidean pulses"
          value={params.euclideanPulses}
          min={1}
          max={15}
          step={1}
          disabled={params.mode !== 'euclidean'}
          onChange={(value) => onParamsChange({ euclideanPulses: value })}
        />
        <Slider
          label="Poly layer"
          value={params.polyPulses}
          min={0}
          max={7}
          step={1}
          onChange={(value) => onParamsChange({ polyPulses: value })}
          format={(value) => (value === 0 ? 'off' : `${value} · ${params.euclideanPulses}`)}
        />
      </div>

      <div className="btn-row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onLoadPakad(generatePakad(scale, rootMidi, params.euclideanPulses))}
        >
          <Icon name="sparkles" size={12} />
          Generate Pakad phrase
        </button>
        <span className="tag">source · {sourceLabel}</span>
      </div>

      <details className="math-details">
        <summary>How this is calculated</summary>
        <p className="math-formula">
          {params.mode === 'euclidean'
            ? `E(${params.euclideanPulses}, ${params.steps})${params.polyPulses ? ` ∪ E(${params.polyPulses}, ${params.steps})` : ''} onset gates`
            : params.mode === 'converge'
              ? 'low, high, low+1, high−1 …'
              : params.mode === 'aroha' || params.mode === 'avaroha'
                ? 'Sa Re Ga Ma Pa Dha Ni Sa′ (raga contour)'
                : 'chord tones × octave, cycled'}
        </p>
        <p className="hint">
          Every event is scheduled on the same sample-accurate lookahead clock as the sequencer, so
          the arp stays locked while you change its mode or note source.
        </p>
      </details>
    </section>
  );
}
