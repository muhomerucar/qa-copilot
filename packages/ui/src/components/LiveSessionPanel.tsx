import { MAX_BUNDLE_SCREENSHOTS, type EvidenceFile } from '@qa-copilot/core';
import { ArrowRight, Camera, Lock, Square, X } from 'lucide-react';
import { captureLimitMessage, screenshotIssueMessage, tabContextMessage } from '../capture-hints.js';
import type { LiveSessionSnapshot } from '../host-bridge.js';
import { captureShortcutAriaLabel, captureShortcutLabel } from '../platform.js';
import { useElapsed } from './LiveBadge.js';
import { LiveTrace } from './LiveTrace.js';
import { BumpValue } from './BumpValue.js';
import type { ReactNode } from 'react';

export interface LiveSessionPanelProps {
  session: LiveSessionSnapshot;
  /** Canlı oturumda biriktirilen ekran görüntüleri (varsa önizleme şeridinde gösterilir). */
  screenshots?: EvidenceFile[] | undefined;
  /** Tek oturumda toplanabilecek en fazla ekran görüntüsü. */
  maxScreenshots?: number | undefined;
  /** Yakalama veya paketleme sürüyorsa ilgili düğmeler devre dışı kalır. */
  capturing: boolean;
  /** Kayıttan çıkmadan anlık ekran görüntüsü ekler (birden fazla kez çağrılabilir). */
  onCaptureScreenshot?: (() => void) | undefined;
  /** Toplanan bir ekran görüntüsünü oturum tamponundan kaldırır. */
  onRemoveScreenshot?: ((id: string) => void) | undefined;
  /** Biriken ekran görüntüleri, adımlar ve hatalarla Adım 1'e (incelemeye) geçer. */
  onCapture: () => void;
  /** Verilmezse "Durdur" görünmez ve `onCapture` tek birincil eylemdir (yeniden test). */
  onStop?: (() => void) | undefined;
  captureLabel?: string | undefined;
  /** Kaydı incelemeye almadan siler (onayı üst bileşen sorar); verilmezse düğme görünmez. */
  onDiscard?: (() => void) | undefined;
  /** Seçili servisleri izleme açıksa listedeki adres sayısı; 0/undefined: tüm servisler izlenir. */
  trackedCount?: number | undefined;
  /** Kayıtlı sekme arka plandayken "Sekmeye dön" eylemi; verilmezse yalnızca ipucu görünür. */
  onFocusTab?: (() => void) | undefined;
  /** Site erişim izni eksik olduğunda tek tıkla izin ister. */
  onRequestSitePermission?: (() => void) | undefined;
  /** Kayıt az önce bu panelden başlatıldı: canlı nokta bir kez "yanar" (an hareketi). */
  justStarted?: boolean | undefined;
  networkInspector?: ReactNode;
}

/**
 * Canlı kaydın "ne oluyor?" ekranı: durum, süre, izlenen sekme, sayaçlar ve toplanan görseller.
 * Tek baskın birincil eylem: görsel yokken "Ekran görüntüsü ekle", en az 1 görsel varken "Bulguyu incele".
 */
