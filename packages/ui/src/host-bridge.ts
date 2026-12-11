import type {
  EvidenceBundle,
  EvidenceFile,
  FindingReview,
  HostCount,
  JiraTarget,
  LiveNetworkSnapshot,
  PendingFinding,
  TeamConfig,
} from '@qa-copilot/core';
import type {
  BugDraft,
  DraftTone,
  ExecutionCommentField,
  ExecutionEvidenceInput,
  ExecutionEvidenceResult,
  ExecutionRunIds,
  ExecutionTestsResult,
  JiraAttachmentInput,
  JiraCreateMetaSnapshot,
  JiraFieldSearchOption,
  JiraIssueLinkInput,
  JiraIssueTypeSummary,
  JiraProjectSummary,
  JiraSubmissionPayload,
  JiraSubmissionResult,
  JiraUserIdentity,
  JiraTeamProvider,
  PendingRetest,
  RetestCapture,
  RetestIssueDetail,
  RetestIssuesResult,
  RetestListInput,
  RetestReview,
  RetestStatusCatalog,
  RetestSubmitInput,
  RetestSubmitResult,
} from '@qa-copilot/jira-kit';
import { EXECUTION_COMMENT_FIELDS, RetestNumericIdSchema, RetestProjectKeySchema } from '@qa-copilot/jira-kit';
import {
  PROVIDER_PRESETS,
  type ConnectionTestResult,
  type LlmConnectionTarget,
  type LlmFailureKind,
  type LlmProviderId,
  type SessionReport,
  endpointCarriesCredential,
} from '@qa-copilot/llm-adapters';
export type { LlmConnectionTarget };
import type { RedactionOptions } from '@qa-copilot/redaction';

/** Canlı kaydın neden sınırlı olduğu (kayıt "açık" görünüp hiçbir şey yakalanmaması sessiz arıza olmasın). */
export type CaptureLimitReason = 'no-host-permission' | 'restricted-page' | 'injection-failed';
/** "Bulgu Yakala" sırasında ekran görüntüsü neden alınamadı. */
export type ScreenshotIssue =
  | 'background-tab'
  | 'permission-required'
  | 'restricted-page'
  | 'capture-failed'
  | 'tab-closed';

/** Kayıtlı sekmenin şu anki durumu: açık ve görünür, arka planda ya da kapalı. */
export type TabContext = 'active' | 'background' | 'closed';

export interface LiveSessionSnapshot {
  recording: boolean;
  captureLimited?: CaptureLimitReason;
  screenshotIssue?: ScreenshotIssue;
  tabContext?: TabContext;
  tabTitle?: string;
  tabUrl?: string;
  stepsCount: number;
  errorsCount: number;
  networkRequestsCount?: number;
  /** Canlı ağ listesi değiştiğinde artar. Ayrıntılar panelden istendiğinde okunur. */
  networkRevision?: number;
  noiseFilteredCount: number;
  /** İzleme listesi dışında kalıp kaydedilmeyen gerçek hata sayısı. */
  untrackedCount?: number;
  /** Canlı oturumda biriktirilmiş ekran görüntüsü sayısı (IndexedDB deposuyla senkron). */
  screenshotsCount?: number;
  /** Kayıt bulgu için değil, bu Jira kaydının yeniden testi için (docs/18). */
  retestIssueKey?: string;
  /** Bu oturumda en çok hata veren servisler (Ayarlar'da "izle" önerisi olarak gösterilir). */
  errorHosts?: HostCount[];
  startedAt?: string;
}

export interface CaptureScreenshotResult {
  file: EvidenceFile | null;
  issue?: ScreenshotIssue | undefined;
  limitReached?: boolean | undefined;
}

export interface JiraConnectionSettings {
  target: JiraTarget;
  baseUrl: string;
  gatewayUrl?: string | undefined;
  email?: string | undefined;
}

/**
 * Jira PAT ve API işlemleri için izole köprü.
 * PAT asla team-config.json'a veya kalıcı diske yazılmaz (Web: RAM, Extension: chrome.storage.session).
 */
