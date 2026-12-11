import {
  buildPerformanceEvidence,
  type PageVitals,
  type PerformanceThresholds,
  type RequestTiming,
  effectiveTrackedEndpoints,
  isNoisyNetworkRequest,
  MAX_LIVE_NETWORK_REQUESTS,
  type CaptureSettings,
  type ConsoleError,
  type EvidenceBundle,
  type HostCount,
  type NetworkError,
  type NetworkRequest,
  type UserStep,
} from '@qa-copilot/core';
import type { CaptureLimitReason, ScreenshotIssue, TabContext } from '@qa-copilot/ui';

export interface InputFieldMeta {
  type?: string | undefined;
  autocomplete?: string | undefined;
  name?: string | undefined;
  id?: string | undefined;
  placeholder?: string | undefined;
  ariaLabel?: string | undefined;
  /** İlişkili <label> metni (alanın değeri DEĞİL, yalnızca etiketi). */
  labelText?: string | undefined;
  title?: string | undefined;
  dataSensitive?: boolean | undefined;
  /** 1 ise tek kullanımlık kod kutucuğu sayılır. */
  maxLength?: number | undefined;
  /** Yalnızca hassaslık kararı için okunan çevre metni (aria-labelledby, tablo başlığı…). Adıma yazılmaz. */
  sensitiveHints?: string[] | undefined;
}

const SENSITIVE_AUTOCOMPLETE_RE = /(?:password|cc-|one-time-code)/i;

/** Kelime içinde geçse bile hassas sayılan uzun, belirsizliği düşük parçalar (ör. cardcvv, userpassword). */
const SENSITIVE_SUBSTRINGS = [
  'password',
  'passwd',
  'passcode',
  'passphrase',
  'sifre',
  'şifre',
  'parola',
  'secret',
  'tckn',
  'iban',
  'cvv',
  'cvc',
  'cardnumber',
  'cardno',
  'creditcard',
];

/** Yalnızca TAM kelime olarak eşleşen kısa/belirsiz parçalar (pin ≠ shipping, otp ≠ hotpink). */
const SENSITIVE_WORDS = new Set(['pin', 'otp', 'ssn', 'ccv', 'pwd', 'token', 'apikey', 'tcno', 'tckimlik', 'kizlik', 'maiden']);

/** Birlikte geçince hassas olan kelime çiftleri (sıra önemsiz). */
const SENSITIVE_WORD_PAIRS: ReadonlyArray<readonly [ReadonlySet<string>, ReadonlySet<string>]> = [
  [new Set(['api']), new Set(['key', 'anahtar'])],
  [new Set(['security', 'verification', 'auth', 'sms', 'güvenlik', 'guvenlik', 'doğrulama', 'dogrulama', 'onay', 'confirmation', 'aktivasyon', 'activation', 'kullanimlik']), new Set(['code', 'kod', 'kodu'])],
  [new Set(['cc', 'card', 'kart', 'credit', 'kredi']), new Set(['number', 'num', 'no', 'numarası', 'numarasi', 'numara'])],
  [new Set(['tc']), new Set(['no', 'kimlik'])],
];

