import { useEffect, useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { MAX_BUNDLE_SCREENSHOTS, effectiveTrackedEndpoints, resolveCaptureSettings, type EvidenceBundle, type TeamConfig } from '@qa-copilot/core';
import { stripImageMetadataFromDataUrl } from '@qa-copilot/jira-kit';
import type { EvidenceSelection, FlowStep } from '../flow-types.js';
import { panelBrowserEnvironment } from '../platform.js';
import { MAX_TEXT_INGEST_BYTES, ingestEvidenceText, mergeIngestResult, newEvidenceId, type IngestResult } from '../ingest.js';

/**
 * Boş paket. İçe aktarılan kayıt (HAR) kendi kaynağını taşıyorsa ortam odur: başka bir makinede, başka bir
 * tarayıcıda kaydedilmiş olabilir. Paneli açan tarayıcı yalnız API kanıtında (cURL, metin) yazılır; görselin ve
 * mobil logun hangi cihazdan geldiği bilinemez, bilinmeyen ortam uydurulmaz.
 */
function createEmptyBundle(
  channel: 'web' | 'mobile' | 'api' = 'api',
  sourceEnvironment?: IngestResult['environment'],
): EvidenceBundle {
  return {
    id: newEvidenceId('bundle'),
    createdAt: new Date().toISOString(),
    channel,
    environment: {
      platform: channel,
      ...(sourceEnvironment ?? (channel === 'api' ? panelBrowserEnvironment() : {})),
    },
    steps: [],
    networkErrors: [],
    consoleErrors: [],
    files: [],
    noiseFilteredCount: 0,
  };
}

/** Yalnız görselden kurulan paketin kaynağı bilinmez; ardından gelen HAR/log kaynağı belirler. */
function hasOnlyImages(bundle: EvidenceBundle): boolean {
  return bundle.steps.length + bundle.networkErrors.length + bundle.consoleErrors.length + (bundle.networkRequests?.length ?? 0) === 0
    && bundle.files.every((file) => file.kind === 'screenshot')
    && Object.keys(bundle.environment).every((key) => key === 'platform');
}

export interface UseEvidenceIngestArgs {
  /** Şema doğrulamalı paket kurucusu (AGENTS.md §2) — ham `setState` değildir. */
  setBundle: (update: SetStateAction<EvidenceBundle | null>) => void;
  setSelected: Dispatch<SetStateAction<EvidenceSelection>>;
  setInlineAlert: Dispatch<SetStateAction<{ text: string; tone: 'warn' | 'danger' } | null>>;
  setStep: Dispatch<SetStateAction<FlowStep>>;
  notify: (message: string) => void;
  teamConfig: TeamConfig | null;
  /** Ayarlar/Jira/blur/kılavuz açıkken global yapıştırma yok sayılır (kullanıcı başka bir işte). */
  pasteBlocked: boolean;
  /** Açık Yakala adımında pencerenin herhangi bir yerine bırakılan dosya pakete eklenir. */
  dropAnywhere?: boolean;
  /** Yapıştırılan kanıt şu an eklenemiyorsa nedeni: paket değişmez, bu metin bildirilir. */
  pasteBlockedReason?: string | null | undefined;
}

/**
 * Kanıt alımı: dosya seçici/sürükle-bırak, yapıştırılan metin (cURL/HAR/log) ve global ⌘V / Ctrl+V.
 *
 * Davranış AppShell'den birebir taşındı (DOM eşitliği kanıtlı). Değişmezler: EXIF/GPS görsel yüklenir yüklenmez
 * silinir; ayrıştırma hataları sessizce yutulmaz (`notice` kullanıcıya gösterilir); görsel sayısı
 * `MAX_BUNDLE_SCREENSHOTS` ile sınırlıdır; metin/dosya alanında yazarken yapıştırma yakalanmaz.
 */
const NON_TEXT_INPUT_TYPES = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color']);

function extractClipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files && data.files.length > 0) return Array.from(data.files);
  if (!data.items) return [];
  const out: File[] = [];
  for (const item of Array.from(data.items)) {
    if (item.kind !== 'file') continue;
    const f = item.getAsFile();
    if (f) out.push(f);
  }
  return out;
}

