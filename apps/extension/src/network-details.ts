import {
  MAX_NETWORK_DETAIL_BODY_BYTES, MAX_NETWORK_DETAIL_HEADERS, MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS,
  matchesTrackedEndpoint, type NetworkBodyCaptureState, type NetworkRequest,
} from '@qa-copilot/core';
import { redactNetworkDetails } from '@qa-copilot/redaction';

export interface NetworkCaptureScope {
  id: string;
  origin: string;
  trackedEndpoints: string[];
  /** Testçinin listeden eklediği servis kökenleri; kayıt sürerken de güncellenir. */
  detailOrigins?: string[] | undefined;
}

export function isInCaptureScope(url: string, scope: NetworkCaptureScope): boolean {
  try {
    const address = new URL(url);
    if (address.protocol !== 'https:' && address.protocol !== 'http:') return false;
    if (scope.detailOrigins?.includes(address.origin)) return true;
    return scope.trackedEndpoints.length ? matchesTrackedEndpoint(url, scope.trackedEndpoints) : address.origin === scope.origin;
  } catch {
    return false;
  }
}

export type NetworkDetails = Pick<NetworkRequest, 'requestHeaders' | 'responseHeaders' | 'requestBody' | 'responseBody' | 'bodyCapture'>;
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

export function captureBodyText(text: string, maxBytes = MAX_NETWORK_DETAIL_BODY_BYTES, form = false): Body {
  if (!text.length) return EMPTY;
  return text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes
    ? TOO_LARGE : { state: 'captured', text, ...(form ? { form: true } : {}) };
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

function captureTypedText(text: string, maxBytes: number | undefined, mime: string): Body {
  return mime === '' && BINARY_CHARS.test(text) ? UNAVAILABLE_BODY : captureBodyText(text, maxBytes, mime === FORM_MIME);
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
export async function readNetworkText(message: Request | Response, maxBytes = MAX_NETWORK_DETAIL_BODY_BYTES): Promise<Body> {
  if (!message.body) return EMPTY;
  const mime = mimeType(message.headers.get('content-type'));
  if (!isTextContent(mime)) return UNAVAILABLE_BODY;
  if (Number(message.headers.get('content-length')) > maxBytes) return TOO_LARGE;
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
        if (done) return captureTypedText(text + decoder.decode(), maxBytes, mime);
        bytes += value.byteLength;
        if (bytes > maxBytes) return TOO_LARGE;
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
  if (typeof body === 'string') return captureBodyText(body, undefined, mimeType(contentType) === FORM_MIME);
  if (body instanceof URLSearchParams) return captureBodyText(body.toString(), undefined, true);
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
    return captureBodyText(fields.toString(), undefined, true);
  }
  return UNAVAILABLE_BODY;
}

export function captureXhrResponse(xhr: XMLHttpRequest): Body {
  if (xhr.status === 0) return UNAVAILABLE_BODY;
  if (xhr.status === 204 || xhr.status === 205) return EMPTY;
  const mime = mimeType(xhr.getResponseHeader('content-type'));
  if (!isTextContent(mime)) return UNAVAILABLE_BODY;
  if (Number(xhr.getResponseHeader('content-length')) > MAX_NETWORK_DETAIL_BODY_BYTES) return TOO_LARGE;
  if (xhr.responseType === '' || xhr.responseType === 'text') return captureTypedText(xhr.responseText, undefined, mime);
  if (xhr.responseType === 'json' && xhr.response !== null) return captureBodyText(JSON.stringify(xhr.response));
  return UNAVAILABLE_BODY;
}

export function collectNetworkDetails(
  requestHeaders: Record<string, string>, request: Body,
  responseHeaders: Record<string, string>, response: Body,
): NetworkDetails {
  return redactNetworkDetails({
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
