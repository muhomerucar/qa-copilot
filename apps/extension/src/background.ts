import { rejectionResponse, validateIncomingMessage } from './message-guard.js';
import {
  createBundleStore,
  createIndexedDbKv,
  createRetestStore,
  createSessionScreenshotsStore,
  STORAGE_REDACTION_RULES_KEY,
} from './bundle-store.js';
import { createSerialUpdater } from './session-updater.js';
import {
  EnvironmentInfoSchema,
  MAX_BUNDLE_SCREENSHOTS,
  RedactionCustomRuleSchema,
  bumpHostCount,
  collectBrowserEnvironment,
  effectiveTrackedEndpoints,
  interpretGatewayResponse,
  isNoisyNetworkRequest,
  networkRequestAddress,
  topHosts,
  resolveCaptureSettings,
  type CaptureSettings,
  type NavigatorLike,
  type EvidenceBundle,
  type EvidenceFile,
  type NetworkError,
  type NetworkRequest,
  type PageVitals,
  type RequestTiming,
  pageVitalsFromReport,
  pushRequestTiming,
  upsertPageVitals,
} from '@qa-copilot/core';
import { redactEvidenceBundle, redactText, type RedactionOptions } from '@qa-copilot/redaction';
import {
  ExecutionEvidenceResultSchema,
  ExecutionStatusNameSchema,
  ExecutionStatusesSchema,
  ExecutionTestsResultSchema,
  JiraCreateMetaSnapshotSchema,
  JiraFieldSearchOptionsSchema,
  JiraSessionCredentialSchema,
  JiraUserIdentitySchema,
  createJiraSessionCredentials,
  normalizeJiraBaseUrl,
  JiraIssueTypeSummarySchema,
  JiraProjectSummarySchema,
  JiraRestClient,
  JiraSubmissionResultSchema,
  RetestIssueDetailSchema,
  RetestIssuesResultSchema,
  RetestStatusCatalogSchema,
  RetestSubmitResultSchema,
} from '@qa-copilot/jira-kit';
import type {
  CaptureScreenshotResult,
  JiraConnectionSettings,
  LiveSessionSnapshot,
  ScreenshotIssue,
} from '@qa-copilot/ui';
import { createExtensionLlmHandler, isExtensionLlmMessage } from './llm-handler.js';
import {
  DEFAULT_SESSION_DATA,
  CAPTURE_SETTINGS_KEY,
  clipStepValue,
  applyRecordedTabState,
  badgeFor,
  buildBundleFromSession,
  canScreenshotTab,
  classifyCaptureLimit,
  classifyNetworkError,
  classifyScreenshotError,
  endedRetestSession,
  isRestrictedUrl,
  boundSessionNetworkBodies,
  keepLiveNetworkRequest,
  markRecordedTabClosed,
  pickCaptureTab,
  planInjection,
  pushRingItem,
  permissionCheckPattern,
  resolveCaptureTab,
  SCREENSHOT_PERMISSION_ORIGINS,
  type CaptureTabFields,
  type ExtensionSessionData,
} from './capture-guard.js';
import type {
  ExtensionBroadcastMessage,
  ExtensionRequestMessage,
  JiraRpcResponse,
} from './messages.js';

const SESSION_KEY = 'qa_copilot_live_session_v1';
// Güvenlik: Jira PAT ve LLM API anahtarı asla chrome.storage.local/sync'e yazılmaz; yalnızca uçucu chrome.storage.session'da tutulur.
const JIRA_PAT_SESSION_KEY = 'qa_copilot_jira_pat_session_v1';
const JIRA_USER_SESSION_KEY = 'qa_copilot_jira_user_session_v1';
const LLM_API_KEY_SESSION_KEY = 'qa_copilot_llm_api_key_session_v1';

// Eklenti ikonuna tıklanınca doğrudan Side Panel açılır (Popup kaybolma sorunu sıfır)
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
});

// Takım yakalama ayarları (team-config.capture): panel yazar, arka plan okur; değişince önbellek düşer
let cachedCaptureSettings: CaptureSettings | null = null;
let cachedRedactionOptions: RedactionOptions | null = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[CAPTURE_SETTINGS_KEY]) cachedCaptureSettings = null;
  if (area === 'local' && changes[STORAGE_REDACTION_RULES_KEY]) cachedRedactionOptions = null;
});
async function getCaptureSettings(): Promise<CaptureSettings> {
  if (cachedCaptureSettings) return cachedCaptureSettings;
  const res = await chrome.storage.local.get(CAPTURE_SETTINGS_KEY);
  cachedCaptureSettings = resolveCaptureSettings(res[CAPTURE_SETTINGS_KEY]);
  return cachedCaptureSettings;
}

async function loadSession(): Promise<ExtensionSessionData> {
  const res = await chrome.storage.session.get(SESSION_KEY);
  const stored = res[SESSION_KEY] as ExtensionSessionData | undefined;
  return stored ? { ...DEFAULT_SESSION_DATA, ...stored } : { ...DEFAULT_SESSION_DATA };
}

// Araç çubuğu rozeti renkleri (chrome.action RGBA ister; CSS değil): canlı = petrol, hata = kırmızı
const BADGE_COLOR_LIVE: [number, number, number, number] = [0, 124, 133, 255];
const BADGE_COLOR_ERROR: [number, number, number, number] = [180, 35, 42, 255];

/** Side Panel kapalıyken de kayıt/hata farkındalığı: yalnızca rozet, sayfaya hiçbir şey enjekte edilmez. */
function applyBadge(data: ExtensionSessionData): void {
  const badge = badgeFor(data);
  try {
    // Söz reddi try'a düşmez: her çağrı kendi hatasını yutar (aksi halde eklentinin Hatalar listesine düşer)
    chrome.action.setBadgeText({ text: badge.text }).catch(() => undefined);
    if (badge.tone !== 'none') {
      chrome.action.setBadgeBackgroundColor({
        color: badge.tone === 'error' ? BADGE_COLOR_ERROR : BADGE_COLOR_LIVE,
      }).catch(() => undefined);
    }
  } catch {
    // rozet en iyi çabadır; yakalamayı asla engellemez
  }
}

async function saveSession(data: ExtensionSessionData): Promise<LiveSessionSnapshot> {
  await chrome.storage.session.set({ [SESSION_KEY]: data });
  applyBadge(data);
  const snap = toSnapshot(data);
  broadcast({ type: 'SESSION_UPDATED', payload: snap });
  return snap;
}

/**
 * Oturuma yazan TÜM okuma-değiştirme-yazma işlemleri bu sıradan geçer: eşzamanlı olaylar (tıklama + 4xx,
 * sekme güncellemesi vb.) birbirinin güncellemesini ezemez. `updateSession(() => null)` sıradaki yazmaları
 * bekledikten sonra güncel durumu okur.
 */
const updateSession = createSerialUpdater<ExtensionSessionData>(loadSession, saveSession);

/**
 * Yakalanan SON bulgu IndexedDB'de saklanır: panel kapalıyken kısayolla yakalanan bulgu, panel kapanması,
 * tarayıcı yeniden başlaması veya sekme yenilenmesi sonrasında da kaybolmaz.
 */
