import { useMemo, useRef } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { EvidenceFile } from '@qa-copilot/core';
import type { RedactionFinding, RedactionReport } from '@qa-copilot/redaction';
import { describeRedactionLocation, type RedactionLocationContext } from '../redaction-location.js';
import { formatRedactionCategory } from './EvidenceInspectors.js';
import { HelpTip } from './HelpTip.js';
import { ScreenshotEditButton } from './ScreenshotEditButton.js';
import { StateView } from './StateView.js';
import { BumpValue } from './BumpValue.js';

interface FindingGroup {
  finding: RedactionFinding;
  count: number;
  /** Verinin geçtiği farklı yerler. */
  places: string[];
}

/** Aynı etikete çevrilen aynı veri tek satırdır; 100 istekte geçen TCKN 100 satır olmaz. */
export function groupRedactionFindings(findings: readonly RedactionFinding[]): FindingGroup[] {
  const groups = new Map<string, FindingGroup>();
  for (const finding of findings) {
    const key = [finding.category, finding.ruleName, finding.placeholder].join('|');
    const group = groups.get(key) ?? { finding, count: 0, places: [] };
    group.count += 1;
    if (!group.places.includes(finding.location)) group.places.push(finding.location);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export interface PrivacyReviewStepProps {
  /** Yerel maskeleme raporu (kategori sayıları ve tek tek bulgular). */
  report: RedactionReport;
  /** Maskelenmiş paket: bulgunun yeri (hangi istek, hangi dosya) buradan testçi diline çevrilir. */
  maskedBundle: RedactionLocationContext;
  totalRedactions: number;
  screenshotFiles: EvidenceFile[];
  /** Adım 1'de "Ekran görüntüsü" kategorisi seçili mi (seçili değilse görsel gizliliği kartı gösterilmez). */
  screenshotSelected: boolean;
  totalBlurredAreas: number;
  redactionCategoryFilter: string | null;
  onCategoryFilterChange: (category: string | null) => void;
  /** Bir görselde alan gizleme penceresini açar. */
  onBlurTarget: (fileId: string) => void;
}

/** Adım 2: temizlenen hassas verilerin kontrolü (görsel gizliliği, kategori filtresi, bulgu listesi). */
export function PrivacyReviewStep({
  report,
  maskedBundle,
  totalRedactions,
  screenshotFiles,
  screenshotSelected,
  totalBlurredAreas,
  redactionCategoryFilter,
  onCategoryFilterChange,
  onBlurTarget,
}: PrivacyReviewStepProps) {
  // Adıma girildiğindeki gizli alan sayısı: sonradan değişirse ("alan yok" → "2 alan") sayı belirirken oynar
  const blurredOnEntry = useRef(totalBlurredAreas);
  const blurChanged = totalBlurredAreas !== blurredOnEntry.current;
  const groups = useMemo(() => groupRedactionFindings(report.findings), [report]);
  return (
    <>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <h1 className="qc-page-title" tabIndex={-1}>Temizlenen hassas verileri kontrol et</h1>
          <HelpTip
            label="Yerel gizlilik kontrolü hakkında"
            text="Tüm maskeleme tarayıcında tamamlanır; paylaşılan raporda yalnızca güvenli etiketler yer alır."
            align="end"
          />
        </div>
        <p className="qc-page-sub">Maskeleme tarayıcında yapıldı; raporda bu etiketler görünür.</p>
      </div>

      <div className="qc-safe-summary">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>
          {totalRedactions > 0 ? (
            <>
              <BumpValue value={totalRedactions} className="qc-num" /> hassas veri yerelde güvenli etiketlere çevrildi.
              {groups.length < report.findings.length && ' Aynı veri tek satırda gösterilir.'}
            </>
          ) : (
            'Metin ve loglarda hassas veri tespit edilmedi.'
          )}
        </span>
      </div>

      {screenshotFiles.some((f) => Boolean(f.dataUrl)) && screenshotSelected && (() => {
        const shotsWithData = screenshotFiles.filter((f) => Boolean(f.dataUrl));
        const unblurredCount = shotsWithData.filter((f) => (f.blurredAreasCount ?? 0) === 0).length;
        if (shotsWithData.length === 1) {
          const single = shotsWithData[0]!;
          return (
            <div className="qc-card qc-card-pad qc-handoff-row">
              <img src={single.dataUrl} alt="" className="qc-thumb" decoding="async" />
              <div className="qc-thumb-info">
                <div className="qc-row-title">Görsel gizliliği</div>
                <div className="qc-row-meta">
                  {single.blurredAreasCount ? (
                    <>
                      Görselde <BumpValue value={single.blurredAreasCount} className="qc-num" animateOnMount={blurChanged} /> alan kalıcı olarak
                      gizlendi.
                    </>
                  ) : (
                    'Görselde gizlenen alan yok.'
                  )}
                </div>
              </div>
              <ScreenshotEditButton onClick={() => onBlurTarget(single.id)} />
            </div>
          );
        }
        return (
          <div className="qc-card qc-card-pad qc-stack" style={{ gap: 10 }}>
            <div>
              <div className="qc-row-title">
                Görsel gizliliği ({shotsWithData.length} görsel)
              </div>
              <div className="qc-row-meta">
                {unblurredCount === 0
                  ? `Tüm görsellerde toplam ${totalBlurredAreas} alan kalıcı olarak gizlendi.`
                  : totalBlurredAreas > 0
                    ? `${shotsWithData.length - unblurredCount}/${shotsWithData.length} görselde alan gizlendi; ${unblurredCount} görselde gizlenen alan yok.`
                    : `${shotsWithData.length} görselin hiçbirinde gizlenen alan yok.`}
              </div>
            </div>
            <div className="qc-img-audit-list">
              {shotsWithData.map((shot, idx) => (
                <div className="qc-thumb-row" key={shot.id}>
                  <img src={shot.dataUrl} alt="" className="qc-thumb" decoding="async" />
                  <div className="qc-thumb-info">
                    <div className="qc-mono qc-thumb-name" title={shot.name}>
                      {idx + 1}. {shot.name}
                    </div>
                    <div className="qc-row-meta qc-mt-0">
                      {shot.blurredAreasCount
                        ? `${shot.blurredAreasCount} alan gizlendi`
                        : 'Gizlenen alan yok'}
                    </div>
                  </div>
                  <div className="qc-thumb-actions">
                    <ScreenshotEditButton imageNumber={idx + 1} onClick={() => onBlurTarget(shot.id)} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        );
      })()}

      {(() => {
        const byCategory = new Map<string, number>();
        for (const { finding } of groups) byCategory.set(finding.category, (byCategory.get(finding.category) ?? 0) + 1);
        const categoryEntries = [...byCategory];
        const activeFilter =
          redactionCategoryFilter &&
          categoryEntries.some(([cat]) => cat === redactionCategoryFilter)
            ? redactionCategoryFilter
            : null;
        const visibleGroups = activeFilter ? groups.filter(({ finding }) => finding.category === activeFilter) : groups;

        return (
          <>
            {categoryEntries.length > 0 && (
              <div
                className="qc-filter-bar"
                role="group"
                aria-label="Maskeleme kategori özeti"
              >
                <button
                  type="button"
                  className="qc-filter-chip"
                  aria-pressed={activeFilter === null}
                  onClick={() => onCategoryFilterChange(null)}
                >
                  Tümü ({groups.length})
                </button>
                {categoryEntries.map(([category, count]) => (
                  <button
                    key={category}
                    type="button"
                    className="qc-filter-chip"
                    aria-pressed={activeFilter === category}
                    onClick={() =>
                      onCategoryFilterChange(activeFilter === category ? null : category)
                    }
                  >
                    {formatRedactionCategory(category)} ({count})
                  </button>
                ))}
              </div>
            )}

            <div className="qc-card is-focus">
              {visibleGroups.length === 0 ? (
                <StateView
                  variant="empty"
                  title="Maskelenecek hassas metin bulunmadı"
                  description="Seçili kanıtlarda hassas veri tespit edilmedi; bir sonraki adıma geçebilirsin."
                />
              ) : (
                visibleGroups.map(({ finding: f, count, places }) => (
                  <div className="qc-list-row" key={f.id}>
                    <div className="qc-row-main">
                      <div className="qc-row-title">
                        {f.ruleName}
                        {count > 1 && <span className="qc-pill qc-tabular" aria-label={`${count} kez`}>×{count}</span>}
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: '4px 10px',
                          marginTop: 5,
                        }}
                      >
                        <span className="qc-pill is-safe qc-mono">{f.placeholder}</span>
                        <span className="qc-row-meta qc-mt-0">
                          Önizleme: <span className="qc-mono">{f.previewMasked}</span>
                        </span>
                      </div>
                      <div className="qc-row-meta" style={{ marginTop: 4 }}>
                        {describeRedactionLocation(f.location, maskedBundle)}
                      </div>
                      {places.length > 1 && (
                        <details className="qc-image-editor-keys">
                          <summary className="qc-image-hint">{places.length - 1} yerde daha</summary>
                          <ul className="qc-row-meta qc-place-list">
                            {places.slice(1).map((place) => <li key={place}>{describeRedactionLocation(place, maskedBundle)}</li>)}
                          </ul>
                        </details>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        );
      })()}
    </>
  );
}
