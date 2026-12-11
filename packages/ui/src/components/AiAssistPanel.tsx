import { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useSwapFocus } from '../hooks/useSwapFocus.js';
import type { UsageLine } from '../usage-line.js';
import { UsageMeta } from './UsageMeta.js';

export interface AiAssistPanelProps {
  /** Bulut sağlayıcı için oturum anahtarı yok: üretim yerine Ayarlar bağlantısı gösterilir. */
  needsKey: boolean;
  generating: boolean;
  /** AI taslağı aktif (yerel taslağa dönüş bağlantısı gösterilir). */
  hasExternalDraft: boolean;
  aiNotice: string | null;
  error?: string | null;
  /** Son yanıtın sağlayıcı token kullanımı (bildirimin altında tek satır). */
  usage?: UsageLine | null | undefined;
  canSendScreenshot: boolean;
  sendScreenshot: boolean;
  onSendScreenshotChange: (value: boolean) => void;
  /** İstekte ekran görüntüsü fiilen gidiyor (yükleme metni buna göre değişir). */
  sendsScreenshot: boolean;
  sanitizedImageCount: number;
  hasUnblurredImage: boolean;
  unblurredImageCount: number;
  firstUnblurredImageId: string | undefined;
  onOpenSettings: () => void;
  onCancel: () => void;
  onGenerate: () => void;
  onRevertToLocal: () => void;
  onBlurTarget: (fileId: string) => void;
}

/**
 * Canlı AI sağlayıcısıyla "AI ile geliştir" paneli. Sağlayıcı adı akışta yazmaz: teknik yapılandırma Ayarlar'dadır. Ekran görüntüsü yalnızca açık rıza (onay kutusu) ile gider;
 * gizlenen alan yoksa uyarı gösterilir (AGENTS.md §3).
 */
export function AiAssistPanel({
  needsKey,
  generating: generatingAi,
  hasExternalDraft,
  aiNotice,
  error,
  usage = null,
  canSendScreenshot,
  sendScreenshot,
  onSendScreenshotChange,
  sendsScreenshot,
  sanitizedImageCount,
  hasUnblurredImage,
  unblurredImageCount,
  firstUnblurredImageId,
  onOpenSettings,
  onCancel,
  onGenerate,
  onRevertToLocal,
  onBlurTarget,
}: AiAssistPanelProps) {
  // Geçen süre: yavaş sağlayıcıda "takıldı mı?" sorusunu yanıtlar; her istekte sıfırdan başlar
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!generatingAi) return;
    setElapsed(0);
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [generatingAi]);
  // Tıklanan düğme yerini İptal'e (ve geri) bırakır: odak kaybolmasın
  const { startRef: generateRef, cancelRef, arm } = useSwapFocus(generatingAi);

  return (
    <div
      style={{
        paddingTop: 10,
        borderTop: '1px solid var(--border-subtle)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {/* Beklerken bu satır yerini durum satırına bırakır; İptal orada, durumun sonunda durur */}
      {!generatingAi && (
        <div className="qc-wrap-row">
          {needsKey ? (
            <button
              type="button"
              className="qc-link-btn"
              onClick={() => onOpenSettings()}
            >
              Ayarlar&apos;dan API anahtarı gir
            </button>
          ) : (
            <button
              ref={generateRef}
              type="button"
              className="qc-btn qc-btn-sm"
              onClick={() => {
                arm();
                onGenerate();
              }}
            >
              <Sparkles size={13} aria-hidden="true" /> AI ile geliştir
            </button>
          )}
          {hasExternalDraft && (
            <button
              type="button"
              className="qc-link-btn"
              onClick={onRevertToLocal}
            >
              Yerel taslağa dön
            </button>
          )}
        </div>
      )}
      {canSendScreenshot && (
        <div className="qc-stack" style={{ gap: 6 }}>
          <label className="qc-check-chip" htmlFor="ai-send-shot">
            <input
              id="ai-send-shot"
              type="checkbox"
              className="qc-checkbox qc-mt-0"
              checked={sendScreenshot}
              onChange={(e) => onSendScreenshotChange(e.target.checked)}
            />
            <span>
              {sanitizedImageCount > 1
                ? `Ekran görüntülerini de gönder (${Math.min(sanitizedImageCount, 3)})`
                : 'Ekran görüntüsünü de gönder'}
            </span>
          </label>
          {sendScreenshot && sanitizedImageCount > 3 && (
            <div className="qc-row-meta qc-mt-0">
              AI isteğine ilk 3 ekran görüntüsü eklenir.
            </div>
          )}
          {sendScreenshot && hasUnblurredImage && (
            <div className="qc-mask-warn qc-mt-0" role="status">
              <span>
                {sanitizedImageCount > 1
                  ? `${unblurredImageCount} görselde gizlenen alan yok; okunur veriler gönderilebilir.`
                  : 'Görselde gizlenen alan yok; okunur veriler gönderilebilir.'}
              </span>{' '}
              {firstUnblurredImageId && (
                <button
                  type="button"
                  className="qc-link-btn"
                  aria-label="Gönderilecek görseli düzenle"
                  onClick={() => onBlurTarget(firstUnblurredImageId)}
                >
                  Görseli düzenle
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {generatingAi ? (
        <div className="qc-wrap-row qc-ai-waiting">
          <div role="status" aria-label="AI yanıtı bekleniyor">
            <div className="qc-wrap-row">
              <span className="qc-spin" aria-hidden="true" />
              <span className="qc-text-1 qc-fw-600">AI yanıtı bekleniyor</span>
              {/* Süre ekran okuyucuya her saniye okunmaz */}
              <span className="qc-row-meta qc-mt-0 qc-tabular" aria-hidden="true">
                {elapsed} sn
              </span>
            </div>
            <div className="qc-row-meta">
              {sendsScreenshot
                ? 'Maskelenmiş kanıt ve ekran görüntüsü gönderildi.'
                : 'Yalnızca maskelenmiş kanıt gönderildi.'}
            </div>
          </div>
          {/* Canlı bölgenin dışında: durum güncellenirken düğme metni duyurulmaz */}
          <button
            ref={cancelRef}
            type="button"
            className="qc-btn qc-btn-sm qc-btn-ghost"
            onClick={() => onCancel()}
          >
            <X size={13} aria-hidden="true" /> İptal
          </button>
        </div>
      ) : (
        !needsKey && (
          <div className="qc-row-meta qc-mt-0">
            Maskelenmiş kanıtla taslağı yeniden yazar; düzenlediğin alanlar korunur.
          </div>
        )
      )}
      {aiNotice && !generatingAi && (
        // Aynı metni bildirim duyurur (kalıcı canlı bölge); burada ikinci kez okunmaz
        <div className="qc-row-meta qc-mt-0">{aiNotice}</div>
      )}
      {error && !generatingAi && (
        <div className="qc-inline-alert is-danger" role="alert">{error}</div>
      )}
      {usage && !generatingAi && <UsageMeta usage={usage} />}
    </div>
  );
}