/** camelCase ve ayraçları kelimelere böler; Türkçe İ/ı karakterlerini i'ye normalize ederek küçültür. */
function tokenize(text: string): string[] {
  return text
    .replace(/([a-zçğıöşü0-9])([A-ZÇĞİÖŞÜ])/g, '$1 $2')
    .toLowerCase()
    .replace(/\u0307/g, '') // İ → i̇ birleşik nokta
    .replace(/ı/g, 'i') // PIN → pın olmasın
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

function hasSensitiveWords(text: string): boolean {
  const tokens = tokenize(text);
  if (tokens.length === 0) return false;
  const set = new Set(tokens);
  if (tokens.some((t) => SENSITIVE_WORDS.has(t) || SENSITIVE_SUBSTRINGS.some((sub) => t.includes(sub)))) return true;
  return SENSITIVE_WORD_PAIRS.some(([a, b]) => [...a].some((w) => set.has(w)) && [...b].some((w) => set.has(w)));
}

/**
 * Kayıt Anı Blokajı (Zero-Tolerance Security Guard)
 *
 * AGENTS.md Bölüm 3 kuralı:
 * Content Script, <input type="password">, autocomplete="cc-*", one-time-code,
 * pin/cvv/otp/secret/tckn/iban alanlarının değerlerini ASLA okuyamaz.
 *
 * Eşleşme KELİME tabanlıdır (alt dizge değil): `shipping_address` / `mapping` hassas sayılmaz,
 * `passcode`, `security_code`, `api_key`, `cc_number`, `tc_no` ve `<label>` metinleri yakalanır.
 */
export function isSensitiveInput(meta: InputFieldMeta): boolean {
  if (meta.dataSensitive) return true;
  if ((meta.type ?? '').toLowerCase() === 'password') return true;
  if (meta.maxLength === 1) return true;
  if (meta.autocomplete && SENSITIVE_AUTOCOMPLETE_RE.test(meta.autocomplete)) return true;

  // Her kaynağı AYRI tara: iki alanın kelimeleri birleşip sahte çift oluşturmasın
  return [meta.name, meta.id, meta.placeholder, meta.ariaLabel, meta.labelText, meta.title, ...(meta.sensitiveHints ?? [])]
    .filter((v): v is string => Boolean(v))
    .some(hasSensitiveWords);
}

export interface ClickTargetInfo {
  tag: string;
  /** button, a[href], [role=button] … gibi gerçekten etkileşimli bir öğe mi? */
  interactive: boolean;
  /** input/textarea/select/contenteditable: metni kullanıcı yazmış olabilir. */
  editable: boolean;
  ariaLabel?: string | undefined;
  title?: string | undefined;
  text?: string | undefined;
  placeholder?: string | undefined;
  name?: string | undefined;
  id?: string | undefined;
}

const LABEL_MAX = 60;

const cleanLabel = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX).replace(/\d{6,}/g, '***');

/** Adı doğrudan söyleyen kaynaklar (aria-label, alan ipucu, etkileşimli öğe metni, title). Yoksa undefined. */
function namedLabel(info: ClickTargetInfo): string | undefined {
  const aria = info.ariaLabel?.trim();
  if (aria) return cleanLabel(aria);
  if (info.editable) {
    const ph = info.placeholder?.trim();
    if (ph) return cleanLabel(ph);
  } else if (info.interactive) {
    const text = info.text?.replace(/\s+/g, ' ').trim();
    if (text) return cleanLabel(text);
  }
  const title = info.title?.trim();
  return title ? cleanLabel(title) : undefined;
}

/**
 * Tıklama hedefinin kısa adı. Kayıt anı okuma yasağı gereği:
 * - düzenlenebilir öğelerin (input/textarea/contenteditable) içeriği ASLA okunmaz,
 * - etkileşimli olmayan öğelerin (td/div/span) ekrandaki metni (kart no, IBAN, OTP…) ASLA okunmaz,
 * - yalnızca buton/bağlantı metni, aria-label, title, name/id kullanılır; 6+ haneli sayılar maskelenir.
 */
export function describeClickTarget(info: ClickTargetInfo): string {
  const named = namedLabel(info);
  if (named) return named;
  const ident = info.name || info.id;
  return ident ? `${info.tag}#${ident}` : info.tag;
}

/**
 * Tıklanan öğenin yapısal bağlamı. HİÇBİRİ ekrandaki metinden gelmez: yalnızca geliştiricinin koyduğu adlar
 * (data-testid, aria-label), rol, kardeşler arasındaki sıra ve odaktaki alanın ETİKETİ (değeri değil).
 */
export interface ClickContext {
  /** Metni okunmayan ama tıklanabilir yapısal öğe: option, listitem, row, cell, treeitem. */
  role?: 'option' | 'listitem' | 'row' | 'cell' | 'treeitem' | 'clickable' | undefined;
  /** data-testid / data-test / data-qa / data-cy: geliştiricinin koyduğu kararlı ad. */
  testId?: string | undefined;
  /** Aynı türdeki kardeşler arasında 1 tabanlı sıra (hücrede sütun). */
  position?: number | undefined;
  /** Tablo hücresinde satır sırası. */
  rowPosition?: number | undefined;
  /** Öğeyi içeren bölümün yazar tarafından verilmiş adı (aria-label; form için name/id). */
  ownerLabel?: string | undefined;
  /** Liste/öneri sahibi ya da odaktaki alanın ETİKETİ (değeri değil). */
  fieldLabel?: string | undefined;
}

/**
 * Tıklama ADIMININ tam metni. Öncelik: ad > test kimliği > yapısal rol > name/id > bölüm > çıplak etiket.
 * Amaç: "div öğesine tıklandı" gibi anlamsız satırları, metin okumadan bağlamla ("E-posta alanının
 * önerilerinde 3. seçenek") anlamlı kılmak.
 */
