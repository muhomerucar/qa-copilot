import { withoutHighlightLayer, type EvidenceFile } from '@qa-copilot/core';
import { BlurModal } from './BlurModal.js';

export interface ScreenshotEditorModalProps {
  file: EvidenceFile & { dataUrl: string };
  onSave: (file: EvidenceFile) => void;
  onClose: () => void;
  notify: (message: string) => void;
}

/** Tuvalden çıkan PNG, kaydetme anında özgün görüntünün yerine geçer. */
export function ScreenshotEditorModal({ file, onSave, onClose, notify }: ScreenshotEditorModalProps) {
  return (
    <BlurModal
      imageDataUrl={file.highlightLayer?.baseDataUrl ?? file.dataUrl}
      highlights={file.highlightLayer?.areas}
      onClose={onClose}
      onSave={(dataUrl, count, summary) => {
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        const highlighted = summary?.highlightedAreasCount ?? 0;
        onSave({
          ...withoutHighlightLayer(file),
          dataUrl,
          mimeType: 'image/png',
          sizeBytes: Math.floor(base64.replace(/=+$/, '').length * 3 / 4),
          blurredAreasCount: (file.blurredAreasCount ?? 0) + count,
          ...(summary?.highlightLayer ? { highlightLayer: summary.highlightLayer } : {}),
        });
        onClose();
        if (count > 0 && highlighted > 0) {
          notify(`${count} alan gizlendi, ${highlighted} alan vurgulandı`);
        } else if (count > 0) {
          notify(`${count} görsel alanı kalıcı olarak gizlendi`);
        } else if (highlighted > 0) {
          notify(`${highlighted} hata bölgesi vurgulandı`);
        } else {
          notify('Görsel güncellendi');
        }
      }}
    />
  );
}
