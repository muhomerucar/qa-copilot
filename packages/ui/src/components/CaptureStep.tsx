import type { Dispatch, MouseEvent, SetStateAction } from 'react';
import { Activity, ArrowLeftRight, FilePlus, Image, MousePointerClick, Paperclip } from 'lucide-react';
import {
  MAX_BUNDLE_SCREENSHOTS,
  type ConsoleError,
  type EvidenceBundle,
  type EvidenceFile,
  type NetworkError,
  type NetworkRequest,
  type ResolvedPerformanceThresholds,
} from '@qa-copilot/core';
import type { BundleSetter, EvidenceSelection } from '../flow-types.js';
import { formatEvidenceTime } from '../timeline.js';
import { NetworkErrorInspector, StepTimelineList } from './EvidenceInspectors.js';
import { ScreenshotEditButton } from './ScreenshotEditButton.js';
import { NetworkRequestDetails } from './NetworkRequestDetails.js';
import { MissingNetworkDetails, type NetworkDetailOriginsControl } from './MissingNetworkDetails.js';
import { PerformanceRow } from './PerformanceRow.js';

/**
 * Checkbox satırının herhangi bir boş yerine veya açıklamasına tıklanınca seçimi tersler;
 * içindeki buton/bağlantı/girdi/etiket tıklamalarına müdahale etmez (çift tetiklenme yok).
 */
function handleSelectableRowClick(e: MouseEvent<HTMLDivElement>, toggle: () => void): void {
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, a, input, label, textarea, select, [role="button"], .qc-detail-panel')) return;
  toggle();
}

export interface CaptureStepProps {
  bundle: EvidenceBundle;
  selected: EvidenceSelection;
  onSelectedChange: Dispatch<SetStateAction<EvidenceSelection>>;
  /** Performans eşikleri (ekip ayarı + varsayılan) ve etkin seçim (açık tercih yoksa kötü kalem varsa seçili). */
  performanceThresholds: ResolvedPerformanceThresholds;
  performanceSelected: boolean;
  screenshotFiles: EvidenceFile[];
  otherFiles: EvidenceFile[];
  activeErrorCount: number;
  /** Adım 1 inceleyicisinde gösterilen maskelenmiş (ham olmayan) hata kayıtları. */
  maskedErrors: { networkErrors: NetworkError[]; consoleErrors: ConsoleError[] };
  maskedRequests: NetworkRequest[];
  selectedRequestCount: number;
  onNetworkRequestToggle: (id: string, checked: boolean) => void;
  /** Ayrıntısı olmayan çağrıda "Bu servisin ayrıntılarını kaydet" (eklenti). */
  detailOrigins?: NetworkDetailOriginsControl | undefined;
  onExplicitFileToggle: (id: string, checked: boolean) => void;
  splitNetworkDetails: boolean;
  primaryNetworkErrorIndex: number | undefined;
  onPrimaryNetworkErrorChange: (index: number | undefined) => void;
  /** Açık satır ayrıntısı. */
  expanded: string | null;
  onExpandedChange: (value: string | null) => void;
  /** Eklenti kipinde sekmeden ekran görüntüsü çekilebilir mi ("+ Görüntü çek" yerine "+ Görsel ekle"). */
  canCaptureViaExtension: boolean;
  capturingLive: boolean;
  onCaptureScreenshot: () => void;
  onRemoveScreenshot: (id: string) => void;
  onAddImage: () => void;
  onAddFile: () => void;
  /** Bir görselde alan gizleme penceresini açar. */
  onBlurTarget: (fileId: string) => void;
  onCopySnippet: (text: string, label: string) => void;
  setBundle: BundleSetter;
  notify: (message: string) => void;
  showPasteBox: boolean;
  onShowPasteBoxChange: (update: SetStateAction<boolean>) => void;
  pasteInput: string;
  onPasteInputChange: (value: string) => void;
  onIngestText: (text: string, filename: string, sizeBytes: number) => void;
  /** Platforma göre yapıştırma kısayolu metni (ör. ⌘V / Ctrl+V). */
  pasteShortcut?: string | undefined;
}

