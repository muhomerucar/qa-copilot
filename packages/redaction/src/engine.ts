import {
  FINDING_LINE_MAX,
  FINDING_PRECONDITIONS_MAX,
  FINDING_STEPS_MAX,
  MAX_NETWORK_DETAIL_BODY_BYTES,
  MAX_NETWORK_DETAIL_HEADERS,
  MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS,
  MAX_NETWORK_DETAIL_QUERY_CHARS,
  MAX_NETWORK_REQUEST_URL_CHARS,
  MAX_NETWORK_RESPONSE_PREVIEW_CHARS,
  networkRequestAddress,
  type EvidenceBundle,
  type FindingReproductionEdits,
} from '@qa-copilot/core';
import { isValidLuhn, isValidTckn, isValidTrIban } from './checksums.js';
import { REDACTION_CATEGORIES } from './categories.js';
import { PREVIOUSLY_MASKED_RULE } from './report.js';
import type {
  RedactionCategory,
  RedactionFinding,
  RedactionOptions,
  RedactionReport,
  RedactionResult,
} from './types.js';

const SENSITIVE_HEADER_KEYS = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-token',
  'x-csrf-token',
  'x-xsrf-token',
  'x-access-token',
]);

const SENSITIVE_JSON_KEYS = new Set([
  'password',
  'passwd',
  'pass',
  'pwd',
  'secret',
  'client_secret',
  'clientsecret',
  'token',
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'id_token',
  'idtoken',
  'api_key',
  'apikey',
  'private_key',
  'privatekey',
  'cvv',
  'cvc',
  'pin',
  'otp',
  'tckn',
  'tc_kimlik',
  'tckimlikno',
  'nationalid',
  'national_id',
  'iban',
  'cardnumber',
  'card_number',
  'ssn',
]);

const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'password',
  'pwd',
  'auth',
  'jwt',
  'session',
  'sessionid',
]);

/** Anahtar adı bu eklerden biriyle BİTİYORSA hassastır (userPassword, csrfToken…; tokenCount, author değil). */
const SENSITIVE_KEY_SUFFIX = 'password|passwd|secret|api[_-]?key|private[_-]?key|token|sifre|şifre|parola';
const SENSITIVE_KEY_SUFFIX_RE = new RegExp(`(?:${SENSITIVE_KEY_SUFFIX})$`, 'i');
/** Başlık adı '-' ile bölününce bu parçalardan birini içeriyorsa hassastır (x-amz-security-token, x-custom-auth). */
const SENSITIVE_HEADER_PARTS = new Set([
  'auth',
  'authorization',
  'authentication',
  'token',
  'secret',
  'cookie',
  'password',
  'credential',
  'session',
  'apikey',
]);

function isSensitiveHeaderName(name: string): boolean {
  const lower = name.toLowerCase();
  if (SENSITIVE_HEADER_KEYS.has(lower) || lower.includes('api-key')) return true;
  return lower.split('-').some((part) => SENSITIVE_HEADER_PARTS.has(part));
}

function isSensitiveJsonKey(key: string): boolean {
  return SENSITIVE_JSON_KEYS.has(key.toLowerCase()) || SENSITIVE_KEY_SUFFIX_RE.test(key);
}

const FULLY_REDACTED_RE = /^\[REDACTED:[A-Z0-9_]+_\d+\]$/i;
const MASK_LABEL_RE = /\[REDACTED:([A-Z0-9_]+)_\d+\]/gi;
const REDACTED_AUTH_HEADER_RE = /^(?:Bearer|Basic)\s+\[REDACTED:[A-Z0-9_]+_\d+\]$/i;

function isAlreadyRedactedValue(val: string): boolean {
  const trimmed = val.trim();
  return FULLY_REDACTED_RE.test(trimmed) || REDACTED_AUTH_HEADER_RE.test(trimmed);
}

const PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const API_KEY_RE = /\b(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,})\b/g;
/** Opak Bearer/Basic değeri; rakam, =+/ veya küçük→büyük harf geçişi şart ("Bearer authentication" gibi düz kelimeleri korur). */
const AUTH_SCHEME_RE = /\b([Bb]earer|[Bb]asic)(\s+)(?=[A-Za-z0-9._~+/=-]*(?:\d|[=+/]|[a-z][A-Z]))([A-Za-z0-9._~+/=-]{8,})/g;
/** cURL -u / --user kimlik bilgisi (yalnızca user:pass biçimi; "git push -u origin main" korunur). */
const CURL_USER_RE =
  /(^|[\s;|&])(-u|--user)(=|\s+)(?:'([^':\r\n]+:[^'\r\n]*)'|"([^":\r\n]+:[^"\r\n]*)"|([^\s;|&'":]+:[^\s;|&'"]*))/g;
/** cURL -b / --cookie çerez değeri (yalnızca key=val biçimi; "git checkout -b feat" ve "-b cookies.txt" korunur). */
const CURL_COOKIE_RE =
  /(^|[\s;|&])(-b|--cookie)(=|\s+)(?:'([^'\r\n]*=[^'\r\n]*)'|"([^"\r\n]*=[^"\r\n]*)"|([^\s;|&'"^]*=[^\s;|&'"]+)|\^"([^"\r\n]*?=[^"\r\n]*?)\^")/g;
/** cURL -H / --header hassas başlığı (X-Api-Key, Cookie, X-Custom-Auth vb.). */
const CURL_HEADER_RE =
  /(^|[\s;|&])(-H|--header)(=|\s+)(?:'([A-Za-z][A-Za-z0-9-]*)(\s*:\s*)([^'\r\n]+)'|"([A-Za-z][A-Za-z0-9-]*)(\s*:\s*)([^"\r\n]+)"|\^"([A-Za-z][A-Za-z0-9-]*)(\s*:\s*)([^"\r\n]+?)\^")/g;
/** Satır başında ham HTTP hassas başlığı (yalnızca kesin HTTP başlık adları: Cookie, X-Api-Key vb.). */
const RAW_SENSITIVE_HEADER_LINE_RE = /(^|[\r\n])([A-Za-z][A-Za-z0-9-]*)(\s*:\s*)([^\r\n]+)/g;
/**
 * password=xyz, password="my secret", password=\"escaped\", api_key='abc'; kapanış tırnağı olmayan değer (kesik log
 * satırı: password="abc def) satır sonuna kadar maskelenir. Başta '\' olan çıplak eşleşme reddedilir ki JSON bozulmasın.
 */
const KV_SECRET_RE = new RegExp(
  `\\b([\\w.-]{0,64}(?:${SENSITIVE_KEY_SUFFIX}|pwd))=(?:\\\\"([^"\\\\]+)\\\\"|"((?:[^"\\\\]|\\\\.)+)"|'((?:[^'\\\\]|\\\\.)+)'|"([^"\\r\\n]+)|'([^'\\r\\n]+)|([^&\\s"',;\\\\][^&\\s"',;]*))`,
  'gi',
);
/** Düz metne gömülü JSON: "password":"x" veya "pin": 1234 */
const EMBEDDED_SECRET_KEY = `(?:[\\w.-]{0,64}(?:${SENSITIVE_KEY_SUFFIX})|pwd|pass|cvv|cvc|pin|otp|tckn|iban|ssn)`;
const EMBEDDED_JSON_SECRET_RE = new RegExp(
  `("${EMBEDDED_SECRET_KEY}"\\s*:\\s*)("(?:[^"\\\\]|\\\\.)*"|\\d+)`,
  'gi',
);
/** Python/JS nesne yazımı: {'password': 'x'} */
const EMBEDDED_SQ_SECRET_RE = new RegExp(`('${EMBEDDED_SECRET_KEY}'\\s*:\\s*)('(?:[^'\\\\]|\\\\.)*')`, 'gi');
/** Windows cmd cURL gövdesindeki kaçışlı JSON: ^\^"sifre^\^":^\^"x^\^" */
const CMD_JSON_SECRET_RE = new RegExp(
  `(\\^\\\\\\^"${EMBEDDED_SECRET_KEY}\\^\\\\\\^"\\s*:\\s*\\^\\\\\\^")((?:(?!\\^\\\\\\^")[^\\r\\n])+)(\\^\\\\\\^")`,
  'gi',
);
/**
 * `password: x` / `DB_PASSWORD: x` (log ve YAML). İki nokta yalnızca parola ve sır anahtarlarında ayraç sayılır:
 * "Invalid token: please sign in" gibi düz cümleler bozulmaz. JSON'daki "password": zaten ayrı kuraldadır.
 */
const COLON_SECRET_RE =
  /\b([\w.-]{0,64}(?:password|passwd|pwd|secret|sifre|şifre|parola))(:[ \t]*)(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^\s"',;&]+))/gi;
/** XML/HTML öğesi: <sifre>x</sifre>, <ws:Token>x</ws:Token>. Kesik gövdede kapanış etiketi aranmaz. */
const MARKUP_SECRET_RE = new RegExp(
  `(<(?:[\\w-]{1,32}:)?${EMBEDDED_SECRET_KEY}(?:\\s[^<>]{0,256})?>(?:<!\\[CDATA\\[)?)([^<]+)`,
  'gi',
);
/** Değeri öznitelikte duran HTML alanı: <input type="password" value="x">, <meta name="csrf-token" content="x"> */
const MARKUP_FIELD_RE = /<(?:input|meta)\s[^<>]{1,2048}>/gi;
const MARKUP_FIELD_NAME_RE = /\s(type|name|id)\s{0,8}=\s{0,8}["']?([\w.:[\]-]{1,128})/gi;
const MARKUP_FIELD_VALUE_RE = /(\s(?:value|content)\s{0,8}=\s{0,8})(?:"([^"]+)"|'([^']+)'|([^\s"'>]+))/gi;
/** Kırpılmış / ham metin HAR içindeki {"name":"Cookie","value":"..."} çiftleri */
const HAR_NV_PAIR_RE = /("name"\s*:\s*"([^"\\]+)"\s*,\s*"value"\s*:\s*")((?:[^"\\]|\\.)+)(")/gi;
const HAR_VN_PAIR_RE = /("value"\s*:\s*")((?:[^"\\]|\\.)+)("\s*,\s*"name"\s*:\s*"([^"\\]+)")/gi;
const TR_IBAN_RE = /\bTR\d{2}(?:\s?[0-9A-Za-z]{4}){5}\s?[0-9A-Za-z]{2}\b/gi;
const CARD_CANDIDATE_RE = /\b(?:\d[\s-]?){13,19}\b/g;
const TCKN_CANDIDATE_RE = /\b[1-9]\d{10}\b/g;
/** `@` ya da yüzde kodlamalı `%40` (adres sorgusu, form gövdesi). */
const EMAIL_RE = /\b[A-Za-z0-9._%+-]{1,64}(?:@|%40)[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,24}\b/g;
/**
 * TR cep telefonu. Prefix'li (+90/0090/0) yazım ayraçlı ya da ayraçsız yakalanır.
 * Prefix'siz yazım YALNIZCA ayraçlıysa (532 123 45 67) yakalanır; ayraçsız 10 hane
 * sipariş/takip numarası olabileceği için bilinçli olarak maskelenmez.
 */
const PHONE_TR_RE =
  /(?<!\d)(?:(?:\+90|%2B90|0090|0)[\s+-]?5\d{2}[\s+-]?\d{3}[\s+-]?\d{2}[\s+-]?\d{2}|5\d{2}[\s+-]\d{3}[\s+-]\d{2}[\s+-]\d{2})(?!\d)/gi;

/** `%2B90+532+…` form yazımı, aynı numaranın düz yazımıyla aynı yer tutucuyu alsın. */
function normalizeEncodedPhone(raw: string): string {
  const v = raw.replace(/^%2B/i, '+');
  return v.charAt(0) + v.slice(1).replace(/\+/g, ' ');
}

const MAX_CUSTOM_PATTERN_LENGTH = 200;
const QUANTIFIED_MARK = '\u0001';

function hasVariableQuantifier(segment: string): boolean {
  if (/[+*]/.test(segment)) return true;
  const braceRe = /\{(\d+),(\d*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = braceRe.exec(segment)) !== null) {
    if (m[2] === '' || m[1] !== m[2]) return true;
  }
  return false;
}

function quantifierCanRepeatMultiple(q: string | undefined): boolean {
  if (!q) return false;
  if (q === '+' || q === '*') return true;
  const m = /^\{(\d+)(?:,(\d*))?\}$/.exec(q);
  if (!m) return false;
  const min = Number(m[1]);
  const maxStr = m[2];
  if (maxStr === undefined) return min > 1; // Sabit {n}: yalnızca n > 1 iken tekrarlar
  if (maxStr === '') return true; // {m,} üst sınırı yok
  return Number(maxStr) > 1;
}

/**
 * Özel regex kuralı için ReDoS (katastrofik backtracking) ön kontrolü.
 * - Karakter sınıfları ([...]) ve kaçış dizileri (\+) önce sadeleştirilir; böylece
 *   ([0-9+]){4,} gibi güvenli kurallar yanlışlıkla reddedilmez ve ([a-z)]+)+ atlatılamaz.
 * - Sabit tekrarlı {n} gruplar (ör. (\d{4}-){3}\d{4}) sıfır backtracking ürettiği için kabul edilir;
 *   değişken niceleyici içeren bir grubun birden fazla tekrarlanması ((a+)+, (a+){10}, (a{1,5})+) reddedilir.
 * - 50 grup sınırını aşan desenler kapalı-güvenli (fail-closed) olarak reddedilir.
 * Sınırlama: örtüşen alternasyonlar ((a|a)*) yakalanmaz; bu bir ön filtredir, tam bir ispat değildir.
 */
export function isSafeCustomPattern(pattern: string): boolean {
  if (pattern.length > MAX_CUSTOM_PATTERN_LENGTH) return false;
  let p = pattern.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
  for (let i = 0; i < 50; i++) {
    const m = /\(([^()]*)\)([+*]|\{\d+(?:,\d*)?\})?/.exec(p);
    if (!m) break;
    const inner = m[1] ?? '';
    const outer = m[2];
    const innerVariable = hasVariableQuantifier(inner) || inner.includes(QUANTIFIED_MARK);
    if (innerVariable && quantifierCanRepeatMultiple(outer)) return false;
    const becomesVariable = innerVariable || (outer !== undefined && hasVariableQuantifier(outer));
    const replacement = becomesVariable ? QUANTIFIED_MARK : 'x';
    p = p.slice(0, m.index) + replacement + p.slice(m.index + m[0].length);
  }
  if (/\([^()]*\)/.test(p)) return false; // 50+ grup varsa fail-closed reddet
  return true;
}

function safePreview(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 6) return '***';
  return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`;
}

/**
 * Oturum boyunca tutarlı yer tutucular ([REDACTED:EMAIL_1] vb.) üreten ve
 * denetim raporunu toplayan bellek-içi kasa.
 */
class PlaceholderVault {
  private readonly valueMap = new Map<string, string>();
  private readonly prefixCounters = new Map<string, number>();
  private readonly byCategory = new Map<string, number>();
  private readonly findings: RedactionFinding[] = [];

  redact(
    rawValue: string,
    category: RedactionCategory,
    prefix: string,
    location: string,
    ruleName: string,
  ): string {
    const mapKey = `${prefix}::${rawValue}`;
    let placeholder = this.valueMap.get(mapKey);

    if (!placeholder) {
      const next = (this.prefixCounters.get(prefix) ?? 0) + 1;
      this.prefixCounters.set(prefix, next);
      placeholder = `[REDACTED:${prefix}_${next}]`;
      this.valueMap.set(mapKey, placeholder);
    }

    this.byCategory.set(category, (this.byCategory.get(category) ?? 0) + 1);
    this.findings.push({
      id: `red-${this.findings.length + 1}`,
      category,
      placeholder,
      location,
      ruleName,
      previewMasked: safePreview(rawValue),
    });

    return placeholder;
  }

  toReport(): RedactionReport {
    return {
      totalRedactions: this.findings.length,
      byCategory: Object.fromEntries(this.byCategory.entries()),
      findings: [...this.findings],
    };
  }

  reportExisting(value: unknown, location = ''): void {
    if (typeof value === 'string') {
      for (const [placeholder, prefix] of value.matchAll(MASK_LABEL_RE)) {
        const category = prefix === 'QUERY_SECRET' ? 'JSON_SECRET' : REDACTION_CATEGORIES.find((entry) => entry === prefix) ?? 'CUSTOM';
        this.byCategory.set(category, (this.byCategory.get(category) ?? 0) + 1);
        this.findings.push({
          id: `red-${this.findings.length + 1}`,
          category,
          placeholder,
          location,
          ruleName: PREVIOUSLY_MASKED_RULE,
          previewMasked: placeholder,
        });
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, idx) => this.reportExisting(item, `${location}[${idx}]`));
    } else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        if (key !== 'dataUrl') this.reportExisting(item, location ? `${location}.${key}` : key);
      }
    }
  }
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Kodlanmış yolu maskelerken ayraçları yolun parçası olarak tut. */
function decodeNetworkRequestAddress(address: string): string {
  return address.replace(/(?:%[0-9a-f]{2})+/gi, (encoded) => {
    const decoded = safeDecode(encoded);
    return decoded === encoded ? encoded : decoded.replace(/[/?#%\\\s\x00-\x1f]/g, encodeURIComponent);
  });
}

/**
 * Yalnızca hassas sorgu parametresinin DEĞERİNİ değiştirir; diğer parametrelerin ham
 * kodlaması (%26, %C3%A7 …) ve #fragment aynen korunur.
 */
function redactUrlQueryInternal(url: string, vault: PlaceholderVault, location: string): string {
  const hashIdx = url.indexOf('#');
  const beforeHash = hashIdx < 0 ? url : url.slice(0, hashIdx);
  const hash = hashIdx < 0 ? '' : url.slice(hashIdx);
  const qIdx = beforeHash.indexOf('?');
  if (qIdx < 0) return url;

  let mutated = false;
  const pairs = beforeHash
    .slice(qIdx + 1)
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq < 0) return pair;
      const rawKey = pair.slice(0, eq);
      const key = safeDecode(rawKey);
      const val = safeDecode(pair.slice(eq + 1));
      const sensitiveKey =
        SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) || SENSITIVE_KEY_SUFFIX_RE.test(key);
      if (!sensitiveKey || val.trim().length === 0 || isAlreadyRedactedValue(val)) return pair;
      mutated = true;
      const placeholder = vault.redact(
        val,
        'JSON_SECRET',
        'QUERY_SECRET',
        `${location}?${key}`,
        'Adresteki gizli değer',
      );
      return `${rawKey}=${placeholder}`;
    });

  return mutated ? `${beforeHash.slice(0, qIdx + 1)}${pairs.join('&')}${hash}` : url;
}

function redactTextInternal(
  input: string,
  vault: PlaceholderVault,
  options: RedactionOptions,
  location: string,
): string {
  if (!input) return input;
  let out = input;

  // 1. Private Key blokları
  out = out.replace(PRIVATE_KEY_RE, (m) =>
    vault.redact(m, 'PRIVATE_KEY', 'PRIVATE_KEY', location, 'Özel şifreleme anahtarı'),
  );

  // 2. JWT token'ları
  if (options.enableBuiltinJwt !== false) {
    out = out.replace(JWT_RE, (m) => vault.redact(m, 'JWT', 'JWT', location, 'Oturum belirteci (JWT)'));
  }

  // 3. Bilinen API Key prefix'leri
  out = out.replace(API_KEY_RE, (m) =>
    vault.redact(m, 'API_KEY', 'API_KEY', location, 'API anahtarı'),
  );

  // 3b. Opak Bearer/Basic token, cURL -u/-b/-H ve satır başı ham HTTP hassas başlıkları
  out = out.replace(AUTH_SCHEME_RE, (_m, scheme: string, ws: string, tok: string) =>
    `${scheme}${ws}${vault.redact(tok, 'HEADER_SECRET', 'HEADER_SECRET', location, `Kimlik bilgisi (${scheme.charAt(0).toUpperCase()}${scheme.slice(1)})`)}`,
  );
  out = out.replace(
    CURL_USER_RE,
    (
      m,
      lead: string,
      flag: string,
      sep: string,
      sq: string | undefined,
      dq: string | undefined,
      bare: string | undefined,
    ) => {
      const val = sq ?? dq ?? bare ?? '';
      if (!val || val.includes('[REDACTED:')) return m;
      const ph = vault.redact(val, 'HEADER_SECRET', 'HEADER_SECRET', location, 'Kullanıcı adı ve parola (cURL)');
      if (sq !== undefined) return `${lead}${flag}${sep}'${ph}'`;
      if (dq !== undefined) return `${lead}${flag}${sep}"${ph}"`;
      return `${lead}${flag}${sep}${ph}`;
    },
  );
  out = out.replace(
    CURL_COOKIE_RE,
    (
      m,
      lead: string,
      flag: string,
      sep: string,
      sq: string | undefined,
      dq: string | undefined,
      bare: string | undefined,
      cq: string | undefined,
    ) => {
      const val = sq ?? dq ?? bare ?? cq ?? '';
      if (!val || val.includes('[REDACTED:')) return m;
      const ph = vault.redact(val, 'HEADER_SECRET', 'HEADER_SECRET', location, 'Çerez (cURL)');
      if (sq !== undefined) return `${lead}${flag}${sep}'${ph}'`;
      if (dq !== undefined) return `${lead}${flag}${sep}"${ph}"`;
      if (cq !== undefined) return `${lead}${flag}${sep}^"${ph}^"`;
      return `${lead}${flag}${sep}${ph}`;
    },
  );
  out = out.replace(
    CURL_HEADER_RE,
    (
      m,
      lead: string,
      flag: string,
      sep: string,
      sName: string | undefined,
      sColon: string | undefined,
      sVal: string | undefined,
      dName: string | undefined,
      dColon: string | undefined,
      dVal: string | undefined,
      cName: string | undefined,
      cColon: string | undefined,
      cVal: string | undefined,
    ) => {
      const name = sName ?? dName ?? cName ?? '';
      const colon = sColon ?? dColon ?? cColon ?? ': ';
      const val = sVal ?? dVal ?? cVal ?? '';
      if (!name || !isSensitiveHeaderName(name) || !val.trim() || val.includes('[REDACTED:')) return m;
      const ph = vault.redact(val.trim(), 'HEADER_SECRET', 'HEADER_SECRET', location, `Gizli başlık değeri (${name})`);
      if (sName !== undefined) return `${lead}${flag}${sep}'${name}${colon}${ph}'`;
      if (cName !== undefined) return `${lead}${flag}${sep}^"${name}${colon}${ph}^"`;
      return `${lead}${flag}${sep}"${name}${colon}${ph}"`;
    },
  );
  out = out.replace(
    RAW_SENSITIVE_HEADER_LINE_RE,
    (m, lead: string, name: string, colon: string, val: string) => {
      if (!SENSITIVE_HEADER_KEYS.has(name.toLowerCase()) || !val.trim() || val.includes('[REDACTED:')) {
        return m;
      }
      const ph = vault.redact(val.trim(), 'HEADER_SECRET', 'HEADER_SECRET', location, `Gizli başlık değeri (${name})`);
      return `${lead}${name}${colon}${ph}`;
    },
  );

  // 3c. key=value (JSON-kaçışlı, tırnaklı veya çıplak), gömülü JSON ve kırpılmış HAR name/value sırları
  out = out.replace(
    KV_SECRET_RE,
    (
      m,
      key: string,
      escDq: string | undefined,
      dq: string | undefined,
      sq: string | undefined,
      dqOpen: string | undefined,
      sqOpen: string | undefined,
      bare: string | undefined,
    ) => {
      const val = escDq ?? dq ?? sq ?? dqOpen ?? sqOpen ?? bare ?? '';
      if (!val || val.includes('[REDACTED:')) return m;
      const placeholder = vault.redact(
        val,
        'JSON_SECRET',
        'JSON_SECRET',
        location,
        `Gizli değer (${key})`,
      );
      if (escDq !== undefined) return `${key}=\\"${placeholder}\\"`;
      if (dq !== undefined) return `${key}="${placeholder}"`;
      if (sq !== undefined) return `${key}='${placeholder}'`;
      if (dqOpen !== undefined) return `${key}="${placeholder}`; // kapanış tırnağı yok: eklenmez
      if (sqOpen !== undefined) return `${key}='${placeholder}`;
      return `${key}=${placeholder}`;
    },
  );
  out = out.replace(EMBEDDED_JSON_SECRET_RE, (m, head: string, val: string) => {
    if (val === '""' || val.includes('[REDACTED:')) return m;
    const raw = val.startsWith('"') ? val.slice(1, -1) : val;
    return `${head}"${vault.redact(raw, 'JSON_SECRET', 'JSON_SECRET', location, 'Gizli alan değeri')}"`;
  });
  out = out.replace(EMBEDDED_SQ_SECRET_RE, (m, head: string, val: string) => {
    if (val === "''" || val.includes('[REDACTED:')) return m;
    return `${head}'${vault.redact(val.slice(1, -1), 'JSON_SECRET', 'JSON_SECRET', location, 'Gizli alan değeri')}'`;
  });
  if (out.includes('<')) {
    out = out.replace(MARKUP_SECRET_RE, (m, head: string, val: string) => {
      if (!val.trim() || val.includes('[REDACTED:')) return m;
      const raw = val.endsWith(']]>') ? val.slice(0, -3) : val;
      return `${head}${vault.redact(raw, 'JSON_SECRET', 'JSON_SECRET', location, 'Gizli alan değeri')}${val.slice(raw.length)}`;
    });
    out = out.replace(MARKUP_FIELD_RE, (field) => {
      const sensitive = [...field.matchAll(MARKUP_FIELD_NAME_RE)].some(([, attribute, name]) => (
        attribute!.toLowerCase() === 'type' ? name!.toLowerCase() === 'password' : isSensitiveJsonKey(name!)
      ));
      return sensitive ? field.replace(MARKUP_FIELD_VALUE_RE, (m, head: string, dq?: string, sq?: string, bare?: string) => {
        const val = dq ?? sq ?? bare ?? '';
        if (!val || val.includes('[REDACTED:')) return m;
        const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : '';
        return `${head}${quote}${vault.redact(val, 'JSON_SECRET', 'JSON_SECRET', location, 'Gizli alan değeri')}${quote}`;
      }) : field;
    });
  }
  out = out.replace(CMD_JSON_SECRET_RE, (m, head: string, val: string, tail: string) => {
    if (val.includes('[REDACTED:')) return m;
    return `${head}${vault.redact(val, 'JSON_SECRET', 'JSON_SECRET', location, 'Gizli alan değeri')}${tail}`;
  });
  out = out.replace(
    COLON_SECRET_RE,
    (m, key: string, sep: string, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
      const val = dq ?? sq ?? bare ?? '';
      if (!val || val.includes('[REDACTED:')) return m;
      const ph = vault.redact(val, 'JSON_SECRET', 'JSON_SECRET', location, `Gizli değer (${key})`);
      if (dq !== undefined) return `${key}${sep}"${ph}"`;
      if (sq !== undefined) return `${key}${sep}'${ph}'`;
      return `${key}${sep}${ph}`;
    },
  );
  out = out.replace(HAR_NV_PAIR_RE, (m, head: string, name: string, val: string, tail: string) => {
    if ((!isSensitiveHeaderName(name) && !isSensitiveJsonKey(name)) || val.includes('[REDACTED:')) return m;
    const isHdr = isSensitiveHeaderName(name);
    const ph = vault.redact(
      val,
      isHdr ? 'HEADER_SECRET' : 'JSON_SECRET',
      isHdr ? 'HEADER_SECRET' : 'JSON_SECRET',
      location,
      isHdr ? `Gizli başlık değeri (${name})` : `Gizli değer (${name})`,
    );
    return `${head}${ph}${tail}`;
  });
  out = out.replace(HAR_VN_PAIR_RE, (m, head: string, val: string, tail: string, name: string) => {
    if ((!isSensitiveHeaderName(name) && !isSensitiveJsonKey(name)) || val.includes('[REDACTED:')) return m;
    const isHdr = isSensitiveHeaderName(name);
    const ph = vault.redact(
      val,
      isHdr ? 'HEADER_SECRET' : 'JSON_SECRET',
      isHdr ? 'HEADER_SECRET' : 'JSON_SECRET',
      location,
      isHdr ? `Gizli başlık değeri (${name})` : `Gizli değer (${name})`,
    );
    return `${head}${ph}${tail}`;
  });

  // 4. Türkiye IBAN (Mod-97 checksum doğrulamalı)
  if (options.enableBuiltinIban !== false) {
    out = out.replace(TR_IBAN_RE, (m) =>
      isValidTrIban(m) ? vault.redact(m, 'IBAN', 'IBAN', location, 'IBAN') : m,
    );
  }

  // 5. Kredi Kartı (Luhn doğrulamalı)
  if (options.enableBuiltinCreditCard !== false) {
    out = out.replace(CARD_CANDIDATE_RE, (m) => {
      const digits = m.replace(/[\s-]+/g, '');
      if (digits.length < 13 || digits.length > 19) return m;
      return isValidLuhn(digits)
        ? vault.redact(digits, 'CREDIT_CARD', 'CREDIT_CARD', location, 'Kart numarası')
        : m;
    });
  }

  // 6. TCKN (10-11. hane checksum doğrulamalı)
  if (options.enableBuiltinTckn !== false) {
    out = out.replace(TCKN_CANDIDATE_RE, (m) =>
      isValidTckn(m) ? vault.redact(m, 'TCKN', 'TCKN', location, 'TC kimlik numarası') : m,
    );
  }

  // 7. E-posta
  if (options.enableBuiltinEmail !== false) {
    out = out.replace(EMAIL_RE, (m) =>
      vault.redact(m.replace(/%40/i, '@').toLowerCase(), 'EMAIL', 'EMAIL', location, 'E-posta adresi'),
    );
  }

  // 8. TR Telefon
  if (options.enableBuiltinPhoneTr !== false) {
    out = out.replace(PHONE_TR_RE, (m) =>
      vault.redact(normalizeEncodedPhone(m), 'PHONE_TR', 'PHONE_TR', location, 'Telefon numarası'),
    );
  }

  // 9. Ekip Özel Regex Kuralları (geçersiz regex motoru çökertmez)
  if (options.customRules && options.customRules.length > 0) {
    for (const rule of options.customRules) {
      if (!isSafeCustomPattern(rule.pattern)) continue; // ReDoS riski: kural atlanır
      try {
        const re = new RegExp(rule.pattern, 'g');
        out = out.split(/(\[REDACTED:[A-Z0-9_]+_\d+\])/gi).map((part, idx) => idx % 2 === 1
          ? part
          : part.replace(re, (m) => vault.redact(m, 'CUSTOM', rule.placeholderPrefix, location, `Özel kural: ${rule.name}`)),
        ).join('');
      } catch {
        // Geçersiz özel regex sessizce atlanır; yerleşik güvenlik kuralları kesintisiz çalışır
      }
    }
  }

  return out;
}

function redactHeadersInternal(
  headers: Record<string, string>,
  vault: PlaceholderVault,
  options: RedactionOptions,
  location: string,
): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, val] of Object.entries(headers)) {
    if (isSensitiveHeaderName(key)) {
      sanitized[key] = isAlreadyRedactedValue(val)
        ? val
        : vault.redact(
            val,
            'HEADER_SECRET',
            'HEADER_SECRET',
            `${location} (${key})`,
            'Gizli başlık değeri',
          );
    } else {
      sanitized[key] = redactTextInternal(val, vault, options, `${location} (${key})`);
    }
  }
  return sanitized;
}

