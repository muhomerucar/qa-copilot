import {
  TeamConfigSchema,
  interpretGatewayResponse,
  type EvidenceBundle,
  type FindingReview,
  type PendingFinding,
  type TeamConfig,
} from '@qa-copilot/core';
import {
  JiraCreateMetaSnapshotSchema,
  JiraFieldSearchOptionsSchema,
  createJiraSessionCredentials,
  normalizeJiraBaseUrl,
  type JiraSessionCredential,
  JiraIssueTypeSummarySchema,
  JiraProjectSummarySchema,
  JiraRestClient,
  JiraSubmissionResultSchema,
  type JiraAttachmentInput,
  type JiraCreateMetaSnapshot,
  type JiraFieldSearchOption,
  type JiraIssueLinkInput,
  type JiraIssueTypeSummary,
  type JiraProjectSummary,
  type JiraSubmissionPayload,
  type JiraSubmissionResult,
  type JiraUserIdentity,
} from '@qa-copilot/jira-kit';
import {
  createLlmSessionCredentials,
  runLlmConnectionTest,
  runLlmDraftGeneration,
  runLlmSessionSummary,
  type LlmSessionCredential,
} from '@qa-copilot/ui/llm-runtime';
import { createBundleStore, createIndexedDbKv, type KeyValueStore } from '@qa-copilot/ui/finding-store';
import {
  sanitizePreferences,
  type HostBridge,
  type JiraConnectionSettings,
  type JiraHostBridge,
  type LlmGenerateDraftRequest,
  type LlmGenerateDraftResponse,
  type LlmHostBridge,
  type LlmSummarizeSessionRequest,
  type LlmSummarizeSessionResponse,
  type LlmTestConnectionRequest,
  type LlmTestConnectionResponse,
  type UiPreferences,
} from '@qa-copilot/ui';

const PREFS_STORAGE_KEY = 'qa-copilot:ui-prefs:v1';
const TEAM_CONFIG_STORAGE_KEY = 'qa-copilot:team-config:v1';
/** Eklentinin deposundan ayrı ad: aynı tarayıcıda iki konak birbirinin bulgusunu ezmez. */
const FINDINGS_DB_NAME = 'qa_copilot_web_findings';
/**
 * "Yeni kayıt" işareti. IndexedDB silmesi eşzamansızdır ve hemen ardından gelen sayfa yenilemesi onu yarıda
 * bırakabilir; işaret eşzamanlı yazılır, açılışta görülürse eski bulgu yüklenmeden silinir.
 */
const FINDINGS_CLEARED_KEY = 'qa-copilot:findings-cleared:v1';

function setClearedMark(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(FINDINGS_CLEARED_KEY, '1');
    else window.localStorage.removeItem(FINDINGS_CLEARED_KEY);
  } catch {
    // Depolama kısıtı: işaret olmadan da silme denenir
  }
}

function hasClearedMark(): boolean {
  try {
    return window.localStorage.getItem(FINDINGS_CLEARED_KEY) !== null;
  } catch {
    return false;
  }
}

