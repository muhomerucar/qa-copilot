import { describe, expect, it } from 'vitest';
import {
  CAPTURED_BODY_LIMIT_CHARS,
  CORRELATION_HEADER_NAMES,
  DEFAULT_CAPTURE_SETTINGS,
  MAX_CORRELATION_VALUE_CHARS,
  MAX_LIVE_NETWORK_REQUESTS,
  MAX_NETWORK_DETAIL_BODY_BYTES,
  type ConsoleError,
  type NetworkError,
  type NetworkRequest,
  type UserStep,
} from '@qa-copilot/core';
import { boundSessionNetworkBodies, DEFAULT_SESSION_DATA, MAX_SESSION_NETWORK_BODY_CHARS, pushRingItem, type ExtensionSessionData } from '../capture-guard.js';

/**
 * Oturum durumu tek anahtar olarak chrome.storage.session'a yazılır ve her olayda yeniden yazılır. Kota aşılırsa
 * `set` reddedilir ve PUSH_* olayı sessizce düşer (background.ts: fire-and-forget). Bu test, halka tamponları
 * dolu EN KÖTÜ durumun kotanın altında kaldığını korur. sidePanel API'si Chrome 114+ ister; storage.session
 * kotası 112'den beri 10 MB, ama güvenli taraf için varsayılan ayarlarda eski 1 MB kotasının altında kalınır.
 */
const QUOTA_BYTES = 10 * 1024 * 1024;
const LEGACY_QUOTA_BYTES = 1024 * 1024;

const sizeOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

function worstNetworkError(i: number): NetworkError {
  const headers: Record<string, string> = {};
  for (let h = 0; h < 30; h++) headers[`x-custom-header-${h}`.padEnd(40, 'n')] = 'v'.repeat(200); // sanitizeHeaders üst sınırı
  const corr: Record<string, string> = {};
  for (const name of CORRELATION_HEADER_NAMES) corr[name] = 'c'.repeat(MAX_CORRELATION_VALUE_CHARS);
  return {
    id: `net-${i}-${'x'.repeat(24)}`,
    timestamp: new Date().toISOString(),
    method: 'POST',
    url: `https://api.kurum.com/${'p'.repeat(2000)}`,
    status: 500,
    durationMs: 1234,
    requestHeaders: headers,
    requestBody: 'b'.repeat(CAPTURED_BODY_LIMIT_CHARS),
    responseBody: 'r'.repeat(CAPTURED_BODY_LIMIT_CHARS),
    responseHeaders: corr,
  };
}

function fullSession(ringSteps: number, ringErrors: number): ExtensionSessionData {
  let networkErrors: NetworkError[] = [];
  let consoleErrors: ConsoleError[] = [];
  let steps: UserStep[] = [];
  for (let i = 0; i < ringErrors; i++) {
    networkErrors = pushRingItem(networkErrors, worstNetworkError(i), ringErrors);
    consoleErrors = pushRingItem(
      consoleErrors,
      { id: `con-${i}`, timestamp: new Date().toISOString(), level: 'error', message: 'm'.repeat(600), stack: 's'.repeat(2000) },
      ringErrors,
    );
  }
  for (let i = 0; i < ringSteps; i++) {
    steps = pushRingItem(
      steps,
      { id: `step-${i}`, timestamp: new Date().toISOString(), action: 'click', label: 'l'.repeat(200), url: `https://a.test/${'u'.repeat(500)}` },
      ringSteps,
    );
  }
  return { ...DEFAULT_SESSION_DATA, recording: true, steps, networkErrors, consoleErrors, tabUrl: 'https://a.test/', tabTitle: 't'.repeat(200) };
}

describe('chrome.storage.session — oturum boyutu (korelasyon başlıkları dahil en kötü durum)', () => {
  it('varsayılan halka tamponları dolu en kötü oturum eski 1 MB kotanın altında kalır', () => {
    const s = fullSession(DEFAULT_CAPTURE_SETTINGS.ringBufferSteps, DEFAULT_CAPTURE_SETTINGS.ringBufferErrors);
    expect(sizeOf(s)).toBeLessThan(LEGACY_QUOTA_BYTES);
  });

  it('izin verilen en büyük tamponlarda (500 adım, 200 hata) 10 MB kotanın yarısını aşmaz', () => {
    const s = fullSession(500, 200);
    expect(sizeOf(s)).toBeLessThan(QUOTA_BYTES / 2);
  });

  it('korelasyon başlıkları hata başına sınırlıdır (8 ad × 128 karakter)', () => {
    const e = worstNetworkError(0);
    expect(sizeOf(e.responseHeaders)).toBeLessThan(2 * 1024);
  });

  const detailed = (id: number, body = 'g'.repeat(MAX_NETWORK_DETAIL_BODY_BYTES)): NetworkRequest => ({
    id: `req-${id}`, timestamp: new Date(1_000_000 + id).toISOString(), method: 'POST', status: 200, url: 'https://a.test/x',
    requestBody: body, responseBody: body, bodyCapture: { request: 'captured', response: 'captured' },
  });

  it('ayrıntılı kayıtta en büyük gövdeler ve en büyük tamponlar kotanın yarısını aşmaz', () => {
    const base = fullSession(500, 200);
    const s = boundSessionNetworkBodies({
      ...base,
      networkErrors: base.networkErrors.map((entry, i) => ({ ...entry, ...detailed(i), id: entry.id })),
      networkRequests: Array.from({ length: MAX_LIVE_NETWORK_REQUESTS }, (_, i) => detailed(i)),
    });
    expect(sizeOf(s)).toBeLessThan(QUOTA_BYTES / 2);
  });

  it('bütçe aşılınca en eski gövde bütün olarak düşer, seçilen çağrı korunur; bütçe içinde oturum değişmez', () => {
    const networkRequests = [1, 2, 3].map((id) => detailed(id, 'x'.repeat(10)));
    const s = { ...DEFAULT_SESSION_DATA, networkRequests, selectedNetworkRequestIds: ['req-1'] };
    expect(boundSessionNetworkBodies(s, 60)).toBe(s);
    expect(MAX_SESSION_NETWORK_BODY_CHARS).toBeGreaterThan(60);
    const [first, second, third] = boundSessionNetworkBodies(s, 45).networkRequests;
    expect(first).toEqual(networkRequests[0]);
    expect(second).toEqual({
      id: 'req-2', timestamp: networkRequests[1]!.timestamp, method: 'POST', status: 200, url: 'https://a.test/x',
      bodyCapture: { request: 'too-large', response: 'too-large' },
    });
    expect(third).toEqual(networkRequests[2]);
  });
});