function redactValueInternal(
  value: unknown,
  vault: PlaceholderVault,
  options: RedactionOptions,
  location: string,
): unknown {
  if (typeof value === 'string') {
    return redactTextInternal(value, vault, options, location);
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) => redactValueInternal(item, vault, options, `${location}[${idx}]`));
  }
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    // HAR headers/cookies/queryString nesneleri: { name: "Cookie", value: "..." }
    const harName = typeof rec.name === 'string' ? rec.name : undefined;
    const inCookiesArray = /(?:^|\.)cookies(?:\[\d+\])?$/i.test(location);
    const harValueIsSensitive =
      harName !== undefined &&
      (inCookiesArray || isSensitiveHeaderName(harName) || isSensitiveJsonKey(harName));

    for (const [key, val] of Object.entries(rec)) {
      const nextLoc = `${location}.${key}`;
      if (
        key === 'value' &&
        harValueIsSensitive &&
        (typeof val === 'string' || typeof val === 'number') &&
        String(val).trim().length > 0
      ) {
        const strVal = String(val);
        if (isAlreadyRedactedValue(strVal)) {
          out[key] = val;
        } else {
          const isHdr = inCookiesArray || (harName !== undefined && isSensitiveHeaderName(harName));
          out[key] = vault.redact(
            strVal,
            isHdr ? 'HEADER_SECRET' : 'JSON_SECRET',
            isHdr ? 'HEADER_SECRET' : 'JSON_SECRET',
            `${location}(${harName})`,
            isHdr ? 'Gizli başlık değeri' : 'Gizli alan değeri',
          );
        }
      } else if (isSensitiveJsonKey(key) && (typeof val === 'string' || typeof val === 'number')) {
        const strVal = String(val);
        out[key] = isAlreadyRedactedValue(strVal)
          ? val
          : vault.redact(
              strVal,
              'JSON_SECRET',
              'JSON_SECRET',
              nextLoc,
              'Gizli alan değeri',
            );
      } else {
        out[key] = redactValueInternal(val, vault, options, nextLoc);
      }
    }
    return out;
  }
  return value;
}