const idbKv = createIndexedDbKv();
const storageRedactionRulesSchema = RedactionCustomRuleSchema.array();
async function storageRedactionOptions(): Promise<RedactionOptions> {
  if (cachedRedactionOptions) return cachedRedactionOptions;
  const stored = await chrome.storage.local.get(STORAGE_REDACTION_RULES_KEY);
  const rules = storageRedactionRulesSchema.safeParse(stored[STORAGE_REDACTION_RULES_KEY]);
  cachedRedactionOptions = rules.success ? { customRules: rules.data } : {};
  return cachedRedactionOptions;
}
const bundleStore = createBundleStore(idbKv, storageRedactionOptions);
const retestStore = createRetestStore(idbKv, storageRedactionOptions);
const sessionShotsStore = createSessionScreenshotsStore(idbKv);

function maskNetworkEvidence(errors: NetworkError[], requests: NetworkRequest[], options: RedactionOptions) {
  const { sanitized } = redactEvidenceBundle({
    id: 'live-network', createdAt: '1970-01-01T00:00:00Z', channel: 'web', environment: { platform: 'web' },
    steps: [], consoleErrors: [], files: [], noiseFilteredCount: 0, networkErrors: errors, networkRequests: requests,
  }, options);
  return { errors: sanitized.networkErrors, requests: sanitized.networkRequests ?? [] };
}

function maskPageVitals(page: PageVitals, options: RedactionOptions): PageVitals | undefined {
  const { sanitized } = redactEvidenceBundle({
    id: 'live-performance', createdAt: '1970-01-01T00:00:00Z', channel: 'web', environment: { platform: 'web' },
    steps: [], consoleErrors: [], files: [], noiseFilteredCount: 0, networkErrors: [],
    performance: { pages: [page], slowRequests: [], stepWaits: [] },
  }, options);
  return sanitized.performance?.pages[0];
}

/** Süre halkası için maskelenmiş istek/hatadan yalnızca zamanlama alanları alınır (gövde ve başlık tutulmaz). */
function requestTimingOf(entry: NetworkRequest | NetworkError): RequestTiming {
  return {
    id: entry.id,
    method: entry.method,
    url: entry.url,
    status: entry.status,
    ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
    timestamp: entry.timestamp,
  };
}

/**
 * Tarayıcı adı + sürümü ve işletim sistemi (Jira "Ortam"). Servis çalışanı ömrü boyunca bir kez okunur;
 * ipuçları alınamazsa eski davranışa (yalnızca "Chrome"/"Edge") düşer.
 */
let browserEnvPromise: Promise<{ browser: string; os?: string }> | null = null;
function browserEnvironment(): Promise<{ browser: string; os?: string }> {
  browserEnvPromise ??= collectBrowserEnvironment(navigator as unknown as NavigatorLike).then((env) => ({
    browser: env.browser ?? (navigator.userAgent.includes('Edg/') ? 'Edge' : 'Chrome'),
    ...(env.os ? { os: env.os } : {}),
  }));
  return browserEnvPromise;
}

/** Yeni kayıt başlarken, henüz bulguya dönüşmemiş (ve saklanan bulgusu olmayan) oturum verisi kaybolmasın. */
async function preserveUnsavedSession(prev: ExtensionSessionData): Promise<void> {
  const prevShots = await sessionShotsStore.loadAll().catch(() => []);
  const hasData =
    prev.steps.length + prev.networkErrors.length + prev.consoleErrors.length + prev.networkRequests.length + prevShots.length > 0;
  if (!hasData) return;
  try {
    if (!prev.retest && (await bundleStore.loadLatest()) !== null) return; // saklanan bir bulgu var: üzerine yazma
    const bundle = buildBundleFromSession({
      session: prev,
      ...(await browserEnvironment()),
      files: prevShots,
      now: new Date(),
      idSuffix: 'prev',
    });
    await (prev.retest ? retestStore.saveEvidence(prev.retest.issueKey, bundle) : bundleStore.save(bundle));
  } catch {
    // saklama en iyi çabadır
  }
}

const DomContextSchema = EnvironmentInfoSchema.pick({ pageTitle: true, moduleName: true, dialogTitle: true }).strict();

const jiraCredentials = createJiraSessionCredentials(
  async () => {
    const raw = (await chrome.storage.session.get(JIRA_PAT_SESSION_KEY))[JIRA_PAT_SESSION_KEY];
    // Önceki sürümde anahtar bir dizeydi. Bağlantısı yalnız açık bir bağlantı testiyle kurulabilir.
    const parsed = JiraSessionCredentialSchema.safeParse(
      typeof raw === 'string' ? { pat: raw, connection: null, user: null } : raw,
    );
    return parsed.success ? parsed.data : null;
  },
  async (credential) => {
    if (credential) await chrome.storage.session.set({ [JIRA_PAT_SESSION_KEY]: credential });
    else await chrome.storage.session.remove(JIRA_PAT_SESSION_KEY);
    await chrome.storage.session.remove(JIRA_USER_SESSION_KEY);
  },
);

const llmHandler = createExtensionLlmHandler(chrome.storage.session, LLM_API_KEY_SESSION_KEY);

async function callGatewayOrThrow<T>(
  gatewayUrl: string,
  path: string,
  pat: string,
  body: Record<string, unknown>,
  allowStructuredStatuses: readonly number[] = [],
): Promise<T> {
  const base = normalizeJiraBaseUrl(gatewayUrl);
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
    headers: {
      'Content-Type': 'application/json',
      'X-Jira-Pat': pat,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return interpretGatewayResponse<T>(res, data, allowStructuredStatuses, 'Gateway hatası');
}

function makeJiraClient(conn: JiraConnectionSettings, pat: string): JiraRestClient {
  return new JiraRestClient({
    target: conn.target,
    baseUrl: conn.baseUrl,
    pat,
    ...(conn.email ? { email: conn.email } : {}),
  });
}

function toSnapshot(data: ExtensionSessionData): LiveSessionSnapshot {
  const snap: LiveSessionSnapshot = {
    recording: data.recording,
    stepsCount: data.steps.length,
    errorsCount: data.networkErrors.length + data.consoleErrors.length,
    noiseFilteredCount: data.noiseFilteredCount,
    screenshotsCount: data.screenshotsCount,
  };
  if (data.networkRequests.length) snap.networkRequestsCount = data.networkRequests.length;
  if (data.networkRevision !== undefined) snap.networkRevision = data.networkRevision;
  if (data.untrackedCount) snap.untrackedCount = data.untrackedCount;
  if (data.errorHosts && data.errorHosts.length > 0) snap.errorHosts = topHosts(data.errorHosts);
  if (data.tabTitle) snap.tabTitle = data.tabTitle;
  if (data.tabUrl) snap.tabUrl = data.tabUrl;
  if (data.retest) snap.retestIssueKey = data.retest.issueKey;
  if (data.startedAt) snap.startedAt = data.startedAt;
  if (data.captureLimited) snap.captureLimited = data.captureLimited;
  if (data.screenshotIssue) snap.screenshotIssue = data.screenshotIssue;
  if (data.tabContext) snap.tabContext = data.tabContext;
  return snap;
}

function broadcast(msg: ExtensionBroadcastMessage) {
  chrome.runtime.sendMessage(msg).catch(() => {
    // Side Panel henüz açık değilse sessizce yoksay
  });
}

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab ?? null;
}

/** Sayfaya kaydın kimliğini yazar: yakalayıcı yalnızca bu kimlik varken yayın yapar (bkz. endPageCapture). */
async function markPageCapture(tabId: number, captureId: string): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId }, world: 'MAIN', injectImmediately: true,
    func: (value: string) => { (window as unknown as { __qaCopilotCapture?: unknown }).__qaCopilotCapture = value; },
    args: [captureId],
  });
}

