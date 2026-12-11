import {
  CAPTURED_BODY_LIMIT_CHARS, MAX_NETWORK_DETAIL_BODY_BYTES, MAX_NETWORK_DETAIL_HEADERS, MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS,
  MAX_NETWORK_DETAIL_QUERY_CHARS, type NetworkBodyCaptureState, type NetworkRequest,
} from '@qa-copilot/core';
import { redactNetworkDetails } from '@qa-copilot/redaction';

export type NetworkDetails = Pick<NetworkRequest, 'requestQuery' | 'requestHeaders' | 'responseHeaders' | 'requestBody' | 'responseBody' | 'bodyCapture'>;
type Body = { state: NetworkBodyCaptureState; text?: string; form?: true };
const EMPTY: Body = { state: 'empty' };
export const UNAVAILABLE_BODY: Body = { state: 'unavailable' };
const TOO_LARGE: Body = { state: 'too-large' };

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,96}$/;
const DROP_HEADER_VALUE = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token|x-xsrf-token)$/i;

/** Başlık bütçesi aşılırsa alan bütün olarak atılır. Uzun bir sır parçalanmaz. */
export function setNetworkHeader(headers: Record<string, string>, name: string, value: string, append = false) {
  const key = name.toLowerCase();
  if (!HEADER_NAME.test(key) || (!Object.hasOwn(headers, key) && Object.keys(headers).length >= MAX_NETWORK_DETAIL_HEADERS)) return;
  const previous = append ? headers[key] : undefined;
  const text = DROP_HEADER_VALUE.test(key) ? '[REDACTED:HEADER_CAPTURED]' : previous ? `${previous}, ${value}` : value;
  if (text.length <= MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS) {
    Object.defineProperty(headers, key, { value: text, writable: true, enumerable: true, configurable: true });
  } else {
    // Daha önce alınan parça da artık tam başlık değerini temsil etmez.
    delete headers[key];
  }
}

export function collectNetworkHeaders(input?: HeadersInit): Record<string, string> {
  const headers: Record<string, string> = Object.create(null) as Record<string, string>;
  try {
    new Headers(input).forEach((value, key) => setNetworkHeader(headers, key, value));
  } catch {
    // Geçersiz veya tarayıcı tarafından erişilemeyen başlıklar.
  }
  return headers;
}

interface BodyOptions {
  maxBytes?: number | undefined;
  /** Hata yanıtı: sınırı aşan gövdenin başı saklanır, çünkü hatanın nedeni orada yazar. */
  keepStart?: boolean | undefined;
}

function tooLarge(text: string, keepStart: boolean | undefined): Body {
  return keepStart ? { state: 'too-large', text: text.slice(0, CAPTURED_BODY_LIMIT_CHARS) } : TOO_LARGE;
}

export function captureBodyText(text: string, { maxBytes = MAX_NETWORK_DETAIL_BODY_BYTES, keepStart }: BodyOptions = {}, form = false): Body {
  if (!text.length) return EMPTY;
  return text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes
    ? tooLarge(text, keepStart) : { state: 'captured', text, ...(form ? { form: true } : {}) };
}

const FORM_MIME = 'application/x-www-form-urlencoded';

function mimeType(contentType?: string | null): string {
  return contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
}

const TEXT_MIME = /^(?:text\/(?!event-stream$).+|application\/(?:.+\+)?(?:json|xml)|application\/x-www-form-urlencoded)$/;
// Türü belirtilmeyen gövdede ikili verinin işareti
const BINARY_CHARS = /[\u0000-\u0008\u000e-\u001f\ufffd]/;

/** Türü bildirilmeyen gövde de okunur; ikili çıkarsa saklanmaz. */
function isTextContent(mime: string): boolean {
  return mime === '' || TEXT_MIME.test(mime);
}

function captureTypedText(text: string, options: BodyOptions, mime: string): Body {
  return mime === '' && BINARY_CHARS.test(text) ? UNAVAILABLE_BODY : captureBodyText(text, options, mime === FORM_MIME);
}

/** Gövdenin bildirilen karakter kümesi; tanınmıyorsa UTF-8. */
function decoderFor(contentType: string | null): TextDecoder {
  const charset = /;\s*charset="?([\w.:-]{1,40})/i.exec(contentType ?? '')?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(charset, { fatal: true });
  } catch {
    return new TextDecoder('utf-8', { fatal: true });
  }
}