export function useEvidenceIngest({
  setBundle,
  setSelected,
  setInlineAlert,
  setStep,
  notify,
  teamConfig,
  pasteBlocked,
  dropAnywhere = false,
  pasteBlockedReason = null,
}: UseEvidenceIngestArgs) {
  const [draggingFile, setDraggingFile] = useState(false);
  const acceptsDrop = dropAnywhere && !pasteBlocked;

  function handleIngestFiles(fileList: FileList | readonly File[] | null) {
    if (!fileList || fileList.length === 0) return;
    setInlineAlert(null);

    Array.from(fileList).forEach((file) => {
      if (file.size === 0) {
        setInlineAlert({ text: `"${file.name}" dosyası boş; eklenmedi.`, tone: 'warn' });
        return;
      }
      if (file.type.startsWith('image/')) {
        const reader = new FileReader();
        reader.onerror = () => {
          setInlineAlert({ text: `"${file.name}" görseli okunamadı.`, tone: 'danger' });
        };
        reader.onload = () => {
          // EXIF/GPS/cihaz bilgisi yüklenir yüklenmez silinir (blur yapılmasa da dışarı çıkmaz)
          const dataUrl = stripImageMetadataFromDataUrl(String(reader.result));
          let added = false;
          setBundle((prev) => {
            const base = prev ?? createEmptyBundle('web');
            const existingShots = base.files.filter((f) => f.kind === 'screenshot').length;
            if (existingShots >= MAX_BUNDLE_SCREENSHOTS) return base;
            added = true;
            return {
              ...base,
              files: [
                ...base.files,
                {
                  id: newEvidenceId('shot'),
                  name: file.name,
                  mimeType: file.type,
                  sizeBytes: file.size,
                  kind: 'screenshot',
                  dataUrl,
                  blurredAreasCount: 0,
                },
              ],
            };
          });
          if (!added) {
            // Eylem isteyen uyarı ekranda kalır; aynı mesaj bildirimle yinelenmez
            setInlineAlert({
              text: `En fazla ${MAX_BUNDLE_SCREENSHOTS} ekran görüntüsü eklenebilir; öncekilerden birini çıkarıp yenisini ekleyebilirsin.`,
              tone: 'warn',
            });
            return;
          }
          setSelected((s) => (s.screenshot ? s : { ...s, screenshot: true }));
          setStep(1);
          notify(`${file.name} eklendi`);
        };
        reader.readAsDataURL(file);
        return;
      }

      if (file.size > MAX_TEXT_INGEST_BYTES) {
        // Tüm dosyayı belleğe okumadan reddet; HAR'ı ilgili isteklerle sınırlamak kullanıcıda
        const limitMb = Math.round(MAX_TEXT_INGEST_BYTES / 1048576);
        const sizeMb = Math.round(file.size / 1048576);
        setInlineAlert({
          text: `"${file.name}" çok büyük (${sizeMb} MB; üst sınır ${limitMb} MB). HAR'ı yalnızca ilgili isteklerle dışa aktarıp tekrar dene.`,
          tone: 'warn',
        });
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => {
        setInlineAlert({ text: `"${file.name}" dosyası okunamadı.`, tone: 'danger' });
      };
      reader.onload = () => {
        const text = String(reader.result);
        ingestTextContent(text, file.name, file.size);
      };
      reader.readAsText(file);
    });
  }

  function ingestTextContent(text: string, filename: string, sizeBytes: number) {
    const resolvedCapture = resolveCaptureSettings(teamConfig?.capture);
    // Ayrıştırma saf fonksiyonda yapılır; hatalar/uyarılar kullanıcıya bildirilir (sessiz düşme yok)
    const result = ingestEvidenceText(text, filename, sizeBytes, {
      noise: {
        ignoredDomains: resolvedCapture.ignoredDomains,
        ignoredExtensions: resolvedCapture.ignoredExtensions,
        trackedEndpoints: effectiveTrackedEndpoints(resolvedCapture),
      },
      performanceThresholds: teamConfig?.capture.performance,
    });
    if (result.files.length === 0) {
      setInlineAlert({ text: result.notice, tone: 'warn' });
      return;
    }
    const defaultChannel = result.files.some((f) => f.kind === 'logcat') ? 'mobile' : 'api';
    setBundle((prev) => {
      // İkinci HAR/log aynı `har-1`/`log-1` kimliğini üretir; birleştirme çakışanı yeniden adlar
      // Var olan paketin (canlı kayıt) yakalanan ortamı korunur; HAR yalnızca kanıt ekler
      const fresh = createEmptyBundle(defaultChannel, result.environment);
      const base = !prev
        ? fresh
        : hasOnlyImages(prev) && result.files.some((file) => file.kind !== 'text')
          ? { ...prev, channel: fresh.channel, environment: fresh.environment }
          : prev;
      return mergeIngestResult(base, result);
    });
    // Tek mesaj, tek yer: uyarı gerekiyorsa satır içinde kalır, gerekmiyorsa kısa bildirim yeter
    if (result.level === 'warn') {
      setInlineAlert({ text: result.notice, tone: 'warn' });
    } else {
      setInlineAlert(null);
      notify(result.notice);
    }
    setStep(1);
  }

  // Global ⌘V / Ctrl+V ile ekran görüntüsü veya metin yapıştırma (yalnızca ana akışta).
  // Layout efekti: engel (ör. süren kayıt) ekrana geldiği anda devrededir; bayat dinleyici paket açamaz.
  useLayoutEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (pasteBlocked) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const isTextInput =
          target.tagName === 'INPUT' &&
          !NON_TEXT_INPUT_TYPES.has((target as HTMLInputElement).type.toLowerCase());
        if (target.tagName === 'TEXTAREA' || target.isContentEditable || isTextInput) {
          return;
        }
      }
      const files = extractClipboardFiles(e.clipboardData);
      const pastedText = e.clipboardData?.getData('text/plain') ?? '';
      const hasText = pastedText.trim().length > 8;
      if (pasteBlockedReason && (files.length > 0 || hasText)) {
        notify(pasteBlockedReason);
        return;
      }
      if (files.length > 0) {
        handleIngestFiles(files);
        return;
      }
      if (hasText) {
        ingestTextContent(pastedText, 'pano-kaniti.txt', pastedText.length);
      }
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pasteBlocked, pasteBlockedReason, teamConfig]);

  // Yakala adımında dosya sayfanın her yerine bırakılabilir. Diğer ekranlarda bırakma alanının dışına düşen
  // dosya tarayıcıda açılıp paneli (ve süren işi) kapatmasın.
  useEffect(() => {
    function onDrag(e: DragEvent) {
      // Bırakma alanı olayı kendisi karşıladıysa dokunulmaz
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = acceptsDrop ? 'copy' : 'none';
      setDraggingFile(acceptsDrop && e.type === 'dragover');
      if (acceptsDrop && e.type === 'drop') handleIngestFiles(e.dataTransfer.files);
    }
    function onLeave(e: DragEvent) {
      // relatedTarget yalnız pencereden çıkınca boştur; iç öğeler arası geçişte vurgu titremez
      if (!e.relatedTarget) setDraggingFile(false);
    }
    window.addEventListener('dragover', onDrag);
    window.addEventListener('drop', onDrag);
    window.addEventListener('dragleave', onLeave);
    return () => {
      window.removeEventListener('dragover', onDrag);
      window.removeEventListener('drop', onDrag);
      window.removeEventListener('dragleave', onLeave);
      setDraggingFile(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acceptsDrop, teamConfig]);

  return { handleIngestFiles, ingestTextContent, draggingFile };
}
