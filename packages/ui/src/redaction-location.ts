import type { EvidenceBundle } from '@qa-copilot/core';

/**
 * Maskeleme motorunun ürettiği iç yolu (`networkErrors[0].requestHeaders (Authorization)`) testçi diline
 * çevirir (`Ağ hatası POST /api/checkout, istek başlığı (Authorization)`). Yol dilbilgisi
 * `packages/redaction/src/engine.ts` içindeki `redactEvidenceBundle` ve `reportExisting` tarafından üretilir.
 *
 * Bağlam olarak MASKELENMİŞ paket verilir (yöntem, yol ve dosya adı oradan okunur); ham paket verilmez.
 * Tanınmayan yol uydurulmaz, olduğu gibi döner.
 */
export type RedactionLocationContext = Pick<EvidenceBundle, 'networkErrors' | 'networkRequests' | 'files'>;

const NETWORK_FIELDS: Record<string, string> = {
  url: 'istek adresi',
  requestQuery: 'sorgu parametreleri',
  requestHeaders: 'istek başlığı',
  responseHeaders: 'yanıt başlığı',
  requestBody: 'istek gövdesi',
  responseBody: 'yanıt gövdesi',
  errorText: 'hata metni',
};
const NETWORK_REQUEST_FIELDS: Record<string, string> = { ...NETWORK_FIELDS, responsePreview: 'yanıt kesiti' };
const CONSOLE_FIELDS: Record<string, string> = { message: 'mesaj', source: 'kaynak adresi', stack: 'hata yığını' };
const STEP_FIELDS: Record<string, string> = { label: 'adım metni', target: 'tıklanan öğe', url: 'adres' };
const ENV_FIELDS: Record<string, string> = {
  os: 'işletim sistemi',
  browser: 'tarayıcı',
  device: 'cihaz',
  appVersion: 'uygulama sürümü',
  viewport: 'ekran boyutu',
};
const FILE_FIELDS: Record<string, string> = { name: 'dosya adı', contentText: 'içerik' };
/** Başlık adı taşıyan alanlar: kalan yol bir JSON alanı değil, başlığın adıdır. */
const HEADER_FIELDS = new Set(['requestHeaders', 'responseHeaders']);
/** İç içe yolda alan adı sayılmayan genel parçalar (HAR `{ name, value }`, metin kapları). */
const GENERIC_KEYS = new Set(['value', 'text']);
const MAX_PATH = 40;

/** `.a.b[2].c (Başlık)` / `?param` kuyruğunu ayrıştırır. */
function parseTail(tail: string): { field?: string; rest: string; header?: string; param?: string } {
  let rest = tail;
  let header: string | undefined;
  let param: string | undefined;
  const headerMatch = /^(.*?) \((.+)\)$/.exec(rest);
  if (headerMatch) {
    rest = headerMatch[1]!;
    header = headerMatch[2]!;
  }
  const q = rest.indexOf('?');
  if (q >= 0) {
    param = rest.slice(q + 1);
    rest = rest.slice(0, q);
  }
  const fieldMatch = /^\.([A-Za-z]+)(.*)$/.exec(rest);
  if (!fieldMatch) return { rest, ...(header ? { header } : {}), ...(param ? { param } : {}) };
  return {
    field: fieldMatch[1]!,
    rest: fieldMatch[2]!,
    ...(header ? { header } : {}),
    ...(param ? { param } : {}),
  };
}

/** İç içe yoldaki son anlamlı alan adı (dizi indeksi ve genel parçalar atlanır). */
function lastKey(path: string): string | undefined {
  const keys = path
    .replace(/\[\d+\]/g, '')
    .split('.')
    .filter((k) => k.length > 0);
  for (let i = keys.length - 1; i >= 0; i -= 1) {
    // HAR { name, value } çifti `headers(Cookie)` biçiminde gelir: alan, çiftin adıdır
    const named = /\(([^()]+)\)$/.exec(keys[i]!);
    if (named) return named[1];
    if (!GENERIC_KEYS.has(keys[i]!)) return keys[i];
  }
  return undefined;
}

