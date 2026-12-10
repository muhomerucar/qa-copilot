import { useState } from 'react';
import type { EvidenceFile } from '@qa-copilot/core';
import { StateView } from './StateView.js';
import { ScreenshotEditButton } from './ScreenshotEditButton.js';

export interface EvidenceFacts {
  network: number;
  console: number;
  steps: number;
}

export interface EvidenceCardProps {
  /** Tek ekran görüntüsü (geriye dönük uyumluluk). */
  screenshot?: EvidenceFile | undefined;
  /** Maskelenmiş paketteki tüm ekran görüntüleri (görsel blur zaten işlenmiş hâlde). */
  screenshots?: EvidenceFile[] | undefined;
  facts?: EvidenceFacts;
  /** Verilirse aktif görselin düzenleyicisi açılabilir. */
  onHideAreas?: ((fileId: string) => void) | undefined;
  onRemoveScreenshot?: ((fileId: string) => void) | undefined;
  /** Ortak "Kanıt ve zaman çizgisi" kartının içinde gömülü çizilir (ayrı .qc-card çerçevesi yok). */
  embedded?: boolean | undefined;
}

/**
 * Bulgunun kanıtı: gerçek ekran görüntüsü (tek veya çoklu galeri), kaç alanın gizlendiği ve olay sayaçları.
 * Burada gösterilen görseller, Jira'ya ve .zip'e giden görsellerle aynıdır.
 */
export function EvidenceCard({ screenshot, screenshots, facts, onHideAreas, onRemoveScreenshot, embedded = false }: EvidenceCardProps) {
  const shots = (screenshots ?? (screenshot ? [screenshot] : [])).filter((s) => Boolean(s.dataUrl));
  const [activeIndex, setActiveIndex] = useState(0);
  const safeIdx = Math.min(activeIndex, Math.max(0, shots.length - 1));
  const activeShot = shots[safeIdx];
  const blurred = activeShot?.blurredAreasCount ?? 0;
  const hasImage = Boolean(activeShot?.dataUrl);
  const Heading = embedded ? 'h3' : 'h2';

  return (
    <div className={embedded ? 'qc-evidence qc-evidence-sub' : 'qc-card qc-evidence'}>
      <div className="qc-evidence-head">
        <div className="qc-evidence-title">
          <Heading className="qc-h2">Kanıt</Heading>
          {shots.length > 1 && (
            <span className="qc-evidence-count qc-tabular" aria-label={`${shots.length} ekran görüntüsünden ${safeIdx + 1}. görsel`}>
              {safeIdx + 1} / {shots.length}
            </span>
          )}
        </div>
        {hasImage && (
          <span className={`qc-evidence-note ${blurred > 0 ? 'is-hidden' : ''}`}>
            {blurred > 0 ? `${blurred} alan gizlendi` : 'Görselde gizlenen alan yok'}
          </span>
        )}
        {hasImage && onHideAreas && activeShot && (
          <ScreenshotEditButton
            className="qc-evidence-action"
            imageNumber={shots.length > 1 ? safeIdx + 1 : undefined}
            onClick={() => onHideAreas(activeShot.id)}
          />
        )}
      </div>

      {hasImage && activeShot ? (
        <>
          <figure className="qc-evidence-figure">
            <img
              className="qc-evidence-img"
              src={activeShot.dataUrl}
              alt={
                shots.length > 1
                  ? `Yakalanan ekran görüntüsü ${safeIdx + 1} / ${shots.length}`
                  : 'Yakalanan ekran görüntüsü'
              }
              decoding="async"
            />
          </figure>
          {shots.length > 1 && (
            <div className="qc-evidence-thumbs" role="group" aria-label="Ekran görüntüsü seçimi">
              {shots.map((shot, idx) => (
                <button
                  key={shot.id}
                  type="button"
                  className="qc-evidence-thumb"
                  aria-pressed={idx === safeIdx}
                  aria-label={`Ekran görüntüsü ${idx + 1} / ${shots.length}`}
                  onClick={() => setActiveIndex(idx)}
                >
                  <img src={shot.dataUrl} alt="" decoding="async" />
                  <span className="qc-shot-idx qc-tabular" aria-hidden="true">
                    {idx + 1}
                  </span>
                </button>
              ))}
            </div>
          )}
          {onRemoveScreenshot && (
            <div className="qc-execution-shot-actions">
              <button type="button" className="qc-link-btn" onClick={() => onRemoveScreenshot(activeShot.id)}>
                Görüntüyü kaldır
              </button>
            </div>
          )}
        </>
      ) : (
        <StateView
          variant="empty"
          title="Ekran görüntüsü eklenmedi"
          description="Rapor yine de adımlar ve hata kayıtlarıyla hazır."
        />
      )}

      {facts && (
        <ul className="qc-facts" aria-label="Kanıt özeti">
          <li className={facts.network > 0 ? 'has-error' : ''}>
            <b className="qc-tabular">{facts.network}</b>
            <span>ağ hatası</span>
          </li>
          <li className={facts.console > 0 ? 'has-error' : ''}>
            <b className="qc-tabular">{facts.console}</b>
            <span>konsol hatası</span>
          </li>
          <li>
            <b className="qc-tabular">{facts.steps}</b>
            <span>adım</span>
          </li>
        </ul>
      )}
    </div>
  );
}
