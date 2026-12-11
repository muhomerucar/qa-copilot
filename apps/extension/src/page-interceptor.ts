/**
 * Page Interceptor — Aktif test sekmesinin MAIN world'ünde çalışır.
 *
 * Neden MAIN world?
 * - Chrome'un sayfa üstünde çıkardığı rahatsız edici "started debugging this browser"
 *   uyarı bandını (chrome.debugger) tetiklemeden konsol hatalarını ve fetch/XHR isteklerini yakalar.
 * - Her isteğin başlık ve gövdeleri sayfadan çıkmadan maskelenir.
 */

import {
  absoluteUrl,
  formatConsoleArgs,
  isAbortError,
  responseHasGraphQlErrors,
  shouldInspectForGraphQl,
  stackFromArgs,
  stackFromError,
} from './interceptor-utils.js';
import { networkRequestAddress, type NetworkRequest } from '@qa-copilot/core';
import { PAGE_BRIDGE_EVENT, type PageBridgeEvent } from './messages.js';
import {
  UNAVAILABLE_BODY, captureBodyText, captureRequestBody, captureXhrResponse, collectNetworkDetails, collectNetworkHeaders,
  readNetworkText, setNetworkHeader, type NetworkDetails,
} from './network-details.js';

(() => {
  const win = window as unknown as Record<string, unknown>;
  // Ad sürümlüdür: eklenti güncellenince açık sekmede kalan eski yakalayıcı susar, yenisi onun üstüne kurulur
  if (win.__qaCopilotPageV2) return;
  win.__qaCopilotPageV2 = true;

  const GRAPHQL_INSPECT_BYTES = 512_000;

  function nowTime(): string {
    return new Date().toISOString();
  }

  // Sayfa genel nesneleri sonradan değiştirse de köprü kurulduğu andaki asıl sürümleri kullanır
  const BridgeEvent = CustomEvent;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const stringify = JSON.stringify;
  /** Kayıt açıkken arka planın yazdığı oturum kimliği; kayıt bitince false olur ve yakalayıcı susar. */
  const captureToken = () => (win.__qaCopilotCapture || undefined) as string | undefined;
  const active = () => captureToken() !== undefined;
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

  function publishRequest(token: string, request: RequestSummary, details: NetworkDetails, errorText?: string) {
    // Kaydı durdururken veya aynı sekmede yeni oturum açarken eski yanıtı düşür.
    if (captureToken() !== token) return;
    if (request.status === 0 || request.status >= 400 || errorText) {
      postToContent('NETWORK_ERROR', {
        ...request, ...details, id: `net-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        ...(errorText ? { errorText } : {}),
      }, token);
      return;
    }
    const url = networkRequestAddress(request.url);
    if (url && request.status >= 200) postToContent('NETWORK_REQUEST', { ...request, ...details, url }, token);
    else postToContent('NOISE_FILTERED', 1);
  }

  function captureFetchResponse(token: string, response: Response, request: RequestSummary,
    headers: Record<string, string>, body: Promise<ReturnType<typeof captureRequestBody>>) {
    const inspectGraphQl = response.status < 400
      && shouldInspectForGraphQl(request.method, request.url, response.headers.get('content-type') ?? '');
    // Kopya fetch çağrısının döndüğü aynı turda alınır. Asıl yanıt sayfaya hemen döner.
    const captured = readNetworkText(response, {
      maxBytes: inspectGraphQl ? GRAPHQL_INSPECT_BYTES : undefined, keepStart: response.status >= 400,
    });
    void Promise.all([body, captured]).then(([requestBody, responseBody]) => {
      const gqlError = inspectGraphQl && responseHasGraphQlErrors(responseBody.text ?? '');
      const bounded = responseBody.state === 'captured' && responseBody.text !== undefined
        ? captureBodyText(responseBody.text, { keepStart: gqlError }, responseBody.form) : responseBody;
      publishRequest(token, request, collectNetworkDetails(
        request.url, headers, requestBody, collectNetworkHeaders(response.headers), bounded,
      ), gqlError ? 'GraphQL errors' : undefined);
    }).catch(() => undefined);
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
    const token = captureToken();
    if (!token) return origFetch(input, init);
    const started = performance.now();
    const timestamp = nowTime();
    const url = absoluteUrl(
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
      window.location.href,
    );
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const headers = collectNetworkHeaders(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    const requestBody = init?.body == null && input instanceof Request
      ? readNetworkText(input)
      : Promise.resolve(captureRequestBody(init?.body, headers['content-type']));
    const summary = (status: number): RequestSummary => (
      { url, method, status, durationMs: Math.round(performance.now() - started), timestamp });

    let response: Response;
    try {
      response = await origFetch(input, init);
    } catch (err) {
      // İptal edilen istek (AbortController, SPA rota değişimi, typeahead) hata değildir
      if (!isAbortError(err)) {
        const request = summary(0);
        void requestBody.then((body) => publishRequest(token, request,
          collectNetworkDetails(url, headers, body, {}, UNAVAILABLE_BODY),
          err instanceof Error && err.message ? err.message : 'Network error')).catch(() => undefined);
      }
      throw err;
    }
    // Tarayıcının sonucu gizlediği yanıt (no-cors, elle izlenen yönlendirme) hata sayılmaz
    if (response.type === 'opaque' || response.type === 'opaqueredirect') postToContent('NOISE_FILTERED', 1);
    else captureFetchResponse(token, response, summary(response.status), headers, requestBody);
    return response;
  };

  // 4. XMLHttpRequest sarmalayıcı
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const origSetRequestHeader = XMLHttpRequest.prototype.setRequestHeader;
  const xhrRequests = new WeakMap<XMLHttpRequest, {
    method: string; url: string; cleanup?: () => void; headers?: Record<string, string>; headerToken?: string;
  }>();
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
    const token = captureToken();
    if (!request || !token) return;
    if (request.headerToken !== token) {
      request.headers = Object.create(null) as Record<string, string>;
      request.headerToken = token;
    }
    if (request.headers) setNetworkHeader(request.headers, name, value, true);
  };

  XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    const meta = xhrRequests.get(this);
    const token = captureToken();
    if (!meta || meta.cleanup || !token) return origSend.call(this, body);
    const started = performance.now();
    const timestamp = nowTime();
    const headers = (meta.headerToken === token && meta.headers) || {};
    const requestBody = captureRequestBody(body, headers['content-type']);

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
        const responseHeaders: Record<string, string> = Object.create(null) as Record<string, string>;
        for (const line of this.getAllResponseHeaders().split(/\r?\n/)) {
          const colon = line.indexOf(':');
          if (colon > 0) setNetworkHeader(responseHeaders, line.slice(0, colon), line.slice(colon + 1).trim());
        }
        const captured = captureXhrResponse(this);
        const gqlError = status < 400 && captured.text
          && shouldInspectForGraphQl(meta.method, meta.url, this.getResponseHeader('content-type') ?? '')
          && responseHasGraphQlErrors(captured.text);
        publishRequest(token, { url: meta.url, method: meta.method, status, durationMs, timestamp },
          collectNetworkDetails(meta.url, headers, requestBody, responseHeaders, captured),
          gqlError ? 'GraphQL errors' : undefined);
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
