import {
  type MinimaxMasteringResult,
  type PlaybackDeviceId,
} from '../../lib/physics/psychoacousticMastering';
import { formatDeviceConsistencySummary } from '../../lib/studio/masteringCopyMapper';

export type ListeningVolumeMode = 'quiet_night' | 'studio_reference';

const DEVICE_CARDS: ReadonlyArray<{ id: PlaybackDeviceId; label: string }> = [
  { id: 'studio', label: 'Studio reference' },
  { id: 'earbuds', label: 'Earbuds' },
  { id: 'phone', label: 'Phone speaker' },
  { id: 'laptop', label: 'Laptop' },
  { id: 'car', label: 'Car stereo' },
];

function driftToPercent(drift: number): number {
  return Math.round(Math.min(100, Math.max(15, 100 * (1 - drift * 4.2))));
}

export interface MultiDeviceBalancePanelProps {
  result: MinimaxMasteringResult;
  activeDevice: PlaybackDeviceId;
  onSelectDevice: (device: PlaybackDeviceId) => void;
  listeningMode: ListeningVolumeMode;
  onChangeListeningMode: (mode: ListeningVolumeMode) => void;
  beforeAfter: 'before' | 'after';
  onChangeBeforeAfter: (mode: 'before' | 'after') => void;
  looping: boolean;
  onToggleLoop: () => void;
  isBalancedApplied: boolean;
  onApplyMultiDeviceBalance: () => void;
}

export function MultiDeviceBalancePanel({
  result,
  activeDevice,
  onSelectDevice,
  listeningMode,
  onChangeListeningMode,
  beforeAfter,
  onChangeBeforeAfter,
  looping,
  onToggleLoop,
  isBalancedApplied,
  onApplyMultiDeviceBalance,
}: MultiDeviceBalancePanelProps) {
  const summary = formatDeviceConsistencySummary(result);

  return (
    <section className="card acoustic-panel" aria-labelledby="music-check-balance-heading">
      <div className="card-head">
        <div>
          <span className="eyebrow">Every-speaker translation check</span>
          <h3 className="card-title" id="music-check-balance-heading">
            Balance across speakers
          </h3>
          <p className="card-sub">{summary.headline}</p>
        </div>
        <span className="acoustic-score">{summary.badgeText}</span>
      </div>

      <div className="acoustic-clash">
        <div className="acoustic-clash-head">
          <strong>Hear the whole mix</strong>
          <span className="hint">
            {looping ? 'Looping through your chosen speaker' : 'Same speaker choices as Song Studio'}
          </span>
        </div>
        <button
          type="button"
          className="btn btn-soft btn-sm"
          onClick={onToggleLoop}
          aria-pressed={looping}
        >
          {looping ? 'Stop playback' : 'Play the mix'}
        </button>
      </div>

      <fieldset className="acoustic-group">
        <legend>Listening volume check</legend>
        <div className="acoustic-option-grid acoustic-option-grid--two">
          <label
            className={`acoustic-option${listeningMode === 'studio_reference' ? ' is-active' : ''}`}
          >
            <input
              type="radio"
              name="listening-level"
              value="studio_reference"
              checked={listeningMode === 'studio_reference'}
              onChange={() => onChangeListeningMode('studio_reference')}
            />
            <span>Studio level</span>
          </label>
          <label
            className={`acoustic-option${listeningMode === 'quiet_night' ? ' is-active' : ''}`}
          >
            <input
              type="radio"
              name="listening-level"
              value="quiet_night"
              checked={listeningMode === 'quiet_night'}
              onChange={() => onChangeListeningMode('quiet_night')}
            />
            <span>Quiet late-night level</span>
          </label>
        </div>
        <p className="hint">
          {listeningMode === 'quiet_night'
            ? 'Late-night contour leans into the low end and softens the top.'
            : 'Studio reference keeps every register even.'}
        </p>
      </fieldset>

      <fieldset className="acoustic-group">
        <legend>Compare the balance</legend>
        <div className="acoustic-option-grid acoustic-option-grid--two">
          <label className={`acoustic-option${beforeAfter === 'before' ? ' is-active' : ''}`}>
            <input
              type="radio"
              name="before-after"
              value="before"
              checked={beforeAfter === 'before'}
              onChange={() => onChangeBeforeAfter('before')}
            />
            <span>Before</span>
          </label>
          <label className={`acoustic-option${beforeAfter === 'after' ? ' is-active' : ''}`}>
            <input
              type="radio"
              name="before-after"
              value="after"
              checked={beforeAfter === 'after'}
              onChange={() => onChangeBeforeAfter('after')}
            />
            <span>After</span>
          </label>
        </div>
        <p className="hint">Both sides play at matched loudness, so you hear tone rather than volume.</p>
      </fieldset>

      <fieldset className="acoustic-group">
        <legend>Preview playback speaker</legend>
        <div className="acoustic-option-grid acoustic-option-grid--five">
          {DEVICE_CARDS.map((device) => {
            const match = driftToPercent(result.optimizedDeviceDrift[device.id] ?? 0);
            return (
              <label
                key={device.id}
                className={`acoustic-option acoustic-device${
                  activeDevice === device.id ? ' is-active' : ''
                }`}
              >
                <input
                  type="radio"
                  name="playback-device"
                  value={device.id}
                  checked={activeDevice === device.id}
                  onChange={() => onSelectDevice(device.id)}
                />
                <span className="acoustic-device-label">{device.label}</span>
                <span className="acoustic-device-match">{match}% match</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="acoustic-clash">
        <div className="acoustic-clash-head">
          <strong>{summary.weakestDeviceLabel}</strong>
          <span className="hint">Score {result.consistencyScore} of 100</span>
        </div>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={onApplyMultiDeviceBalance}
          aria-pressed={isBalancedApplied}
        >
          {isBalancedApplied ? 'Balanced for all speakers' : summary.shineButtonLabel}
        </button>
      </div>
    </section>
  );
}
