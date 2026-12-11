import { useState, type ComponentProps, type ReactNode } from 'react';
import { Lock, Upload } from 'lucide-react';
import { MAX_BUNDLE_SCREENSHOTS, type EvidenceFile } from '@qa-copilot/core';
import type { LiveSessionSnapshot } from '../host-bridge.js';
import { LiveSessionPanel } from './LiveSessionPanel.js';

type LivePanelProps = ComponentProps<typeof LiveSessionPanel>;

export interface OnboardingViewProps {
  isExtension: boolean;
  liveSession: LiveSessionSnapshot;
  liveScreenshots: EvidenceFile[];
  capturingLive: boolean;
  /** Köprü ekran görüntüsü çekmeyi / sekmeye dönmeyi desteklemiyorsa undefined (düğme gizlenir). */
  onCaptureScreenshot: LivePanelProps['onCaptureScreenshot'];
  onFocusTab: LivePanelProps['onFocusTab'];
  onRequestSitePermission?: LivePanelProps['onRequestSitePermission'];
  /** İzleme listesi açıksa listedeki adres sayısı. */
  trackedCount?: number | undefined;
  onRemoveScreenshot: LivePanelProps['onRemoveScreenshot'];
  onCaptureBug: LivePanelProps['onCapture'];
  onStopLive: LivePanelProps['onStop'];
  onDiscardLive?: LivePanelProps['onDiscard'];
  onStartLive: (networkDetails?: boolean) => void;
  /** "Ağ ayrıntılarını kaydet" seçimi; tercihlerde saklanır, sonraki kayıtta da aynı gelir. */
  networkDetails: boolean;
  onNetworkDetailsChange: (next: boolean) => void;
  networkInspector?: ReactNode;
  isDragOver: boolean;
  onDragOverChange: (value: boolean) => void;
  onFilesDropped: (files: FileList) => void;
  onOpenFilePicker: () => void;
  /** Platforma göre yapıştırma kısayolu metni (ör. ⌘V / Ctrl+V). */
  pasteShortcut: string;
  onStartSample: () => void;
}