export interface JiraHostBridge {
  hasSessionPat(conn?: JiraConnectionSettings): Promise<boolean>;
  setSessionPat(pat: string, conn?: JiraConnectionSettings): Promise<void>;
  clearSessionPat(): Promise<void>;
  getSessionUser?(conn?: JiraConnectionSettings): Promise<JiraUserIdentity | null>;
  testConnection(conn: JiraConnectionSettings, candidatePat?: string): Promise<JiraUserIdentity>;
  /** Kullanıcının erişebildiği projeler (proje seçimi Jira'dan gelir). */
  listProjects?(conn: JiraConnectionSettings, opts?: { requestPermission?: boolean }): Promise<JiraProjectSummary[]>;
  /** Projede oluşturulabilen kayıt tipleri. */
  listIssueTypes?(conn: JiraConnectionSettings, projectKey: string): Promise<JiraIssueTypeSummary[]>;
  fetchCreateMeta(
    conn: JiraConnectionSettings,
    projectKey: string,
    issueTypeName: string,
  ): Promise<JiraCreateMetaSnapshot>;
  submitIssue(
    conn: JiraConnectionSettings,
    payload: JiraSubmissionPayload,
  ): Promise<JiraSubmissionResult>;
  retryArtifacts(
    conn: JiraConnectionSettings,
    issueKey: string,
    attachments: JiraAttachmentInput[],
    issueLinks: JiraIssueLinkInput[],
  ): Promise<JiraSubmissionResult>;
  saveExecutionEvidence?(conn: JiraConnectionSettings, payload: ExecutionEvidenceInput): Promise<ExecutionEvidenceResult>;
  listExecutionTests?(conn: JiraConnectionSettings, executionId: string): Promise<ExecutionTestsResult>;
  listExecutionStatuses?(conn: JiraConnectionSettings): Promise<string[]>;
  getExecutionRunStatus?(conn: JiraConnectionSettings, ids: ExecutionRunIds): Promise<string>;
  listRetestStatuses?(conn: JiraConnectionSettings, projectKey: string, preferredIssueType?: string): Promise<RetestStatusCatalog>;
  listRetestIssues?(conn: JiraConnectionSettings, input: RetestListInput): Promise<RetestIssuesResult>;
  getRetestIssue?(conn: JiraConnectionSettings, issueKey: string): Promise<RetestIssueDetail>;
  submitRetest?(conn: JiraConnectionSettings, payload: RetestSubmitInput): Promise<RetestSubmitResult>;
  searchUsers?(
    conn: JiraConnectionSettings,
    opts: {
      query: string;
      projectKey?: string;
      issueKey?: string;
      mode?: 'assignable' | 'all';
      maxResults?: number;
    },
  ): Promise<JiraFieldSearchOption[]>;
  searchEpics?(
    conn: JiraConnectionSettings,
    opts: {
      query: string;
      projectKey?: string;
      includeAllProjects?: boolean;
      maxResults?: number;
      parentLevel?: number;
      childIssueTypeId?: string;
    },
  ): Promise<JiraFieldSearchOption[]>;
  searchIssues?(
    conn: JiraConnectionSettings,
    opts: {
      query: string;
      projectKey?: string;
      maxResults?: number;
    },
  ): Promise<JiraFieldSearchOption[]>;
  searchTeams?(
    conn: JiraConnectionSettings,
    opts: {
      query: string;
      maxResults?: number;
      provider?: JiraTeamProvider;
    },
  ): Promise<JiraFieldSearchOption[]>;
  queryFieldAutoComplete?(
    conn: JiraConnectionSettings,
    autoCompleteUrl: string,
    query: string,
  ): Promise<JiraFieldSearchOption[]>;
}

