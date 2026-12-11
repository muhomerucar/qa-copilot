import type { EvidenceBundle, EvidenceFile } from '@qa-copilot/core';
import type { RedactionOptions } from '@qa-copilot/redaction';
import { fingerprint } from './review-scope.js';

/** AI isteğine giren ve paketin dışında kalan girdiler. */
export interface AiScopeContext {
  primaryNetworkErrorId?: string | undefined;
  redactionOptions: RedactionOptions;
  /**
   * Maskelemeden önceki dosya nesneleri. Görsel içeriği (data URL) maskelemede değişmez ve büyük olabilir:
   * parmak izi bu nesnelere bağlı önbellekten okunur, dosya değişmedikçe yeniden hesaplanmaz.
   */
  sourceFiles?: readonly EvidenceFile[] | undefined;
}

const dataKeys = new WeakMap<EvidenceFile, string>();

/**
 * Anahtar sırasından bağımsız JSON: depodan okunan paket şemadan geçerken alanlar şema sırasına dizilir,
 * düz `JSON.stringify` aynı içeriğe farklı anahtar verirdi. `undefined` alanlar JSON'daki gibi atlanır.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && typeof v !== 'function')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

function dataKey(dataUrl: string, source: EvidenceFile | undefined): string {
  if (!source || source.dataUrl !== dataUrl) return fingerprint(dataUrl);
  let key = dataKeys.get(source);
  if (key === undefined) {
    key = fingerprint(dataUrl);
    dataKeys.set(source, key);
  }
  return key;
}

/**
 * AI taslağının hangi girdi için üretildiğini içerikten tanımlar: maskelenmiş seçili kanıt (adım, ağ/konsol,
 * dosyalar, görselin gizlenmiş hâli, not, ortam), ana ağ hatası ve maskeleme kuralları. Yazım tonu girmez: kanıt
 * aynıyken ton değiştirmek alınmış taslağı düşürmez.
 *
 * Nesne kimliğine değil içeriğe bakar: Yakala adımında bir kanıtı çıkarıp geri koymak aynı anahtarı verir, böylece
 * aynı kanıt için alınmış AI taslağı yeniden istek gerekmeden geri gelir. Maskelenmiş paketle hesaplandığı için
 * depodan (maskelenmiş saklanır) geri yüklenen paket de aynı anahtarı verir. İçerik değişirse anahtar da değişir
 * ve eski kapsamın taslağı gösterilmez.
 */
export function aiScopeKey(masked: EvidenceBundle | null, ctx: AiScopeContext): string {
  if (!masked) return '';
  const sources = new Map((ctx.sourceFiles ?? []).map((file) => [file.id, file]));
  const { files, ...rest } = masked;
  const fileKeys = files.map(({ dataUrl, ...meta }) => [
    meta,
    dataUrl === undefined ? null : dataKey(dataUrl, sources.get(meta.id)),
  ]);
  return fingerprint(
    // Son öğe eskiden yazım tonuydu: sabit kalır, önceki sürümde saklanan taslakların anahtarı bozulmaz
    stableStringify([rest, fileKeys, ctx.primaryNetworkErrorId ?? null, ctx.redactionOptions, 'standard']),
  );
}