function redactBodyString(
  body: string,
  vault: PlaceholderVault,
  options: RedactionOptions,
  location: string,
): string {
  const trimmed = body.trim();
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const cleaned = redactValueInternal(parsed, vault, options, location);
      return JSON.stringify(cleaned);
    } catch {
      // Geçerli JSON değilse metin katmanından geçir
    }
  }
  return redactTextInternal(body, vault, options, location);
}

/** Formdaki kodlanmış ve yinelenen alanları değerlerini kaybetmeden maskeler. */
function redactFormBody(body: string, vault: PlaceholderVault, options: RedactionOptions, location: string): string {
  const masked = new URLSearchParams();
  for (const [name, value] of new URLSearchParams(body)) {
    const sensitive = name.split(/[.\[\]]+/).some((part) =>
      isSensitiveJsonKey(part) || isSensitiveHeaderName(part) || SENSITIVE_QUERY_KEYS.has(part.toLowerCase())
      || part.toLowerCase() === 'one-time-code',
    );
    const next = sensitive && value && !isAlreadyRedactedValue(value)
      ? vault.redact(value, 'JSON_SECRET', 'JSON_SECRET', location, 'Gizli form alanı')
      : redactTextInternal(value, vault, options, location);
    masked.append(redactTextInternal(name, vault, options, location), next);
  }
  // Yer tutucular görüntüde ve gizlilik raporunda aynı yazımla kalsın.
  return masked.toString().replace(/%5BREDACTED%3A([A-Z0-9_]+_\d+)%5D/gi, '[REDACTED:$1]');
}