export function describeClickStep(info: ClickTargetInfo, ctx: ClickContext = {}): string {
  const named = namedLabel(info);
  if (named) return `"${named}" öğesine tıklandı`;

  const testId = ctx.testId?.trim();
  if (testId) return `"${cleanLabel(testId)}" öğesine tıklandı`;

  const field = ctx.fieldLabel ? `"${cleanLabel(ctx.fieldLabel)}" alanının ` : '';
  const owner = ctx.ownerLabel ? `"${cleanLabel(ctx.ownerLabel)}" ` : '';
  const nth = ctx.position !== undefined ? `${ctx.position}. ` : '';
  switch (ctx.role) {
    case 'option':
      if (field) return `${field}öneri listesinde ${nth}seçeneğe tıklandı`;
      return owner ? `${owner}listesinde ${nth}seçeneğe tıklandı` : `Listede ${nth}seçeneğe tıklandı`;
    case 'listitem':
      if (field) return `${field}listesinde ${nth}öğeye tıklandı`;
      return owner ? `${owner}listesinde ${nth}öğeye tıklandı` : `Listede ${nth}öğeye tıklandı`;
    case 'treeitem':
      return owner ? `${owner}ağacında ${nth}öğeye tıklandı` : `Ağaçta ${nth}öğeye tıklandı`;
    case 'row':
      return owner ? `${owner}tablosunda ${nth}satıra tıklandı` : `Tabloda ${nth}satıra tıklandı`;
    case 'cell': {
      const table = owner ? `${owner}tablosunda` : 'Tabloda';
      return ctx.rowPosition !== undefined
        ? `${table} ${ctx.rowPosition}. satır ${nth}sütundaki hücreye tıklandı`
        : `${table} ${nth}hücreye tıklandı`;
    }
    default:
      break;
  }

  const ident = info.name || info.id;
  if (ident) return `"${info.tag}#${cleanLabel(ident)}" öğesine tıklandı`;
  if (ctx.fieldLabel) return `${field}odaktayken bir ${info.tag} öğesine tıklandı`;
  if (ctx.ownerLabel) return `${owner}bölümünde bir ${info.tag} öğesine tıklandı`;
  return `"${info.tag}" öğesine tıklandı`;
}

const RESTRICTED_URL_RE = /^(?:chrome|chrome-extension|edge|about|file|view-source|devtools|moz-extension):/i;

/** Betik enjekte edilemeyen kısıtlı adresler (tarayıcı sayfaları, eklenti sayfaları, yerel dosyalar). */
export function isRestrictedUrl(url: string | undefined): boolean {
  return url !== undefined && RESTRICTED_URL_RE.test(url);
}

/**
 * Kayıt başladı ama yakalama çalışmıyorsa nedenini sınıflar; UI kısa bir yönlendirme gösterir.
 * Enjeksiyon başarılıysa sınır yoktur (undefined).
 */
export function classifyCaptureLimit(input: {
  url: string | undefined;
  hasHostPermission: boolean;
  injected: boolean;
}): CaptureLimitReason | undefined {
  if (input.injected) return undefined;
  if (isRestrictedUrl(input.url)) return 'restricted-page';
  return input.hasHostPermission ? 'injection-failed' : 'no-host-permission';
}

/** Kısıtlı sayfada izin vermek enjeksiyonu mümkün kılmaz; kullanıcıya boşuna izin penceresi gösterme. */
export function shouldRequestHostPermission(url: string | undefined): boolean {
  return !isRestrictedUrl(url);
}

const RESTRICTED_SCREENSHOT_HOST_RE =
  /^https:\/\/(?:chrome\.google\.com\/webstore|chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons)(?:\/|$)/i;
const RESTRICTED_SCREENSHOT_ERR_RE = /cannot access a chrome|cannot access contents of url|extensions gallery|webstore/i;
const PERMISSION_SCREENSHOT_ERR_RE = /permission|activeTab|<all_urls>|not allowed|host permission/i;

/**
 * `chrome.tabs.captureVisibleTab` yalnızca `<all_urls>` izni ya da `activeTab` (simge tıklaması / kısayol) ile
 * çalışır; tek siteye verilen izin (`https://alan/*`, hatta `https://*\/*`) YETMEZ. "Site izni ver" bu yüzden
 * bu deseni ister (isteğe bağlı, yalnızca kullanıcı tıklayınca).
 */