export function LiveSessionPanel({
  session,
  screenshots = [],
  maxScreenshots = MAX_BUNDLE_SCREENSHOTS,
  capturing,
  onCaptureScreenshot,
  onRemoveScreenshot,
  onCapture,
  onStop,
  captureLabel = 'Bulguyu incele',
  onDiscard,
  onFocusTab,
  onRequestSitePermission,
  trackedCount = 0,
  justStarted = false,
  networkInspector,
}: LiveSessionPanelProps) {
  const elapsed = useElapsed(session.startedAt);
  // Banner yığını yok: tek yönlendirme. Sekme arka plandaysa bu en önemlisidir.
  const background = session.tabContext === 'background';
  const needsPermission =
    !background && (session.captureLimited === 'no-host-permission' || session.screenshotIssue === 'permission-required');
  const hint = background
    ? tabContextMessage(session.tabContext)
    : captureLimitMessage(session.captureLimited) || screenshotIssueMessage(session.screenshotIssue);
  const shortcut = captureShortcutLabel();
  const shortcutAria = captureShortcutAriaLabel();
  const untracked = session.untrackedCount ?? 0;
  const shotCount = screenshots.length > 0 ? screenshots.length : (session.screenshotsCount ?? 0);
  const limitReached = shotCount >= maxScreenshots;
  const hasShots = shotCount > 0;
  const multiMode = Boolean(onCaptureScreenshot);
  const reviewFirst = !multiMode || hasShots || !onStop;

  return (
    <section className="qc-live-panel" aria-label="Canlı kayıt">
      {hint && (
        <div className="qc-inline-alert" role="status">
          <span>{hint}</span>
          {background && onFocusTab && (
            <button type="button" className="qc-link-btn" onClick={onFocusTab}>
              Sekmeye dön
            </button>
          )}
          {needsPermission && onRequestSitePermission && (
            <button type="button" className="qc-link-btn" onClick={onRequestSitePermission}>
              Site izni ver
            </button>
          )}
        </div>
      )}

      <div className="qc-live-hero">
        <div className="qc-live-hero-top">
          <span className="qc-live-state">
            <span className={`qc-live-dot${justStarted ? ' is-new' : ''}`} aria-hidden="true" />
            Kayıt açık
          </span>
          {elapsed !== null && <b className="qc-live-timer qc-tabular">{elapsed}</b>}
        </div>

        <LiveTrace
          stepsCount={session.stepsCount}
          errorsCount={session.errorsCount}
          noiseFilteredCount={session.noiseFilteredCount}
          startedAt={session.startedAt}
        />

        <ul className="qc-live-stats" aria-label="Kayıt sayaçları">
          <li>
            <BumpValue value={session.stepsCount} />
            <span>adım</span>
          </li>
          <li className={session.errorsCount > 0 ? 'has-error' : ''}>
            <BumpValue value={session.errorsCount} />
            <span>hata</span>
          </li>
          <li>
            <BumpValue value={shotCount} />
            <span>görsel</span>
          </li>
        </ul>

        <div className="qc-live-page">
          <strong>{session.tabTitle || 'Aktif sekme'}</strong>
          {session.tabUrl && (
            <code className="qc-live-url" title={session.tabUrl}>
              {session.tabUrl}
            </code>
          )}
          {Boolean(session.networkRequestsCount) && (
            <span className="qc-row-meta">{session.networkRequestsCount} ağ isteği kaydedildi</span>
          )}
          {(trackedCount > 0 || untracked > 0) && (
            <span className="qc-row-meta">
              {trackedCount > 0 ? `${trackedCount} servis izleniyor` : 'Tüm servisler izleniyor'}
              {untracked > 0 ? `, ${untracked} hata izleme dışında kaldı` : ''}
            </span>
          )}
        </div>

        {screenshots.length > 0 && (
          <div className="qc-live-shots" aria-label="Toplanan ekran görüntüleri">
            <div className="qc-live-shots-head">
              <span>Eklenen ekran görüntüleri</span>
              <span className="qc-tabular">
                {screenshots.length}/{maxScreenshots}
              </span>
            </div>
            <ul className="qc-shot-strip">
              {screenshots.map((shot, idx) => (
                <li key={shot.id} className="qc-shot-tile">
                  {shot.dataUrl && (
                    <img src={shot.dataUrl} alt={`Ekran görüntüsü ${idx + 1}`} decoding="async" />
                  )}
                  <span className="qc-shot-idx qc-tabular" aria-hidden="true">
                    {idx + 1}
                  </span>
                  {onRemoveScreenshot && (
                    <button
                      type="button"
                      className="qc-shot-remove"
                      aria-label={`Ekran görüntüsü ${idx + 1} kaldır`}
                      onClick={() => onRemoveScreenshot(shot.id)}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {multiMode && (
        <button
          type="button"
          className={`qc-btn qc-btn-lg qc-live-shot-btn ${!reviewFirst ? 'qc-btn-primary' : ''}`}
          disabled={capturing || limitReached}
          onClick={onCaptureScreenshot}
        >
          <Camera size={17} aria-hidden="true" />
          <span>
            {capturing
              ? 'Yakalanıyor…'
              : limitReached
                ? `En fazla ${maxScreenshots} görsel eklendi`
                : 'Ekran görüntüsü ekle'}
          </span>
          {!capturing && !limitReached && (
            <kbd
              className={`qc-kbd ${reviewFirst ? 'qc-kbd-quiet' : ''}`}
              {...(shortcutAria ? { 'aria-label': shortcutAria } : {})}
            >
              {shortcut}
            </kbd>
          )}
        </button>
      )}

      <div className="qc-live-actions">
        <button
          type="button"
          className={`qc-btn qc-btn-lg qc-live-review-btn ${reviewFirst ? 'qc-btn-primary' : ''}`}
          disabled={capturing}
          onClick={onCapture}
        >
          {!multiMode && <Camera size={17} aria-hidden="true" />}
          <span>{capturing && !multiMode ? 'Yakalanıyor…' : captureLabel}</span>
          {multiMode && <ArrowRight size={15} aria-hidden="true" />}
          {!multiMode && !capturing && (
            <kbd className="qc-kbd" {...(shortcutAria ? { 'aria-label': shortcutAria } : {})}>
              {shortcut}
            </kbd>
          )}
        </button>
        {onStop && (
          <button
            type="button"
            className="qc-btn qc-btn-lg qc-btn-stop"
            aria-label="Kaydı durdur"
            disabled={capturing}
            onClick={onStop}
          >
            <Square size={13} fill="currentColor" aria-hidden="true" />
            <span>Durdur</span>
          </button>
        )}
      </div>
      {onDiscard && (
        <button type="button" className="qc-link-btn" disabled={capturing} onClick={onDiscard}>
          Kaydı sil
        </button>
      )}

      {networkInspector}
      <p className="qc-live-note">
        <Lock size={14} aria-hidden="true" />
        <span>Şifre, kart ve kod alanlarının değeri hiç okunmaz.</span>
      </p>
    </section>
  );
}