/** Düz metni tüm etkin PII/secret kurallarıyla maskeler. */
export function redactText(text: string, options: RedactionOptions = {}): RedactionResult<string> {
  const vault = new PlaceholderVault();
  const sanitized = redactTextInternal(text, vault, options, 'text');
  return { sanitized, report: vault.toReport() };
}

/** Çok satırlı sırlar için tüm metni maskeledikten sonra boş olmayan satırları ayırır. */
export function redactTextLines(text: string, options: RedactionOptions = {}): string[] {
  return nonEmptyLines(redactText(text, options).sanitized);
}

function nonEmptyLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
}

/** Mevcut taslak düzenlemelerine etkin maskeleme kurallarını rapor sınırları içinde uygular. */
export function redactFindingReproduction(
  edits: FindingReproductionEdits,
  options: RedactionOptions = {},
): RedactionResult<FindingReproductionEdits> {
  const vault = new PlaceholderVault();
  if (options.reportPreviouslyMasked) vault.reportExisting(edits);

  const mask = (lines: string[], maxLines: number, field: string) => nonEmptyLines(redactTextInternal(lines.join('\n'), vault, options, field))
    .slice(0, maxLines)
    .map((line) => line.length > FINDING_LINE_MAX ? `${line.slice(0, FINDING_LINE_MAX - 1)}…` : line);
  const steps = edits.stepsToReproduce && mask(edits.stepsToReproduce, FINDING_STEPS_MAX, 'stepsToReproduce');
  const sanitized: FindingReproductionEdits = {
    ...(edits.preconditions ? { preconditions: mask(edits.preconditions, FINDING_PRECONDITIONS_MAX, 'preconditions') } : {}),
    ...(steps?.length ? { stepsToReproduce: steps } : {}),
  };
  return { sanitized, report: vault.toReport() };
}