export const SCREENSHOT_PERMISSION_ORIGINS: readonly string[] = ['<all_urls>'];

/**
 * `chrome.tabs.captureVisibleTab` başarısız olduğunda hatayı yutmak yerine gerçek nedeni sınıflar:
 * korumalı sayfa, ekran görüntüsü izni eksikliği ya da genel yakalama hatası.
 * `hasCaptureAccess`: eklentide `<all_urls>` var mı. Varsa izin sorun olamaz; "izin ver" önerilmez
 * (aksi halde izin verildikten sonra aynı uyarı döngüye girer).
 */
export function classifyScreenshotError(
  err: unknown,
  url?: string,
  hasCaptureAccess?: boolean,
): ScreenshotIssue {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (
    isRestrictedUrl(url) ||
    (url !== undefined && RESTRICTED_SCREENSHOT_HOST_RE.test(url)) ||
    RESTRICTED_SCREENSHOT_ERR_RE.test(msg)
  ) {
    return 'restricted-page';
  }
  if (hasCaptureAccess !== true && PERMISSION_SCREENSHOT_ERR_RE.test(msg)) {
    return 'permission-required';
  }
  return 'capture-failed';
}

/**
 * İzin denetimi için URL'nin kendi kaynak deseni (`http(s)://alan/*`, portsuz). `toChromeOriginPattern`
 * yalnızca manifestte istenebilen desenleri üretir; denetimde ise düz `http://` kurum adresinin de kendi
 * deseni sorulmalı (yoksa alakasız `https://*\/*` izni "var" sanılır).
 */
export function permissionCheckPattern(targetUrl: string): string | null {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || parsed.hostname.startsWith('[')) return null;
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}

/**
 * Gezinme sırasında betik enjeksiyonu zamanlaması. `loading`'de anında (injectImmediately) enjekte etmek,
 * sayfa yüklenirken (DOMContentLoaded öncesi) oluşan fetch/XHR ve console hatalarını da yakalar; `complete`'te
 * güvence olarak tekrar enjekte edilir (betikler idempotenttir: ikinci kez çalışmaz).
 */
export function planInjection(changeInfo: {
  status?: string | undefined;
  url?: string | undefined;
  title?: string | undefined;
}): { inject: boolean; immediate: boolean } {
  if (changeInfo.status === 'loading') return { inject: true, immediate: true };
  if (changeInfo.status === 'complete') return { inject: true, immediate: false };
  return { inject: false, immediate: false };
}

/** Canlı oturum verisinden bulgu paketi üretir (kısayol ve panel yakalamasında aynı yol; oturum verisi kopyalanır). */
export function buildBundleFromSession(input: {
  session: Pick<ExtensionSessionData, 'steps' | 'networkErrors' | 'consoleErrors' | 'noiseFilteredCount' | 'untrackedCount' | 'pageVitals' | 'requestTimings'> & {
    tabUrl?: string | undefined;
    networkRequests?: NetworkRequest[];
    selectedNetworkRequestIds?: string[] | undefined;
  };
  browser: string;
  /** İşletim sistemi ("Windows 11", "macOS 15"); bilinmiyorsa yazılmaz. */
  os?: string | undefined;
  /** Güncel sekme URL'i; yoksa oturumun tabUrl'i kullanılır. */
  url?: string | undefined;
  viewport?: string | undefined;
  pageTitle?: string | undefined;
  moduleName?: string | undefined;
  dialogTitle?: string | undefined;
  files: EvidenceBundle['files'];
  now: Date;
  idSuffix: string;
  /** Ekip eşikleri (capture.performance); yoksa varsayılanlar. */
  performanceThresholds?: PerformanceThresholds | undefined;
}): EvidenceBundle {
  const url = input.url ?? input.session.tabUrl;
  const performance = buildPerformanceEvidence({
    pages: input.session.pageVitals ?? [],
    steps: input.session.steps,
    requests: input.session.requestTimings ?? [],
    thresholds: input.performanceThresholds,
  });
  return {
    id: `ext-${input.now.getTime()}-${input.idSuffix}`,
    createdAt: input.now.toISOString(),
    channel: 'web',
    environment: {
      platform: 'web',
      browser: input.browser,
      ...(input.os ? { os: input.os } : {}),
      ...(url ? { url } : {}),
      ...(input.viewport ? { viewport: input.viewport } : {}),
      ...(input.pageTitle ? { pageTitle: input.pageTitle } : {}),
      ...(input.moduleName ? { moduleName: input.moduleName } : {}),
      ...(input.dialogTitle ? { dialogTitle: input.dialogTitle } : {}),
    },
    steps: [...input.session.steps],
    networkErrors: [...input.session.networkErrors],
    ...(input.session.networkRequests?.length ? { networkRequests: [...input.session.networkRequests] } : {}),
    ...(input.session.selectedNetworkRequestIds?.length ? { capturedNetworkRequestIds: [...input.session.selectedNetworkRequestIds] } : {}),
    consoleErrors: [...input.session.consoleErrors],
    files: input.files,
    noiseFilteredCount: input.session.noiseFilteredCount,
    ...(input.session.untrackedCount ? { untrackedCount: input.session.untrackedCount } : {}),
    ...(performance ? { performance } : {}),
  };
}

