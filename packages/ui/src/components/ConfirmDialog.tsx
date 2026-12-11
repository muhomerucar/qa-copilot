import { useEffect, useRef } from 'react';

export interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}

const FOCUSABLE_SELECTOR = 'button:not([disabled])';

/**
 * Geri alınamaz eylemin onayı ("Yeni kayıt", "Kaydı sil").
 * - `alertdialog`: yıkıcı eylem için; odak açılışta güvenli seçeneğe (Vazgeç) gider.
 * - Escape ve boş alana tıklama vazgeçmektir; Tab/Shift+Tab pencerede kalır.
 * - Kapanışta odak, pencereyi açan düğmeye geri verilir (silme sonrası o düğme yoksa sessizce atlanır).
 * - Mevcut `qc-backdrop` / `qc-modal` + yardımcı sınıflar; yalnızca genişlik için tek kural.
 */
export function ConfirmDialog({ title, description, confirmLabel, onCancel, onConfirm }: ConfirmDialogProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancelRef.current();
        return;
      }
      if (e.key === 'Tab' && modalRef.current) {
        const focusables = Array.from(modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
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
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, []);

  return (
    <div
      className="qc-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      aria-describedby="confirm-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="qc-modal qc-modal-confirm" ref={modalRef}>
        <div className="qc-modal-body">
          <h2 id="confirm-title" className="qc-m-0 qc-fw-600">
            {title}
          </h2>
          <p id="confirm-desc" className="qc-m-0 qc-text-2">
            {description}
          </p>
          <div className="qc-wrap-row">
            <button ref={cancelRef} type="button" className="qc-btn qc-btn-primary" onClick={onCancel}>
              Vazgeç
            </button>
            <button type="button" className="qc-btn qc-btn-ghost" onClick={onConfirm}>
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