function shortPath(url: string): string {
  let path: string;
  try {
    path = new URL(url, 'http://yer.invalid').pathname;
  } catch {
    path = url.split(/[?#]/)[0] ?? url;
  }
  return path.length > MAX_PATH ? `${path.slice(0, MAX_PATH - 1)}…` : path;
}

/** Alan + kuyruk: "istek başlığı (Authorization)", "istek adresi (token parametresi)", "istek gövdesi (email alanı)". */
function describeField(labels: Record<string, string>, tail: ReturnType<typeof parseTail>): string | null {
  if (!tail.field) return tail.rest === '' && !tail.param ? '' : null;
  const label = labels[tail.field];
  if (!label) return null;
  if (tail.header) return `${label} (${tail.header})`;
  if (tail.param) return `${label} (${tail.param} parametresi)`;
  if (HEADER_FIELDS.has(tail.field) && tail.rest.startsWith('.')) return `${label} (${tail.rest.slice(1)})`;
  const key = tail.rest ? lastKey(tail.rest) : undefined;
  return key ? `${label} (${key} alanı)` : label;
}

function join(source: string, field: string): string {
  return field ? `${source}, ${field}` : source;
}

export function describeRedactionLocation(location: string, context?: RedactionLocationContext): string {
  const indexed = /^(networkErrors|networkRequests|consoleErrors|steps|files)\[(\d+)\](.*)$/.exec(location);
  if (indexed) {
    const [, kind, idxText, tailText] = indexed;
    const idx = Number(idxText);
    const n = idx + 1;

    if (kind === 'networkErrors') {
      const ne = context?.networkErrors[idx];
      const source = ne ? `Ağ hatası ${ne.method} ${shortPath(ne.url)}` : `Ağ hatası ${n}`;
      const field = describeField(NETWORK_FIELDS, parseTail(tailText!));
      return field === null ? location : join(source, field);
    }
    if (kind === 'networkRequests') {
      const request = context?.networkRequests?.[idx];
      const source = request ? `Ağ isteği ${request.method} ${shortPath(request.url)}` : `Ağ isteği ${n}`;
      const field = describeField(NETWORK_REQUEST_FIELDS, parseTail(tailText!));
      return field === null ? location : join(source, field);
    }
    if (kind === 'consoleErrors') {
      const field = describeField(CONSOLE_FIELDS, parseTail(tailText!));
      return field === null ? location : join(`Konsol hatası ${n}`, field);
    }
    if (kind === 'steps') {
      // "Adım N" akıştaki ekran adıyla karışmasın diye adımın türü yazılır
      const field = describeField(STEP_FIELDS, parseTail(tailText!));
      return field === null ? location : join(`Yeniden üretme adımı ${n}`, field);
    }
    // files: içerik yolu `files[i](ad)` biçimindedir, ad maskelenmiş paketten gelir
    const named = /^\((.+?)\)(.*)$/.exec(tailText!);
    const fileName = named?.[1] ?? context?.files[idx]?.name;
    const source = fileName ? `Dosya ${fileName}` : `Dosya ${n}`;
    if (named) {
      const key = named[2] ? lastKey(named[2]) : undefined;
      return join(source, key ? `içerik (${key} alanı)` : 'içerik');
    }
    const field = describeField(FILE_FIELDS, parseTail(tailText!));
    return field === null ? location : join(source, field);
  }

  if (location === 'userNote') return 'Test notu';
  if (location.startsWith('environment.')) {
    const tail = parseTail(location.slice('environment'.length));
    if (tail.field === 'url' && tail.rest === '') {
      return tail.param ? `Sayfa adresi (${tail.param} parametresi)` : 'Sayfa adresi';
    }
    const field = describeField(ENV_FIELDS, tail);
    return field ? join('Ortam bilgisi', field) : location;
  }
  return location;
}
