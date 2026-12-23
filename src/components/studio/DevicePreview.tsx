import { Ear, Sparkles, Volume2 } from 'lucide-react';
import {
  DEVICE_IDS,
  DEVICE_PROFILES,
  DeviceId,
  DeviceFinding,
  deviceProfile,
  deviceResponseCurve,
} from '../../lib/physics/devicePerception';
import { Badge, Button } from '../kit';

const FREQUENCIES = [40, 60, 90, 130, 180, 250, 350, 500, 700, 1000, 1400, 2000, 2800, 4000, 5600, 8000, 11000, 16000];

function curvePoints(deviceId: DeviceId): string {
  const values = deviceResponseCurve(deviceId, FREQUENCIES);
  return values
    .map((db, index) => {
      const x = (index / (values.length - 1)) * 100;
      const y = 30 - Math.max(-30, Math.min(12, db));
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/**
 * "Hear on this device" selector: the same take through five real playback
 * environments, with plain-English findings and a one-click warmth fix.
 */
export function DevicePreview({
  device,
  onDeviceChange,
  findings,
  onShine,
  shining,
  shineSummary,
}: {
  device: DeviceId;
  onDeviceChange: (device: DeviceId) => void;
  findings: DeviceFinding[];
  onShine?: () => void;
  shining?: boolean;
  shineSummary?: string | null;
}) {
  const profile = deviceProfile(device);
  return (
    <section className="device-preview" aria-labelledby="device-preview-title">
      <div className="device-preview-head">
        <h3 className="studio-subtitle" id="device-preview-title">
          <Ear size={13} /> Hear it on this device
        </h3>
        <span className="hint">Play the take, then switch speakers while it runs.</span>
      </div>
      <div
        className="device-preview-buttons"
        role="radiogroup"
        aria-label="Playback device preview"
      >
        {DEVICE_IDS.map((id) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={id === device}
            aria-label={DEVICE_PROFILES[id].label}
            className={`device-option${id === device ? ' is-active' : ''}`}
            onClick={() => onDeviceChange(id)}
          >
            <Volume2 size={12} />
            {DEVICE_PROFILES[id].shortLabel}
          </button>
        ))}
      </div>

      <div className="device-body">
        <div className="device-card">
          <div className="device-card-head">
            <strong>{profile.label}</strong>
            <Badge variant={device === 'studio' ? 'ok' : 'outline'}>
              {device === 'studio' ? 'Reference' : 'Coloured'}
            </Badge>
          </div>
          <p className="hint">{profile.summary}</p>
          <svg
            className="device-curve"
            viewBox="0 0 100 42"
            role="img"
            aria-label={`Tone shape of the ${profile.label}`}
            preserveAspectRatio="none"
          >
            <line x1="0" y1="30" x2="100" y2="30" className="device-curve-zero" />
            <polyline points={curvePoints(device)} className="device-curve-line" />
          </svg>
        </div>

        <ul className="device-findings" aria-live="polite">
          {findings.slice(0, 4).map((finding) => (
            <li key={finding.id} className={`device-finding device-finding--${finding.tone}`}>
              <strong>{finding.title}</strong>
              <span>{finding.detail}</span>
            </li>
          ))}
        </ul>
      </div>

      {onShine ? (
        <div className="device-fix">
          <Button variant="soft" size="sm" onClick={onShine} disabled={shining}>
            <Sparkles size={12} /> {shining ? 'Warming the bass…' : 'Make It Shine on Phone & Earbuds'}
          </Button>
          {shineSummary ? <p className="hint">{shineSummary}</p> : null}
        </div>
      ) : null}
    </section>
  );
}