/**
 * Kayıt bitince sayfadaki yakalayıcı susar (sayfa yenilenene kadar yerinde kalır ama hiçbir şey yayınlamaz).
 * Yalnızca bu oturumun kimliği silinir: aynı sekmede yeni kayıt başladıysa dokunulmaz.
 */
function endPageCapture(session: ExtensionSessionData): Promise<void> {
  if (session.tabId === undefined || !session.captureId) return Promise.resolve();
  return chrome.scripting.executeScript({
    target: { tabId: session.tabId }, world: 'MAIN', injectImmediately: true,
    func: (captureId: string) => {
      const page = window as unknown as { __qaCopilotCapture?: unknown };
      if (page.__qaCopilotCapture === captureId) page.__qaCopilotCapture = false;
    },
    args: [session.captureId],
  }).then(() => undefined, () => undefined);
}

async function injectCaptureScripts(tabId: number, immediate: boolean): Promise<void> {
  // 1. MAIN world: console.error & başarısız fetch/XHR yakalayıcı (debugger bandı çıkarmaz)
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['page-interceptor.js'],
    world: 'MAIN',
    injectImmediately: immediate,
  });
  // 1b. MAIN world: pasif performans gözlemcisi (LCP, CLS, INP, yükleme aşamaları; docs/15)
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['perf-observer.js'],
    world: 'MAIN',
    injectImmediately: immediate,
  });
  // 2. ISOLATED world: DOM tıklama & şifre-blokajlı adım yakalayıcı
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
    world: 'ISOLATED',
    injectImmediately: immediate,
  });
}

async function hasHostPermission(url?: string): Promise<boolean> {
  try {
    if (url === undefined) return await chrome.permissions.contains({ origins: ['https://*/*'] });
    // Düz http kurum adresi dahil URL'nin KENDİ deseni sorulur; desen üretilemiyorsa izin yok sayılır
    const origin = permissionCheckPattern(url);
    return origin ? await chrome.permissions.contains({ origins: [origin] }) : false;
  } catch {
    return false;
  }
}

/** `captureVisibleTab` için kalıcı erişim (`<all_urls>`) var mı; yoksa yalnızca `activeTab` ile çalışır. */
async function hasScreenshotAccess(): Promise<boolean> {
  try {
    return await chrome.permissions.contains({ origins: [...SCREENSHOT_PERMISSION_ORIGINS] });
  } catch {
    return false;
  }
}

/**
 * Betik enjeksiyonunu dener ve sonucu oturuma yazar: başarısızsa NEDEN (izin yok, kısıtlı sayfa, enjeksiyon hatası)
 * `captureLimited` olarak saklanır ve UI kısa bir yönlendirme gösterir; başarılıysa sınır temizlenir.
 * Böylece kayıt "açık" görünüp hiçbir şey yakalanmaması sessiz bir arıza olmaz.
 */
async function injectAndReport(
  session: ExtensionSessionData,
  url: string | undefined,
  immediate = false,
): Promise<void> {
  const { startedAt, tabId } = session;
  const stillCurrent = (current: ExtensionSessionData) =>
    current.recording && current.tabId === tabId && current.startedAt === startedAt;
  let injected = false;
  if (tabId !== undefined && !isRestrictedUrl(url)) {
    try {
      // Eski bir otomatik veya elle yeniden bağlama, yeni oturumun kimliğini değiştiremez.
      const current = await updateSession(async (value) => {
        if (stillCurrent(value) && value.captureId) await markPageCapture(tabId, value.captureId);
        return null;
      });
      if (!stillCurrent(current)) return;
      await injectCaptureScripts(tabId, immediate);
      injected = true;
    } catch {
      // neden aşağıda sınıflanır
    }
  }
  const reason = classifyCaptureLimit({ url, hasHostPermission: await hasHostPermission(url), injected });
  await updateSession((s) => {
    if (!stillCurrent(s) || s.captureLimited === reason) return null;
    const { captureLimited: _previous, ...rest } = s;
    return reason ? { ...rest, captureLimited: reason } : rest;
  });
}

function captureTabFields(tab: chrome.tabs.Tab | null): CaptureTabFields {
  if (tab?.id === undefined) return {};
  return {
    tabId: tab.id,
    tabContext: tab.active ? 'active' : 'background',
    ...(tab.title ? { tabTitle: tab.title } : {}),
    ...(tab.url ? { tabUrl: tab.url } : {}),
  };
}

async function startSession(retestIssueKey?: string): Promise<LiveSessionSnapshot> {
  const tab = await getActiveTab();
  // Önce kayıt durumu yazılır, SONRA script enjekte edilir: aksi halde sayfanın ilk olayları
  // recording=false görüp düşerdi.
  let started = false;
  const next = await updateSession(async (previous) => {
    // Bulgu ve yeniden test aynı anda kaydedilmez: süren kayıt olduğu gibi kalır
    if (previous.recording && (previous.retest || retestIssueKey)) return null;
    started = true;
    await endPageCapture(previous);
    await preserveUnsavedSession(previous);
    await sessionShotsStore.clear().catch(() => undefined);
    return {
      ...DEFAULT_SESSION_DATA,
      ...captureTabFields(tab),
      recording: true,
      startedAt: new Date().toISOString(),
      captureId: crypto.randomUUID(),
      ...(retestIssueKey
        ? { retest: { issueKey: retestIssueKey, findingTab: previous.retest?.findingTab ?? pickCaptureTab(previous) } }
        : {}),
    };
  });
  if (started) await injectAndReport(next, tab?.url);
  // Enjeksiyon sonucu (captureLimited) da yansısın diye güncel durum okunur
  return toSnapshot(await updateSession(() => null));
}

async function stopSession(): Promise<LiveSessionSnapshot> {
  // Görsel sayısı oturumda tutulur (ekle/sil/temizle günceller); tüm kareleri IndexedDB'den okumaya gerek yok
  const stopped = await updateSession((current) => (current.recording ? { ...current, recording: false } : null));
  await endPageCapture(stopped);
  return toSnapshot(stopped);
}

/** "Kaydı sil": yalnız süren kayıt silinir; az önce pakete dönüşen kanıt korunur. */
async function discardSession(): Promise<LiveSessionSnapshot> {
  await captureBugChain;
  const discarded: ExtensionSessionData[] = [];
  const next = await updateSession((current) => {
    if (!current.recording) return null;
    discarded.push(current);
    return endedRetestSession(current);
  });
  for (const session of discarded) {
    await sessionShotsStore.clear().catch(() => undefined);
    await endPageCapture(session);
  }
  return toSnapshot(next);
}

async function resolveSessionTab(session: ExtensionSessionData) {
  // Kanıtlar kaydedilen sekmeye aittir; kullanıcı başka sekmeye geçtiyse onun URL'i/ekranı karışmasın
  const sessionTab =
    session.tabId !== undefined ? await chrome.tabs.get(session.tabId).catch(() => null) : null;
  // Kayıtlı sekme kapandıysa aktif sekmeye DÜŞÜLMEZ (iki sekmenin kanıtı karışmasın)
  return resolveCaptureTab(
    session.tabId,
    sessionTab,
    session.tabId === undefined ? await getActiveTab() : null,
  );
}

