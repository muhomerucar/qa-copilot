import { describe, expect, it } from 'vitest';
import { extractCorrelationIds } from '../correlation.js';

describe('extractCorrelationIds', () => {
  it('pozitif: yanıt önce, istek sonra; ad büyük/küçük harf duyarsız', () => {
    const ids = extractCorrelationIds({
      responseHeaders: { 'X-Request-Id': 'r-1' },
      requestHeaders: { traceparent: 't-1' },
    });
    expect(ids).toEqual([
      { name: 'x-request-id', value: 'r-1' },
      { name: 'traceparent', value: 't-1' },
    ]);
  });

  it('aynı ad ve değer iki tarafta da varsa bir kez döner', () => {
    const ids = extractCorrelationIds({
      responseHeaders: { 'x-request-id': 'same' },
      requestHeaders: { 'X-REQUEST-ID': 'same' },
    });
    expect(ids).toHaveLength(1);
  });

  it('negatif: ilgisiz başlıklar ve boş değerler dışarıda kalır', () => {
    expect(
      extractCorrelationIds({
        responseHeaders: { 'content-type': 'json', 'x-request-id': ' ' },
        requestHeaders: { accept: '*/*' },
      }),
    ).toEqual([]);
    expect(extractCorrelationIds({})).toEqual([]);
  });
});
