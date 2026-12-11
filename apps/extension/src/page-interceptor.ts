/**
 * Page Interceptor — Aktif test sekmesinin MAIN world'ünde çalışır.
 *
 * Neden MAIN world?
 * - Chrome'un sayfa üstünde çıkardığı rahatsız edici "started debugging this browser"
 *   uyarı bandını (chrome.debugger) tetiklemeden konsol hatalarını ve fetch/XHR isteklerini yakalar.
 * - Başarılı çağrıların özeti, ayrıntılı ağ kaydı açıldığında maskeli başlık ve gövdeleri aktarılır.
 */

import {
  CAPTURED_BODY_LIMIT_CHARS,
  absoluteUrl,
  formatConsoleArgs,
  inspectResponseBodyForErrors,
  isAbortError,
  pickCorrelationHeaders,
  readResponsePrefix,
  readXhrBody,
  responseHasGraphQlErrors,
  serializeRequestBody,
  shouldInspectForGraphQl,
  stackFromArgs,
  stackFromError,
} from './interceptor-utils.js';
import { networkRequestAddress, type NetworkRequest } from '@qa-copilot/core';
import { PAGE_BRIDGE_EVENT, type PageBridgeEvent } from './messages.js';
import {
  UNAVAILABLE_BODY, captureBodyText, captureRequestBody, captureXhrResponse, collectNetworkDetails, collectNetworkHeaders,
  isInCaptureScope, readNetworkText, setNetworkHeader, type NetworkCaptureScope, type NetworkDetails,
} from './network-details.js';