/** Adım 1: pakete dahil edilecek kanıtları seçme, inceleme, metin yapıştırma ve kısa not. */
export function CaptureStep({
  bundle,
  selected,
  onSelectedChange,
  performanceThresholds,
  performanceSelected,
  screenshotFiles,
  otherFiles,
  activeErrorCount,
  maskedErrors,
  maskedRequests,
  selectedRequestCount,
  onNetworkRequestToggle,
  detailOrigins,
  onExplicitFileToggle,
  splitNetworkDetails,
  primaryNetworkErrorIndex,
  onPrimaryNetworkErrorChange,
  expanded,
  onExpandedChange,
  canCaptureViaExtension,
  capturingLive,
  onCaptureScreenshot,
  onRemoveScreenshot,
  onAddImage,
  onAddFile,
  onBlurTarget,
  onCopySnippet,
  setBundle,
  notify,
  showPasteBox,
  onShowPasteBoxChange,
  pasteInput,
  onPasteInputChange,
  onIngestText,
  pasteShortcut = '⌘V',
}: CaptureStepProps) {
  // Boş kategori seçilemez: işaret yalnızca pakete gerçekten bir şey giriyorsa görünür (alt çubuğun sayımıyla aynı).
  // Seçim tercihi korunur; kanıt gelince işaret kendiliğinden görünür.
  const has = { screenshot: screenshotFiles.length > 0, errors: activeErrorCount > 0, steps: bundle.steps.length > 0 };
  const requestCount = bundle.networkRequests?.length ?? 0;
  const requestsOpen = expanded === 'networkRequests';
  const selectedRequests = new Set(selected.networkRequestIds);
  return (
    <>
      <div>
        <h1 className="qc-page-title" tabIndex={-1}>Pakete dahil edilecek kanıtları seç</h1>
        <p className="qc-page-sub">İstemiyorsan işaretini kaldır, dosya ekle veya {pasteShortcut} ile yapıştır.</p>
      </div>

      <div className="qc-card is-focus">
        {/* Ekran görüntüleri */}
        <div
          className={`qc-list-row is-selectable ${!has.screenshot ? 'is-empty' : !selected.screenshot ? 'is-unchecked' : ''}`}
          onClick={(e) =>
            has.screenshot &&
            handleSelectableRowClick(e, () =>
              onSelectedChange((s) => ({ ...s, screenshot: !s.screenshot })),
            )
          }
        >
          <input
            id="chk-screenshot"
            type="checkbox"
            className="qc-checkbox"
            checked={selected.screenshot && has.screenshot}
            disabled={!has.screenshot}
            onChange={(e) => onSelectedChange((s) => ({ ...s, screenshot: e.target.checked }))}
          />
          <div className="qc-row-main">
            <div className="qc-row-head">
              <label htmlFor="chk-screenshot" className="qc-row-title" style={{ cursor: 'pointer' }}>
                <span className="qc-icon-well" aria-hidden="true">
                  <Image size={13} strokeWidth={1.8} />
                </span>
                {screenshotFiles.length > 1
                  ? `Ekran görüntüleri (${screenshotFiles.length})`
                  : 'Ekran görüntüsü'}
              </label>
              {canCaptureViaExtension ? (
                <button
                  type="button"
                  className="qc-link-btn"
                  disabled={capturingLive || screenshotFiles.length >= MAX_BUNDLE_SCREENSHOTS}
                  onClick={() => onCaptureScreenshot()}
                >
                  {capturingLive ? 'Çekiliyor…' : '+ Görüntü çek'}
                </button>
              ) : (
                <button
                  type="button"
                  className="qc-link-btn"
                  disabled={screenshotFiles.length >= MAX_BUNDLE_SCREENSHOTS}
                  onClick={() => onAddImage()}
                >
                  + Görsel ekle
                </button>
              )}
            </div>
            {screenshotFiles.length === 0 ? (
              <div className="qc-row-meta">Henüz ekran görüntüsü eklenmedi.</div>
            ) : !selected.screenshot ? (
              <div className="qc-row-meta">
                {screenshotFiles.length === 1
                  ? screenshotFiles[0]!.name
                  : `${screenshotFiles.length} ekran görüntüsü pakete dahil edilmedi`}
              </div>
            ) : (
              <div className="qc-shot-list">
                {screenshotFiles.some((shot) => shot.dataUrl && !shot.blurredAreasCount) && (
                  <p className="qc-image-hint">Paylaşmadan önce görseldeki hassas bilgileri gizle.</p>
                )}
                {screenshotFiles.map((shot, idx) => (
                  <div className="qc-thumb-row" key={shot.id}>
                    {shot.dataUrl && (
                      <img
                        src={shot.dataUrl}
                        alt={
                          screenshotFiles.length > 1
                            ? `Ekran görüntüsü ${idx + 1}`
                            : 'Yakalanan ekran görüntüsü'
                        }
                        className="qc-thumb"
                      />
                    )}
                    <div className="qc-thumb-info">
                      <span className="qc-mono qc-thumb-name" title={shot.name}>
                        {screenshotFiles.length > 1 ? `${idx + 1}. ` : ''}
                        {shot.name}
                      </span>
                      {Boolean(shot.blurredAreasCount) && (
                        <span className="qc-pill is-safe">
                          {shot.blurredAreasCount} alan gizlendi
                        </span>
                      )}
                    </div>
                    <div className="qc-thumb-actions">
                      {shot.dataUrl && (
                        <ScreenshotEditButton
                          imageNumber={screenshotFiles.length > 1 ? idx + 1 : undefined}
                          onClick={() => onBlurTarget(shot.id)}
                        />
                      )}
                      <button
                        type="button"
                        className="qc-link-btn"
                        aria-label={
                          screenshotFiles.length > 1
                            ? `Görsel ${idx + 1} çıkar`
                            : 'Ekran görüntüsünü çıkar'
                        }
                        onClick={() => onRemoveScreenshot(shot.id)}
                      >
                        Çıkar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Hata kayıtları */}
        <div
          className={`qc-list-row is-selectable ${!has.errors ? 'is-empty' : !selected.errors ? 'is-unchecked' : ''}`}
          onClick={(e) =>
            has.errors &&
            handleSelectableRowClick(e, () =>
              onSelectedChange((s) => ({ ...s, errors: !s.errors })),
            )
          }
        >
          <input
            id="chk-errors"
            type="checkbox"
            className="qc-checkbox"
            checked={selected.errors && has.errors}
            disabled={!has.errors}
            onChange={(e) => onSelectedChange((s) => ({ ...s, errors: e.target.checked }))}
          />
          <div className="qc-row-main">
            <div className="qc-row-head">
              <label htmlFor="chk-errors" className="qc-row-title" style={{ cursor: 'pointer' }}>
                <span className="qc-icon-well" aria-hidden="true">
                  <Activity size={13} strokeWidth={1.8} />
                </span>
                Ağ &amp; konsol hataları
              </label>
              {activeErrorCount > 0 && (
                <button
                  type="button"
                  className="qc-link-btn"
                  aria-expanded={expanded === 'errors'}
                  aria-label={
                    expanded === 'errors'
                      ? 'Ağ ve konsol hatalarını gizle'
                      : 'Ağ ve konsol hatalarını incele'
                  }
                  onClick={() => onExpandedChange(expanded === 'errors' ? null : 'errors')}
                >
                  {expanded === 'errors' ? 'Gizle' : 'İncele'}
                </button>
              )}
            </div>
            <div className="qc-row-meta">
              {activeErrorCount} hata yakalandı
              {bundle.noiseFilteredCount > 0
                ? ` (${bundle.noiseFilteredCount} normal kayıt elendi)`
                : ''}
              {bundle.untrackedCount
                ? ` · ${bundle.untrackedCount} hata izleme listesi dışında kaldı`
                : ''}
            </div>
            {expanded === 'errors' && (
              <NetworkErrorInspector
                networkErrors={maskedErrors.networkErrors}
                consoleErrors={maskedErrors.consoleErrors}
                splitNetworkDetails={splitNetworkDetails}
                primaryNetworkErrorIndex={selected.errors ? primaryNetworkErrorIndex : undefined}
                onPrimaryNetworkErrorChange={selected.errors ? onPrimaryNetworkErrorChange : undefined}
                onCopyText={(text, label) => {
                  onCopySnippet(text, label);
                }}
              />
            )}
          </div>
        </div>

        {requestCount > 0 && (
          <div className="qc-list-row">
            <div className="qc-row-main">
              <div className="qc-row-head">
                <span className="qc-row-title">
                  <span className="qc-icon-well" aria-hidden="true"><ArrowLeftRight size={13} /></span>
                  Ağ istekleri
                </span>
                <button
                  type="button"
                  className="qc-link-btn"
                  aria-expanded={requestsOpen}
                  aria-label={requestsOpen ? 'Ağ isteklerini gizle' : 'Ağ isteklerini incele'}
                  onClick={() => onExpandedChange(requestsOpen ? null : 'networkRequests')}
                >
                  {requestsOpen ? 'Gizle' : 'İncele'}
                </button>
              </div>
              <div className="qc-row-meta">{requestCount} istek, {selectedRequestCount} seçili</div>
              {requestsOpen && (
                <ul className="qc-request-list" aria-label="Ağ istekleri">
                  {maskedRequests.map((request) => (
                    <li key={request.id}>
                      <label className="qc-request-option">
                        <input
                          type="checkbox"
                          className="qc-checkbox"
                          checked={selectedRequests.has(request.id)}
                          onChange={(event) => onNetworkRequestToggle(request.id, event.target.checked)}
                        />
                        <span className="qc-minw-0">
                          <code className="qc-mono">{request.method} {request.url}</code>
                          <span className="qc-row-meta">
                            {request.status}, {formatEvidenceTime(request.timestamp)}
                            {request.durationMs !== undefined ? `, ${request.durationMs} ms` : ''}
                          </span>
                        </span>
                      </label>
                      {request.bodyCapture ? (
                        <details>
                          <summary>İstek ayrıntıları</summary>
                          <NetworkRequestDetails entry={request} />
                        </details>
                      ) : (
                        <MissingNetworkDetails url={request.url} live={false} control={detailOrigins} />
                      )}
                      {request.responsePreview && (
                        <details>
                          <summary>Maskelenmiş yanıt kesiti</summary>
                          <pre className="qc-code">{request.responsePreview}</pre>
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* Kullanıcı adımları */}
        <div
          className={`qc-list-row is-selectable ${!has.steps ? 'is-empty' : !selected.steps ? 'is-unchecked' : ''}`}
          onClick={(e) =>
            has.steps &&
            handleSelectableRowClick(e, () =>
              onSelectedChange((s) => ({ ...s, steps: !s.steps })),
            )
          }
        >
          <input
            id="chk-steps"
            type="checkbox"
            className="qc-checkbox"
            checked={selected.steps && has.steps}
            disabled={!has.steps}
            onChange={(e) => onSelectedChange((s) => ({ ...s, steps: e.target.checked }))}
          />
          <div className="qc-row-main">
            <div className="qc-row-head">
              <label htmlFor="chk-steps" className="qc-row-title" style={{ cursor: 'pointer' }}>
                <span className="qc-icon-well" aria-hidden="true">
                  <MousePointerClick size={13} strokeWidth={1.8} />
                </span>
                Kullanıcı adımları
              </label>
              {bundle.steps.length > 0 && (
                <button
                  type="button"
                  className="qc-link-btn"
                  aria-expanded={expanded === 'steps'}
                  aria-label={
                    expanded === 'steps'
                      ? 'Kullanıcı adımlarını gizle'
                      : 'Kullanıcı adımlarını incele'
                  }
                  onClick={() => onExpandedChange(expanded === 'steps' ? null : 'steps')}
                >
                  {expanded === 'steps' ? 'Gizle' : 'İncele'}
                </button>
              )}
            </div>
            <div className="qc-row-meta">
              {bundle.steps.length > 0
                ? `${bundle.steps.length} adım kaydedildi (şifre alanları okunmaz)`
                : 'Otomatik adım yok; not veya dosya üzerinden özetlenir.'}
            </div>
            {expanded === 'steps' && (
              <StepTimelineList
                steps={bundle.steps}
                onRemoveStep={(stepId) => {
                  setBundle((prev) =>
                    prev
                      ? { ...prev, steps: prev.steps.filter((item) => item.id !== stepId) }
                      : prev,
                  );
                  notify('Adım paketten çıkarıldı');
                }}
              />
            )}
          </div>
        </div>

        {/* Performans (yalnızca ölçüm varsa; docs/15) */}
        {bundle.performance && (
          <PerformanceRow
            perf={bundle.performance}
            steps={bundle.steps}
            thresholds={performanceThresholds}
            selected={performanceSelected}
            onSelectedChange={(value) => onSelectedChange((s) => ({ ...s, performance: value }))}
            expanded={expanded === 'performance'}
            onExpandedChange={(open) => onExpandedChange(open ? 'performance' : null)}
            onRowClick={handleSelectableRowClick}
          />
        )}

        {/* Ortam & ek dosyalar */}
        <div
          className={`qc-list-row is-selectable ${!selected.files ? 'is-unchecked' : ''}`}
          onClick={(e) =>
            handleSelectableRowClick(e, () =>
              onSelectedChange((s) => ({ ...s, files: !s.files })),
            )
          }
        >
          <input
            id="chk-files"
            type="checkbox"
            className="qc-checkbox"
            checked={selected.files}
            onChange={(e) => onSelectedChange((s) => ({ ...s, files: e.target.checked }))}
          />
          <div className="qc-row-main">
            <div className="qc-row-head">
              <label htmlFor="chk-files" className="qc-row-title" style={{ cursor: 'pointer' }}>
                <span className="qc-icon-well" aria-hidden="true">
                  <Paperclip size={13} strokeWidth={1.8} />
                </span>
                Ortam &amp; ek dosyalar
              </label>
              <button
                type="button"
                className="qc-link-btn"
                onClick={() => onAddFile()}
              >
                + Dosya ekle
              </button>
            </div>
            <div className="qc-row-meta qc-meta-pair">
              <span>
                {[bundle.environment.browser, bundle.environment.os, bundle.environment.device]
                  .filter(Boolean)
                  .join(', ') || bundle.channel}
              </span>
              {otherFiles.length > 0 && <span>{otherFiles.length} ek dosya</span>}
            </div>
            {otherFiles.length > 0 && (
              <div className="qc-detail-panel">
                {otherFiles.map((f) => (
                  <div className="qc-detail-line" key={f.id}>
                    {f.requiresExplicitSelection ? (
                      <label className="qc-request-option">
                        <input
                          type="checkbox"
                          className="qc-checkbox"
                          aria-label={f.name + ' dosyasını pakete ekle'}
                          disabled={!selected.files}
                          checked={selected.files && Boolean(selected.explicitFileIds?.includes(f.id))}
                          onChange={(event) => onExplicitFileToggle(f.id, event.target.checked)}
                        />
                        <span className="qc-mono">{f.name}</span>
                      </label>
                    ) : <span className="qc-mono">{f.name}</span>}
                    <button
                      type="button"
                      className="qc-link-btn"
                      onClick={() => {
                        if (f.requiresExplicitSelection) onExplicitFileToggle(f.id, false);
                        setBundle((prev) => prev ? { ...prev, files: prev.files.filter((x) => x.id !== f.id) } : prev);
                      }}
                    >
                      Çıkar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* cURL / Logcat metin yapıştırma kısayolu */}
      <div>
        <button
          type="button"
          className="qc-btn qc-btn-sm"
          onClick={() => onShowPasteBoxChange((v) => !v)}
        >
          <FilePlus size={14} /> {showPasteBox ? 'Yapıştırma alanını kapat' : 'cURL veya log metni yapıştır'}
        </button>

        {showPasteBox && (
          <div className="qc-card qc-card-pad qc-stack" style={{ marginTop: 10, gap: 10 }}>
            <label className="qc-label" htmlFor="paste-evidence">
              cURL, HAR JSON veya Logcat metni
            </label>
            <textarea
              id="paste-evidence"
              className="qc-textarea qc-mono"
              placeholder="curl -X POST 'https://…' veya Logcat satırlarını yapıştır"
              value={pasteInput}
              onChange={(e) => onPasteInputChange(e.target.value)}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="qc-btn qc-btn-sm qc-btn-primary"
                onClick={() => {
                  onIngestText(pasteInput, 'yapıştırılan-kanıt.txt', pasteInput.length);
                  onPasteInputChange('');
                  onShowPasteBoxChange(false);
                }}
              >
                Kanıta ekle
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Opsiyonel kısa not */}
      <div className="qc-card qc-card-pad">
        <label className="qc-label" htmlFor="user-note">
          Kısa notun (isteğe bağlı)
        </label>
        <textarea
          id="user-note"
          className="qc-textarea"
          placeholder="Tek cümleyle ne gözlemlediğini yazabilirsin."
          value={bundle.userNote ?? ''}
          onChange={(e) => setBundle((prev) => (prev ? { ...prev, userNote: e.target.value } : prev))}
        />
      </div>
    </>
  );
}