/** HTTP başlık haritasını yapısal ve desen katmanlarıyla maskeler. */
export function redactHeaders(
  headers: Record<string, string>,
  options: RedactionOptions = {},
): RedactionResult<Record<string, string>> {
  const vault = new PlaceholderVault();
  const sanitized = redactHeadersInternal(headers, vault, options, 'headers');
  return { sanitized, report: vault.toReport() };
}

type NetworkTextFields = Pick<EvidenceBundle['networkErrors'][number],
  'requestQuery' | 'requestHeaders' | 'responseHeaders' | 'requestBody' | 'responseBody' | 'bodyCapture'>;

function boundNetworkDetails<T extends NetworkTextFields>(entry: T): T {
  if (!entry.bodyCapture) return entry;
  const bodyCapture = { ...entry.bodyCapture };
  const next = { ...entry, bodyCapture };
  if (next.requestQuery && next.requestQuery.length > MAX_NETWORK_DETAIL_QUERY_CHARS) delete next.requestQuery;
  for (const [side, field] of [['request', 'requestBody'], ['response', 'responseBody']] as const) {
    const value = next[field];
    if (value && (value.length > MAX_NETWORK_DETAIL_BODY_BYTES || new TextEncoder().encode(value).length > MAX_NETWORK_DETAIL_BODY_BYTES)) {
      delete next[field];
      bodyCapture[side] = 'too-large';
    }
  }
  for (const field of ['requestHeaders', 'responseHeaders'] as const) {
    if (!next[field]) continue;
    const headers = Object.entries(next[field])
      .filter(([name, value]) => /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,96}$/.test(name) && value.length <= MAX_NETWORK_DETAIL_HEADER_VALUE_CHARS)
      .slice(0, MAX_NETWORK_DETAIL_HEADERS);
    if (headers.length) next[field] = Object.fromEntries(headers);
    else delete next[field];
  }
  return next;
}

