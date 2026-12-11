import { describe, expect, it } from 'vitest';
import {
  absoluteUrl,
  formatConsoleArgs,
  isAbortError,
  shouldInspectForGraphQl,
  stackFromArgs,
} from '../interceptor-utils.js';

describe('isAbortError — iptal edilen istekler hata değildir', () => {
  it('pozitif: DOMException AbortError ve name=AbortError olan hatalar', () => {
    expect(isAbortError(new DOMException('aborted', 'AbortError'))).toBe(true);
    expect(isAbortError(Object.assign(new Error('x'), { name: 'AbortError' }))).toBe(true);
  });
  it('negatif: gerçek ağ hatası ve TimeoutError iptal sayılmaz', () => {
    expect(isAbortError(new TypeError('Failed to fetch'))).toBe(false);
    expect(isAbortError(new DOMException('t', 'TimeoutError'))).toBe(false);
    expect(isAbortError('AbortError')).toBe(false);
  });
});

describe('absoluteUrl', () => {
  it('göreli yolu sayfa origin’iyle mutlaklaştırır; mutlak ve bozuk girdiyi korur', () => {
    expect(absoluteUrl('/api/x?a=1', 'https://shop.test/checkout')).toBe('https://shop.test/api/x?a=1');
    expect(absoluteUrl('https://b.test/y', 'https://shop.test/')).toBe('https://b.test/y');
    expect(absoluteUrl('http://[bozuk', 'https://shop.test/')).toBe('http://[bozuk');
  });
});

describe('shouldInspectForGraphQl — her JSON yanıtı okunmaz (performans)', () => {
  it('pozitif: JSON + POST veya graphql/gql/query yolu incelenir', () => {
    expect(shouldInspectForGraphQl('POST', 'https://a.test/api', 'application/json')).toBe(true);
    expect(shouldInspectForGraphQl('GET', 'https://a.test/graphql', 'application/json; charset=utf-8')).toBe(true);
    expect(shouldInspectForGraphQl('GET', 'https://a.test/v1/gql', 'application/json')).toBe(true);
  });
  it('negatif: GET JSON API, JSON olmayan içerik incelenmez', () => {
    expect(shouldInspectForGraphQl('GET', 'https://a.test/api/items', 'application/json')).toBe(false);
    expect(shouldInspectForGraphQl('POST', 'https://a.test/api', 'text/html')).toBe(false);
  });
});

describe('stackFromArgs', () => {
  it('ilk Error argümanının stack’ini sınırlayarak döndürür; Error yoksa undefined', () => {
    const err = new Error('boom');
    expect(stackFromArgs(['mesaj', err], 2000)).toContain('Error: boom');
    expect(stackFromArgs(['yalnız metin'], 2000)).toBeUndefined();
    expect(stackFromArgs([err], 10)?.length).toBeLessThanOrEqual(10);
  });
});

describe('formatConsoleArgs — sitenin console.error argümanları sınırlı biçimde metne çevrilir', () => {
  it('metin, sayı, hata ve düz nesne eskisi gibi okunur', () => {
    expect(formatConsoleArgs(['Ödeme', 42, new Error('Stok yok'), { stage: 'checkout', status: 503 }], 600))
      .toBe('Ödeme 42 Stok yok {"stage":"checkout","status":503}');
    expect(formatConsoleArgs([[1, 'a', null, { ok: true }]], 600)).toBe('[1,"a",null,{"ok":true}]');
  });

  it('getter ve toJSON çalıştırılmaz: sitenin beklemediği yan etki oluşmaz', () => {
    let calls = 0;
    const state = { id: 7, get heavy() { calls += 1; return 'x'; }, toJSON() { calls += 1; return 'gizli'; } };
    expect(formatConsoleArgs([state], 600)).toBe('{"id":7}');
    expect(calls).toBe(0);
  });

  it('dev nesnede iş sınırlıdır: çıktı kısa kalır, döngüsel referans ve derinlik çökertmez', () => {
    // Süre değil iş ölçülür (CI makinesinin hızına bağlı kalmasın): 200.000 alandan yalnızca ilk birkaçının değeri okunur
    const big = Object.fromEntries(Array.from({ length: 200_000 }, (_, i) => [`k${i}`, 'v'.repeat(50)]));
    let reads = 0;
    const counted = new Proxy(big, {
      getOwnPropertyDescriptor(target, key) {
        reads += 1;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    const text = formatConsoleArgs([counted], 600);
    expect(reads).toBeLessThan(100);
    expect(text.length).toBeLessThanOrEqual(600);
    const loop: Record<string, unknown> = { name: 'döngü' };
    loop.self = loop;
    expect(formatConsoleArgs([loop], 600)).toBe('{"name":"döngü","self":"[Circular]"}');
    expect(formatConsoleArgs([{ a: { b: { c: { d: { e: 1 } } } } }], 600)).toBe('{"a":{"b":{"c":{"d":"[…]"}}}}');
    expect(formatConsoleArgs(['x'.repeat(5000)], 600)).toHaveLength(600);
  });

  it('BigInt, Date ve tanımsız değer hata vermez', () => {
    expect(formatConsoleArgs([10n, new Date('2026-12-10T00:00:00.000Z'), undefined], 600))
      .toBe('10 "2026-12-10T00:00:00.000Z" undefined');
  });
});
