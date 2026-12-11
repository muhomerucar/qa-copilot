import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { captureShortcutAriaLabel, captureShortcutLabel, isMacPlatform } from '../platform.js';

export interface GuideModalProps {
  mode: 'web' | 'extension';
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function GuideSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="qc-subbox" aria-labelledby={id}>
      <h3 id={id} style={{ margin: '0 0 6px', fontSize: 'var(--fs-sm)', fontWeight: 650 }}>
        {title}
      </h3>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, color: 'var(--text-secondary)', fontSize: 'var(--fs-xs)' }}>
        {children}
      </div>
    </section>
  );
}

/**
 * Uygulama içi erişilebilir Hızlı Kullanım kılavuzu (WCAG 2.1 AA).
 * - Sıfır ek CSS: mevcut modal, workbench adım listesi ve subbox sınıflarını yeniden kullanır.
 * - Açılışta odağı Kapat düğmesine alır, Escape ile kapatır, Tab/Shift+Tab odak hapsi kurar
 *   ve kapanışta odağı açan öğeye geri verir.
 * - onClose ref'te tutulur; üst bileşen yeniden render olsa bile odak kullanıcıdan çalınmaz.
 */
export function GuideModal({ mode, onClose }: GuideModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const isMac = isMacPlatform();
  const pasteShortcut = isMac ? '⌘V' : 'Ctrl+V';
  const undoShortcut = isMac ? '⌘Z' : 'Ctrl+Z';
  const captureShortcut = captureShortcutLabel();
  const captureShortcutAria = captureShortcutAriaLabel();

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(
          modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div
      className="qc-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="qc-modal" ref={modalRef}>
        <div className="qc-modal-head">
          <div className="qc-minw-0">
            <h2 id="guide-modal-title" style={{ margin: 0, fontSize: 'var(--fs-lg)', fontWeight: 650 }}>
              Kullanım kılavuzu
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
              3 adımda güvenli kanıt topla, hassas verileri doğrula ve bulgu kaydını paylaş.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="qc-btn qc-btn-sm qc-btn-ghost"
            onClick={onClose}
            aria-label="Kapat"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div
          className="qc-modal-body"
          role="region"
          aria-label="Kullanım kılavuzu içeriği"
          tabIndex={0}
        >
          <section aria-labelledby="guide-flow-heading">
            <h3 id="guide-flow-heading" className="qc-section-kicker" style={{ fontSize: 'var(--fs-md)' }}>
              3 adımlı test akışı
            </h3>
            <ol className="qc-workbench-list">
              <li className="qc-workbench-step">
                <span className="qc-workbench-idx" aria-hidden="true">
                  1
                </span>
                <div>
                  <strong style={{ display: 'block', fontSize: 'var(--fs-sm)' }}>Yakala</strong>
                  <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
                    {mode === 'extension'
                      ? 'Canlı kayıtla veya dosya bırakarak kanıt topla; pakete girecek satırları seçip maskelenmiş detayları incele.'
                      : 'Ekran görüntüsü veya log bırak; pakete girecek kanıtları seçip maskelenmiş detayları incele.'}
                  </span>
                </div>
              </li>
              <li className="qc-workbench-step">
                <span className="qc-workbench-idx" aria-hidden="true">
                  2
                </span>
                <div>
                  <strong style={{ display: 'block', fontSize: 'var(--fs-sm)' }}>Kontrol Et</strong>
                  <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
                    TCKN, IBAN, kart numarası, e-posta ve erişim anahtarlarının yerel olarak gizlendiğini doğrula.
                  </span>
                </div>
              </li>
              <li className="qc-workbench-step">
                <span className="qc-workbench-idx" aria-hidden="true">
                  3
                </span>
                <div>
                  <strong style={{ display: 'block', fontSize: 'var(--fs-sm)' }}>Bulgu Kaydı</strong>
                  <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-secondary)' }}>
                    Raporu Markdown, düz metin ya da JSON olarak kopyala veya maskelenmiş .zip paketini indir.
                  </span>
                </div>
              </li>
            </ol>
          </section>

          <GuideSection id="guide-capture-heading" title="Kanıt ekleme ve kısayollar">
              {mode === 'extension' && (
                <p className="qc-m-0">
                  <strong className="qc-text-1">Canlı web kaydı:</strong> Aktif sekmede <strong>Kaydı başlat</strong> ile adımlar, ağ ve konsol hataları kaydedilir.{' '}
                  <kbd className="qc-kbd qc-kbd-quiet" aria-label={captureShortcutAria || undefined}>
                    {captureShortcut}
                  </kbd>{' '}
                  veya <strong>Ekran görüntüsü ekle</strong> ile birden fazla kare topla, hazır olunca <strong>Bulguyu incele</strong>&apos;ye bas;
                  başka sekmeye geçersen <strong>Sekmeye dön</strong> ile geri dön.
                  Yanlış kaydı <strong>Kaydı sil</strong> ile at.
                </p>
              )}
              <p className="qc-m-0">
                <strong className="qc-text-1">Dosya ve pano:</strong> Ekran görüntüsü
                (PNG/JPEG/WebP), ağ kaydı (.har), cURL, Android Logcat veya iOS çökme kaydını sürükleyip bırak ya da{' '}
                <kbd className="qc-kbd qc-kbd-quiet">{pasteShortcut}</kbd> ile yapıştır.
              </p>
          </GuideSection>

          <GuideSection id="guide-evidence-heading" title="Ağ, performans ve Jira kanıtı">
              <p className="qc-m-0">
                <strong className="qc-text-1">Ağ istekleri:</strong> Yakala adımında ilgili çağrıları ara, tek tek veya topluca seç.
                {mode === 'extension' && (
                  <> Başlıklarını ve gövdelerini görmek için çağrıya tıkla.</>
                )}
              </p>
              <p className="qc-m-0">
                <strong className="qc-text-1">Performans:</strong>{' '}
                {mode === 'extension'
                  ? 'Kayıt sırasında yavaş istekler ve sayfa açılışı ölçülür; kötü sonuç pakete seçili gelir.'
                  : 'Eklediğin HAR dosyasındaki yavaş istekler gösterilir.'}
              </p>
              <p className="qc-m-0">
                <strong className="qc-text-1">Alan kaynağı:</strong> Rapordaki her alan kanıttan mı, AI&apos;dan mı geldiğini söyler; düzenlediğini geri alabilirsin.
              </p>
              <p className="qc-m-0">
                <strong className="qc-text-1">Keşif oturumu özeti:</strong> Bulgu kaydında <strong>Kanıtı göster</strong> ile açılır; kapsanan alanları ve riskleri özetler.
              </p>
              <p className="qc-m-0">
                <strong className="qc-text-1">Koşum kanıtı:</strong>{' '}
                {mode === 'extension'
                  ? 'Xray koşumuna görüntü, bulgu paketi veya yalnız sonuç kaydet.'
                  : 'Xray koşumuna kayıt yalnız eklentide yapılır.'}
              </p>
              {mode === 'extension' && (
                <p className="qc-m-0">
                  <strong className="qc-text-1">Yeniden test:</strong> Jira&apos;da test bekleyen hatayı seç, sonucu kanıtlarıyla kayda ekle.
                </p>
              )}
          </GuideSection>

          <GuideSection id="guide-privacy-heading" title="Gizlilik ve görsel düzenleme">
              <p className="qc-m-0">
                Şifre, kart güvenlik kodu ve tek kullanımlık şifre alanları kayıt sırasında hiç okunmaz.
              </p>
              <p className="qc-m-0">
                Görselin yanındaki <strong className="qc-text-1">Görseli düzenle</strong> düğmesine bas.{' '}
                <strong className="qc-text-1">Gizle</strong> ile hassas bilgiyi kapat veya{' '}
                <strong className="qc-text-1">Vurgula</strong> ile hata bölgesini çerçevele (
                <kbd className="qc-kbd qc-kbd-quiet">{undoShortcut}</kbd> geri alır). Kaydedilen gizleme kalıcıdır, vurguyu sonra silebilirsin.
              </p>
          </GuideSection>

          <GuideSection id="guide-ai-jira-heading" title="AI taslağı ve isteğe bağlı Jira">
              <p className="qc-m-0">
                Varsayılan olarak %100 çevrimdışı çalışır. İstersen <strong className="qc-text-1">Ayarlar</strong>
                &apos;dan kopyala-yapıştır (BYO-Chat), yerel Ollama ya da oturumluk API anahtarıyla canlı AI
                seçebilirsin.
              </p>
              <p className="qc-m-0">
                Ekran görüntüsü AI&apos;ya varsayılan olarak gönderilmez; yalnızca her istekte açıkça işaretlersen
                gider. Kurumsal Jira aktarımı da Ayarlar&apos;dan isteğe bağlı açılır.
              </p>
          </GuideSection>
        </div>

        <div
          style={{
            padding: '12px 16px',
            borderTop: '1px solid var(--border-subtle)',
            display: 'flex',
            justifyContent: 'flex-end',
            flexShrink: 0,
          }}
        >
          <button type="button" className="qc-btn qc-btn-sm qc-btn-primary" onClick={onClose}>
            Anladım
          </button>
        </div>
      </div>
    </div>
  );
}
