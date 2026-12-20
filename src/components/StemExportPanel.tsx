import { NotationCard, renderStaffSvg, renderSwaraSvg, renderTabSvg } from '../lib/notation';
import { Badge, Tabs, TabsContent, TabsList, TabsTrigger } from './kit';
import { Icon } from './Icon';

export function StemExportPanel({
  className,
  card,
  exporting,
  onExport,
}: {
  className?: string;
  card: NotationCard;
  exporting: 'wav' | 'flac' | null;
  onExport: (format: 'wav' | 'flac') => void;
}) {
  return (
    <section className={`card ${className ?? ''}`} aria-labelledby="stem-title">
      <div className="card-head">
        <div>
          <span className="eyebrow">Delivery · stems &amp; notation</span>
          <h2 className="card-title" id="stem-title">
            Stem Pack &amp; Notation Cards
          </h2>
          <p className="card-sub">
            Offline-rendered stems plus printable Swara-Lipi, staff and tablature for this pattern.
          </p>
        </div>
        <div className="badge-row">
          <Badge variant="accent">{card.tokens.length} events</Badge>
          <Badge variant="outline">{card.bpm} BPM</Badge>
          <Badge variant="cool">{card.tuningLabel}</Badge>
        </div>
      </div>

      <div className="btn-row">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={exporting !== null}
          onClick={() => onExport('wav')}
        >
          <Icon name="download" size={12} />
          {exporting === 'wav' ? 'Rendering…' : 'WAV stem pack (.zip)'}
        </button>
        <button
          type="button"
          className="btn btn-soft btn-sm"
          disabled={exporting !== null}
          onClick={() => onExport('flac')}
        >
          <Icon name="download" size={12} />
          {exporting === 'flac' ? 'Rendering…' : 'FLAC stem pack (.zip)'}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.print()}>
          <Icon name="fileAudio" size={12} /> Print notation
        </button>
      </div>

      <div className="notation-print">
        <Tabs defaultValue="swara" style={{ marginTop: 10 }}>
          <TabsList aria-label="Notation styles">
            <TabsTrigger value="swara">Bhatkhande Swara-Lipi</TabsTrigger>
            <TabsTrigger value="staff">Western staff</TabsTrigger>
            <TabsTrigger value="tab">Tablature</TabsTrigger>
          </TabsList>
          <TabsContent value="swara">
            <div
              className="notation-svg"
              dangerouslySetInnerHTML={{ __html: renderSwaraSvg(card) }}
            />
          </TabsContent>
          <TabsContent value="staff">
            <div
              className="notation-svg"
              dangerouslySetInnerHTML={{ __html: renderStaffSvg(card) }}
            />
          </TabsContent>
          <TabsContent value="tab">
            <div
              className="notation-svg"
              dangerouslySetInnerHTML={{ __html: renderTabSvg(card) }}
            />
          </TabsContent>
        </Tabs>
      </div>

      <p className="hint" style={{ marginTop: 8 }}>
        The ZIP carries master, drums, bass, chords and melody stems, <code>notation.html</code>,{' '}
        <code>manifest.json</code> and a Swara-Lipi text sketch.
      </p>
    </section>
  );
}