/**
 * Ağ hatasının akıbeti:
 * - `record`: kayda girer;
 * - `untracked`: gerçek hata ama izleme listesi dışında (ayrı sayılır, "normal kayıt" değildir);
 * - `noise`: normal kayıt (statik dosya, yok sayılan alan adı vb.).
 * `notable`: izleme listesi olmasa da kayda değer bir hata mı (Ayarlar'daki "izle" önerisi için sayılır).
 */
export function classifyNetworkError(
  payload: Pick<NetworkError, 'url' | 'method' | 'status' | 'responseBody' | 'errorText'>,
  capture: Pick<CaptureSettings, 'ignoredDomains' | 'ignoredExtensions' | 'trackedEndpoints' | 'trackedEndpointsEnabled'>,
): { outcome: 'record' | 'untracked' | 'noise'; notable: boolean } {
  const baseFilter = { ignoredDomains: capture.ignoredDomains, ignoredExtensions: capture.ignoredExtensions };
  const noisy = isNoisyNetworkRequest(payload, {
    ...baseFilter,
    trackedEndpoints: effectiveTrackedEndpoints(capture),
  });
  const notable = !isNoisyNetworkRequest(payload, baseFilter);
  if (!noisy) return { outcome: 'record', notable };
  return { outcome: notable ? 'untracked' : 'noise', notable };
}

const NAV_LABEL_MAX = 80;

/**
 * Sayfa gezintisi adımı etiketi. Yalnızca yol (ve farklı origin ise host) yazılır; sorgu ve #parça
 * (OAuth code/access_token içerebilir) ASLA etikete girmez. Yol aynıysa (yalnızca sorgu/#parça değişti) adım üretilmez.
 */
export function describeNavigationStep(fromUrl: string | undefined, toUrl: string): string | null {
  let to: URL;
  try {
    to = new URL(toUrl);
  } catch {
    return null;
  }
  let sameOrigin = false;
  if (fromUrl) {
    try {
      const from = new URL(fromUrl);
      if (from.origin === to.origin && from.pathname === to.pathname) return null;
      sameOrigin = from.origin === to.origin;
    } catch {
      // önceki URL bozuksa yeni sayfayı adım say
    }
  }
  const where = sameOrigin || !fromUrl ? to.pathname : `${to.host}${to.pathname}`;
  return `Sayfa değişti: ${where}`.slice(0, NAV_LABEL_MAX);
}

/** Form gönderimi adı: aria-label > name > id > action yolu (sorgusuz) > "form". Alan değerleri okunmaz. */
export function describeFormTarget(info: { ariaLabel?: string | undefined; name?: string | undefined; id?: string | undefined; action?: string | undefined }): string {
  const direct = info.ariaLabel?.trim() || info.name?.trim() || info.id?.trim();
  if (direct) return direct.slice(0, 60);
  if (info.action) {
    try {
      return new URL(info.action, 'https://placeholder.invalid').pathname.slice(0, 60);
    } catch {
      // geçersiz action: genel ad
    }
  }
  return 'form';
}

/** checkbox/radio tıklama (click) ile zaten kaydedilir; change olayı çifte adım üretmesin. */
export function isToggleInput(type: string | undefined): boolean {
  const t = (type ?? '').toLowerCase();
  return t === 'checkbox' || t === 'radio';
}

const MASKED_STEP_VALUE = '*****';
const STEP_VALUE_MAX = 80;
/** Daha uzun değer hiç yazılmaz: kesilen parça maskelemeye yarım girip hassas veri sızdırabilirdi. */
const RAW_STEP_VALUE_MAX = 2000;