async function captureVisibleTabFile(session?: ExtensionSessionData): Promise<{
  file: EvidenceFile | null;
  issue?: ScreenshotIssue | undefined;
  tab: chrome.tabs.Tab | null;
}> {
  const decision = session
    ? await resolveSessionTab(session)
    : resolveCaptureTab(undefined, null, await getActiveTab());
  const tab = decision.kind === 'recorded' || decision.kind === 'active' ? decision.tab : null;
  let screenshotDataUrl: string | undefined;
  let screenshotIssue: ScreenshotIssue | undefined;

  if (decision.kind === 'recorded-closed') {
    screenshotIssue = 'tab-closed';
  } else if (!session && isRestrictedUrl(tab?.url)) {
    screenshotIssue = 'restricted-page';
  } else if (tab?.windowId !== undefined && canScreenshotTab(tab)) {
    // captureVisibleTab pencerenin GÖRÜNÜR sekmesini çeker: kayıtlı sekme arka plandaysa görüntü alınmaz
    try {
      screenshotDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      if (!session) {
        const [visibleTab] = await chrome.tabs.query({ windowId: tab.windowId, active: true }).catch(() => []);
        if (!visibleTab || visibleTab.id !== tab.id || (tab.url && visibleTab.url !== tab.url)) {
          screenshotDataUrl = undefined;
          screenshotIssue = 'capture-failed';
        }
      }
    } catch (err) {
      screenshotIssue = classifyScreenshotError(err, tab.url, await hasScreenshotAccess());
    }
  } else {
    screenshotIssue =
      tab && tab.active === false
        ? 'background-tab'
        : classifyScreenshotError(undefined, tab?.url ?? session?.tabUrl);
  }

  // Nedeni oturuma yaz (UI kısa bir yönlendirme gösterir); başarıda önceki sorun temizlenir
  if (session) {
    await updateSession((s) => {
      if (s.screenshotIssue === screenshotIssue) return null;
      const { screenshotIssue: _previous, ...rest } = s;
      return screenshotIssue ? { ...rest, screenshotIssue } : rest;
    });
  }

  if (!screenshotDataUrl) {
    return { file: null, issue: screenshotIssue, tab };
  }

  const now = new Date();
  const suffix = Math.random().toString(36).slice(2, 6);
  const file: EvidenceFile = {
    id: `shot-${now.getTime()}-${suffix}`,
    name: `tab-capture-${now.toTimeString().slice(0, 8).replace(/:/g, '-')}.png`,
    mimeType: 'image/png',
    sizeBytes: Math.round((screenshotDataUrl.length * 3) / 4),
    kind: 'screenshot',
    dataUrl: screenshotDataUrl,
    blurredAreasCount: 0,
  };
  return { file, tab };
}

async function captureScreenshotNow(addToSession = true): Promise<CaptureScreenshotResult> {
  if (addToSession) {
    const existing = await sessionShotsStore.loadAll().catch(() => []);
    if (existing.length >= MAX_BUNDLE_SCREENSHOTS) {
      return { file: null, limitReached: true };
    }
  }
  const session = await updateSession(() => null);
  const { file, issue } = await captureVisibleTabFile(session);
  if (!file) {
    return { file: null, ...(issue ? { issue } : {}) };
  }
  if (!addToSession) {
    return { file };
  }
  try {
    const res = await sessionShotsStore.append(file, MAX_BUNDLE_SCREENSHOTS);
    if (!res.added) {
      return { file: null, limitReached: true };
    }
    await updateSession((s) => ({ ...s, screenshotsCount: res.files.length }));
    broadcast({ type: 'SCREENSHOT_CAPTURED', payload: file, target: session.retest ? 'retest' : 'session' });
    return { file };
  } catch {
    return { file: null, issue: 'capture-failed' };
  }
}

/**
 * Bulgu yakalama tek sırada çalışır: "Durdur"a çift tıklama veya kısayol + düğme aynı anda gelirse ikinci
 * çağrı birincinin temizlediği oturumdan ikinci bir paket kurup ilkini (ve toplanan kareleri) ezemez.
 */
let captureBugChain: Promise<unknown> = Promise.resolve();
interface CaptureBugOptions {
  skipNewScreenshot?: boolean | undefined;
  /** Yalnız yeniden test oturumunu bitirir; oturum bulgunun ise dokunmaz. */
  retestOnly?: boolean | undefined;
}
/** Yeniden test oturumu kendi yerine yazılır ve `RETEST_CAPTURED` ile duyurulur: bulgu olarak null döner. */
function captureBugNow(options: CaptureBugOptions = {}): Promise<EvidenceBundle | null> {
  const run = captureBugChain.then(() => captureBugNowUnlocked(options));
  captureBugChain = run.catch(() => undefined);
  return run;
}

async function captureBugNowUnlocked(options: CaptureBugOptions): Promise<EvidenceBundle | null> {
  const previous = await updateSession(() => null); // bekleyen yazmalardan sonra güncel durum
  if (options.retestOnly && !previous.retest) return null;
  const collected = await sessionShotsStore.loadAll().catch(() => []);
  const hasSessionData =
    previous.steps.length + previous.networkErrors.length + previous.consoleErrors.length + previous.networkRequests.length + collected.length > 0;
  // "Kaydı durdur" yolu: paketlenecek bir şey yoksa (ör. önceki çağrı zaten paketledi) yeni paket kurulmaz
  if (options.skipNewScreenshot && !hasSessionData) {
    await updateSession((s) => {
      if (s.startedAt !== previous.startedAt) return null;
      if (s.retest) return endedRetestSession(s);
      return s.recording ? { ...s, recording: false } : null;
    });
    await endPageCapture(previous);
    if (previous.retest) broadcast({ type: 'RETEST_CAPTURED', payload: { issueKey: previous.retest.issueKey, bundle: null } });
    return null;
  }
  // Tek çekimde eski oturumun sekmesi kullanılmaz. Saklanmamış kanıt varsa kendi sekmesine bağlı kalır.
  const oneShot = !previous.recording && !hasSessionData;
  const session = oneShot ? DEFAULT_SESSION_DATA : previous;
  const retest = session.retest;

  let tab: chrome.tabs.Tab | null = null;
  const files: EvidenceBundle['files'] = [];

  if (collected.length > 0) {
    // Kullanıcı canlı kayıtta kendi karelerini topladı: hepsini pakete al, fazladan sürpriz kare ekleme
    files.push(...collected);
    const decision = await resolveSessionTab(session);
    tab = decision.kind === 'recorded' || decision.kind === 'active' ? decision.tab : null;
    if (session.screenshotIssue && session.screenshotIssue !== 'tab-closed') {
      await updateSession((s) => {
        const { screenshotIssue: _previous, ...rest } = s;
        return rest;
      });
    }
  } else if (options.skipNewScreenshot) {
    // Kullanıcı yalnızca kaydı durdurdu: habersiz yeni ekran görüntüsü alınmaz (Adım 1'de "+ Görüntü çek" var)
    const decision = await resolveSessionTab(session);
    tab = decision.kind === 'recorded' || decision.kind === 'active' ? decision.tab : null;
  } else {
    const single = await captureVisibleTabFile(session);
    tab = single.tab;
    if (single.file) files.push(single.file);
  }

  let domContext: Partial<Pick<EvidenceBundle['environment'], 'pageTitle' | 'moduleName' | 'dialogTitle'>> = {};
  if (tab?.id !== undefined && !isRestrictedUrl(tab.url)) {
    try {
      const reply: unknown = await Promise.race([
        chrome.tabs.sendMessage(tab.id, { type: 'GET_DOM_CONTEXT' }, { frameId: 0 }),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 350)),
      ]);
      const context = DomContextSchema.safeParse(reply);
      if (context.success) domContext = context.data;
    } catch {
      // Bağlam isteğe bağlıdır, yakalamaya devam edilir.
    }
  }

  const bundle = buildBundleFromSession({
    session,
    ...(await browserEnvironment()),
    url: tab?.url ?? session.tabUrl,
    viewport: tab?.width && tab?.height ? `${tab.width}×${tab.height}` : undefined,
    ...(domContext.pageTitle ? { pageTitle: domContext.pageTitle } : {}),
    ...(domContext.moduleName ? { moduleName: domContext.moduleName } : {}),
    ...(domContext.dialogTitle ? { dialogTitle: domContext.dialogTitle } : {}),
    files,
    now: new Date(),
    idSuffix: Math.random().toString(36).slice(2, 6),
    performanceThresholds: (await getCaptureSettings()).performance,
  });

  // Panel kapalı olsa bile kaybolmasın: önce sakla, oturum tamponunu temizle, kaydı kapat (P3), sonra yayınla
  let saved = false;
  try {
    await (retest ? retestStore.saveEvidence(retest.issueKey, bundle) : bundleStore.save(bundle));
    saved = true;
  } catch {
    // kota/IndexedDB hatası yakalamayı engellemez; bulgu yine panele iletilir
  }
  if (collected.length > 0) {
    await sessionShotsStore.clear().catch(() => undefined);
  }
  // Paketlenen veri oturumda kalmaz: tekrar "Durdur"/kısayol aynı adımlardan ikinci bir paket kuramaz.
  // Saklama başarısızsa tampon korunur (veri tek kopyada, panelde kalmasın).
  await updateSession((s) => {
    if (s.startedAt !== previous.startedAt) return null;
    if (oneShot) {
      // Pakete sonradan eklenen görüntüler bu çekimin sekmesine ait olmalıdır.
      return {
        ...DEFAULT_SESSION_DATA,
        ...captureTabFields(tab),
        ...(s.screenshotIssue ? { screenshotIssue: s.screenshotIssue } : {}),
      };
    }
    if (retest && saved) return endedRetestSession(s);
    return {
      ...s,
      recording: false,
      ...(collected.length > 0 ? { screenshotsCount: 0 } : {}),
      ...(saved
        ? { steps: [], networkErrors: [], consoleErrors: [], networkRequests: [], selectedNetworkRequestIds: [], noiseFilteredCount: 0, untrackedCount: 0, errorHosts: [], pageVitals: [], requestTimings: [] }
        : {}),
    };
  });
  await endPageCapture(previous);

  if (retest) {
    broadcast({ type: 'RETEST_CAPTURED', payload: { issueKey: retest.issueKey, bundle } });
    return null;
  }
  broadcast({ type: 'BUG_CAPTURED', payload: bundle });
  return bundle;
}

