import type { EvidenceBundle } from '@qa-copilot/core';
import { redactText, type RedactionOptions } from '@qa-copilot/redaction';
import type { EvidenceSelection } from './flow-types.js';

/**
 * Gizlilik kontrolü (Adım 2) durumu. Konumdan (hangi adımdasın) ayrı bir üründür:
 * - `pending`: bu paket için kontrol hiç yapılmadı (ör. Adım 1'den doğrudan Adım 3'e atlandı)
 * - `done`: kontrol, şu anki kapsam için yapıldı
 * - `stale`: kontrol yapılmıştı ama sonra kapsam değişti (kategori, dosya, olay sayısı)
 */
export type PrivacyReviewState = 'pending' | 'done' | 'stale';

type ScopeBundle = Pick<EvidenceBundle, 'id' | 'files' | 'steps' | 'networkErrors' | 'networkRequests' | 'consoleErrors' | 'performance' | 'userNote'>;

/** İki bağımsız 32 bit karma (FNV-1a + djb2): kısa, kararlı ve içerik/kimlik sızdırmayan kapsam parmak izi. */
export function fingerprint(raw: string): string {
  let fnv = 0x811c9dc5;
  let djb = 5381;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    fnv = Math.imul(fnv ^ c, 0x01000193) >>> 0;
    djb = (Math.imul(djb, 33) + c) >>> 0;
  }
  return `${fnv.toString(16).padStart(8, '0')}${djb.toString(16).padStart(8, '0')}`;
}

/**
 * Kontrolün hangi kapsam için yapıldığını tanımlar: paket kimliği, kategori seçimi, dosya kümesi, adım/ağ/konsol
 * olay sayıları, testçinin notu ve maskeleme kuralları. Bunlardan biri değişirse eski kontrol geçerli sayılmaz.
 */
export function reviewScopeKey(
  bundle: ScopeBundle,
  selected: EvidenceSelection,
  performanceSelected = false,
  redactionOptions: RedactionOptions = {},
): string {
  // Not maskelenmiş saklanır: karma maskelenmiş metinden alınır, panel yeniden açılınca onay düşmez.
  // Etiket sırası pakete göre değişebildiği için numarasız kullanılır.
  const note = redactText(bundle.userNote?.trim() ?? '', redactionOptions).sanitized
    .replace(/\[REDACTED:([A-Z0-9_]+)_\d+\]/gi, '[$1]');
  const disabledRules = Object.entries(redactionOptions).filter(([, value]) => value === false).map(([rule]) => rule).sort();
  const ids = new Set(selected.networkRequestIds);
  const requests = bundle.networkRequests?.filter((request) => ids.has(request.id)).map((request) => request.id);
  const explicitFileIds = new Set(selected.explicitFileIds);
  const explicitFiles = selected.files ? bundle.files.filter((file) => file.requiresExplicitSelection && explicitFileIds.has(file.id)) : [];
  return fingerprint(
    [
      bundle.id,
      selected.screenshot ? 1 : 0,
      selected.errors ? 1 : 0,
      selected.steps ? 1 : 0,
      selected.files ? 1 : 0,
      bundle.files.map((f) => f.id).join(','),
      bundle.steps.length,
      bundle.networkErrors.length,
      bundle.consoleErrors.length,
      ...(requests?.length ? [JSON.stringify(requests.sort())] : []),
      ...(explicitFiles.length ? [JSON.stringify(explicitFiles.map((file) => file.id).sort())] : []),
      // Performans yalnızca pakette varsa anahtara girer: ölçümsüz paketlerin anahtarı değişmez
      // Etkin seçim (açık tercih ya da kötü kalem varsa kendiliğinden) anahtara girer; aynı içerik aynı anahtarı verir
      ...(bundle.performance ? [`perf:${performanceSelected ? 1 : 0}`] : []),
      ...(note ? [`note:${note}`] : []),
      ...(disabledRules.length ? [`off:${disabledRules.join(',')}`] : []),
      ...(redactionOptions.customRules?.length ? [JSON.stringify(redactionOptions.customRules)] : []),
    ].join('|'),
  );
}

export function privacyReviewState(reviewedKey: string | null | undefined, currentKey: string): PrivacyReviewState {
  if (!reviewedKey) return 'pending';
  return reviewedKey === currentKey ? 'done' : 'stale';
}