function fieldStepName(meta: InputFieldMeta): string {
  const raw = [meta.labelText, meta.ariaLabel, meta.placeholder, meta.name, meta.id].find((name) => name?.trim());
  return cleanLabel(raw ?? '').replace(/[\s:*]+$/, '') || 'Adsız';
}

/**
 * Alan doldurma adımı: `E-posta alanına 'ali' değeri girildi`. `readValue` yalnızca hassas OLMAYAN alanlarda çağrılır;
 * hassas alanda değer okunmadan yıldız yazılır. Serbest metin (textarea) ve dosya yolu da okunmaz.
 */
export function describeFieldStep(
  meta: InputFieldMeta,
  readValue: () => string,
): Pick<UserStep, 'action' | 'label' | 'masked'> {
  const name = fieldStepName(meta);
  if (isSensitiveInput(meta)) {
    return { action: 'sensitive-input-blocked', label: `${name} alanına '${MASKED_STEP_VALUE}' değeri girildi`, masked: true };
  }
  if (meta.type === 'file') return { action: 'input', label: `${name} alanına dosya eklendi` };
  if (meta.type === 'textarea') return { action: 'input', label: `${name} alanına değer girildi` };
  // Görünmez denetim karakterleri (sıfır genişlik, yön değiştirme) adım metnini bozmasın
  const value = readValue().replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  if (!value) return { action: 'input', label: `${name} alanı temizlendi` };
  if (value.length > RAW_STEP_VALUE_MAX) return { action: 'input', label: `${name} alanına değer girildi` };
  return { action: 'input', label: `${name} alanına '${value}' değeri girildi` };
}

/** Maskelenmiş adımdaki uzun değeri kısaltır. Maskelemeden SONRA çağrılır; yarım kalan maske etiketi atılır. */
export function clipStepValue(label: string): string {
  return label.replace(/^(.*? alanına ')(.*)(' değeri girildi)$/, (whole, head: string, value: string, tail: string) =>
    value.length <= STEP_VALUE_MAX ? whole
      : `${head}${value.slice(0, STEP_VALUE_MAX - 1).replace(/\[[^\]]*$|[\uD800-\uDBFF]$/, '')}…${tail}`);
}

/** captureVisibleTab yalnızca pencerenin görünür sekmesini çeker; sekme arka plandaysa başka sayfanın görüntüsü alınırdı. */
export function canScreenshotTab(tab: { id?: number | undefined; windowId?: number | undefined; active?: boolean | undefined } | null): boolean {
  return Boolean(tab && tab.active && tab.windowId !== undefined);
}

/**
 * Halka Tampon (Ring Buffer): Dizi belirtilen üst sınırı aşarsa en eski kaydı atar,
 * en güncel N öğeyi korur. Orijinal diziyi mutasyona uğratmaz.
 */
export function pushRingItem<T>(items: readonly T[], nextItem: T, maxSize: number): T[] {
  const next = [...items, nextItem];
  if (next.length <= maxSize) return next;
  return next.slice(next.length - maxSize);
}

export interface ExtensionSessionData {
  recording: boolean;
  captureLimited?: CaptureLimitReason;
  screenshotIssue?: ScreenshotIssue;
  tabContext?: TabContext;
  tabId?: number;
  tabTitle?: string;
  tabUrl?: string;
  startedAt?: string;
  /** Kayıt bu Jira hatasının yeniden testi içinse dolu; topladığı kanıt bulguya karışmaz (docs/18). */
  retest?: {
    issueKey: string;
    /** Kayıttan önce bulgunun bağlı olduğu sekme: yeniden test bitince geri gelir. */
    findingTab: CaptureTabFields;
  };
  steps: UserStep[];
  networkErrors: NetworkError[];
  networkRequests: NetworkRequest[];
  /** Kaydın kimliği: sayfa yakalayıcısı her ağ olayına ekler, önceki kayıttan geciken olay bununla ayrılır. */
  captureId?: string;
  networkRevision?: number | undefined;
  selectedNetworkRequestIds?: string[] | undefined;
  consoleErrors: ConsoleError[];
  noiseFilteredCount: number;
  /** İzleme listesi dışında kaldığı için kaydedilmeyen gerçek hata sayısı ("normal kayıt" sayılmaz). */
  untrackedCount?: number;
  screenshotsCount: number;
  /** Bu oturumda hata veren servisler (izleme listesinin dışında kalanlar dahil); ayarlarda öneri olarak gösterilir. */
  errorHosts?: HostCount[];
  /** Belge başına sayfa ölçümleri (LCP, CLS, INP; docs/15). */
  pageVitals?: PageVitals[];
  /** Son 300 isteğin (hatalar dahil) maskelenmiş süre özeti: canlı liste 50 istekle sınırlı olduğu için ayrı tutulur. */
  requestTimings?: RequestTiming[];
}

