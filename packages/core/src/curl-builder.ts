import type { NetworkError } from './schemas.js';

/** Sınırı aşan hata gövdesinden saklanan ve AI istemine giren kesitin uzunluğu. */
export const CAPTURED_BODY_LIMIT_CHARS = 2000;

/** curl'ün kendisinin belirlediği başlıklar: komuta yazılmaz. */
const SKIPPED_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding']);
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
/** serializeRequestBody ikili/dosya gövdeler için yalnızca özet yazar; bunlar komuta gövde olarak girmez. */
const PLACEHOLDER_BODY_RE = /^\[(?:ikili gövde|dosya)\b/;

/** POSIX tek tırnak kaçışı: `'` → `'\''`. */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/**
 * Hatalı ağ isteğinden yeniden üretilebilir bir cURL (bash) komutu kurar. Girdi MASKELENMİŞ paketten gelmelidir:
 * başlık ve gövdedeki `[REDACTED:…]` yer tutucuları komutta aynen kalır ve en üstteki not satırı bunu söyler.
 * Dönen metin `parseCurl` ile geri okunabilir.
 */
export function buildCurl(
  item: Pick<NetworkError, 'method' | 'url' | 'requestHeaders' | 'requestBody' | 'bodyCapture'>,
): string {
  const method = item.method.trim().toUpperCase() || 'GET';
  const notes: string[] = [];
  const parts: string[] = [`curl ${shellQuote(item.url)}`];

  let body = item.requestBody;
  if (body !== undefined && PLACEHOLDER_BODY_RE.test(body)) {
    notes.push('İstek gövdesi ikili/dosya olduğundan komuta eklenmedi.');
    body = undefined;
  }
  if (method !== 'GET' || body !== undefined) parts.push(`-X ${method}`);

  let masked = false;
  for (const [name, rawValue] of Object.entries(item.requestHeaders ?? {})) {
    if (!HEADER_NAME_RE.test(name) || SKIPPED_HEADERS.has(name.toLowerCase())) continue;
    const value = rawValue.replace(/[\r\n]+/g, ' ');
    if (value.includes('[REDACTED:')) masked = true;
    parts.push(`-H ${shellQuote(`${name}: ${value}`)}`);
  }

  if (body !== undefined && body.length > 0) {
    if (body.includes('[REDACTED:')) masked = true;
    if (body.length >= CAPTURED_BODY_LIMIT_CHARS && item.bodyCapture?.request !== 'captured') {
      notes.push('İstek gövdesi yakalama sınırında kısaltılmış olabilir.');
    }
    parts.push(`--data-raw ${shellQuote(body)}`);
  }
  if (masked) notes.push('[REDACTED:…] yer tutucularını gerçek değerlerle değiştir.');

  const command = parts.join(' \\\n  ');
  return notes.length > 0 ? `${notes.map((n) => `# Not: ${n}`).join('\n')}\n${command}` : command;
}