export interface LlmGenerateDraftRequest {
  provider: LlmProviderId;
  endpoint?: string | undefined;
  model?: string | undefined;
  /** İstek süresi (ms); verilmezse sağlayıcıya göre otomatik (bulut 30 sn, yerel 120 sn). */
  timeoutMs?: number | undefined;
  bundle: EvidenceBundle;
  redactionOptions?: RedactionOptions | undefined;
  tone: DraftTone;
  /** Ekran görüntüsünü de gönder (görseldeki yazı maskelenemez); varsayılan false. */
  includeScreenshots?: boolean | undefined;
  /** Testçinin seçtiği ana ağ hatasının kimliği; dar kanıt bütçesinde de modele gider. */
  primaryNetworkErrorId?: string | undefined;
  signal?: AbortSignal | undefined;
}

export interface LlmGenerateDraftResponse {
  draft: BugDraft;
  providerId: LlmProviderId;
  usedFallback: boolean;
  /** Yerel metin tahmini (sağlayıcı sayacı değil); yalnızca ipucunda gösterilir. */
  estimatedTokens?: number | undefined;
  fallbackReason?: string | undefined;
  /** Yedeğe düşme nedeninin sınıfı ve kullanıcıya gösterilebilir Türkçe metni (UI bunları gösterir). */
  fallbackKind?: LlmFailureKind | undefined;
  fallbackMessage?: string | undefined;
  latencyMs: number;
  /**
   * Sağlayıcının bildirdiği token kullanımı. Eklentide mesajlaşmayla şemasız gelir: gösterilmeden önce
   * `describeLlmUsage` içinde `LlmUsageSchema` ile süzülür.
   */
  usage?: unknown;
}

export interface LlmSummarizeSessionRequest {
  provider: LlmProviderId;
  endpoint?: string | undefined;
  model?: string | undefined;
  /** İstek süresi (ms); verilmezse sağlayıcıya göre otomatik (bulut 30 sn, yerel 120 sn). */
  timeoutMs?: number | undefined;
  charterTitle: string;
  bundles: EvidenceBundle[];
  notes?: string[] | undefined;
  redactionOptions?: RedactionOptions | undefined;
  signal?: AbortSignal | undefined;
}

export interface LlmSummarizeSessionResponse {
  report: SessionReport;
  providerId: LlmProviderId;
  usedFallback: boolean;
  fallbackReason?: string | undefined;
  /** Yedeğe düşme nedeninin sınıfı ve kullanıcıya gösterilebilir Türkçe metni (UI bunları gösterir). */
  fallbackKind?: LlmFailureKind | undefined;
  fallbackMessage?: string | undefined;
  latencyMs: number;
  /**
   * Sağlayıcının bildirdiği token kullanımı. Eklentide mesajlaşmayla şemasız gelir: gösterilmeden önce
   * `describeLlmUsage` içinde `LlmUsageSchema` ile süzülür.
   */
  usage?: unknown;
}

/** "Bağlantıyı test et": kanıt göndermeden sağlayıcıya tek küçük istek. */
export interface LlmTestConnectionRequest {
  provider: LlmProviderId;
  endpoint?: string | undefined;
  model?: string | undefined;
  /** İstek süresi (ms); verilmezse sağlayıcıya göre otomatik (bulut 30 sn, yerel 120 sn). */
  timeoutMs?: number | undefined;
}

export type LlmTestConnectionResponse = ConnectionTestResult;

/**
 * Canlı LLM sağlayıcıları ve Keşif Oturumu Özeti (SessionReport) için izole köprü.
 * API anahtarları asla team-config.json veya kalıcı diske yazılmaz (Web: RAM, Extension: chrome.storage.session).
 */
export interface LlmHostBridge {
  hasSessionApiKey(target: LlmConnectionTarget): Promise<boolean>;
  /** Anahtarı bağlantıyı denemeden oturum belleğine yazar; yoksa "Kaydet" düğmesi görünmez. */
  saveSessionApiKey?(target: LlmConnectionTarget, apiKey: string): Promise<void>;
  clearSessionApiKey(): Promise<void>;
  generateDraft(req: LlmGenerateDraftRequest): Promise<LlmGenerateDraftResponse>;
  summarizeSession(req: LlmSummarizeSessionRequest): Promise<LlmSummarizeSessionResponse>;
  /** Kanıtsız bağlantı testi. Aday anahtar verilirse doğrular ve aynı işlemde oturum kaydına yazar. */
  testConnection(req: LlmTestConnectionRequest, candidateApiKey?: string): Promise<LlmTestConnectionResponse>;
}