(() => {
  const win = window as unknown as Record<string, unknown>;
  if (win.__qaCopilotPageInstalled) return;
  win.__qaCopilotPageInstalled = true;

  const SENSITIVE_HEADER_RE = /^(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token|x-csrf-token)$/i;
  const MAX_BODY_CHARS = CAPTURED_BODY_LIMIT_CHARS;
  const GRAPHQL_INSPECT_BYTES = 512_000;

  function nowTime(): string {
    return new Date().toISOString();
  }

  // Sayfa genel nesneleri sonradan değiştirse de köprü kurulduğu andaki asıl sürümleri kullanır
  const BridgeEvent = CustomEvent;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const stringify = JSON.stringify;
  /** Kayıt açıkken arka planın yazdığı oturum işareti; kayıt bitince false olur ve yakalayıcı susar. */
  const active = () => Boolean(win.__qaCopilotCaptureActive);
  let posting = false;

  function postToContent(kind: PageBridgeEvent['kind'], payload: unknown, captureId?: string) {
    // Olay yayınlanırken oluşan hata yeniden yakalanmaz: döngü kurulamaz
    if (posting || !active()) return;
    posting = true;
    try {
      const event: PageBridgeEvent = { kind, payload, ...(captureId ? { captureId } : {}) };
      dispatch.call(document, new BridgeEvent(PAGE_BRIDGE_EVENT, { detail: stringify(event) }));
    } catch {
      // Kısıtlı iframe/sayfa ortamında sessizce yoksay
    } finally {
      posting = false;
    }
  }

  type RequestSummary = Pick<NetworkRequest, 'url' | 'method' | 'status' | 'durationMs' | 'timestamp'>;

  function postCompletedRequest(request: RequestSummary) {
    const url = networkRequestAddress(request.url);
    if (!url || request.status < 200 || request.status >= 400) {
      postToContent('NOISE_FILTERED', 1);
      return;
    }
    postToContent('NETWORK_REQUEST', {
      ...request,
      url,
    });
  }

  function networkScope(): NetworkCaptureScope | undefined {
    return win.__qaCopilotNetworkScope as NetworkCaptureScope | undefined;
  }

  function publishDetailedRequest(scope: NetworkCaptureScope, request: RequestSummary, details: NetworkDetails, errorText?: string) {
    // Kaydı durdururken veya aynı sekmede yeni oturum açarken eski yanıtı düşür.
    if (networkScope()?.id !== scope.id) return;
    const url = networkRequestAddress(request.url);
    if (!url) return;
    if (request.status === 0 || request.status >= 400 || errorText) {
      postToContent('NETWORK_ERROR', {
        ...request, ...details, url, id: `net-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ...(errorText ? { errorText } : {}),
      }, scope.id);
    } else if (request.status >= 200 && request.status < 400) {
      postToContent('NETWORK_REQUEST', { ...request, ...details, url }, scope.id);
    }
  }

  function readDetailedFetchResponse(scope: NetworkCaptureScope, response: Response, request: RequestSummary,
    headers: Record<string, string>, body: Promise<ReturnType<typeof captureRequestBody>>) {
    const accessible = isInCaptureScope(response.url || request.url, scope);
    const inspectGraphQl = accessible && response.status < 400
      && shouldInspectForGraphQl(request.method, request.url, response.headers.get('content-type') ?? '');
    // Kopya fetch çağrısının döndüğü aynı turda alınır. Asıl yanıt sayfaya hemen döner.
    const captured = accessible ? readNetworkText(response, inspectGraphQl ? 512_000 : undefined) : Promise.resolve(UNAVAILABLE_BODY);
    void Promise.all([body, captured]).then(([requestBody, responseBody]) => {
      const gqlError = inspectGraphQl && responseHasGraphQlErrors(responseBody.text ?? '');
      const bounded = responseBody.text !== undefined ? captureBodyText(responseBody.text, undefined, responseBody.form) : responseBody;
      publishDetailedRequest(scope, request, collectNetworkDetails(
        headers, requestBody, accessible ? collectNetworkHeaders(response.headers) : {}, bounded,
      ), gqlError ? 'GraphQL errors' : undefined);
    }).catch(() => postCompletedRequest(request));
  }

  function sanitizeHeaders(input?: HeadersInit): Record<string, string> | undefined {
    if (!input) return undefined;
    const out: Record<string, string> = {};
    try {
      const headers = new Headers(input);
      headers.forEach((value, key) => {
        out[key] = SENSITIVE_HEADER_RE.test(key) ? '[REDACTED:HEADER_CAPTURED]' : value.slice(0, 200);
      });
    } catch {
      return undefined;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  const formatArgs = (args: unknown[]) => formatConsoleArgs(args, 600);

  // 0. SPA gezintisi: history.pushState/replaceState MAIN world'de sarmalanır (ISOLATED world göremez)
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method].bind(history);
    history[method] = (data: unknown, unused: string, url?: string | URL | null) => {
      const result = original(data, unused, url);
      postToContent('NAVIGATE', window.location.href);
      return result;
    };
  }

  // 1. console.error yakalama
  const origConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    if (!active() || posting) return origConsoleError(...args);
    postToContent('CONSOLE_ERROR', {
      id: `con-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowTime(),
      level: 'error',
      message: formatArgs(args) || 'console.error',
      source: window.location.pathname,
      stack: stackFromArgs(args, 2000),
    });
    origConsoleError(...args);
  };

  // 2. Yakalanmamış runtime & Promise hataları
  window.addEventListener('error', (ev) => {
    postToContent('CONSOLE_ERROR', {
      id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowTime(),
      level: 'error',
      message: (ev.message || 'Unhandled Error').slice(0, 500),
      source: ev.filename ? ev.filename.split('/').pop() : undefined,
      line: ev.lineno || undefined,
      stack: stackFromError(ev.error, 2000),
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = formatArgs([ev.reason ?? 'Unhandled Promise Rejection']) || 'Unhandled Promise Rejection';
    postToContent('CONSOLE_ERROR', {
      id: `rej-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowTime(),
      level: 'error',
      message: `UnhandledRejection: ${reason}`.slice(0, 500),
      source: window.location.pathname,
      stack: stackFromError(ev.reason, 2000),
    });
  });

  // 3. fetch sarmalayıcı
  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (!active()) return origFetch(input, init);
    const started = performance.now();
    const timestamp = nowTime();
    const url = absoluteUrl(
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      window.location.href,
    );
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const scope = networkScope();
    const detailed = scope && isInCaptureScope(url, scope) ? scope : undefined;
    const inputHeaders = init?.headers ?? (input instanceof Request ? input.headers : undefined);
    const detailedHeaders = detailed ? collectNetworkHeaders(inputHeaders) : {};
    const detailedBody = detailed
      ? init?.body == null && input instanceof Request
        ? readNetworkText(input)
        : Promise.resolve(captureRequestBody(init?.body, detailedHeaders['content-type']))
      : undefined;
    // Kapsam dışı çağrı ayrıntılı kayda girmez; hata kanıtı ayrıntılı mod kapalıyken olduğu gibi alınır.
    const requestHeaders = !detailed ? sanitizeHeaders(inputHeaders) : undefined;
    const requestBody = detailed ? undefined
      : init?.body == null && input instanceof Request
        ? readNetworkText(input).then(({ text }) => text?.slice(0, MAX_BODY_CHARS), () => undefined)
        : Promise.resolve(serializeRequestBody(init?.body, MAX_BODY_CHARS));

    try {
      const response = await origFetch(input, init);
      const durationMs = Math.round(performance.now() - started);
      // Tarayıcının sonucu gizlediği yanıt (no-cors, elle izlenen yönlendirme) hata sayılmaz
      const hidden = response.type === 'opaque' || response.type === 'opaqueredirect';
      if (detailed && detailedBody && !hidden) {
        readDetailedFetchResponse(detailed, response, { url, method, status: response.status, durationMs, timestamp }, detailedHeaders, detailedBody);
        return response;
      }

      const isHttpError = response.status >= 400;
      const contentType = response.headers.get('content-type') ?? '';
      const shouldReadBody = isHttpError || shouldInspectForGraphQl(method, url, contentType);

      if (shouldReadBody) {
        // Klonu senkron al ve yanıtı host uygulamaya HEMEN döndür (streaming/POST blokajı yok)
        let cloned: Response | null = null;
        try {
          cloned = response.clone();
        } catch {
          cloned = null;
        }

        void (async () => {
          let isError = isHttpError;
          let responseBody: string | undefined;
          if (cloned) {
            try {
              // Kopya sınırlı okunur: dev bir hata sayfası sayfa belleğinde ikinci kez tutulmaz. Kesilen GraphQL
              // yanıtı ayrıştırılamaz, hata sayılmaz (inspectResponseBodyForErrors da 512 KB üstünü incelemez).
              const prefix = await readResponsePrefix(cloned, isHttpError ? MAX_BODY_CHARS * 4 : GRAPHQL_INSPECT_BYTES);
              if (isHttpError || !prefix.truncated) {
                const inspected = inspectResponseBodyForErrors(prefix.text, isHttpError, MAX_BODY_CHARS);
                isError = inspected.isError;
                responseBody = inspected.responseBody;
              }
            } catch {
              // Gövde okunamazsa yalnızca durum koduyla devam et
            }
          }

          if (isError) {
            postToContent('NETWORK_ERROR', {
              id: `net-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp,
              method,
              url,
              status: response.status,
              durationMs,
              ...(isHttpError ? {} : { errorText: 'GraphQL errors' }),
              requestHeaders,
              requestBody: await requestBody,
              responseBody,
              // Yalnızca izin listesindeki izleme kimlikleri; çapraz kaynaklı yanıtta tarayıcı gizlerse boş kalır
              responseHeaders: pickCorrelationHeaders((name) => response.headers.get(name)),
            });
          } else {
            postCompletedRequest({ method, url, status: response.status, durationMs, timestamp });
          }
        })();
      } else {
        postCompletedRequest({ method, url, status: response.status, durationMs, timestamp });
      }

      return response;
    } catch (err) {
      // İptal edilen istek (AbortController, SPA rota değişimi, typeahead) hata değildir
      if (isAbortError(err)) throw err;
      const durationMs = Math.round(performance.now() - started);
      if (detailed && detailedBody) {
        void detailedBody.then((body) => publishDetailedRequest(detailed, { url, method, status: 0, durationMs, timestamp },
          collectNetworkDetails(detailedHeaders, body, {}, UNAVAILABLE_BODY), 'Ağ isteği tamamlanamadı')).catch(() => {});
        throw err;
      }
      void requestBody?.then((body) => postToContent('NETWORK_ERROR', {
        id: `net-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp,
        method,
        url,
        status: 0,
        durationMs,
        requestHeaders,
        requestBody: body,
        errorText: err instanceof Error ? err.message : 'Network error',
      }));
      throw err;
    }
  };

  // 4. XMLHttpRequest sarmalayıcı
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xhrRequests = new WeakMap<XMLHttpRequest, {
    method: string; url: string; cleanup?: () => void; headers?: Record<string, string>; headerCaptureId?: string;
  }>();
  const BASIC_CAPTURE = 'basic';
  const completionEvents = ['load', 'error', 'timeout', 'abort'] as const;

  XMLHttpRequest.prototype.open = function (
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ) {
    const previous = xhrRequests.get(this);
    const request = {
      method: method.toUpperCase(),
      url: absoluteUrl(String(url), window.location.href),
    };
    xhrRequests.set(this, request);
    try {
      const opened = origOpen.call(this, method, url, async ?? true, username, password);
      previous?.cleanup?.();
      return opened;
    } catch (error) {
      if (xhrRequests.get(this) === request) {
        if (previous) xhrRequests.set(this, previous);
        else xhrRequests.delete(this);
      }
      throw error;
    }
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name: string, value: string) {
    origSetRequestHeader.call(this, name, value);
    // Tarayıcı ByteString dönüşümünü yapar. Gözlem için sayfanın değerlerini yeniden dönüştürme.
    if (typeof name !== 'string' || typeof value !== 'string') return;
    const request = xhrRequests.get(this);
    if (!request || !active()) return;
    const scope = networkScope();
    // Ayrıntı kapsamı dışındaki başlıklar yalnız hata kanıtına girer; kapsamdaki çağrıyla karışmaz
    const captureId = scope && isInCaptureScope(request.url, scope) ? scope.id : BASIC_CAPTURE;
    if (request.headerCaptureId !== captureId) {
      request.headers = Object.create(null) as Record<string, string>;
      request.headerCaptureId = captureId;
    }
    if (request.headers) setNetworkHeader(request.headers, name, value, true);
  };

  XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    const meta = xhrRequests.get(this);
    if (!meta || meta.cleanup || !active()) return origSend.call(this, body);
    const started = performance.now();
    const timestamp = nowTime();
    const scope = networkScope();
    const detailed = scope && isInCaptureScope(meta.url, scope) ? scope : undefined;
    const requestBody = detailed ? captureRequestBody(body, meta.headerCaptureId === detailed.id ? meta.headers?.['content-type'] : undefined) : undefined;

    const cleanup = () => {
      for (const type of completionEvents) this.removeEventListener(type, onCompletion, true);
      delete meta.cleanup;
    };
    const onCompletion = (event: Event) => {
      cleanup();
      if (event.type === 'abort' || xhrRequests.get(this) !== meta) return;
      try {
        const status = this.status;
        const durationMs = Math.round(performance.now() - started);
        if (detailed && requestBody) {
          const responseHeaders: Record<string, string> = Object.create(null) as Record<string, string>;
          const accessible = Boolean(this.responseURL && isInCaptureScope(this.responseURL, detailed));
          if (accessible) {
            for (const line of this.getAllResponseHeaders().split(/\r?\n/)) {
              const colon = line.indexOf(':');
              if (colon > 0) setNetworkHeader(responseHeaders, line.slice(0, colon), line.slice(colon + 1).trim());
            }
          }
          const captured = accessible ? captureXhrResponse(this) : UNAVAILABLE_BODY;
          publishDetailedRequest(detailed, { url: meta.url, method: meta.method, status, durationMs, timestamp }, collectNetworkDetails(
            meta.headerCaptureId === detailed.id ? meta.headers ?? {} : {}, requestBody, responseHeaders, captured,
          ), status < 400 && captured.text && shouldInspectForGraphQl(meta.method, meta.url, this.getResponseHeader('content-type') ?? '')
            && responseHasGraphQlErrors(captured.text) ? 'GraphQL errors' : undefined);
          return;
        }
        if (status === 0 || status >= 400) {
          postToContent('NETWORK_ERROR', {
            id: `xhr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            timestamp,
            method: meta.method,
            url: meta.url,
            status,
            durationMs,
            ...(meta.headerCaptureId === BASIC_CAPTURE && meta.headers ? { requestHeaders: { ...meta.headers } } : {}),
            requestBody: serializeRequestBody(body, MAX_BODY_CHARS),
            responseBody: readXhrBody(this, MAX_BODY_CHARS),
            responseHeaders: pickCorrelationHeaders((name) => this.getResponseHeader(name)),
          });
        } else {
          postCompletedRequest({ method: meta.method, url: meta.url, status, durationMs, timestamp });
        }
      } catch {
        // yakalama hatası sayfayı etkilemez
      }
    };
    // Sayfanın tamamlanma dinleyicileri XHR'ı yeniden açmadan önce sonucu oku.
    for (const type of completionEvents) this.addEventListener(type, onCompletion, true);
    meta.cleanup = cleanup;

    try {
      return origSend.call(this, body);
    } catch (error) {
      cleanup();
      throw error;
    }
  };
})();