async function runJiraRpc<T>(operation: () => Promise<T>): Promise<JiraRpcResponse<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Jira isteği tamamlanamadı.' };
  }
}

function runConnectedJiraRpc<T>(conn: JiraConnectionSettings, operation: (pat: string) => Promise<T>) {
  return runJiraRpc(async () => operation(await jiraCredentials.requireFor(conn)));
}

// Kısayol desteği: Alt+Shift+B -> kayıt açıkken kare biriktir (açık bir bulgu olsa da süren kayda gider); açık paket varsa sonuna ekle; kayıt kapalıysa tek çekim yap
chrome.commands?.onCommand?.addListener((command, tab) => {
  if (command !== 'capture-bug') return;
  // sidePanel.open yalnızca kullanıcı hareketi geçerliyken çalışır: HİÇBİR await'ten önce çağrılır
  if (tab?.windowId !== undefined) chrome.sidePanel?.open?.({ windowId: tab.windowId }).catch(() => {});
  void (async () => {
    if ((await updateSession(() => null)).recording) {
      await captureScreenshotNow(true);
      return;
    }
    const pending = await bundleStore.loadLatest().catch(() => null);
    if (pending) {
      const existingShots = pending.files.filter((f) => f.kind === 'screenshot').length;
      if (existingShots >= MAX_BUNDLE_SCREENSHOTS) return;
      const res = await captureScreenshotNow(false);
      if (!res.file) return;
      const updated: EvidenceBundle = { ...pending, files: [...pending.files, res.file] };
      await bundleStore.save(updated).catch(() => undefined);
      broadcast({ type: 'SCREENSHOT_CAPTURED', payload: res.file, target: 'bundle' });
      return;
    }
    await captureBugNow();
  })();
});

// Sayfa yeniden yüklendiğinde kayıt hâlâ aktifse script'leri tekrar bağla
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const metaChanged = changeInfo.url !== undefined || changeInfo.title !== undefined;
  const plan = planInjection(changeInfo);
  if (!plan.inject && !metaChanged) return;
  void (async () => {
    // Gezinme sonrası oturumun sekme URL'i/başlığı güncel kalsın (ilk URL'de donmasın)
    const session = await updateSession((cur) => {
      if (!cur.recording || cur.tabId !== tabId) return null;
      if (!metaChanged || (tab.url === cur.tabUrl && tab.title === cur.tabTitle)) return null;
      return {
        ...cur,
        ...(tab.url ? { tabUrl: tab.url } : {}),
        ...(tab.title ? { tabTitle: tab.title } : {}),
      };
    });

    // Yalnızca KAYITLI sekmeye enjekte edilir (diğer sekmelerin fetch/console'u sarmalanmaz)
    if (plan.inject && session.recording && session.tabId === tabId) {
      await injectAndReport(session, tab.url ?? session.tabUrl, plan.immediate);
    }
  })();
});

// Kayıtlı sekme kapanırsa panel hemen bilgilendirilir; adımlar ve hatalar korunur, kanıt başka sekmeye taşınmaz
chrome.tabs.onRemoved.addListener((tabId) => {
  void updateSession((cur) => markRecordedTabClosed(cur, tabId));
});

// Başka sekmeye geçilince veya panel taze açılınca kayıtlı sekmenin aktifliğini doğrular (yeni izin gerekmez: tabs.get kimlik/aktiflik döner)
async function refreshRecordedTabState(): Promise<ExtensionSessionData> {
  const session = await updateSession(() => null);
  const tabId = session.tabId;
  if (!session.recording || tabId === undefined || session.tabContext === 'closed') {
    return session;
  }
  const active = await chrome.tabs
    .get(tabId)
    .then((t) => t.active)
    .catch(() => null);
  return updateSession((cur) => (cur.tabId === tabId ? applyRecordedTabState(cur, active) : null));
}

chrome.tabs.onActivated.addListener(() => {
  void refreshRecordedTabState();
});

// Hizmet çalışanı yeniden başlarsa rozet oturumla senkron kalsın
void loadSession().then(applyBadge);