export type ScreenshotTarget = 'session' | 'bundle' | 'retest';

/** Yeniden test kaydı ve yarım kalan yeniden testin saklanması (bulgudan ayrı). */
export interface RetestRecordingBridge {
  /** Süren yeniden test kaydını bitirir; sonuç `onCaptured` ile gelir. */
  finish(): Promise<void>;
  onCaptured(listener: (capture: RetestCapture) => void): () => void;
  load(): Promise<PendingRetest | null>;
  saveEvidence(issueKey: string, bundle: EvidenceBundle): Promise<void>;
  saveReview(review: RetestReview): Promise<void>;
  clear(): Promise<void>;
}

/**
 * HostBridge — Mimari Sınır Sözleşmesi
 * packages/ui hiçbir zaman doğrudan chrome.* veya doğrudan harici API çağırmaz.
 */
export interface HostBridge {
  readonly mode: 'web' | 'extension';
  /** Kurulu sürüm (eklentide manifest sürümü); pilot geri bildiriminde hangi sürümün kullanıldığı görünsün. */
  readonly appVersion?: string | undefined;
  copyText(text: string): Promise<boolean>;
  downloadBinary(filename: string, bytes: Uint8Array, mimeType: string): void;
  loadPreferences(): UiPreferences;
  savePreferences(prefs: UiPreferences): void;

  // Canlı Web Kayıt Köprüsü (Extension modunda aktiftir)
  getSessionState?(): Promise<LiveSessionSnapshot>;
  /** `retestIssueKey` verilirse kayıt o hatanın yeniden testine aittir; açık bulguya dokunmaz. */
  startSession?(retestIssueKey?: string): Promise<LiveSessionSnapshot>;
  stopSession?(): Promise<LiveSessionSnapshot>;
  /** Süren kaydı durdurur ve topladıklarını siler; yanıt gelmezse hata fırlatır. */
  discardSession?(): Promise<LiveSessionSnapshot>;
  getLiveNetwork?(startedAt: string): Promise<LiveNetworkSnapshot | null>;
  setLiveNetworkRequestIncluded?(startedAt: string, id: string, included: boolean): Promise<boolean>;
  /** Kayıtlı sekmeden tek kare ekran görüntüsü çeker; addToSession=true ise oturum tamponuna ekler. */
  captureScreenshot?(options?: { addToSession?: boolean }): Promise<CaptureScreenshotResult>;
  /** Aktif sekmeden, bulgu kaydından bağımsız bir kanıt görüntüsü çeker. */
  captureExecutionScreenshot?(): Promise<CaptureScreenshotResult>;
  /** Canlı oturumda biriktirilmiş ekran görüntülerini IndexedDB'den yükler. */
  loadSessionScreenshots?(): Promise<EvidenceFile[]>;
  /** Canlı oturumdaki belirli bir ekran görüntüsünü kaldırır ve güncel listeyi döner. */
  removeSessionScreenshot?(id: string): Promise<EvidenceFile[]>;
  /**
   * Oturumu pakete çevirir ve kaydı durdurur. `skipNewScreenshot`: oturumda kare yoksa yeni görüntü ÇEKME
   * ("Kaydı durdur" kullanıcıdan habersiz ekran görüntüsü almasın).
   */
  captureBugNow?(options?: { skipNewScreenshot?: boolean }): Promise<EvidenceBundle | null>;
  /** Kayıtlı sekmeyi öne getirir (arka plandaysa "Sekmeye dön"). */
  focusRecordedTab?(): Promise<void>;
  /** Ekran görüntüsü ve yakalama için site erişim iznini (kullanıcı tıklamasıyla) ister, enjeksiyonu yeniler. */
  requestSitePermission?(options?: { refreshRecording?: boolean }): Promise<boolean>;
  /** Panel kapalıyken (kısayol) veya önceki oturumda yakalanan SON bulgu; yoksa null. */
  loadPendingBundle?(): Promise<PendingFinding | null>;
  /** Açık paketteki yerel düzenlemeleri (yeni görsel, silme, blur) IndexedDB'ye yansıtır. */
  savePendingBundle?(bundle: EvidenceBundle): Promise<void>;
  /** Taslak ve kanıt seçimini büyük kanıt dosyalarını yeniden yazmadan saklar. */
  saveFindingReview?(review: FindingReview): Promise<void>;
  /** "Yeni kayıt": saklanan bulguyu ve tamponu atar. */
  clearPendingBundle?(): Promise<void>;
  /**
   * Açık bulgu kalıcı olarak kaydedilemiyor (depo yok ya da son yazma başarısız): konak sayfa kapatılırken uyarır.
   * Bulgu kurtarılabildiği sürece `false` gelir; anahtar kaybı için uyarı istenmez. Eklenti uygulamaz.
   */
  setUnsavedWork?(unsaved: boolean): void;
  subscribeSessionUpdates?(listener: (snapshot: LiveSessionSnapshot) => void): () => void;
  subscribeBugCaptured?(listener: (bundle: EvidenceBundle) => void): () => void;
  subscribeScreenshotCaptured?(
    listener: (event: { file: EvidenceFile; target: ScreenshotTarget }) => void,
  ): () => void;