function readTeamConfig(): TeamConfig | null {
  try {
    const raw = window.localStorage.getItem(TEAM_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = TeamConfigSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface WebHostBridgeOptions {
  /**
   * Açık bulgunun deposu. Verilmezse tarayıcı IndexedDB'si kullanılır; `null` (ya da IndexedDB yoksa)
   * kalıcılık kapalıdır ve kalıcılık yöntemleri tanımsız kalır.
   */
  findingKv?: KeyValueStore | null;
}

async function callGatewayJson<T>(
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
  return interpretGatewayResponse<T>(res, data, allowStructuredStatuses, 'Gateway isteği başarısız');
}

function createDirectJiraClient(conn: JiraConnectionSettings, pat: string): JiraRestClient {
  return new JiraRestClient({
    target: conn.target,
    baseUrl: conn.baseUrl,
    pat,
    ...(conn.email ? { email: conn.email } : {}),
  });
}

function wrapDirectNetworkError(err: unknown): Error {
  if (err instanceof TypeError) {
    return new Error(
      "Tarayıcı Jira'ya doğrudan ulaşamadı. Chrome/Edge eklentisini kullan ya da ekibinin verdiği ara sunucu adresini Ayarlar'da Gelişmiş bağlantı ayarına gir.",
    );
  }
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Standalone Web Paneli için HostBridge implementasyonu.
 * Tarayıcı Clipboard, Blob download ve localStorage kullanır; sıfır chrome.* bağımlılığı.
 * Güvenlik: Jira PAT ve AI API anahtarı yalnızca bellek içi (RAM) closure değişkenlerinde tutulur; diske/localStorage'a yazılmaz.
 * Açık bulgu (paket + testçinin düzenlemeleri) IndexedDB'de tutulur ve sayfa yenilenince geri gelir; yazmadan önce
 * ekip kurallarıyla maskelenir. Bu depoya anahtar girmez: yöntemler yalnızca kanıt paketi ve bulgu düzenlemesi alır.
 */
export function createWebHostBridge(options: WebHostBridgeOptions = {}): HostBridge {
  const findingKv =
    options.findingKv !== undefined
      ? options.findingKv
      : typeof indexedDB === 'undefined'
        ? null
        : createIndexedDbKv(FINDINGS_DB_NAME);
  const findingStore = findingKv
    ? createBundleStore(findingKv, async () => {
        const rules = readTeamConfig()?.redaction.customRules;
        return rules ? { customRules: rules } : {};
      })
    : null;
  let jiraCredential: JiraSessionCredential | null = null;
  const credentials = createJiraSessionCredentials(
    async () => jiraCredential,
    async (credential) => { jiraCredential = credential; },
  );
  let llmCredential: LlmSessionCredential | null = null;
  const llmCredentials = createLlmSessionCredentials(
    async () => llmCredential,
    async (credential) => { llmCredential = credential; },
  );

  const jira: JiraHostBridge = {
    hasSessionPat: credentials.has,
    setSessionPat: credentials.replace,
    clearSessionPat: credentials.clear,
    getSessionUser: credentials.getUser,

    async testConnection(conn, candidatePat) {
      return credentials.test(conn, async (pat) => {
        const gateway = conn.gatewayUrl?.trim();
        if (gateway) {
          return callGatewayJson<JiraUserIdentity>(gateway, '/api/v1/jira/myself', pat, {
            baseUrl: conn.baseUrl,
            target: conn.target,
            ...(conn.email ? { email: conn.email } : {}),
          });
        }
        return createDirectJiraClient(conn, pat).verifyConnection().catch((err) => { throw wrapDirectNetworkError(err); });
      }, candidatePat);
    },

    async listProjects(conn: JiraConnectionSettings): Promise<JiraProjectSummary[]> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        const raw = await callGatewayJson<unknown>(gw, '/api/v1/jira/projects', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
        });
        return JiraProjectSummarySchema.array().parse(raw);
      }
      try {
        return await createDirectJiraClient(conn, pat).listProjects();
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async listIssueTypes(conn: JiraConnectionSettings, projectKey: string): Promise<JiraIssueTypeSummary[]> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        const raw = await callGatewayJson<unknown>(gw, '/api/v1/jira/issuetypes', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
          projectKey,
        });
        return JiraIssueTypeSummarySchema.array().parse(raw);
      }
      try {
        return await createDirectJiraClient(conn, pat).listIssueTypes(projectKey);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async fetchCreateMeta(
      conn: JiraConnectionSettings,
      projectKey: string,
      issueTypeName: string,
    ): Promise<JiraCreateMetaSnapshot> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        const raw = await callGatewayJson<unknown>(gw, '/api/v1/jira/createmeta', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
          projectKey,
          issueTypeName,
        });
        return JiraCreateMetaSnapshotSchema.parse(raw);
      }
      try {
        return await createDirectJiraClient(conn, pat).fetchCreateMeta(projectKey, issueTypeName);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async submitIssue(
      conn: JiraConnectionSettings,
      payload: JiraSubmissionPayload,
    ): Promise<JiraSubmissionResult> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        const raw = await callGatewayJson<unknown>(
          gw,
          '/api/v1/jira/issues',
          pat,
          {
            baseUrl: conn.baseUrl,
            target: conn.target,
            ...(conn.email ? { email: conn.email } : {}),
            payload,
          },
          [400, 502],
        );
        return JiraSubmissionResultSchema.parse(raw);
      }
      try {
        return await createDirectJiraClient(conn, pat).submitIssue(payload);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async retryArtifacts(
      conn: JiraConnectionSettings,
      issueKey: string,
      attachments: JiraAttachmentInput[],
      issueLinks: JiraIssueLinkInput[],
    ): Promise<JiraSubmissionResult> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        const raw = await callGatewayJson<unknown>(
          gw,
          '/api/v1/jira/retry-artifacts',
          pat,
          {
            baseUrl: conn.baseUrl,
            target: conn.target,
            ...(conn.email ? { email: conn.email } : {}),
            issueKey,
            attachments,
            issueLinks,
          },
          [400, 502],
        );
        return JiraSubmissionResultSchema.parse(raw);
      }
      try {
        return await createDirectJiraClient(conn, pat).retryArtifacts(
          issueKey,
          attachments,
          issueLinks,
        );
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async searchUsers(conn, opts): Promise<JiraFieldSearchOption[]> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        return JiraFieldSearchOptionsSchema.parse(await callGatewayJson<unknown>(gw, '/api/v1/jira/search-users', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
          ...opts,
        }));
      }
      try {
        return await createDirectJiraClient(conn, pat).searchUsers(opts);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async searchEpics(conn, opts): Promise<JiraFieldSearchOption[]> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        return JiraFieldSearchOptionsSchema.parse(await callGatewayJson<unknown>(gw, '/api/v1/jira/search-epics', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
          ...opts,
        }));
      }
      try {
        return await createDirectJiraClient(conn, pat).searchEpics(opts);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async searchIssues(conn, opts): Promise<JiraFieldSearchOption[]> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        return JiraFieldSearchOptionsSchema.parse(await callGatewayJson<unknown>(gw, '/api/v1/jira/search-issues', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
          ...opts,
        }));
      }
      try {
        return await createDirectJiraClient(conn, pat).searchIssues(opts);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async searchTeams(conn, opts): Promise<JiraFieldSearchOption[]> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        return JiraFieldSearchOptionsSchema.parse(await callGatewayJson<unknown>(gw, '/api/v1/jira/search-teams', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
          ...opts,
        }));
      }
      try {
        return await createDirectJiraClient(conn, pat).searchTeams(opts);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },

    async queryFieldAutoComplete(conn, autoCompleteUrl, query): Promise<JiraFieldSearchOption[]> {
      const pat = await credentials.requireFor(conn);
      const gw = conn.gatewayUrl?.trim();
      if (gw) {
        return JiraFieldSearchOptionsSchema.parse(await callGatewayJson<unknown>(gw, '/api/v1/jira/field-autocomplete', pat, {
          baseUrl: conn.baseUrl,
          target: conn.target,
          ...(conn.email ? { email: conn.email } : {}),
          autoCompleteUrl,
          query,
        }));
      }
      try {
        return await createDirectJiraClient(conn, pat).queryAutoCompleteUrl(autoCompleteUrl, query);
      } catch (err) {
        throw wrapDirectNetworkError(err);
      }
    },
  };

  const llm: LlmHostBridge = {
    hasSessionApiKey: llmCredentials.has,

    saveSessionApiKey: llmCredentials.save,

    clearSessionApiKey: llmCredentials.clear,

    async generateDraft(req: LlmGenerateDraftRequest): Promise<LlmGenerateDraftResponse> {
      const apiKey = await llmCredentials.resolveKeyFor(req);
      return runLlmDraftGeneration(req, apiKey);
    },

    async summarizeSession(req: LlmSummarizeSessionRequest): Promise<LlmSummarizeSessionResponse> {
      const apiKey = await llmCredentials.resolveKeyFor(req);
      return runLlmSessionSummary(req, apiKey);
    },

    async testConnection(req: LlmTestConnectionRequest, candidateApiKey?: string): Promise<LlmTestConnectionResponse> {
      return llmCredentials.test(req, (apiKey) => runLlmConnectionTest(req, apiKey), candidateApiKey);
    },
  };

  const findings: Pick<HostBridge, 'loadPendingBundle' | 'savePendingBundle' | 'saveFindingReview' | 'clearPendingBundle'> =
    findingStore
      ? {
          async loadPendingBundle(): Promise<PendingFinding | null> {
            if (hasClearedMark()) {
              // Önceki "Yeni kayıt" silmesi yarıda kalmış olabilir: eski bulgu geri gelmez
              await findingStore.clear().catch(() => undefined);
              setClearedMark(false);
              return null;
            }
            // Depo okurken şemadan geçirir (AGENTS.md §2); bozuk kayıt silinir ve boş başlanır
            return findingStore.loadPending().catch(() => null);
          },
          async savePendingBundle(bundle: EvidenceBundle): Promise<void> {
            await findingStore.save(bundle);
          },
          async saveFindingReview(review: FindingReview): Promise<void> {
            if (!(await findingStore.saveReview(review))) throw new Error('Bulgu taslağı kaydedilemedi.');
          },
          async clearPendingBundle(): Promise<void> {
            setClearedMark(true);
            try {
              await findingStore.clear();
              setClearedMark(false);
            } catch {
              // İşaret kalır: sonraki açılış silmeyi tamamlar
            }
          },
        }
      : {};

  /** Kaydedilemeyen açık bulgu varken tarayıcının "sayfadan ayrıl" onayı (W5). */
  let unloadGuard: ((event: BeforeUnloadEvent) => void) | null = null;
  function setUnsavedWork(unsaved: boolean): void {
    if (unsaved && !unloadGuard) {
      unloadGuard = (event) => {
        event.preventDefault();
        // Eski Chromium/Safari onayı yalnızca returnValue ile açar
        event.returnValue = '';
      };
      window.addEventListener('beforeunload', unloadGuard);
    } else if (!unsaved && unloadGuard) {
      window.removeEventListener('beforeunload', unloadGuard);
      unloadGuard = null;
    }
  }

  return {
    mode: 'web',
    jira,
    llm,
    ...findings,
    setUnsavedWork,

    async copyText(text: string): Promise<boolean> {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {
        // Fallback aşağıda
      }
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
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
        const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
        if (!raw) return sanitizePreferences(null);
        return sanitizePreferences(JSON.parse(raw));
      } catch {
        return sanitizePreferences(null);
      }
    },

    savePreferences(prefs: UiPreferences): void {
      try {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(sanitizePreferences(prefs)));
      } catch {
        // Private browsing storage kısıtı sessizce yoksayılır
      }
    },

    loadTeamConfig(): TeamConfig | null {
      return readTeamConfig();
    },

    saveTeamConfig(config: TeamConfig): void {
      // Şema-Öncelikli güvenlik: PAT/sır barındıran hiçbir config kaydedilemez
      const validated = TeamConfigSchema.parse(config);
      try {
        window.localStorage.setItem(TEAM_CONFIG_STORAGE_KEY, JSON.stringify(validated));
      } catch {
        // Yoksay
      }
    },
  };
}
