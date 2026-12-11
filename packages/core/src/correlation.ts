import type { NetworkError } from './schemas.js';

/** Backend loglarında tek aramayla ilgili isteği bulduran izleme/korelasyon başlıkları; raporda öne çıkarılır. */
export const CORRELATION_HEADER_NAMES = [
  'x-request-id',
  'x-correlation-id',
  'x-trace-id',
  'traceparent',
  'x-amzn-trace-id',
  'x-cloud-trace-context',
  'cf-ray',
  'request-id',
] as const;

export interface CorrelationId {
  name: string;
  value: string;
}

/**
 * Bir ağ hatasındaki korelasyon kimlikleri: önce yanıt, sonra istek başlıkları (uygulamanın kendi gönderdiği
 * kimlik de aranabilir). Ad büyük/küçük harf duyarsızdır; aynı ad+değer bir kez döner.
 */
export function extractCorrelationIds(
  item: Pick<NetworkError, 'requestHeaders' | 'responseHeaders'>,
): CorrelationId[] {
  const wanted = new Set<string>(CORRELATION_HEADER_NAMES);
  const seen = new Set<string>();
  const out: CorrelationId[] = [];
  for (const headers of [item.responseHeaders, item.requestHeaders]) {
    if (!headers) continue;
    for (const [rawName, rawValue] of Object.entries(headers)) {
      const name = rawName.toLowerCase();
      const value = rawValue.trim();
      if (!wanted.has(name) || value.length === 0) continue;
      const key = `${name}\n${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, value });
    }
  }
  return out;
}
