import { StudioSong, StudioVoice } from '../../lib/songStudio';

const VOICE_LABELS: Record<StudioVoice, string> = {
  bansuri: 'Flute',
  sitar: 'Sitar',
  piano: 'Keys',
  bass: 'Bass',
  percussion: 'Tabla',
  tanpura: 'Tanpura',
};

const VISIBLE_STEPS = 16;

/** Four bars of each voice as a compact block grid. */
export function StudioTrackGrid({ song }: { song: StudioSong }) {
  return (
    <div className="arrangement-list" aria-label="Song parts">
      {song.tracks.map((track) => {
        const active = new Set<number>();
        for (const note of track.notes) {
          if (note.step < VISIBLE_STEPS) active.add(note.step);
        }
        return (
          <div className="arrangement-row" key={track.id}>
            <span className="track-name">{VOICE_LABELS[track.voice] ?? track.voice}</span>
            <div className="mini-blocks" aria-hidden="true">
              {Array.from({ length: VISIBLE_STEPS }, (_, step) => (
                <span
                  key={step}
                  className={`mini-block${
                    active.has(step)
                      ? track.voice === 'percussion' || track.voice === 'bass'
                        ? ' is-on--warm'
                        : ' is-on'
                      : ''
                  }`}
                />
              ))}
            </div>
            <span className="mono">{track.notes.length}</span>
          </div>
        );
      })}
    </div>
  );
}