function redactNetworkTextFields<T extends NetworkTextFields>(
  entry: T, vault: PlaceholderVault, options: RedactionOptions, location: string,
): T {
  const next = { ...entry };
  if (entry.requestQuery) next.requestQuery = redactFormBody(entry.requestQuery, vault, options, `${location}.requestQuery`);
  if (entry.requestHeaders) next.requestHeaders = redactHeadersInternal(entry.requestHeaders, vault, options, `${location}.requestHeaders`);
  if (entry.responseHeaders) next.responseHeaders = redactHeadersInternal(entry.responseHeaders, vault, options, `${location}.responseHeaders`);
  if (entry.requestBody) {
    const mask = entry.bodyCapture?.requestForm ? redactFormBody : redactBodyString;
    next.requestBody = mask(entry.requestBody, vault, options, `${location}.requestBody`);
  }
  if (entry.responseBody) {
    const mask = entry.bodyCapture?.responseForm ? redactFormBody : redactBodyString;
    next.responseBody = mask(entry.responseBody, vault, options, `${location}.responseBody`);
  }
  return boundNetworkDetails(next);
}

/** Canlı ağ ayrıntılarında metin ve başlık değerlerine aynı maskeleme kuralları uygulanır. */
export function redactNetworkDetails<T extends NetworkTextFields>(entry: T, options: RedactionOptions = {}): T {
  return redactNetworkTextFields(entry, new PlaceholderVault(), options, 'network');
}