/** Kopyalanan Fetch akışını okur. Asıl yanıt akışını okumaz ve bekletmez. */
export async function readNetworkText(message: Request | Response, options: BodyOptions = {}): Promise<Body> {
  const { maxBytes = MAX_NETWORK_DETAIL_BODY_BYTES, keepStart } = options;
  if (!message.body) return EMPTY;
  const mime = mimeType(message.headers.get('content-type'));
  if (!isTextContent(mime)) return UNAVAILABLE_BODY;
  if (!keepStart && Number(message.headers.get('content-length')) > maxBytes) return TOO_LARGE;
  try {
    const reader = message.clone().body?.getReader();
    if (!reader) return EMPTY;
    let expired = false;
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    const timer = setTimeout(() => { expired = true; cancel(); }, 3000);
    const decoder = decoderFor(message.headers.get('content-type'));
    let bytes = 0;
    let text = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (expired) return UNAVAILABLE_BODY;
        if (done) return captureTypedText(text + decoder.decode(), options, mime);
        bytes += value.byteLength;
        if (bytes > maxBytes) {
          return tooLarge(keepStart ? text + decoder.decode(value.subarray(0, CAPTURED_BODY_LIMIT_CHARS), { stream: true }) : '', keepStart);
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      clearTimeout(timer);
      cancel();
    }
  } catch {
    return UNAVAILABLE_BODY;
  }
}

export function captureRequestBody(body: unknown, contentType?: string): Body {
  if (body === null || body === undefined) return EMPTY;
  if (typeof body === 'string') return captureBodyText(body, {}, mimeType(contentType) === FORM_MIME);
  if (body instanceof URLSearchParams) return captureBodyText(body.toString(), {}, true);
  if (body instanceof FormData) {
    // Köprü alan adını yapısal maskeleme için korur. Dosya içeriği yerine dosya türünü gösterir.
    const fields = new URLSearchParams();
    let chars = 0;
    for (const [key, value] of body) {
      const text = typeof value === 'string' ? value : '[dosya]';
      chars += key.length + text.length;
      if (chars > MAX_NETWORK_DETAIL_BODY_BYTES) return TOO_LARGE;
      fields.append(key, text);
    }
    return captureBodyText(fields.toString(), {}, true);
  }
  // İkili veri okunmaz; testçi boyutunu görür
  const bytes = body instanceof Blob ? body.size : body instanceof ArrayBuffer || ArrayBuffer.isView(body) ? body.byteLength : undefined;
  return bytes === undefined ? UNAVAILABLE_BODY : { state: 'unavailable', text: `[ikili gövde: ${bytes} bayt]` };
}

export function captureXhrResponse(xhr: XMLHttpRequest): Body {
  const options = { keepStart: xhr.status >= 400 };
  if (xhr.status === 0) return UNAVAILABLE_BODY;
  if (xhr.status === 204 || xhr.status === 205) return EMPTY;
  const mime = mimeType(xhr.getResponseHeader('content-type'));
  if (!isTextContent(mime)) return UNAVAILABLE_BODY;
  if (!options.keepStart && Number(xhr.getResponseHeader('content-length')) > MAX_NETWORK_DETAIL_BODY_BYTES) return TOO_LARGE;
  if (xhr.responseType === '' || xhr.responseType === 'text') return captureTypedText(xhr.responseText, options, mime);
  if (xhr.responseType === 'json' && xhr.response !== null) return captureBodyText(JSON.stringify(xhr.response), options);
  return UNAVAILABLE_BODY;
}

/** Sorgu dizesi; sınırı aşarsa bütün olarak bırakılır (uzun bir sır parçalanmaz). */
function queryOf(url: string): string | undefined {
  try {
    const query = new URL(url).search.slice(1);
    return query && query.length <= MAX_NETWORK_DETAIL_QUERY_CHARS / 2 ? query : undefined;
  } catch {
    return undefined;
  }
}

/** Testçinin göreceği istek ayrıntısı; sayfadan çıkmadan yerleşik kurallarla maskelenir. */
export function collectNetworkDetails(
  url: string,
  requestHeaders: Record<string, string>, request: Body,
  responseHeaders: Record<string, string>, response: Body,
): NetworkDetails {
  return redactNetworkDetails({
    requestQuery: queryOf(url),
    requestHeaders,
    responseHeaders,
    requestBody: request.text,
    responseBody: response.text,
    bodyCapture: {
      request: request.state, response: response.state,
      ...(request.form ? { requestForm: true } : {}),
      ...(response.form ? { responseForm: true } : {}),
    },
  });
}