export const DEFAULT_SESSION_DATA: ExtensionSessionData = {
  recording: false,
  steps: [],
  networkErrors: [],
  networkRequests: [],
  consoleErrors: [],
  noiseFilteredCount: 0,
  screenshotsCount: 0,
  pageVitals: [],
  requestTimings: [],
};

export type CaptureTabFields = Pick<ExtensionSessionData, 'tabId' | 'tabTitle' | 'tabUrl' | 'tabContext'>;

export function pickCaptureTab({ tabId, tabTitle, tabUrl, tabContext }: ExtensionSessionData): CaptureTabFields {
  if (tabId === undefined) return {};
  return { tabId, ...(tabTitle ? { tabTitle } : {}), ...(tabUrl ? { tabUrl } : {}), ...(tabContext ? { tabContext } : {}) };
}

/** Yeniden test bitti ya da silindi: oturum boşalır, yarım bulgu kendi sekmesine bağlı kalır. */
export function endedRetestSession(session: ExtensionSessionData): ExtensionSessionData {
  return { ...DEFAULT_SESSION_DATA, ...session.retest?.findingTab };
}

/** Canlı incelemede seçilen çağrı, yeni kayıt geldikçe tamponun dışına itilmez. */
export function keepLiveNetworkRequest(session: ExtensionSessionData, request: NetworkRequest): NetworkRequest[] {
  const requests = session.networkRequests;
  if (requests.length < MAX_LIVE_NETWORK_REQUESTS) return [...requests, request];
  const selected = new Set(session.selectedNetworkRequestIds);
  const oldest = requests.findIndex((entry) => !selected.has(entry.id));
  return oldest < 0 ? requests : [...requests.slice(0, oldest), ...requests.slice(oldest + 1), request];
}

/** Oturumdaki ayrıntılı gövdelerin toplamı: her olayda yeniden yazılan oturum 10 MB depo kotasına yaklaşmaz. */
export const MAX_SESSION_NETWORK_BODY_CHARS = 1_500_000;

/** Bütçe aşılınca gövdeler bütün olarak, en eskiden başlayıp düşer; pakete seçilen çağrılar en sona kalır. */
export function boundSessionNetworkBodies(
  session: ExtensionSessionData, budget = MAX_SESSION_NETWORK_BODY_CHARS,
): ExtensionSessionData {
  const size = (entry: NetworkError | NetworkRequest) =>
    entry.bodyCapture ? (entry.requestBody?.length ?? 0) + (entry.responseBody?.length ?? 0) : 0;
  const entries = [...session.networkErrors, ...session.networkRequests];
  let excess = entries.reduce((total, entry) => total + size(entry), 0) - budget;
  if (excess <= 0) return session;
  const selected = new Set(session.selectedNetworkRequestIds);
  const dropped = new Set<string>();
  entries.sort((a, b) => Number(selected.has(a.id)) - Number(selected.has(b.id)) || a.timestamp.localeCompare(b.timestamp));
  for (const entry of entries) {
    if (excess <= 0) break;
    if (size(entry) === 0) continue;
    excess -= size(entry);
    dropped.add(entry.id);
  }
  const trim = <T extends NetworkError | NetworkRequest>(entry: T): T => {
    if (!dropped.has(entry.id) || !entry.bodyCapture) return entry;
    const { requestBody, responseBody, ...rest } = entry;
    return {
      ...rest,
      bodyCapture: {
        ...entry.bodyCapture,
        ...(requestBody ? { request: 'too-large' } : {}), ...(responseBody ? { response: 'too-large' } : {}),
      },
    } as T;
  };
  return { ...session, networkErrors: session.networkErrors.map(trim), networkRequests: session.networkRequests.map(trim) };
}

/** Bulgu yakalanacak sekmenin kararı. */
export type CaptureTabDecision<T> =
  | { kind: 'recorded'; tab: T }
  | { kind: 'recorded-closed' }
  | { kind: 'active'; tab: T }
  | { kind: 'none' };