/** İlk açılış: canlı kayıt (eklenti), dosya bırakma alanı, örnek vaka ve "Nasıl işler?" özeti. */
export function OnboardingView({
  isExtension,
  liveSession,
  liveScreenshots,
  capturingLive,
  onCaptureScreenshot,
  onFocusTab,
  onRequestSitePermission,
  onRemoveScreenshot,
  onCaptureBug,
  onStopLive,
  onDiscardLive,
  onStartLive,
  networkDetails,
  onNetworkDetailsChange,
  networkInspector,
  isDragOver,
  onDragOverChange,
  onFilesDropped,
  onOpenFilePicker,
  pasteShortcut,
  onStartSample,
  trackedCount,
}: OnboardingViewProps) {
  const recording = isExtension && liveSession.recording;
  // Kayıt bu düğmeyle başladıysa canlı nokta bir kez "yanar"; panel kayıt sürerken yeniden açılırsa oynamaz
  const [startedHere, setStartedHere] = useState(false);

  return (
    <section className="qc-onboarding" aria-labelledby="start-heading">
      <div className="qc-onboarding-main">
        <div>
          <h1 id="start-heading" className="qc-page-title">
            {recording ? 'Canlı test kaydı sürüyor' : 'Yeni bulgu kaydı oluştur'}
          </h1>
          <p className="qc-page-sub">
            {recording
              ? 'Ekran görüntüsü ekle. Hazır olduğunda bulguyu incele.'
              : 'Kanıtlarını geliştiriciye hazır bir hata raporuna dönüştür.'}
          </p>
        </div>

        {isExtension &&
          (recording ? (
            <LiveSessionPanel
              session={liveSession}
              screenshots={liveScreenshots}
              maxScreenshots={MAX_BUNDLE_SCREENSHOTS}
              capturing={capturingLive}
              onCaptureScreenshot={onCaptureScreenshot}
              onRemoveScreenshot={onRemoveScreenshot}
              onCapture={onCaptureBug}
              onStop={onStopLive}
              onDiscard={onDiscardLive}
              onFocusTab={onFocusTab}
              onRequestSitePermission={onRequestSitePermission}
              trackedCount={trackedCount}
              justStarted={startedHere}
              networkInspector={networkInspector}
            />
          ) : (
            <div className="qc-card is-focus qc-card-pad qc-stack qc-gap-3">
              <button
                type="button"
                className="qc-btn qc-btn-primary qc-btn-lg qc-rec-btn"
                aria-describedby="start-live-hint"
                onClick={() => {
                  setStartedHere(true);
                  onStartLive(networkDetails);
                }}
              >
                <span className="qc-rec-mark" aria-hidden="true" />
                Kaydı başlat
              </button>
              <p id="start-live-hint" className="qc-page-sub qc-m-0">
                Bu sekmedeki adımlar, ağ ve konsol hataları kayda alınır.
              </p>
              {networkInspector && (
                <label className="qc-check-chip">
                  <input type="checkbox" className="qc-checkbox qc-mt-0" checked={networkDetails}
                    onChange={(event) => onNetworkDetailsChange(event.currentTarget.checked)} />
                  <span>Ağ ayrıntılarını kaydet</span>
                </label>
              )}
              {networkInspector && networkDetails && (
                <p className="qc-row-meta qc-m-0">
                  {trackedCount ? 'İzlenen servislerin başlıkları ve gövdeleri maskelenir.' : 'Bu sitenin istek ve yanıtları maskelenir.'}
                </p>
              )}
            </div>
          ))}

        {/* Kayıt sürerken başka paket açılmaz: canlı kayıt ekrandan kaybolur, topladığı kanıt erişilemez kalırdı */}
        {!recording && (
          <>
            <button
              type="button"
              className={`qc-dropzone${isExtension ? ' is-compact' : ''}${isDragOver ? ' is-dragover' : ''}`}
              aria-labelledby="start-file-label"
              aria-describedby="start-file-hint start-file-formats"
              onClick={onOpenFilePicker}
              onDragOver={(e) => {
                e.preventDefault();
                onDragOverChange(true);
              }}
              onDragLeave={() => onDragOverChange(false)}
              onDrop={(e) => {
                e.preventDefault();
                onDragOverChange(false);
                onFilesDropped(e.dataTransfer.files);
              }}
            >
              {!isExtension && (
                <svg className="qc-dropzone-trace" viewBox="0 0 120 16" aria-hidden="true">
                  <path d="M2 8h30l6-5 8 10 6-5h58" />
                  <circle cx="112" cy="8" r="3" />
                </svg>
              )}
              <span id="start-file-label" className={isExtension ? 'qc-dropzone-title' : 'qc-btn qc-btn-lg qc-btn-primary'}>
                <Upload size={16} aria-hidden="true" /> Dosya seç
              </span>
              <span id="start-file-hint" className="qc-dropzone-hint">
                {isDragOver ? 'Eklemek için dosyayı bırak.' : `Sürükle veya ${pasteShortcut} ile yapıştır.`}
              </span>
              <span id="start-file-formats" className="qc-dropzone-hint">Ekran görüntüsü, HAR, cURL veya mobil log</span>
            </button>

            <div className="qc-trust-line">
              <button type="button" className="qc-link-btn" onClick={onStartSample}>
                Örnek vakayla dene
              </button>
            </div>

            <div className="qc-steps-hint">Yakala → Kontrol Et → Bulgu Kaydı</div>
            <div className="qc-trust-line">
              <Lock size={13} aria-hidden="true" />
              <span>Hassas metinler cihazında maskelenir.</span>
            </div>
          </>
        )}
      </div>

      <aside className="qc-onboarding-aside qc-card qc-card-pad" aria-labelledby="start-flow-heading">
        <h2 id="start-flow-heading" className="qc-section-kicker">Bulgu akışı</h2>
        <ol className="qc-workbench-list">
          <li className="qc-workbench-step">
            <span className="qc-workbench-idx" aria-hidden="true">1</span>
            <div>
              <div className="qc-row-title">Yakala</div>
              <div className="qc-row-meta">{isExtension ? 'Aktif sekmeyi kaydet veya kanıt dosyası ekle.' : 'Rapora girecek kanıtları ekle ve seç.'}</div>
            </div>
          </li>
          <li className="qc-workbench-step">
            <span className="qc-workbench-idx" aria-hidden="true">2</span>
            <div>
              <div className="qc-row-title">Kontrol Et</div>
              <div className="qc-row-meta">Maskelenen metni incele, görseldeki hassas alanları gizle.</div>
            </div>
          </li>
          <li className="qc-workbench-step">
            <span className="qc-workbench-idx" aria-hidden="true">3</span>
            <div>
              <div className="qc-row-title">Bulgu Kaydı</div>
              <div className="qc-row-meta">Raporu düzenle, kopyala veya kanıt paketiyle indir.</div>
            </div>
          </li>
        </ol>
      </aside>
    </section>
  );
}
