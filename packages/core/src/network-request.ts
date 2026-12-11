export const MAX_NETWORK_REQUEST_URL_CHARS = 1024;
export const MAX_NETWORK_RESPONSE_PREVIEW_CHARS = 1000;
export const MAX_LIVE_NETWORK_REQUESTS = 50;
export const MAX_NETWORK_DETAIL_BODY_BYTES = 131_072;
/** Maskeleme yer tutucuları dahil, saklanan sorgu dizesinin üst sınırı. */
export const MAX_NETWORK_DETAIL_QUERY_CHARS = 4096;
export const MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS = 512;
export const MAX_NETWORK_DETAIL_HEADERS = 24;

/** Sorgu, fragment ve kimlik bilgileri başarı kayıtlarına alınmaz. */
export function networkRequestAddress(rawUrl: string): string | undefined {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    return (url.origin + url.pathname).slice(0, MAX_NETWORK_REQUEST_URL_CHARS);
  } catch {
    return undefined;
  }
}