  retest?: RetestRecordingBridge;

  // Ekip Yapılandırması, Canlı LLM & Opsiyonel Jira Aktarım Köprüsü
  loadTeamConfig?(): TeamConfig | null;
  saveTeamConfig?(config: TeamConfig): void;
  jira?: JiraHostBridge;
  llm?: LlmHostBridge;
}

/** Sağlayıcı başına son adres ve model; sağlayıcı değişince saklanır, geri dönünce dolar. Anahtar ASLA girmez. */
export type LlmProfiles = Partial<Record<LlmProviderId, { endpoint: string; model: string }>>;

/** Adım 3'te başlığa katlanan ayrıntı bölümleri (tasarım becerisi §2.4). Temel alanlar listede yoktur, hep açıktır. */
export const REPORT_SECTION_IDS = ['triage', 'checks', 'environment', 'format', 'tech'] as const;
export type ReportSectionId = (typeof REPORT_SECTION_IDS)[number];

export interface UiPreferences {
  theme: 'light' | 'dark';
  outputFormat: 'wiki-markup' | 'markdown';
  jiraTarget: JiraTarget;
  jiraBaseUrl: string;
  jiraGatewayUrl: string;
  jiraEmail: string;
  /** Son kullanılan Jira projesi anahtarı (gizli değildir; bir sonraki aktarımda hazır gelir). */
  jiraProjectKey: string;
  /** Son kullanılan kayıt tipi adı (ör. Bug, Hata). */
  jiraIssueType: string;
  llmProvider: LlmProviderId;
  llmEndpoint: string;
  llmModel: string;
  llmProfiles: LlmProfiles;
  /** AI istek zaman aşımı (sn); 0 = otomatik (bulut 30, yerel 120). Geçerli aralık 5–600. */
  llmTimeoutSec: number;
  enableTckn: boolean;
  enableIban: boolean;
  enableCreditCard: boolean;
  enableJwt: boolean;
  /** Açık bırakılan ayrıntı bölümleri; varsayılan hepsi kapalı. */
  openReportSections: ReportSectionId[];
  /** Xray koşum yorumuna eklenecek bilgiler; boşsa yorum sunulmaz. */
  executionCommentFields: ExecutionCommentField[];
  /** Yeniden test sekmesinde son seçilen proje ve test durumu (gizli değildir). */
  retestProjectKey: string;
  retestStatusId: string;
  retestStatusName: string;
  retestIssueTypeId: string;
  retestOnlyMine: boolean;
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  theme: 'light',
  outputFormat: 'wiki-markup',
  jiraTarget: 'data-center',
  jiraBaseUrl: '',
  jiraGatewayUrl: '',
  jiraEmail: '',
  jiraProjectKey: '',
  jiraIssueType: '',
  llmProvider: 'mock',
  llmEndpoint: '',
  llmModel: '',
  llmProfiles: {},
  llmTimeoutSec: 0,
  enableTckn: true,
  enableIban: true,
  enableCreditCard: true,
  enableJwt: true,
  openReportSections: [],
  executionCommentFields: [...EXECUTION_COMMENT_FIELDS],
  retestProjectKey: '',
  retestStatusId: '',
  retestStatusName: '',
  retestIssueTypeId: '',
  retestOnlyMine: false,
};