// Mesaj yönlendirici (Side Panel & Content Script)
chrome.runtime.onMessage.addListener((rawMsg: unknown, sender, sendResponse) => {
  // AGENTS.md §2: gönderici ve payload şemadan geçmeden hiçbir mesaj işlenmez
  const verdict = validateIncomingMessage(rawMsg, sender, chrome.runtime.id);
  if (!verdict.ok) {
    const rejection = rejectionResponse(rawMsg, sender, chrome.runtime.id, verdict.reason);
    if (rejection) sendResponse(rejection);
    return false;
  }
  const msg: ExtensionRequestMessage = verdict.msg;
  const senderTabId = sender.tab?.id;
  const isRecordingSender = (session: ExtensionSessionData): boolean =>
    session.recording && senderTabId !== undefined && session.tabId === senderTabId;
  const allowsNetworkEvent = (session: ExtensionSessionData, timestamp: string, captureId: string) =>
    isRecordingSender(session) && sender.frameId === 0 && session.captureId === captureId
    && (!session.startedAt || Date.parse(timestamp) >= Date.parse(session.startedAt));
  // PUSH_* ve INCREMENT_NOISE yanıt beklemez: kanalı açık tutmamak için false döneriz
  const fireAndForget = msg.type.startsWith('PUSH_') || msg.type === 'INCREMENT_NOISE';

  const task = (async () => {
    switch (msg.type) {
      case 'GET_SESSION_STATE': {
        sendResponse(toSnapshot(await refreshRecordedTabState()));
        return;
      }
      case 'START_SESSION': {
        sendResponse(await startSession(msg.retestIssueKey));
        return;
      }
      case 'STOP_SESSION': {
        sendResponse(await stopSession());
        return;
      }
      case 'DISCARD_SESSION': {
        sendResponse(await discardSession());
        return;
      }
      case 'GET_LIVE_NETWORK': {
        const session = await updateSession(() => null);
        if (!session.recording || session.startedAt !== msg.startedAt) {
          sendResponse(null);
          return;
        }
        const entries = maskNetworkEvidence(session.networkErrors.slice(-50), session.networkRequests, await storageRedactionOptions());
        sendResponse({ startedAt: msg.startedAt, selectedRequestIds: session.selectedNetworkRequestIds ?? [], ...entries });
        return;
      }
      case 'SET_LIVE_NETWORK_REQUEST_INCLUDED': {
        const next = await updateSession((session) => {
          if (!session.recording || session.startedAt !== msg.startedAt || !session.networkRequests.some((item) => item.id === msg.id)) return null;
          const selected = new Set(session.selectedNetworkRequestIds);
          if (msg.included) selected.add(msg.id);
          else selected.delete(msg.id);
          return { ...session, selectedNetworkRequestIds: [...selected], networkRevision: (session.networkRevision ?? 0) + 1 };
        });
        sendResponse(next.recording && next.startedAt === msg.startedAt && next.networkRequests.some((item) => item.id === msg.id));
        return;
      }
      case 'CAPTURE_SCREENSHOT': {
        sendResponse(await captureScreenshotNow(msg.addToSession ?? true));
        return;
      }
      case 'CAPTURE_EXECUTION_SCREENSHOT': {
        const { file, issue } = await captureVisibleTabFile();
        sendResponse({ file, ...(issue ? { issue } : {}) });
        return;
      }
      case 'GET_SESSION_SCREENSHOTS': {
        const files = await sessionShotsStore.loadAll().catch(() => []);
        await updateSession((s) => (s.screenshotsCount === files.length ? null : { ...s, screenshotsCount: files.length }));
        sendResponse(files);
        return;
      }
      case 'REMOVE_SESSION_SCREENSHOT': {
        const files = await sessionShotsStore.remove(msg.id).catch(() => []);
        await updateSession((s) => ({ ...s, screenshotsCount: files.length }));
        sendResponse(files);
        return;
      }
      case 'CAPTURE_BUG_NOW': {
        sendResponse(await captureBugNow({ skipNewScreenshot: msg.skipNewScreenshot }));
        return;
      }
      case 'FOCUS_RECORDED_TAB': {
        const session = await updateSession(() => null);
        const tabId = session.tabId;
        const tab = tabId !== undefined ? await chrome.tabs.get(tabId).catch(() => null) : null;
        if (tabId === undefined || !tab) {
          // Sekme yok: durumu "kapandı" olarak yansıt (başka sekmeye odaklanılmaz)
          await updateSession((cur) => applyRecordedTabState(cur, null));
          sendResponse(false);
          return;
        }
        await chrome.tabs.update(tabId, { active: true });
        if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => undefined);
        sendResponse(true);
        return;
      }
      case 'RETRY_CAPTURE_INJECTION': {
        // "Site izni ver" sonrası: enjeksiyonu yenile; ekran görüntüsü erişimi geldiyse eski izin uyarısını kaldır
        const session = await updateSession(() => null);
        const tab = session.tabId !== undefined ? await chrome.tabs.get(session.tabId).catch(() => null) : null;
        const targetUrl = tab?.url ?? session.tabUrl;
        if (session.recording && session.tabId !== undefined && tab) {
          await injectAndReport(session, targetUrl);
        }
        if (session.screenshotIssue === 'permission-required' && (await hasScreenshotAccess())) {
          await updateSession((s) => {
            if (s.screenshotIssue !== 'permission-required') return null;
            const { screenshotIssue: _stale, ...rest } = s;
            return rest;
          });
        }
        sendResponse(toSnapshot(await updateSession(() => null)));
        return;
      }
      case 'FINISH_RETEST': {
        await captureBugNow({ skipNewScreenshot: true, retestOnly: true });
        sendResponse(true);
        return;
      }
      case 'GET_PENDING_RETEST': {
        sendResponse(await retestStore.load().catch(() => null));
        return;
      }
      case 'SAVE_RETEST_EVIDENCE': {
        sendResponse(await retestStore.saveEvidence(msg.payload.issueKey, msg.payload.bundle).then(() => true, () => false));
        return;
      }
      case 'SAVE_RETEST_REVIEW': {
        sendResponse(await retestStore.saveReview(msg.payload).then(() => true, () => false));
        return;
      }
      case 'CLEAR_PENDING_RETEST': {
        await retestStore.clear().catch(() => undefined);
        let unpacked = false;
        await updateSession((s) => {
          unpacked = Boolean(s.retest && !s.recording);
          return unpacked ? endedRetestSession(s) : null;
        });
        if (unpacked) await sessionShotsStore.clear().catch(() => undefined);
        sendResponse(true);
        return;
      }
      case 'GET_PENDING_BUNDLE': {
        sendResponse(await bundleStore.loadPending().catch(() => null));
        return;
      }
      case 'SAVE_PENDING_BUNDLE': {
        sendResponse(await bundleStore.save(msg.payload).then(() => true, () => false));
        return;
      }
      case 'SAVE_FINDING_REVIEW': {
        sendResponse(await bundleStore.saveReview(msg.payload).catch(() => false));
        return;
      }
      case 'CLEAR_PENDING_BUNDLE': {
        // "Yeni kayıt": saklanan bulgu silinir. Süren kaydın topladıkları o bulguya ait değildir, dokunulmaz
        await bundleStore.clear().catch(() => undefined);
        const { recording, retest } = await updateSession((s) => {
          if (s.retest) return { ...s, retest: { ...s.retest, findingTab: {} } };
          return s.recording ? null : { ...DEFAULT_SESSION_DATA };
        });
        if (!recording && !retest) await sessionShotsStore.clear().catch(() => undefined);
        sendResponse(true);
        return;
      }
      case 'PUSH_USER_STEP': {
        const capture = await getCaptureSettings();
        // Girilen değer adımda yer alır: saklanmadan önce maskelenir
        const payload = { ...msg.payload, label: clipStepValue(redactText(msg.payload.label, await storageRedactionOptions()).sanitized) };
        await updateSession((s) =>
          isRecordingSender(s) ? { ...s, steps: pushRingItem(s.steps, payload, capture.ringBufferSteps) } : null,
        );
        return;
      }
      case 'PUSH_CONSOLE_ERROR': {
        const capture = await getCaptureSettings();
        const payload = msg.payload;
        await updateSession((s) =>
          isRecordingSender(s)
            ? { ...s, consoleErrors: pushRingItem(s.consoleErrors, payload, capture.ringBufferErrors) }
            : null,
        );
        return;
      }
      case 'PUSH_NETWORK_ERROR': {
        const capture = await getCaptureSettings();
        const payload = msg.payload;
        const { outcome, notable } = classifyNetworkError(payload, capture);
        const options = outcome === 'record' ? await storageRedactionOptions() : undefined;
        // İzleme listesi dışında kalsa da gerçek hata veren servis, Ayarlar'da "izle" önerisi olarak sayılır
        await updateSession((s) => {
          if (!allowsNetworkEvent(s, payload.timestamp, msg.captureId)) return null;
          const errorHosts = notable ? bumpHostCount(s.errorHosts ?? [], payload.url) : s.errorHosts;
          const withHosts = errorHosts ? { ...s, errorHosts } : s;
          if (outcome === 'record') {
            // Önceki oturumdan geciken yanıt allowsNetworkEvent'teki zaman denetiminde düşer.
            const [safe] = maskNetworkEvidence([payload], [], options ?? {}).errors;
            if (safe) {
              return boundSessionNetworkBodies({
                ...withHosts,
                networkErrors: pushRingItem(s.networkErrors, safe, capture.ringBufferErrors),
                requestTimings: pushRequestTiming(s.requestTimings ?? [], requestTimingOf(safe)),
                networkRevision: (s.networkRevision ?? 0) + 1,
              });
            }
          }
          // Gerçek hata ama izleme listesi dışında: "normal kayıt" değil, ayrı sayılır (sessizce kaybolmasın)
          return outcome === 'untracked'
            ? { ...withHosts, untrackedCount: (s.untrackedCount ?? 0) + 1 }
            : { ...withHosts, noiseFilteredCount: s.noiseFilteredCount + 1 };
        });
        return;
      }
      case 'PUSH_NETWORK_REQUEST': {
        const capture = await getCaptureSettings();
        const url = networkRequestAddress(msg.payload.url);
        const request = url ? { ...msg.payload, url } : null;
        const kept = request && !isNoisyNetworkRequest(request, {
          ignoredDomains: capture.ignoredDomains,
          ignoredExtensions: capture.ignoredExtensions,
          trackedEndpoints: effectiveTrackedEndpoints(capture),
          keepSuccessfulRequests: true,
        }) ? { ...request, id: `req-${crypto.randomUUID()}` } : null;
        const safe = kept ? maskNetworkEvidence([], [kept], await storageRedactionOptions()).requests[0] : undefined;
        await updateSession((s) => {
          if (!allowsNetworkEvent(s, msg.payload.timestamp, msg.captureId)) return null;
          return safe
            ? boundSessionNetworkBodies({
                ...s,
                networkRequests: keepLiveNetworkRequest(s, safe),
                requestTimings: pushRequestTiming(s.requestTimings ?? [], requestTimingOf(safe)),
                networkRevision: (s.networkRevision ?? 0) + 1,
              })
            : { ...s, noiseFilteredCount: s.noiseFilteredCount + 1 };
        });
        return;
      }
      case 'PUSH_PAGE_VITALS': {
        // Adres ve öğe tanımı diğer kanıtlarla aynı maskelemeden geçer (sorgudaki e-posta, belirteç depoya ham yazılmaz)
        const safe = maskPageVitals(pageVitalsFromReport(msg.payload, new Date().toISOString()), await storageRedactionOptions());
        if (!safe) return;
        await updateSession((s) => (isRecordingSender(s) ? { ...s, pageVitals: upsertPageVitals(s.pageVitals ?? [], safe) } : null));
        return;
      }
      case 'INCREMENT_NOISE': {
        const count = msg.count;
        await updateSession((s) => (isRecordingSender(s) ? { ...s, noiseFilteredCount: s.noiseFilteredCount + count } : null));
        return;
      }
      case 'JIRA_HAS_PAT':
        sendResponse(await runJiraRpc(() => jiraCredentials.has(msg.conn)));
        return;
      case 'JIRA_SET_PAT':
        sendResponse(await runJiraRpc(async () => {
          await jiraCredentials.replace(msg.pat, msg.conn);
          return true;
        }));
        return;
      case 'JIRA_CLEAR_PAT':
        sendResponse(await runJiraRpc(async () => {
          await jiraCredentials.clear();
          return true;
        }));
        return;
      case 'JIRA_GET_SESSION_USER':
        sendResponse(await runJiraRpc(() => jiraCredentials.getUser(msg.conn)));
        return;
      case 'JIRA_TEST_CONNECTION': {
        const res = await runJiraRpc(() => jiraCredentials.test(msg.conn, async (pat) => {
          const gateway = msg.conn.gatewayUrl?.trim();
          if (!gateway) return makeJiraClient(msg.conn, pat).verifyConnection();
          const raw = await callGatewayOrThrow(gateway, '/api/v1/jira/myself', pat, {
            baseUrl: msg.conn.baseUrl, target: msg.conn.target, ...(msg.conn.email ? { email: msg.conn.email } : {}),
          });
          return JiraUserIdentitySchema.parse(raw);
        }, msg.candidatePat));
        sendResponse(res);
        return;
      }
      case 'JIRA_LIST_PROJECTS': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/projects', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
            });
            return JiraProjectSummarySchema.array().parse(raw);
          }
          return makeJiraClient(msg.conn, pat).listProjects();
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_LIST_ISSUE_TYPES': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/issuetypes', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
              projectKey: msg.projectKey,
            });
            return JiraIssueTypeSummarySchema.array().parse(raw);
          }
          return makeJiraClient(msg.conn, pat).listIssueTypes(msg.projectKey);
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_FETCH_CREATEMETA': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/createmeta', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
              projectKey: msg.projectKey,
              issueTypeName: msg.issueTypeName,
            });
            return JiraCreateMetaSnapshotSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).fetchCreateMeta(msg.projectKey, msg.issueTypeName);
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_SUBMIT_ISSUE': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(
              gw,
              '/api/v1/jira/issues',
              pat,
              {
                baseUrl: msg.conn.baseUrl,
                target: msg.conn.target,
                ...(msg.conn.email ? { email: msg.conn.email } : {}),
                payload: msg.payload,
              },
              [400, 502],
            );
            return JiraSubmissionResultSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).submitIssue(msg.payload);
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_SAVE_EXECUTION_EVIDENCE': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/execution-evidence', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              payload: msg.payload,
            });
            const result = ExecutionEvidenceResultSchema.safeParse(raw);
            if (!result.success) throw new Error('Koşumun kaydedildiği doğrulanamadı. Jira’da koşumu kontrol et.');
            return result.data;
          }
          return makeJiraClient(msg.conn, pat).saveExecutionEvidence(msg.payload);
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_LIST_EXECUTION_TESTS': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/execution-tests', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              executionId: msg.executionId,
            });
            const result = ExecutionTestsResultSchema.safeParse(raw);
            if (!result.success) throw new Error('Koşumdaki testler okunamadı.');
            return result.data;
          }
          return makeJiraClient(msg.conn, pat).listExecutionTests(msg.executionId);
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_LIST_EXECUTION_STATUSES': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const { baseUrl, target, gatewayUrl } = msg.conn;
          if (!gatewayUrl?.trim()) return makeJiraClient(msg.conn, pat).listExecutionStatuses();
          const raw = await callGatewayOrThrow(gatewayUrl.trim(), '/api/v1/jira/execution-statuses', pat, { baseUrl, target });
          const result = ExecutionStatusesSchema.safeParse(raw);
          if (!result.success) throw new Error('Sonuç seçenekleri alınamadı.');
          return result.data;
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_GET_EXECUTION_RUN_STATUS': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const { baseUrl, target, gatewayUrl } = msg.conn;
          const ids = { executionId: msg.executionId, scenarioId: msg.scenarioId };
          if (!gatewayUrl?.trim()) return makeJiraClient(msg.conn, pat).getExecutionRunStatus(ids);
          const raw = await callGatewayOrThrow(gatewayUrl.trim(), '/api/v1/jira/execution-run-status', pat, { baseUrl, target, ...ids });
          const result = ExecutionStatusNameSchema.safeParse(raw);
          if (!result.success) throw new Error('Mevcut sonuç okunamadı.');
          return result.data;
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_LIST_RETEST_STATUSES': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const { baseUrl, target, gatewayUrl } = msg.conn;
          if (!gatewayUrl?.trim()) return makeJiraClient(msg.conn, pat).listRetestStatuses(msg.projectKey, msg.preferredIssueType);
          const raw = await callGatewayOrThrow(gatewayUrl.trim(), '/api/v1/jira/retest-statuses', pat, {
            baseUrl,
            target,
            projectKey: msg.projectKey,
            ...(msg.preferredIssueType ? { preferredIssueType: msg.preferredIssueType } : {}),
          });
          const result = RetestStatusCatalogSchema.safeParse(raw);
          if (!result.success) throw new Error('Proje durumları okunamadı.');
          return result.data;
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_LIST_RETEST_ISSUES': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const { baseUrl, target, gatewayUrl } = msg.conn;
          if (!gatewayUrl?.trim()) return makeJiraClient(msg.conn, pat).listRetestIssues(msg.input);
          const raw = await callGatewayOrThrow(gatewayUrl.trim(), '/api/v1/jira/retest-issues', pat, {
            baseUrl,
            target,
            ...msg.input,
          });
          const result = RetestIssuesResultSchema.safeParse(raw);
          if (!result.success) throw new Error('Yeniden test edilecek hatalar okunamadı.');
          return result.data;
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_GET_RETEST_ISSUE': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const { baseUrl, target, gatewayUrl } = msg.conn;
          if (!gatewayUrl?.trim()) return makeJiraClient(msg.conn, pat).getRetestIssue(msg.issueKey);
          const raw = await callGatewayOrThrow(gatewayUrl.trim(), '/api/v1/jira/retest-issue', pat, {
            baseUrl,
            target,
            issueKey: msg.issueKey,
          });
          const result = RetestIssueDetailSchema.safeParse(raw);
          if (!result.success) throw new Error('Hata kaydı okunamadı.');
          return result.data;
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_SUBMIT_RETEST': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const { baseUrl, target, gatewayUrl } = msg.conn;
          if (!gatewayUrl?.trim()) return makeJiraClient(msg.conn, pat).submitRetest(msg.payload);
          const raw = await callGatewayOrThrow(gatewayUrl.trim(), '/api/v1/jira/retest-submit', pat, {
            baseUrl,
            target,
            payload: msg.payload,
          });
          const result = RetestSubmitResultSchema.safeParse(raw);
          if (!result.success) throw new Error('Yeniden test sonucunun kaydedildiği doğrulanamadı. Jira’da kontrol et.');
          return result.data;
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_RETRY_ARTIFACTS': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(
              gw,
              '/api/v1/jira/retry-artifacts',
              pat,
              {
                baseUrl: msg.conn.baseUrl,
                target: msg.conn.target,
                ...(msg.conn.email ? { email: msg.conn.email } : {}),
                issueKey: msg.issueKey,
                attachments: msg.attachments,
                issueLinks: msg.issueLinks,
              },
              [400, 502],
            );
            return JiraSubmissionResultSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).retryArtifacts(
            msg.issueKey,
            msg.attachments,
            msg.issueLinks,
          );
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_SEARCH_USERS': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/search-users', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
              query: msg.query,
              ...(msg.projectKey ? { projectKey: msg.projectKey } : {}),
              ...(msg.issueKey ? { issueKey: msg.issueKey } : {}),
              ...(msg.mode ? { mode: msg.mode } : {}),
              ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
            });
            return JiraFieldSearchOptionsSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).searchUsers({
            query: msg.query,
            ...(msg.projectKey ? { projectKey: msg.projectKey } : {}),
            ...(msg.issueKey ? { issueKey: msg.issueKey } : {}),
            ...(msg.mode ? { mode: msg.mode } : {}),
            ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
          });
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_SEARCH_EPICS': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/search-epics', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
              query: msg.query,
              ...(msg.projectKey ? { projectKey: msg.projectKey } : {}),
              ...(msg.parentLevel !== undefined ? { parentLevel: msg.parentLevel } : {}),
              ...(msg.childIssueTypeId ? { childIssueTypeId: msg.childIssueTypeId } : {}),
              ...(msg.includeAllProjects !== undefined ? { includeAllProjects: msg.includeAllProjects } : {}),
              ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
            });
            return JiraFieldSearchOptionsSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).searchEpics({
            query: msg.query,
            ...(msg.projectKey ? { projectKey: msg.projectKey } : {}),
            ...(msg.parentLevel !== undefined ? { parentLevel: msg.parentLevel } : {}),
            ...(msg.childIssueTypeId ? { childIssueTypeId: msg.childIssueTypeId } : {}),
            ...(msg.includeAllProjects !== undefined ? { includeAllProjects: msg.includeAllProjects } : {}),
            ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
          });
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_SEARCH_ISSUES': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/search-issues', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
              query: msg.query,
              ...(msg.projectKey ? { projectKey: msg.projectKey } : {}),
              ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
            });
            return JiraFieldSearchOptionsSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).searchIssues({
            query: msg.query,
            ...(msg.projectKey ? { projectKey: msg.projectKey } : {}),
            ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
          });
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_SEARCH_TEAMS': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/search-teams', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
              query: msg.query,
              ...(msg.provider ? { provider: msg.provider } : {}),
              ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
            });
            return JiraFieldSearchOptionsSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).searchTeams({
            query: msg.query,
            ...(msg.provider ? { provider: msg.provider } : {}),
            ...(msg.maxResults !== undefined ? { maxResults: msg.maxResults } : {}),
          });
        });
        sendResponse(res);
        return;
      }
      case 'JIRA_FIELD_AUTOCOMPLETE': {
        const res = await runConnectedJiraRpc(msg.conn, async (pat) => {
          const gw = msg.conn.gatewayUrl?.trim();
          if (gw) {
            const raw = await callGatewayOrThrow(gw, '/api/v1/jira/field-autocomplete', pat, {
              baseUrl: msg.conn.baseUrl,
              target: msg.conn.target,
              ...(msg.conn.email ? { email: msg.conn.email } : {}),
              autoCompleteUrl: msg.autoCompleteUrl,
              query: msg.query,
            });
            return JiraFieldSearchOptionsSchema.parse(raw);
          }
          return makeJiraClient(msg.conn, pat).queryAutoCompleteUrl(msg.autoCompleteUrl, msg.query);
        });
        sendResponse(res);
        return;
      }
      default: {
        if (isExtensionLlmMessage(msg)) {
          await llmHandler.handle(msg, sendResponse);
        }
        return;
      }
    }
  })();
  if (fireAndForget) task.catch(() => {}); // depolama hatası yakalama akışını/SW'yi düşürmesin
  return !fireAndForget;
});