/**
 * Kanıtlar (adımlar, hatalar) kayıtlı sekmeye aittir. Kayıtlı sekme kapandıysa AKTİF sekmeye düşülmez:
 * aksi halde eski kaydın kanıtı, o an açık olan başka bir sayfanın ekran görüntüsü ve adresiyle karışırdı.
 * Aktif sekme yalnızca oturumda hiç sekme kaydı yoksa kullanılır.
 */
export function resolveCaptureTab<T>(
  sessionTabId: number | undefined,
  recordedTab: T | null,
  activeTab: T | null,
): CaptureTabDecision<T> {
  if (sessionTabId !== undefined) {
    return recordedTab ? { kind: 'recorded', tab: recordedTab } : { kind: 'recorded-closed' };
  }
  return activeTab ? { kind: 'active', tab: activeTab } : { kind: 'none' };
}

/**
 * Kapanan sekme kayıtlı olansa oturumu "sekme kapandı" olarak işaretler (adımlar ve hatalar korunur);
 * ilgisiz bir sekme ya da kayıt dışı durumda değişiklik yoktur (null).
 */
export function markRecordedTabClosed(
  session: ExtensionSessionData,
  removedTabId: number,
): ExtensionSessionData | null {
  if (!session.recording || session.tabId !== removedTabId) return null;
  if (session.screenshotIssue === 'tab-closed' && session.tabContext === 'closed') return null;
  // Sekme yokken eski sınır nedeni (ör. kısıtlı sayfa) anlamsızdır ve yeni ipucunu gizlerdi
  const { captureLimited: _stale, ...rest } = session;
  return { ...rest, screenshotIssue: 'tab-closed', tabContext: 'closed' };
}

/**
 * Kayıtlı sekmenin görünürlüğünü oturuma yansıtır. `active`: sekme kendi penceresinde görünür mü;
 * `null`: sekme artık yok. Değişiklik yoksa null döner (gereksiz yayın yapılmaz). Kapanış kalıcıdır.
 * Sekme öne döndüğünde önceki "sekme arka planda" ekran görüntüsü uyarısı da temizlenir.
 */
export function applyRecordedTabState(
  session: ExtensionSessionData,
  active: boolean | null,
): ExtensionSessionData | null {
  if (!session.recording || session.tabId === undefined) return null;
  if (session.tabContext === 'closed') return null;
  if (active === null) return markRecordedTabClosed(session, session.tabId);
  const next: TabContext = active ? 'active' : 'background';
  const clearStaleBgIssue = next === 'active' && session.screenshotIssue === 'background-tab';
  if (session.tabContext === next && !clearStaleBgIssue) return null;
  if (clearStaleBgIssue) {
    const { screenshotIssue: _stale, ...rest } = session;
    return { ...rest, tabContext: next };
  }
  return { ...session, tabContext: next };
}

export interface BadgeState {
  text: string;
  tone: 'none' | 'live' | 'error';
}

/** Araç çubuğu rozeti: kayıt yokken boş, açıkken canlı işaret, hata varsa hata sayısı (99+ üst sınır). */
export function badgeFor(session: ExtensionSessionData): BadgeState {
  if (!session.recording) return { text: '', tone: 'none' };
  const errors = session.networkErrors.length + session.consoleErrors.length;
  if (errors === 0) return { text: '●', tone: 'live' };
  return { text: errors > 99 ? '99+' : String(errors), tone: 'error' };
}

/**
 * Verilen URL'yi Chrome MV3 `optional_host_permissions` ile uyumlu, portsüz eşleşme desenine çevirir.
 * Chrome eşleşme desenleri `:port` ve IPv6 köşeli parantezlerini kabul etmez (`http://localhost/*` tüm
 * portları kapsar). Düz `http` yalnızca yerel loopback (`localhost`, `127.0.0.1`) için üretilir.
 */
export function toChromeOriginPattern(targetUrl: string): string | null {
  try {
    const parsed = new URL(targetUrl);
    if (parsed.username || parsed.password) return null;
    if (parsed.hostname.startsWith('[')) return null;
    if (parsed.protocol === 'https:') {
      return `https://${parsed.hostname}/*`;
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return `http://${parsed.hostname}/*`;
    }
    return null;
  } catch {
    return null;
  }
}

/** Takım yakalama ayarlarının (doğrulanmış CaptureSettings) saklandığı chrome.storage.local anahtarı. */
export const CAPTURE_SETTINGS_KEY = 'qa_copilot_capture_settings_v1';

export const MAX_RING_STEPS = 50;
export const MAX_RING_ERRORS = 30;