/** Sistem tema tercihini algılar (Node/SSR/test ortamında deterministik olarak 'light' döner). */
export function detectSystemTheme(): 'light' | 'dark' {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

const PREFERENCE_ENUMS: Partial<Record<keyof UiPreferences, readonly string[]>> = {
  theme: ['light', 'dark'],
  outputFormat: ['wiki-markup', 'markdown'],
  jiraTarget: ['data-center', 'cloud'],
  llmProvider: Object.keys(PROVIDER_PRESETS),
};
const PREFERENCE_MAX_TEXT = 2000;

/**
 * v0.3.15 ve öncesinin sağlayıcı seçilince önceden doldurduğu, artık çağrılamayan varsayılan modeller. Yalnızca
 * bu tam değerler güncel varsayılana taşınır; testçinin kendi yazdığı ad korunur.
 */
const LEGACY_DEFAULT_MODELS: Partial<Record<LlmProviderId, string>> = {
  'azure-claude': 'claude-sonnet-4-5',
  'openai-compatible': 'anthropic/claude-3.7-sonnet',
};

/** Şablon adres (https://<kaynak>…) eski sürümlerin yazdığı yer tutucudur; değer sayılmaz. */
function isTemplateEndpoint(v: string): boolean {
  return /[<>]/.test(v);
}

/**
 * `llmProfiles` alanını süzer: yalnızca bilinen sağlayıcılar ve `{ endpoint, model }` metinleri kalır.
 * Nesne yeniden kurulduğu için fazladan alan (ör. yanlışlıkla yazılmış anahtar) asla geçmez.
 */
function sanitizeLlmProfiles(raw: unknown): LlmProfiles {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const out: LlmProfiles = {};
  for (const id of Object.keys(PROVIDER_PRESETS) as LlmProviderId[]) {
    const entry = source[id];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { endpoint, model } = entry as Record<string, unknown>;
    if (typeof endpoint !== 'string' || typeof model !== 'string') continue;
    if (endpoint.length > PREFERENCE_MAX_TEXT || model.length > PREFERENCE_MAX_TEXT) continue;
    if (isTemplateEndpoint(endpoint) || endpointCarriesCredential(endpoint)) continue;
    out[id] = { endpoint, model };
  }
  return out;
}

/** 0 (otomatik) ya da 5–600 tam sayı saniye. */
function isValidTimeoutSec(v: number): boolean {
  return v === 0 || (Number.isInteger(v) && v >= 5 && v <= 600);
}

/**
 * Saklanan (localStorage / chrome.storage) tercihleri çalışma zamanında doğrular: AGENTS.md §2.
 * Alan bazında çalışır; geçersiz bir alan yalnızca kendi değerini kaybeder, diğerleri korunur.
 * İlk açılışta (raw null/undefined) tema tercihi işletim sisteminin prefers-color-scheme ayarını izler.
 */
/**
 * Jira aktarımı ayrı bir "göster" ayarıyla değil, Jira adresiyle açılır (v0.4.4): adres yoksa Bulgu ekranında
 * Jira satırı çıkmaz, Ayarlar'da Jira kartı tek satır "Jira'yı bağla" olarak durur. Varsayılan adres boş = kapalı.
 */
export function isJiraExportEnabled(prefs: Pick<UiPreferences, 'jiraBaseUrl'>): boolean {
  return prefs.jiraBaseUrl.trim().length > 0;
}

/** Koşum kanıtı yalnızca ekran görüntüsü alıp Xray'e yazabilen eklentide çalışır. */
export function supportsExecutionEvidence(bridge: HostBridge): boolean {
  return bridge.mode === 'extension' && !!bridge.captureExecutionScreenshot && !!bridge.jira?.saveExecutionEvidence;
}

/** Yeniden test yalnızca ekran görüntüsü alıp Jira Data Center'a yazabilen eklentide çalışır. */
export function supportsRetest(bridge: HostBridge): boolean {
  return (
    bridge.mode === 'extension' &&
    !!bridge.captureExecutionScreenshot &&
    !!bridge.jira?.listRetestStatuses &&
    !!bridge.jira?.listRetestIssues &&
    !!bridge.jira?.getRetestIssue &&
    !!bridge.jira?.submitRetest
  );
}

export function sanitizePreferences(raw: unknown): UiPreferences {
  const out: Record<string, unknown> = {
    ...DEFAULT_UI_PREFERENCES,
    ...(raw === null || raw === undefined ? { theme: detectSystemTheme() } : {}),
  };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out as unknown as UiPreferences;

  const source = raw as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_UI_PREFERENCES) as Array<keyof UiPreferences>) {
    if (key === 'llmProfiles' || key === 'openReportSections' || key === 'executionCommentFields') continue; // nesne alanları: aşağıda ayrıca süzülür
    const value = source[key];
    if (value === undefined || typeof value !== typeof DEFAULT_UI_PREFERENCES[key]) continue;
    const allowed = PREFERENCE_ENUMS[key];
    if (allowed && !allowed.includes(value as string)) continue;
    if (typeof value === 'string' && value.length > PREFERENCE_MAX_TEXT) continue;
    if (key === 'llmTimeoutSec' && !isValidTimeoutSec(value as number)) continue;
    // Eski sürümler sağlayıcı seçilince şablon adresi (https://<kaynak>…) değer olarak yazıyordu; boş = varsayılan
    if (key === 'llmEndpoint' && isTemplateEndpoint(value as string)) continue;
    // Sorgusunda anahtar olan adres diske yazılmaz (v0.4.1 G5)
    if (key === 'llmEndpoint' && endpointCarriesCredential(value as string)) continue;
    if (key === 'retestProjectKey') {
      const parsed = value === '' ? { success: true as const, data: '' } : RetestProjectKeySchema.safeParse(value);
      if (!parsed.success) continue;
      out[key] = parsed.data;
      continue;
    }
    if (key === 'retestStatusId' || key === 'retestIssueTypeId') {
      const parsed = value === '' ? { success: true as const, data: '' } : RetestNumericIdSchema.safeParse(value);
      if (!parsed.success) continue;
      out[key] = parsed.data;
      continue;
    }
    if (key === 'retestStatusName' && (value as string).length > 200) continue;
    out[key] = value;
  }
  out['llmProfiles'] = sanitizeLlmProfiles(source['llmProfiles']);
  const sections = source['openReportSections'];
  out['openReportSections'] = Array.isArray(sections)
    ? REPORT_SECTION_IDS.filter((id) => sections.includes(id))
    : [];
  const commentFields = source['executionCommentFields'];
  out['executionCommentFields'] = Array.isArray(commentFields)
    ? EXECUTION_COMMENT_FIELDS.filter((field) => commentFields.includes(field))
    : [...EXECUTION_COMMENT_FIELDS];
  // Eski varsayılan (ör. Foundry'de `claude-sonnet-4-5`) çoğu kaynakta yok ve ilk istek başarısız oluyordu
  const provider = out['llmProvider'] as LlmProviderId;
  if (LEGACY_DEFAULT_MODELS[provider] !== undefined && out['llmModel'] === LEGACY_DEFAULT_MODELS[provider]) {
    out['llmModel'] = PROVIDER_PRESETS[provider].defaultModel ?? '';
  }
  return out as unknown as UiPreferences;
}
