import {
  EvidenceFileSchema,
  EvidenceBundleSchema,
  LiveNetworkSnapshotSchema,
  PendingFindingSchema,
  TeamConfigSchema,
  resolveCaptureSettings,
  type EvidenceBundle,
  type EvidenceFile,
  type FindingReview,
  type LiveNetworkSnapshot,
  type PendingFinding,
  type TeamConfig,
} from '@qa-copilot/core';
import {
  CAPTURE_SETTINGS_KEY,
  SCREENSHOT_PERMISSION_ORIGINS,
  shouldRequestHostPermission,
  toChromeOriginPattern,
} from './capture-guard.js';
import { STORAGE_REDACTION_RULES_KEY } from './bundle-store.js';
import {
  ExecutionEvidenceResultSchema,
  ExecutionStatusNameSchema,
  ExecutionStatusesSchema,
  ExecutionTestsResultSchema,
  PendingRetestSchema,
  RetestCaptureSchema,
  RetestIssueDetailSchema,
  RetestIssuesResultSchema,
  RetestStatusCatalogSchema,
  RetestSubmitResultSchema,
} from '@qa-copilot/jira-kit';
import { z } from 'zod';
import type {
  JiraAttachmentInput,
  JiraCreateMetaSnapshot,
  JiraFieldSearchOption,
  JiraIssueLinkInput,
  JiraIssueTypeSummary,
  JiraProjectSummary,
  JiraSubmissionPayload,
  JiraSubmissionResult,
  JiraUserIdentity,
} from '@qa-copilot/jira-kit';
import {
  DEFAULT_UI_PREFERENCES,
  sanitizePreferences,
  type CaptureScreenshotResult,
  type HostBridge,
  type JiraConnectionSettings,
  type JiraHostBridge,
  type LiveSessionSnapshot,
  type LlmConnectionTarget,
  type LlmGenerateDraftRequest,
  type LlmGenerateDraftResponse,
  type LlmHostBridge,
  type LlmSummarizeSessionRequest,
  type LlmSummarizeSessionResponse,
  type LlmTestConnectionRequest,
  type LlmTestConnectionResponse,
  type ScreenshotTarget,
  type UiPreferences,
} from '@qa-copilot/ui';
import { PROVIDER_PRESETS, resolveLlmEndpointForPermission } from '@qa-copilot/ui/llm-runtime';
import type {
  ExtensionBroadcastMessage,
  ExtensionRequestMessage,
  JiraRpcResponse,
} from './messages.js';

const PREFS_KEY = 'qa-copilot:ext-prefs:v1';
const TEAM_CONFIG_KEY = 'qa-copilot:ext-team-config:v1';

const EMPTY_SNAPSHOT: LiveSessionSnapshot = {
  recording: false,
  stepsCount: 0,
  errorsCount: 0,
  noiseFilteredCount: 0,
  screenshotsCount: 0,
};

const CaptureScreenshotResultSchema = z.object({
  file: EvidenceFileSchema.nullable(),
  issue: z.enum(['background-tab', 'permission-required', 'restricted-page', 'capture-failed', 'tab-closed']).optional(),
  limitReached: z.boolean().optional(),
});

function sendRuntimeMessage<T>(msg: ExtensionRequestMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      reject(new Error('Chrome extension runtime kullanılamıyor'));
      return;
    }
    chrome.runtime.sendMessage(msg, (response: T) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });
}

async function sendJiraRpc<T>(msg: ExtensionRequestMessage): Promise<T> {
  const res = await sendRuntimeMessage<JiraRpcResponse<T>>(msg);
  if (!res || !res.ok) {
    if (res && !res.ok && res.aborted) {
      throw new DOMException(res.error || 'İstek iptal edildi.', 'AbortError');
    }
    const err = new Error(res?.error ?? 'Eklenti isteği başarısız oldu.');
    if (res && !res.ok && res.code) {
      (err as Error & { code?: string }).code = res.code;
    }
    throw err;
  }
  return res.data;
}