/** İç içe JSON / JS nesnesini mutasyona uğratmadan (immutable) maskeler. */
export function redactObject<T>(obj: T, options: RedactionOptions = {}): RedactionResult<T> {
  const vault = new PlaceholderVault();
  const sanitized = redactValueInternal(obj, vault, options, 'root') as T;
  return { sanitized, report: vault.toReport() };
}

/**
 * Tüm EvidenceBundle paketini tek paylaşımlı yer tutucu kasasıyla uçtan uca maskeler.
 * Orijinal girdi nesnesi değiştirilmez; Privacy Gate için eksiksiz denetim raporu üretilir.
 */
export function redactEvidenceBundle(
  bundle: EvidenceBundle,
  options: RedactionOptions = {},
): RedactionResult<EvidenceBundle> {
  const vault = new PlaceholderVault();
  if (options.reportPreviouslyMasked) vault.reportExisting(bundle);

  const sanitizedEnv = { ...bundle.environment };
  for (const key of [
    'os',
    'browser',
    'device',
    'appVersion',
    'viewport',
    'pageTitle',
    'moduleName',
    'dialogTitle',
  ] as const) {
    const value = sanitizedEnv[key];
    if (value) sanitizedEnv[key] = redactTextInternal(value, vault, options, `environment.${key}`);
  }
  if (sanitizedEnv.url) {
    sanitizedEnv.url = redactTextInternal(
      redactUrlQueryInternal(sanitizedEnv.url, vault, 'environment.url'),
      vault,
      options,
      'environment.url',
    );
  }

  const sanitized: EvidenceBundle = {
    ...bundle,
    environment: sanitizedEnv,
    steps: bundle.steps.map((step, idx) => {
      const next = {
        ...step,
        label: redactTextInternal(step.label, vault, options, `steps[${idx}].label`),
      };
      if (step.target) next.target = redactTextInternal(step.target, vault, options, `steps[${idx}].target`);
      if (step.url) {
        next.url = redactTextInternal(
          redactUrlQueryInternal(step.url, vault, `steps[${idx}].url`),
          vault,
          options,
          `steps[${idx}].url`,
        );
      }
      return next;
    }),
    networkErrors: bundle.networkErrors.map((ne, idx) => {
      const loc = `networkErrors[${idx}]`;
      const next = redactNetworkTextFields({
        ...ne,
        url: redactTextInternal(redactUrlQueryInternal(ne.url, vault, `${loc}.url`), vault, options, `${loc}.url`),
      }, vault, options, loc);
      if (ne.errorText) {
        next.errorText = redactTextInternal(ne.errorText, vault, options, `${loc}.errorText`);
      }
      return next;
    }),
    ...(bundle.networkRequests ? {
      networkRequests: bundle.networkRequests.map((request, index) => {
        const location = `networkRequests[${index}]`;
        const address = networkRequestAddress(request.url) ?? redactUrlQueryInternal(request.url, vault, `${location}.url`);
        const decoded = decodeNetworkRequestAddress(address);
        const masked = redactTextInternal(decoded, vault, options, `${location}.url`);
        return {
          ...redactNetworkTextFields(request, vault, options, location),
          url: (masked === decoded ? address : masked).slice(0, MAX_NETWORK_REQUEST_URL_CHARS),
          ...(request.responsePreview ? {
            responsePreview: redactBodyString(request.responsePreview, vault, options, `${location}.responsePreview`)
              .slice(0, MAX_NETWORK_RESPONSE_PREVIEW_CHARS),
          } : {}),
        };
      }),
    } : {}),
    // Performans kanıtı (docs/15): adresler ve LCP öğe tanımı diğer kanıtlarla aynı maskelemeden geçer
    ...(bundle.performance ? {
      performance: {
        pages: bundle.performance.pages.map((page, idx) => {
          const loc = `performance.pages[${idx}]`;
          return {
            ...page,
            url: redactTextInternal(redactUrlQueryInternal(page.url, vault, `${loc}.url`), vault, options, `${loc}.url`),
            ...(page.lcpElement ? { lcpElement: redactTextInternal(page.lcpElement, vault, options, `${loc}.lcpElement`) } : {}),
            ...(page.inpTarget ? { inpTarget: redactTextInternal(page.inpTarget, vault, options, `${loc}.inpTarget`) } : {}),
          };
        }),
        slowRequests: bundle.performance.slowRequests.map((request, idx) => {
          const loc = `performance.slowRequests[${idx}].url`;
          return { ...request, url: redactTextInternal(redactUrlQueryInternal(request.url, vault, loc), vault, options, loc) };
        }),
        stepWaits: bundle.performance.stepWaits.map((wait) => ({ ...wait })),
      },
    } : {}),
    consoleErrors: bundle.consoleErrors.map((ce, idx) => {
      const loc = `consoleErrors[${idx}]`;
      const next = {
        ...ce,
        message: redactTextInternal(ce.message, vault, options, `${loc}.message`),
      };
      if (ce.source) {
        next.source = redactTextInternal(redactUrlQueryInternal(ce.source, vault, `${loc}.source`), vault, options, `${loc}.source`);
      }
      if (ce.stack) {
        next.stack = redactTextInternal(ce.stack, vault, options, `${loc}.stack`);
      }
      return next;
    }),
    files: bundle.files.map((file, idx) => {
      const next = {
        ...file,
        name: redactTextInternal(file.name, vault, options, `files[${idx}].name`),
      };
      if (file.contentText) {
        next.contentText = redactBodyString(file.contentText, vault, options, `files[${idx}](${next.name})`);
      }
      return next;
    }),
  };

  if (bundle.userNote) {
    sanitized.userNote = redactTextInternal(bundle.userNote, vault, options, 'userNote');
  }

  return { sanitized, report: vault.toReport() };
}
