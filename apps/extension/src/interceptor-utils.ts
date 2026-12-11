import { hasGraphQlErrors } from '@qa-copilot/core';

/**
 * page-interceptor için saf yardımcılar (DOM/chrome bağımlılığı yok → birim test edilebilir).
 * page-interceptor.js build sırasında bu dosyayı içine paketler.
 */

/** İptal edilen istek (AbortController, SPA rota değişimi) bir hata değildir; rapora girmez. */
export function isAbortError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: unknown }).name === 'AbortError';
}

/** Göreli URL'yi sayfa adresiyle mutlaklaştırır; çözülemezse olduğu gibi döner. */
export function absoluteUrl(url: string, base: string): string {
  try {
    return new URL(url, base).href;
  } catch {
    return url;
  }
}

/**
 * Her JSON yanıtı okumak maliyetlidir: yalnızca POST (tipik GraphQL) veya graphql/gql/query yollarındaki
 * JSON yanıtlar 200 OK içindeki GraphQL hataları için incelenir.
 */
export function shouldInspectForGraphQl(method: string, url: string, contentType: string): boolean {
  if (!contentType.toLowerCase().includes('json')) return false;
  return method.toUpperCase() === 'POST' || /graphql|\/gql\b|\/query\b/i.test(url);
}

export function responseHasGraphQlErrors(text: string): boolean {
  return hasGraphQlErrors(text);
}

/** console.error argümanları içindeki ilk Error'un stack'i (sınırlı). */
export function stackFromArgs(args: unknown[], maxChars: number): string | undefined {
  return stackFromError(args.find((arg) => arg instanceof Error), maxChars);
}

export function stackFromError(error: unknown, maxChars: number): string | undefined {
  if (error === null || typeof error !== 'object') return undefined;
  try {
    const { stack } = error as { stack?: unknown };
    return typeof stack === 'string' && stack ? stack.slice(0, maxChars) : undefined;
  } catch {
    return undefined;
  }
}

const FORMAT_MAX_DEPTH = 3;
const FORMAT_MAX_ITEMS = 20;

/**
 * Sitenin console.error argümanlarını sınırlı biçimde metne çevirir. `JSON.stringify` kullanılmaz: dev bir nesnede
 * sayfayı takar, getter ve toJSON çalıştırır. Burada yalnız kendi veri alanları okunur; derinlik, öğe sayısı ve
 * uzunluk sınırlıdır.
 */
export function formatConsoleArgs(args: unknown[], maxChars: number): string {
  let out = '';
  const push = (text: string) => { out += text.slice(0, Math.max(0, maxChars - out.length)); };
  const full = () => out.length >= maxChars;
  const seen = new WeakSet<object>();

  const walk = (value: unknown, depth: number): void => {
    if (full()) return;
    if (typeof value === 'string') return push(depth === 0 ? value : JSON.stringify(value.slice(0, maxChars)));
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return push(String(value));
    if (value === null) return push('null');
    if (typeof value !== 'object') return push(depth === 0 ? String(value === undefined ? 'undefined' : typeof value) : 'null');
    if (value instanceof Error) {
      let message = '';
      try { message = String(value.message); } catch { /* erişilemeyen mesaj */ }
      return push(depth === 0 ? message : JSON.stringify(message.slice(0, maxChars)));
    }
    if (value instanceof Date) {
      const time = value.getTime();
      return push(Number.isNaN(time) ? 'null' : `"${new Date(time).toISOString()}"`);
    }
    if (seen.has(value)) return push('"[Circular]"');
    if (depth > FORMAT_MAX_DEPTH) return push('"[…]"');
    seen.add(value);
    if (Array.isArray(value)) {
      push('[');
      for (let i = 0; i < value.length && i < FORMAT_MAX_ITEMS && !full(); i += 1) {
        if (i > 0) push(',');
        const item = Object.getOwnPropertyDescriptor(value, i);
        walk(item && 'value' in item ? item.value : null, depth + 1);
      }
      return push(']');
    }
    push('{');
    let count = 0;
    for (const key in value) {
      if (count >= FORMAT_MAX_ITEMS || full()) break;
      const field = Object.getOwnPropertyDescriptor(value, key);
      // Getter (erişimci) ve kalıtılan alan okunmaz; fonksiyon ve tanımsız değer JSON'daki gibi atlanır
      if (!field || !('value' in field) || field.value === undefined || typeof field.value === 'function' || typeof field.value === 'symbol') continue;
      if (count > 0) push(',');
      push(`${JSON.stringify(key)}:`);
      walk(field.value, depth + 1);
      count += 1;
    }
    push('}');
  };

  for (const arg of args) {
    if (full()) break;
    if (out) push(' ');
    try {
      walk(arg, 0);
    } catch {
      push('[okunamadı]');
    }
  }
  return out;
}
