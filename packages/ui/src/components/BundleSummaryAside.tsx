import { Check, ShieldCheck } from 'lucide-react';
import { FINDING_CATEGORY_LABELS, type EvidenceBundle, type FindingCategory } from '@qa-copilot/core';
import { CHANNEL_LABEL_TR, type FlowStep } from '../flow-types.js';
import type { PrivacyReviewState } from '../review-scope.js';
import { BumpValue } from './BumpValue.js';

export interface BundleSummaryAsideProps {
  bundle: EvidenceBundle;
  step: FlowStep;
  /** Gizlilik kontrolü durumu: Adım 3'te "hazır" iddiası yalnızca kontrol yapıldıysa kurulur. */
  privacyReview: PrivacyReviewState;
  selectedCount: number;
  /** Pakette bulunan kanıt kategorisi sayısı (payda). */
  categoryCount: number;
  activeErrorCount: number;
  totalRedactions: number;
  screenshotCount: number;
  totalBlurredAreas: number;
  /** Taslak henüz yoksa undefined ("Genel" gösterilir). */
  findingCategory?: FindingCategory | undefined;
  /** Rapor az önce panoya kopyalandı (kısa süreli başarı anı). */
  reportCopied?: boolean;
}

/** Geniş ekran sağ özet paneli: canlı paket özeti (sakin, yalnızca okunur). */
export function BundleSummaryAside({
  bundle,
  step,
  privacyReview,
  selectedCount,
  categoryCount,
  activeErrorCount,
  totalRedactions,
  screenshotCount,
  totalBlurredAreas,
  findingCategory,
  reportCopied = false,
}: BundleSummaryAsideProps) {
  return (
    <aside className="qc-aside" aria-label="Paket özeti">
      <div className="qc-card qc-card-pad">
        <h2 className="qc-section-kicker">Paket özeti</h2>
        {/* Ürünün asıl vaadi öne çıkar: kaç hassas veri yerelde maskelendi */}
        <div className="qc-summary-hero">
          <BumpValue
            value={totalRedactions}
            className="qc-summary-figure"
            style={{ color: totalRedactions > 0 ? 'var(--status-safe)' : 'var(--text-primary)' }}
          />
          <span className="qc-summary-caption">
            <ShieldCheck size={13} aria-hidden="true" />
            {totalRedactions > 0 ? 'hassas veri yerelde maskelendi' : 'maskelenecek hassas veri bulunmadı'}
          </span>
        </div>
        <div className="qc-kv-row">
          <span className="qc-text-2">Kanal</span>
          <span className="qc-fw-600">{CHANNEL_LABEL_TR[bundle.channel]}</span>
        </div>
        <div className="qc-kv-row">
          <span className="qc-text-2">Seçili kanıt</span>
          <span className="qc-tabular qc-fw-600">
            <BumpValue value={selectedCount} className="qc-num" />/{categoryCount} kategori
          </span>
        </div>
        <div className="qc-kv-row">
          <span className="qc-text-2">Yakalanan kayıt</span>
          <span className="qc-tabular qc-fw-600">
            {activeErrorCount} hata, {bundle.steps.length} adım
          </span>
        </div>
        <div className="qc-kv-row">
          <span className="qc-text-2">Görsel gizleme</span>
          <span className="qc-tabular qc-fw-600">
            {screenshotCount > 1 && `${screenshotCount} görsel, `}
            <BumpValue value={totalBlurredAreas} className="qc-num" /> alan
          </span>
        </div>
        <div className="qc-kv-row">
          <span className="qc-text-2">Bulgu türü</span>
          <span className="qc-fw-600">
            {findingCategory ? FINDING_CATEGORY_LABELS[findingCategory] : 'Genel'}
          </span>
        </div>
        <div className="qc-aside-sub">
          <span className="qc-row-meta qc-aside-status qc-mt-0">
            {step === 3 && privacyReview === 'done' && (
              <Check
                size={13}
                className={reportCopied ? 'qc-pop' : undefined}
                style={{ color: 'var(--status-safe)' }}
                aria-hidden="true"
              />
            )}
            {step === 1
              ? 'Sıradaki: Gizlilik kontrolü'
              : step === 2
                ? 'Sıradaki: Bulgu kaydını oluştur'
                : reportCopied
                  ? 'Rapor panoya kopyalandı'
                  : privacyReview === 'done'
                    ? 'Kopyalamaya veya .zip indirmeye hazır'
                    : // Uyarıyı Adım 3'ün kendisi söyler; özet yalnızca sıradaki adımı gösterir (hazır iddiası yok)
                      privacyReview === 'stale'
                      ? 'Sıradaki: Gizlilik kontrolünü yenile'
                      : 'Sıradaki: Gizlilik kontrolü'}
          </span>
        </div>
      </div>
    </aside>
  );
}