async function requestScreenshot(msg: Extract<ExtensionRequestMessage, { type: 'CAPTURE_SCREENSHOT' | 'CAPTURE_EXECUTION_SCREENSHOT' }>): Promise<CaptureScreenshotResult> {
  const failed: CaptureScreenshotResult = { file: null, issue: 'capture-failed' };
  try {
    const parsed = CaptureScreenshotResultSchema.safeParse(await sendRuntimeMessage<unknown>(msg));
    return parsed.success ? parsed.data : failed;
  } catch {
    return failed;
  }
}

function makeLlmRequestId(): string {
  return `llm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function ensureHostOriginPermission(targetUrl: string): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return;
  const origin = toChromeOriginPattern(targetUrl);
  if (!origin) return;
  try {
    const already = await chrome.permissions.contains({ origins: [origin] });
    if (!already) {
      await chrome.permissions.request({ origins: [origin] });
    }
  } catch {
    // İzin diyaloğu yoksa veya kısıtlıysa doğrudan SW isteğine devam edilir
  }
}

async function requireExecutionReadPermission(conn: JiraConnectionSettings): Promise<void> {
  // Bu bilgiler kendiliğinden yüklenir. İzin penceresi yalnızca kullanıcı eylemiyle açılabilir.
  const origin = toChromeOriginPattern(conn.gatewayUrl?.trim() || conn.baseUrl);
  if (origin && chrome.permissions?.contains && !(await chrome.permissions.contains({ origins: [origin] }))) {
    throw new Error('Jira’yı okumak için site izni gerekiyor. Ayarlar’da Jira bağlantısını test et.');
  }
}

/**
 * Chrome / Edge Manifest V3 Side Panel için HostBridge implementasyonu.
 * packages/ui içindeki ortak bileşenler bu köprü üzerinden canlı kayıt, ekran görüntüsü
 * ve izole oturum PAT'i ile (CORS olmadan) Jira aktarımı yapar.
 */
/** Arka planın kullandığı doğrulanmış ekip ayarları. */
function mirrorTeamSettings(config: TeamConfig): void {
  void chrome.storage?.local.set({
    [CAPTURE_SETTINGS_KEY]: resolveCaptureSettings(config.capture),
    [STORAGE_REDACTION_RULES_KEY]: config.redaction.customRules,
  }).catch(() => undefined);
}

/**
 * Kayıt başlarken (kullanıcı tıklamasıyla) isteğe bağlı site iznini ister. Aksi halde başka sekmeye/origin'e
 * geçince betik enjekte edilemez. Kısıtlı sayfada (eklenti/chrome://) izin istenmez. Reddedilirse kayıt yine
 * başlar; arka plan nedeni `captureLimited` olarak bildirir.
 */
async function ensureHostPermission(): Promise<void> {
  try {
    const origins = ['https://*/*', 'http://localhost/*', 'http://127.0.0.1/*'];
    // Tek await: izin penceresi kullanıcı hareketinin geçerlilik süresi içinde açılır
    const [[tab], granted] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      chrome.permissions.getAll(),
    ]);
    if (!shouldRequestHostPermission(tab?.url)) return;
    const have = new Set(granted.origins ?? []);
    if (have.has('<all_urls>') || origins.every((o) => have.has(o))) return;
    const tabOrigin = tab?.url ? toChromeOriginPattern(tab.url) : null;
    if (tabOrigin && have.has(tabOrigin)) return;
    // Tek pencere: reddedilirse ikinci kez sorulmaz; kayıt yine başlar ve neden arka planda sınıflanır
    await chrome.permissions.request({ origins }).catch(() => false);
  } catch {
    // izin API'si yoksa sessizce devam; neden arka planda sınıflanır
  }
}

export function createExtensionHostBridge(): HostBridge {
  const jira: JiraHostBridge = {
    async hasSessionPat(conn?: JiraConnectionSettings): Promise<boolean> {
      try {
        return await sendJiraRpc<boolean>({ type: 'JIRA_HAS_PAT', ...(conn ? { conn } : {}) });
      } catch {
        return false;
      }
    },

    async setSessionPat(pat: string, conn?: JiraConnectionSettings): Promise<void> {
      await sendJiraRpc<boolean>({ type: 'JIRA_SET_PAT', pat, ...(conn ? { conn } : {}) });
    },

    async clearSessionPat(): Promise<void> {
      await sendJiraRpc<boolean>({ type: 'JIRA_CLEAR_PAT' });
    },

    async getSessionUser(conn?: JiraConnectionSettings): Promise<JiraUserIdentity | null> {
      try {
        return await sendJiraRpc<JiraUserIdentity | null>({
          type: 'JIRA_GET_SESSION_USER',
          ...(conn ? { conn } : {}),
        });
      } catch {
        return null;
      }
    },

    async testConnection(conn: JiraConnectionSettings, candidatePat?: string): Promise<JiraUserIdentity> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraUserIdentity>({ type: 'JIRA_TEST_CONNECTION', conn, ...(candidatePat ? { candidatePat } : {}) });
    },

    async listProjects(conn: JiraConnectionSettings, opts?: { requestPermission?: boolean }): Promise<JiraProjectSummary[]> {
      if (opts?.requestPermission === false) {
        await requireExecutionReadPermission(conn);
      } else {
        await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      }
      return sendJiraRpc<JiraProjectSummary[]>({ type: 'JIRA_LIST_PROJECTS', conn });
    },

    async listIssueTypes(conn: JiraConnectionSettings, projectKey: string): Promise<JiraIssueTypeSummary[]> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraIssueTypeSummary[]>({ type: 'JIRA_LIST_ISSUE_TYPES', conn, projectKey });
    },

    async fetchCreateMeta(
      conn: JiraConnectionSettings,
      projectKey: string,
      issueTypeName: string,
    ): Promise<JiraCreateMetaSnapshot> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraCreateMetaSnapshot>({
        type: 'JIRA_FETCH_CREATEMETA',
        conn,
        projectKey,
        issueTypeName,
      });
    },

    async submitIssue(
      conn: JiraConnectionSettings,
      payload: JiraSubmissionPayload,
    ): Promise<JiraSubmissionResult> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraSubmissionResult>({
        type: 'JIRA_SUBMIT_ISSUE',
        conn,
        payload,
      });
    },

    async retryArtifacts(
      conn: JiraConnectionSettings,
      issueKey: string,
      attachments: JiraAttachmentInput[],
      issueLinks: JiraIssueLinkInput[],
    ): Promise<JiraSubmissionResult> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraSubmissionResult>({
        type: 'JIRA_RETRY_ARTIFACTS',
        conn,
        issueKey,
        attachments,
        issueLinks,
      });
    },

    async saveExecutionEvidence(conn, payload) {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      const result = await sendJiraRpc<unknown>({ type: 'JIRA_SAVE_EXECUTION_EVIDENCE', conn, payload });
      const parsed = ExecutionEvidenceResultSchema.safeParse(result);
      if (!parsed.success) throw new Error('Koşumun kaydedildiği doğrulanamadı. Jira’da koşumu kontrol et.');
      return parsed.data;
    },

    async listExecutionTests(conn, executionId) {
      await requireExecutionReadPermission(conn);
      const result = await sendJiraRpc<unknown>({ type: 'JIRA_LIST_EXECUTION_TESTS', conn, executionId });
      const parsed = ExecutionTestsResultSchema.safeParse(result);
      if (!parsed.success) throw new Error('Koşumdaki testler okunamadı.');
      return parsed.data;
    },

    async listExecutionStatuses(conn) {
      await requireExecutionReadPermission(conn);
      const result = ExecutionStatusesSchema.safeParse(await sendJiraRpc({ type: 'JIRA_LIST_EXECUTION_STATUSES', conn }));
      if (!result.success) throw new Error('Sonuç seçenekleri alınamadı.');
      return result.data;
    },

    async getExecutionRunStatus(conn, ids) {
      await requireExecutionReadPermission(conn);
      const result = ExecutionStatusNameSchema.safeParse(await sendJiraRpc({ type: 'JIRA_GET_EXECUTION_RUN_STATUS', conn, ...ids }));
      if (!result.success) throw new Error('Mevcut sonuç okunamadı.');
      return result.data;
    },

    async listRetestStatuses(conn, projectKey, preferredIssueType) {
      await requireExecutionReadPermission(conn);
      const raw = await sendJiraRpc<unknown>({
        type: 'JIRA_LIST_RETEST_STATUSES',
        conn,
        projectKey,
        ...(preferredIssueType ? { preferredIssueType } : {}),
      });
      const parsed = RetestStatusCatalogSchema.safeParse(raw);
      if (!parsed.success) throw new Error('Proje durumları okunamadı.');
      return parsed.data;
    },

    async listRetestIssues(conn, input) {
      await requireExecutionReadPermission(conn);
      const raw = await sendJiraRpc<unknown>({
        type: 'JIRA_LIST_RETEST_ISSUES',
        conn,
        input,
      });
      const parsed = RetestIssuesResultSchema.safeParse(raw);
      if (!parsed.success) throw new Error('Yeniden test edilecek hatalar okunamadı.');
      return parsed.data;
    },

    async getRetestIssue(conn, issueKey) {
      await requireExecutionReadPermission(conn);
      const raw = await sendJiraRpc<unknown>({
        type: 'JIRA_GET_RETEST_ISSUE',
        conn,
        issueKey,
      });
      const parsed = RetestIssueDetailSchema.safeParse(raw);
      if (!parsed.success) throw new Error('Hata kaydı okunamadı.');
      return parsed.data;
    },

    async submitRetest(conn, payload) {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      const raw = await sendJiraRpc<unknown>({
        type: 'JIRA_SUBMIT_RETEST',
        conn,
        payload,
      });
      const parsed = RetestSubmitResultSchema.safeParse(raw);
      if (!parsed.success) throw new Error('Yeniden test sonucunun kaydedildiği doğrulanamadı. Jira’da kontrol et.');
      return parsed.data;
    },

    async searchUsers(conn, opts): Promise<JiraFieldSearchOption[]> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraFieldSearchOption[]>({
        type: 'JIRA_SEARCH_USERS',
        conn,
        query: opts.query,
        ...(opts.projectKey ? { projectKey: opts.projectKey } : {}),
        ...(opts.issueKey ? { issueKey: opts.issueKey } : {}),
        ...(opts.mode ? { mode: opts.mode } : {}),
        ...(opts.maxResults !== undefined ? { maxResults: opts.maxResults } : {}),
      });
    },

    async searchEpics(conn, opts): Promise<JiraFieldSearchOption[]> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraFieldSearchOption[]>({
        type: 'JIRA_SEARCH_EPICS',
        conn,
        query: opts.query,
        ...(opts.projectKey ? { projectKey: opts.projectKey } : {}),
        ...(opts.includeAllProjects !== undefined ? { includeAllProjects: opts.includeAllProjects } : {}),
        ...(opts.parentLevel !== undefined ? { parentLevel: opts.parentLevel } : {}),
        ...(opts.childIssueTypeId ? { childIssueTypeId: opts.childIssueTypeId } : {}),
        ...(opts.maxResults !== undefined ? { maxResults: opts.maxResults } : {}),
      });
    },

    async searchIssues(conn, opts): Promise<JiraFieldSearchOption[]> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraFieldSearchOption[]>({
        type: 'JIRA_SEARCH_ISSUES',
        conn,
        query: opts.query,
        ...(opts.projectKey ? { projectKey: opts.projectKey } : {}),
        ...(opts.maxResults !== undefined ? { maxResults: opts.maxResults } : {}),
      });
    },

    async searchTeams(conn, opts): Promise<JiraFieldSearchOption[]> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraFieldSearchOption[]>({
        type: 'JIRA_SEARCH_TEAMS',
        conn,
        ...(opts.provider ? { provider: opts.provider } : {}),
        query: opts.query,
        ...(opts.maxResults !== undefined ? { maxResults: opts.maxResults } : {}),
      });
    },

    async queryFieldAutoComplete(conn, autoCompleteUrl, query): Promise<JiraFieldSearchOption[]> {
      await ensureHostOriginPermission(conn.gatewayUrl?.trim() || conn.baseUrl);
      return sendJiraRpc<JiraFieldSearchOption[]>({
        type: 'JIRA_FIELD_AUTOCOMPLETE',
        conn,
        autoCompleteUrl,
        query,
      });
    },
  };

  async function ensureLlmHostPermission(
    permUrl: string,
    req: { provider: LlmTestConnectionRequest['provider']; endpoint?: string | undefined },
    hasCandidateKey: boolean,
  ): Promise<void> {
    if (
      hasCandidateKey ||
      !PROVIDER_PRESETS[req.provider].requiresApiKey ||
      (await llm.hasSessionApiKey({ provider: req.provider, ...(req.endpoint ? { endpoint: req.endpoint } : {}) }))
    ) {
      await ensureHostOriginPermission(permUrl);
    }
  }

  const llm: LlmHostBridge = {
    async hasSessionApiKey(target: LlmConnectionTarget): Promise<boolean> {
      try {
        return await sendJiraRpc<boolean>({ type: 'LLM_HAS_KEY', target });
      } catch {
        return false;
      }
    },

    async saveSessionApiKey(target: LlmConnectionTarget, apiKey: string): Promise<void> {
      await sendJiraRpc<boolean>({ type: 'LLM_SAVE_KEY', target, apiKey });
    },

    async clearSessionApiKey(): Promise<void> {
      await sendJiraRpc<boolean>({ type: 'LLM_CLEAR_KEY' });
    },

    async testConnection(req: LlmTestConnectionRequest, candidateApiKey?: string): Promise<LlmTestConnectionResponse> {
      if (candidateApiKey !== undefined && !candidateApiKey.trim()) {
        return {
          ok: false,
          kind: 'config',
          code: 'LLM_KEY_REQUIRED',
          message: "Bu AI bağlantısı için Ayarlar'dan API anahtarını ekle.",
          latencyMs: 0,
        };
      }
      const permUrl = resolveLlmEndpointForPermission(req.provider, req.endpoint);
      if (permUrl) await ensureLlmHostPermission(permUrl, req, candidateApiKey !== undefined);
      if (candidateApiKey !== undefined) {
        return sendJiraRpc<LlmTestConnectionResponse>({ type: 'LLM_TEST_API_KEY', payload: req, apiKey: candidateApiKey });
      }
      return sendJiraRpc<LlmTestConnectionResponse>({ type: 'LLM_TEST_CONNECTION', payload: req });
    },

    async generateDraft(req: LlmGenerateDraftRequest): Promise<LlmGenerateDraftResponse> {
      const { signal, ...payload } = req;
      if (signal?.aborted) {
        throw new DOMException('İstek iptal edildi.', 'AbortError');
      }
      const permUrl = resolveLlmEndpointForPermission(req.provider, req.endpoint);
      if (permUrl) {
        await ensureLlmHostPermission(permUrl, req, false);
        if (signal?.aborted) {
          throw new DOMException('İstek iptal edildi.', 'AbortError');
        }
      }

      const requestId = makeLlmRequestId();
      const onAbort = () => {
        void sendRuntimeMessage<boolean>({ type: 'LLM_ABORT', requestId }).catch(() => {});
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        return await sendJiraRpc<LlmGenerateDraftResponse>({
          type: 'LLM_GENERATE_DRAFT',
          requestId,
          payload,
        });
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },

    async summarizeSession(req: LlmSummarizeSessionRequest): Promise<LlmSummarizeSessionResponse> {
      const { signal, ...payload } = req;
      if (signal?.aborted) {
        throw new DOMException('İstek iptal edildi.', 'AbortError');
      }
      const permUrl = resolveLlmEndpointForPermission(req.provider, req.endpoint);
      if (permUrl) {
        await ensureLlmHostPermission(permUrl, req, false);
        if (signal?.aborted) {
          throw new DOMException('İstek iptal edildi.', 'AbortError');
        }
      }

      const requestId = makeLlmRequestId();
      const onAbort = () => {
        void sendRuntimeMessage<boolean>({ type: 'LLM_ABORT', requestId }).catch(() => {});
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        return await sendJiraRpc<LlmSummarizeSessionResponse>({
          type: 'LLM_SUMMARIZE_SESSION',
          requestId,
          payload,
        });
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },
  };

  return {
    mode: 'extension',
    appVersion: typeof chrome !== 'undefined' ? chrome.runtime?.getManifest?.().version : undefined,
    jira,
    llm,

    async copyText(text: string): Promise<boolean> {
      try {
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {
        // Fallback aşağıda
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    },

    downloadBinary(filename: string, bytes: Uint8Array, mimeType: string): void {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },

    loadPreferences(): UiPreferences {
      try {
        const raw = window.localStorage.getItem(PREFS_KEY);
        if (!raw) return DEFAULT_UI_PREFERENCES;
        return sanitizePreferences(JSON.parse(raw));
      } catch {
        return DEFAULT_UI_PREFERENCES;
      }
    },

    savePreferences(prefs: UiPreferences): void {
      try {
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(sanitizePreferences(prefs)));
      } catch {
        // Yoksay
      }
    },

    loadTeamConfig(): TeamConfig | null {
      try {
        const raw = window.localStorage.getItem(TEAM_CONFIG_KEY);
        if (!raw) return null;
        const parsed = TeamConfigSchema.safeParse(JSON.parse(raw));
        if (parsed.success) mirrorTeamSettings(parsed.data); // eski kayıtlar için de arka planı senkronla
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },

    saveTeamConfig(config: TeamConfig): void {
      const validated = TeamConfigSchema.parse(config);
      try {
        window.localStorage.setItem(TEAM_CONFIG_KEY, JSON.stringify(validated));
        mirrorTeamSettings(validated);
      } catch {
        // Yoksay
      }
    },

    async getSessionState(): Promise<LiveSessionSnapshot> {
      try {
        const res = await sendRuntimeMessage<LiveSessionSnapshot>({ type: 'GET_SESSION_STATE' });
        return res ?? EMPTY_SNAPSHOT;
      } catch {
        return EMPTY_SNAPSHOT;
      }
    },

    async startSession(retestIssueKey?: string): Promise<LiveSessionSnapshot> {
      await ensureHostPermission();
      try {
        const res = await sendRuntimeMessage<LiveSessionSnapshot>({
          type: 'START_SESSION',
          ...(retestIssueKey ? { retestIssueKey } : {}),
        });
        return res ?? { ...EMPTY_SNAPSHOT, recording: true };
      } catch {
        return EMPTY_SNAPSHOT;
      }
    },

    async stopSession(): Promise<LiveSessionSnapshot> {
      try {
        const res = await sendRuntimeMessage<LiveSessionSnapshot>({ type: 'STOP_SESSION' });
        return res ?? EMPTY_SNAPSHOT;
      } catch {
        return EMPTY_SNAPSHOT;
      }
    },

    async discardSession(): Promise<LiveSessionSnapshot> {
      const snapshot = await sendRuntimeMessage<LiveSessionSnapshot | undefined>({ type: 'DISCARD_SESSION' });
      if (!snapshot) throw new Error('Kayıt silinemedi.');
      return snapshot;
    },

    async getLiveNetwork(startedAt: string): Promise<LiveNetworkSnapshot | null> {
      const res = await sendRuntimeMessage<unknown>({ type: 'GET_LIVE_NETWORK', startedAt });
      if (res === null) return null;
      return LiveNetworkSnapshotSchema.parse(res);
    },

    async setLiveNetworkRequestIncluded(startedAt: string, id: string, included: boolean): Promise<boolean> {
      const res = await sendRuntimeMessage<boolean>({ type: 'SET_LIVE_NETWORK_REQUEST_INCLUDED', startedAt, id, included });
      return res === true;
    },

    async focusRecordedTab(): Promise<void> {
      try {
        await sendRuntimeMessage<boolean>({ type: 'FOCUS_RECORDED_TAB' });
      } catch {
        // sekme zaten yoksa panel durumu yayından güncellenir
      }
    },

    async requestSitePermission(options): Promise<boolean> {
      if (typeof chrome === 'undefined' || !chrome.permissions?.request) return false;
      try {
        // Kullanıcı hareketi düşmesin: izin penceresi hiçbir await'ten önce açılır.
        // Ekran görüntüsü yalnızca <all_urls> ile kalıcı çalışır (tek site izni yetmez; bkz. capture-guard).
        const granted = await chrome.permissions.request({ origins: [...SCREENSHOT_PERMISSION_ORIGINS] });
        if (!granted) return false;
        if (options?.refreshRecording !== false) {
          await sendRuntimeMessage<LiveSessionSnapshot>({ type: 'RETRY_CAPTURE_INJECTION' }).catch(() => undefined);
        }
        return true;
      } catch {
        return false;
      }
    },

    captureScreenshot(options) {
      return requestScreenshot({
        type: 'CAPTURE_SCREENSHOT',
        ...(options?.addToSession !== undefined ? { addToSession: options.addToSession } : {}),
      });
    },

    captureExecutionScreenshot() {
      return requestScreenshot({ type: 'CAPTURE_EXECUTION_SCREENSHOT' });
    },

    async loadSessionScreenshots(): Promise<EvidenceFile[]> {
      try {
        const res = await sendRuntimeMessage<unknown>({ type: 'GET_SESSION_SCREENSHOTS' });
        if (!Array.isArray(res)) return [];
        return res
          .map((item) => EvidenceFileSchema.safeParse(item))
          .filter((p): p is { success: true; data: EvidenceFile } => p.success)
          .map((p) => p.data);
      } catch {
        return [];
      }
    },

    async removeSessionScreenshot(id: string): Promise<EvidenceFile[]> {
      try {
        const res = await sendRuntimeMessage<unknown>({ type: 'REMOVE_SESSION_SCREENSHOT', id });
        if (!Array.isArray(res)) return [];
        return res
          .map((item) => EvidenceFileSchema.safeParse(item))
          .filter((p): p is { success: true; data: EvidenceFile } => p.success)
          .map((p) => p.data);
      } catch {
        return [];
      }
    },

    async captureBugNow(options?: { skipNewScreenshot?: boolean }): Promise<EvidenceBundle | null> {
      try {
        const res = await sendRuntimeMessage<unknown>({
          type: 'CAPTURE_BUG_NOW',
          ...(options?.skipNewScreenshot ? { skipNewScreenshot: true } : {}),
        });
        const parsed = EvidenceBundleSchema.safeParse(res);
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },

    async loadPendingBundle(): Promise<PendingFinding | null> {
      try {
        const res = await sendRuntimeMessage<unknown>({ type: 'GET_PENDING_BUNDLE' });
        const parsed = PendingFindingSchema.safeParse(res);
        return parsed.success ? parsed.data : null; // AGENTS.md §2: şemadan geçmeden state'e girmez
      } catch {
        return null;
      }
    },

    async savePendingBundle(bundle: EvidenceBundle): Promise<void> {
      const saved = await sendRuntimeMessage<boolean>({ type: 'SAVE_PENDING_BUNDLE', payload: bundle });
      if (!saved) throw new Error('Kanıt paketi kaydedilemedi.');
    },

    async saveFindingReview(review: FindingReview): Promise<void> {
      const saved = await sendRuntimeMessage<boolean>({ type: 'SAVE_FINDING_REVIEW', payload: review });
      if (!saved) throw new Error('Bulgu taslağı kaydedilemedi.');
    },

    async clearPendingBundle(): Promise<void> {
      try {
        await sendRuntimeMessage<boolean>({ type: 'CLEAR_PENDING_BUNDLE' });
      } catch {
        // arka plan yanıt vermezse yerel durum yine temizlenir
      }
    },

    retest: {
      async finish() {
        await sendRuntimeMessage({ type: 'FINISH_RETEST' });
      },
      onCaptured(listener) {
        if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return () => {};
        const handler = (msg: ExtensionBroadcastMessage) => {
          if (msg?.type !== 'RETEST_CAPTURED') return;
          const parsed = RetestCaptureSchema.safeParse(msg.payload);
          if (parsed.success) listener(parsed.data);
        };
        chrome.runtime.onMessage.addListener(handler);
        return () => chrome.runtime.onMessage.removeListener(handler);
      },
      async load() {
        const parsed = PendingRetestSchema.safeParse(
          await sendRuntimeMessage<unknown>({ type: 'GET_PENDING_RETEST' }).catch(() => null),
        );
        return parsed.success ? parsed.data : null;
      },
      async saveEvidence(issueKey, bundle) {
        const saved = await sendRuntimeMessage<boolean>({ type: 'SAVE_RETEST_EVIDENCE', payload: { issueKey, bundle } });
        if (!saved) throw new Error('Yeniden test kanıtı kaydedilemedi.');
      },
      async saveReview(review) {
        const saved = await sendRuntimeMessage<boolean>({ type: 'SAVE_RETEST_REVIEW', payload: review });
        if (!saved) throw new Error('Yeniden test sonucu kaydedilemedi.');
      },
      async clear() {
        await sendRuntimeMessage({ type: 'CLEAR_PENDING_RETEST' });
      },
    },

    subscribeSessionUpdates(listener: (snapshot: LiveSessionSnapshot) => void): () => void {
      if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return () => {};
      const handler = (msg: ExtensionBroadcastMessage) => {
        if (msg?.type === 'SESSION_UPDATED') listener(msg.payload);
      };
      chrome.runtime.onMessage.addListener(handler);
      return () => chrome.runtime.onMessage.removeListener(handler);
    },

    subscribeBugCaptured(listener: (bundle: EvidenceBundle) => void): () => void {
      if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return () => {};
      const handler = (msg: ExtensionBroadcastMessage) => {
        if (msg?.type !== 'BUG_CAPTURED') return;
        const parsed = EvidenceBundleSchema.safeParse(msg.payload);
        if (parsed.success) listener(parsed.data);
      };
      chrome.runtime.onMessage.addListener(handler);
      return () => chrome.runtime.onMessage.removeListener(handler);
    },

    subscribeScreenshotCaptured(
      listener: (event: { file: EvidenceFile; target: ScreenshotTarget }) => void,
    ): () => void {
      if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return () => {};
      const handler = (msg: ExtensionBroadcastMessage) => {
        if (msg?.type !== 'SCREENSHOT_CAPTURED') return;
        const parsed = EvidenceFileSchema.safeParse(msg.payload);
        if (parsed.success) listener({ file: parsed.data, target: msg.target });
      };
      chrome.runtime.onMessage.addListener(handler);
      return () => chrome.runtime.onMessage.removeListener(handler);
    },
  };
}
