import { type CSSProperties } from 'react';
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
import {
  Badge,
  Slider,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipProvider,
} from './kit';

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

      <TooltipProvider delayDuration={250}>
        <ToggleGroup
          type="single"
          value={params.mode}
          onValueChange={(value) => {
            if (value) onParamsChange({ mode: value as ArpMode });
          }}
          className="arp-modes"
          aria-label="Arpeggiator mode"
        >
          {ARP_MODES.map((mode) => (
            <ToggleGroupItem key={mode.id} value={mode.id} title={mode.blurb}>
              {mode.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div
          className="steps steps--arp"
          style={{ marginTop: 10 }}
          aria-label="Arpeggiator pattern preview"
        >
          {Array.from({ length: params.steps }, (_, step) => {
            const event = byStep.get(step);
            const label = event
              ? `Step ${step + 1} · ${NOTE_NAMES[((event.midi % 12) + 12) % 12]} · MIDI ${event.midi} · velocity ${event.velocity}`
              : `Step ${step + 1} · rest`;
            return (
              <Tooltip key={step} label={label}>
                <div
                  className={`step${step % 4 === 0 ? ' is-downbeat' : ''}${event ? ' is-active' : ''}${event && event.velocity >= 100 ? ' is-accent' : ''}${arpOn && currentStep === step ? ' is-current' : ''}`}
                  style={{ '--vel': event ? event.velocity / 127 : 0 } as CSSProperties}
                  role="img"
                  aria-label={label}
                />
              </Tooltip>
            );
          })}
        </div>

        <div className="arp-preview-meta">
          <Badge variant="outline">{params.steps} steps</Badge>
          <Badge variant={arpOn ? 'accent' : 'default'}>
            {params.mode === 'euclidean'
              ? `E(${params.euclideanPulses}, ${params.steps})`
              : `${sequence.length} onsets`}
          </Badge>
          <span className="hint">source · {sourceLabel}</span>
        </div>

        <div className="control-grid" style={{ marginTop: 10 }}>
          <Slider
            label="Octaves"
            valueLabel={params.octaves}
            value={[params.octaves]}
            min={1}
            max={3}
            step={1}
            onValueChange={([value]) => onParamsChange({ octaves: value })}
          />
          <Slider
            label="Gate"
            valueLabel={`${Math.round(params.gate * 100)}%`}
            value={[params.gate]}
            min={0.1}
            max={1}
            step={0.01}
            onValueChange={([value]) => onParamsChange({ gate: value })}
          />
          <Slider
            label="Steps"
            valueLabel={params.steps}
            value={[params.steps]}
            min={4}
            max={32}
            step={1}
            onValueChange={([value]) => onParamsChange({ steps: value })}
          />
          <Slider
            label="Euclidean pulses"
            valueLabel={params.euclideanPulses}
            value={[params.euclideanPulses]}
            min={1}
            max={15}
            step={1}
            disabled={params.mode !== 'euclidean'}
            onValueChange={([value]) => onParamsChange({ euclideanPulses: value })}
          />
          <Slider
            label="Poly layer"
            valueLabel={params.polyPulses === 0 ? 'off' : `${params.polyPulses} · ${params.euclideanPulses}`}
            value={[params.polyPulses]}
            min={0}
            max={7}
            step={1}
            onValueChange={([value]) => onParamsChange({ polyPulses: value })}
          />
        </div>
      </TooltipProvider>

      <div className="btn-row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onLoadPakad(generatePakad(scale, rootMidi, params.euclideanPulses))}
        >
          <Icon name="sparkles" size={12} />
          Generate Pakad phrase
        </button>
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
