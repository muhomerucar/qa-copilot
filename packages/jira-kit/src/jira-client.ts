import { z } from 'zod';
import type { JiraTarget } from '@qa-copilot/core';
import { redactText } from '@qa-copilot/redaction';
import {
  JiraIssueTypeNotFoundError,
  LegacyCreateMetaSchema,
  RawCreateMetaFieldSchema,
  parseCreateMetaDc9,
  parseCreateMetaLegacy8,
} from './createmeta-parser.js';
import {
  JiraFieldSearchOptionsSchema,
  JiraIssueKeySchema,
  JiraIssueTypeSummarySchema,
  JiraProjectSummarySchema,
  JiraSubmissionResultSchema,
  JiraUserIdentitySchema,
  type JiraFieldSearchOption,
  type JiraUserIdentity,
  type JiraTeamProvider,
  type JiraAttachmentInput,
  type JiraIssueTypeSummary,
  type JiraProjectSummary,
  type JiraCreateMetaSnapshot,
  type JiraIssueLinkInput,
  type JiraSubmissionPayload,
  type JiraSubmissionResult,
} from './schemas.js';
import { foldProjectSearchText, projectMatchesFoldedQuery } from './project-search.js';

import { normalizeJiraBaseUrl, resolveJiraRestUrl } from './jira-url.js';
import {
  ExecutionEvidenceError,
  ExecutionEvidenceInputSchema,
  ExecutionIssueIdSchema,
  ExecutionRunIdsSchema,
  ExecutionStatusNameSchema,
  ExecutionStatusesSchema,
  ExecutionTestsResultSchema,
  MAX_EXECUTION_EVIDENCE_BASE64_CHARS,
  MAX_EXECUTION_EVIDENCE_TEXT_BYTES,
  MAX_EXECUTION_TESTS,
  decodeExecutionEvidenceText,
  executionEvidenceUuid,
  nameNewExecutionEvidence,
  writeExecutionEvidenceInOrder,
  type ExecutionEvidenceInput,
  type ExecutionEvidenceResult,
  type ExecutionRunIds,
  type ExecutionTestsResult,
  type ExecutionVerification,
} from './execution-evidence.js';
import { encodeTextFile, UTF8_TEXT_MIME } from './text-file.js';
import { bytesToBase64, stripImageMetadataFromDataUrl } from './image-metadata.js';
import { JiraHttpError } from './jira-errors.js';
import {
  RetestError,
  RetestIssueDetailSchema,
  RetestIssueKeyInputSchema,
  RetestIssuesResultSchema,
  RetestListInputSchema,
  RetestNumericIdSchema,
  RetestProjectKeySchema,
  RetestStatusCatalogSchema,
  RetestSubmitInputSchema,
  RetestSubmitResultSchema,
  retestMarker,
  type RetestAttachmentMeta,
  type RetestAttachmentResult,
  type RetestIssueDetail,
  type RetestIssuesResult,
  type RetestListInput,
  type RetestPermissions,
  type RetestStatusCatalog,
  type RetestSubmitInput,
  type RetestSubmitResult,
} from './retest.js';

export { JiraIssueTypeNotFoundError, JiraHttpError };

export type JiraFetchLike = typeof fetch;


export interface JiraClientConfig {
  target: JiraTarget;
  baseUrl: string;
  pat: string; // Data Center: PAT | Cloud: API Token
  email?: string | undefined; // Jira Cloud Basic Auth için zorunlu
  fetchImpl?: JiraFetchLike | undefined;
  allowInsecureHttp?: boolean | undefined;
  /** Her istek için zaman aşımı (varsayılan 30 sn). */
  timeoutMs?: number | undefined;
}

const JiraUserResponseSchema = z.object({
  accountId: z.string().max(255).nullish(),
  name: z.string().max(255).nullish(),
  displayName: z.string().max(255).nullish(),
  active: z.boolean().optional(),
});
const JiraCreateResponseSchema = z.object({ key: JiraIssueKeySchema });
const XrayTestRunSchema = z.object({
  id: z.number().int().positive().safe(),
  testExecKey: JiraIssueKeySchema,
  testKey: JiraIssueKeySchema,
  status: z.string(),
  evidences: z.array(z.object({ fileName: z.string() })).nullish(),
  defects: z.array(z.object({ key: JiraIssueKeySchema })).nullish(),
  comment: z.unknown(),
});
const XrayCommentSchema = z.object({ raw: z.string().nullable() });
/** Jira metin alanlarının varsayılan üst sınırı. */
const MAX_JIRA_TEXT_CHARS = 32_767;
const XrayStatusesSchema = z.array(z.object({ name: ExecutionStatusNameSchema })).min(1).max(1000);
const XrayExecutionTestsSchema = z.array(z.object({
  key: JiraIssueKeySchema,
  summary: z.string().max(500).nullish(),
})).max(MAX_EXECUTION_TESTS);
const MAX_EXECUTION_TEST_PAGES = 40;
const XRAY_API_PATH = '/rest/raven/1.0/api';

/** Jira satır sonlarını CRLF'ye çevirebilir: karşılaştırma ve birleştirme tek biçimle yapılır. */
const unixLines = (text: string) => text.replace(/\r\n?/g, '\n');

function verificationStatus(found: boolean, observed: boolean): ExecutionVerification {
  if (found) return 'confirmed';
  return observed ? 'missing' : 'unconfirmed';
}

const JiraErrorResponseSchema = z.object({
  errors: z.record(z.string().max(150), z.string().max(1500)).optional(),
  errorMessages: z.array(z.string().max(1500)).max(30).optional(),
});

const JiraIssueTypeResponseSchema = JiraIssueTypeSummarySchema.extend({
  id: z.union([z.string().min(1).max(32), z.number().int().nonnegative()]).transform(String),
  untranslatedName: z.string().max(255).optional(),
});
const JiraMetaPageSchema = z.object({
  startAt: z.number().int().nonnegative().optional(),
  start: z.number().int().nonnegative().optional(),
  total: z.number().int().nonnegative().optional(),
  isLast: z.boolean().optional(),
  last: z.boolean().optional(),
  values: z.array(z.unknown()).optional(),
  issueTypes: z.array(z.unknown()).optional(),
  fields: z.array(z.unknown()).optional(),
});
const META_PAGE_SIZE = 50;
const MAX_META_PAGES = 10;

const JiraProjectResponseSchema = JiraProjectSummarySchema.extend({
  key: z.string().min(1).max(255).optional(), name: z.string().default(''),
});
const IssuePickerIssueSchema = z.object({
  key: JiraIssueKeySchema,
  summary: z.string().max(500).optional(),
  summaryText: z.string().max(500).optional(),
});
const IssuePickerResponseSchema = z.object({
  sections: z.array(z.object({
    issues: IssuePickerIssueSchema.array().max(1000).optional(),
  })).max(20),
});
const JiraSearchResponseSchema = z.object({
  issues: z.array(z.object({
    key: JiraIssueKeySchema,
    fields: z.object({ summary: z.string().max(300).optional() }).optional(),
  })).max(1000),
});
const GreenHopperResponseSchema = z.object({
  epicLists: z.array(z.object({
    epicNames: z.array(z.object({
      key: JiraIssueKeySchema,
      name: z.string().max(300).optional(),
      summary: z.string().max(300).optional(),
      done: z.boolean().optional(),
    })).max(1000),
  })).max(20),
});
const JiraTeamListSchema = z.array(z.object({
  id: z.union([z.string().max(255), z.number().int()]),
  name: z.string().max(500).optional(),
  title: z.string().max(500).optional(),
})).max(10000);
const SearchOptionText = z.string().max(500).nullish();
const AutoCompleteListSchema = z.array(z.union([z.string().max(500), z.object({
  value: z.union([z.string().max(500), z.number()]).nullish(),
  id: z.union([z.string().max(500), z.number()]).nullish(),
  key: SearchOptionText,
  accountId: SearchOptionText,
  name: SearchOptionText,
  label: SearchOptionText,
  displayName: SearchOptionText,
  html: SearchOptionText,
  summary: SearchOptionText,
})])).max(2000);
const AutoCompleteResponseSchema = z.object({
  suggestions: AutoCompleteListSchema.optional(),
  values: AutoCompleteListSchema.optional(),
  items: AutoCompleteListSchema.optional(),
  results: AutoCompleteListSchema.optional(),
  users: AutoCompleteListSchema.optional(),
});
const ExistingArtifactsSchema = z.object({
  fields: z.object({
    attachment: z.array(z.object({ filename: z.string(), size: z.number().nonnegative() })).optional(),
    issuelinks: z.array(z.object({
      type: z.object({ name: z.string() }),
      inwardIssue: JiraCreateResponseSchema.optional(),
      outwardIssue: JiraCreateResponseSchema.optional(),
    })).optional(),
  }),
});

const JiraIdStringSchema = z.union([z.string(), z.number().int().nonnegative()]).transform((v) => String(v).trim());
const RetestProjectStatusesResponseSchema = z.array(z.object({
  id: JiraIdStringSchema,
  name: z.string().trim().min(1).max(255),
  subtask: z.boolean().default(false),
  statuses: z.array(z.object({
    id: JiraIdStringSchema,
    name: z.string().trim().max(200),
  })).max(500).default([]),
})).max(500);

const JiraUserDisplaySchema = z.object({
  displayName: z.string().max(255).nullish(),
  name: z.string().max(255).nullish(),
}).nullish();

const JiraRetestIssueFieldsSchema = z.object({
  summary: z.string().max(1000).nullish(),
  // Jira'nın metin ve ek sınırı kaldırılabilir: uzun kayıt reddedilmez, gösterilirken kısaltılır.
  description: z.string().nullish(),
  status: z.object({
    id: JiraIdStringSchema.optional(),
    name: z.string().max(200).optional(),
  }).nullish(),
  updated: z.string().max(64).nullish(),
  assignee: JiraUserDisplaySchema,
  reporter: JiraUserDisplaySchema,
  issuetype: z.object({ name: z.string().max(200).optional() }).nullish(),
  attachment: z.array(z.object({
    filename: z.string().max(500),
    size: z.number().nonnegative(),
  })).optional(),
});

const JiraRetestSearchResponseSchema = z.object({
  total: z.number().int().nonnegative().optional(),
  issues: z.array(z.object({
    key: JiraIssueKeySchema,
    fields: JiraRetestIssueFieldsSchema.optional(),
  })).max(200),
});

const JiraRetestIssueResponseSchema = z.object({
  key: JiraIssueKeySchema,
  fields: JiraRetestIssueFieldsSchema,
});

const JiraMyPermissionsResponseSchema = z.object({
  permissions: z.record(z.string().max(120), z.object({
    key: z.string().max(120).optional(),
    name: z.string().max(255).optional(),
    havePermission: z.boolean(),
  })),
});

const JiraAttachmentMetaResponseSchema = z.object({
  enabled: z.boolean(),
  uploadLimit: z.number().nonnegative().optional(),
});

const JiraCommentPageResponseSchema = z.object({
  startAt: z.number().int().nonnegative().default(0),
  maxResults: z.number().int().positive().default(50),
  total: z.number().int().nonnegative().default(0),
  comments: z.array(z.object({
    id: JiraIdStringSchema.optional(),
    body: z.string().nullish(),
  })).max(200).default([]),
});

const COMMENT_PAGE_SIZE = 50;
const formatByteNumber = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });

function formatByteLimit(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${formatByteNumber.format(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${formatByteNumber.format(bytes / 1024)} KB`;
  return `${bytes} bayt`;
}

/** Kurum giriş sayfası (HTML) ya da beklenmeyen yapı testçiye ham ayrıştırma hatası olarak gösterilmez. */
async function readRetestResponse<T extends z.ZodTypeAny>(res: Response, schema: T, action: string): Promise<z.output<T>> {
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new RetestError(`${action}: Jira beklenmeyen bir yanıt verdi. Jira oturumunu ve adresini kontrol et.`);
  return parsed.data as z.output<T>;
}

function userLabel(user: z.infer<typeof JiraUserDisplaySchema>): string | undefined {
  const clean = user?.displayName?.trim() || user?.name?.trim();
  return clean ? redactText(clean).sanitized.slice(0, 255) : undefined;
}

function flattenSummary(raw: string | null | undefined, fallback: string): string {
  const flat = (raw ?? '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
  return flat ? redactText(flat).sanitized.slice(0, 500) : fallback;
}

function unconfirmedCreation(): JiraSubmissionResult {
  return {
    status: 'unknown',
    attachmentResults: [],
    linkResults: [],
    errorMessage: "Kaydın oluştuğu doğrulanamadı. Yeniden göndermeden önce Jira’da kontrol et.",
  };
}

function encodeBasicAuth(email: string, token: string): string {
  const raw = `${email}:${token}`;
  if (typeof btoa === 'function') return btoa(raw);
  throw new Error('Base64 kodlayıcı (btoa) bu ortamda bulunamadı.');
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  throw new Error('Base64 çözücü (atob) bu ortamda bulunamadı.');
}

/** Jira etiketleri boşluk içeremez; yalnızca güvenli karakterler kalır. */
/** Çok büyük kurulumlarda panel donmasın diye üst proje sınırı (sıralamadan sonra uygulanır). */
const MAX_PROJECTS = 10_000;

/** Kayıt tipi tercih sırası: istenen ad, sonra yaygın hata tipleri (TR/EN), sonra ilk alt görev olmayan tip. */
const DEFAULT_ISSUE_TYPE_NAMES = ['bug', 'hata', 'defect', 'kusur'];

export function pickDefaultIssueType(
  types: readonly JiraIssueTypeSummary[],
  preferred?: string,
): JiraIssueTypeSummary | undefined {
  const usable = types.filter((t) => !t.subtask);
  const byName = (n: string) => usable.find((t) => t.name.trim().toLowerCase() === n.trim().toLowerCase());
  if (preferred?.trim()) {
    const hit = byName(preferred);
    if (hit) return hit;
  }
  for (const n of DEFAULT_ISSUE_TYPE_NAMES) {
    const hit = byName(n);
    if (hit) return hit;
  }
  return usable[0];
}

/**
 * Jira'nın 400 yanıtını okunur tek mesaja çevirir. `fieldLabels` verilirse alan kimliği yerine
 * görünen ad kullanılır (ör. customfield_10301 -> "Test Ortamı").
 */
export function describeJiraFieldErrors(
  fieldErrors: Record<string, string>,
  fieldLabels: Record<string, string> = {},
): string {
  const parts = Object.entries(fieldErrors).map(([id, msg]) => {
    const label = fieldLabels[id];
    return `${label ? `${label} (${id})` : id}: ${msg}`;
  });
  return `Jira kaydı kabul etmedi. ${parts.join(' | ')}`;
}

function escapeJqlString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function stripHtmlTags(raw: string): string {
  return raw.replace(/<[^<>]*>/g, '').trim();
}

function issueOption(key: string, summary?: string): JiraFieldSearchOption {
  const label = summary && stripHtmlTags(summary);
  return { value: key, label: label ? (key + ' — ' + label).slice(0, 500) : key };
}

function pickerOptions(data: z.infer<typeof IssuePickerResponseSchema>): JiraFieldSearchOption[] {
  return data.sections.flatMap(({ issues }) => (issues ?? []).map((issue) =>
    issueOption(issue.key, issue.summaryText ?? issue.summary)));
}

function uniqueOptions(options: JiraFieldSearchOption[], limit: number): JiraFieldSearchOption[] {
  const seen = new Set<string>();
  const out: JiraFieldSearchOption[] = [];
  for (const option of options) {
    const value = option.value.trim();
    if (!value || value.length > 255 || seen.has(value)) continue;
    seen.add(value);
    out.push({ ...option, value, label: option.label.trim() || value });
    if (out.length === limit) break;
  }
  return JiraFieldSearchOptionsSchema.parse(out);
}

/**
 * Jira Data Center REST API v2 & Jira Cloud REST API v3 İstemcisi.
 *
 * Özellikler:
 * - Authorization: Bearer <PAT> (Data Center) / Basic <email:token> (Cloud — e-posta zorunlu)
 * - createmeta DC 9.x / Cloud v3 (issuetypes + fields sayfalamalı) + DC 8.x otomatik fallback
 * - Doğrulanmış oluşturma yanıtından sonra ek ve kayıt bağlantılarını gönderir.
 * - Kısmi hata durumunda yeni kayıt açmadan yalnızca başarısız ek/link tekrar denemesi
 * - HTTP 400 sunucu alan hatalarını (ScriptRunner dahil) alan bazlı ayrıştırma
 */
export class JiraRestClient {
  private readonly baseUrl: string;
  private readonly apiBase: '/rest/api/2' | '/rest/api/3';
  private readonly fetchImpl: JiraFetchLike;
  private readonly authHeader: string;

  constructor(private readonly cfg: JiraClientConfig) {
    this.baseUrl = normalizeJiraBaseUrl(cfg.baseUrl, cfg.allowInsecureHttp);
    this.apiBase = cfg.target === 'cloud' ? '/rest/api/3' : '/rest/api/2';
    const baseFetch = cfg.fetchImpl ?? fetch;
    const timeoutMs = cfg.timeoutMs ?? 30_000;
    // Her istek zaman aşımına bağlıdır ve tarayıcı oturum çerezlerini (JSESSIONID/XSRF) karıştırmaz;
    // dışarıdan sinyal/credentials verilmişse o korunur.
    this.fetchImpl = (input, init) =>
      baseFetch(input, {
        credentials: 'omit',
        ...init,
        redirect: 'manual',
        signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
      });
    if (cfg.target === 'cloud') {
      const email = cfg.email?.trim();
      if (!email) {
        throw new Error('Jira Cloud bağlantısı için e-posta adresi zorunludur (Basic Auth).');
      }
      this.authHeader = `Basic ${encodeBasicAuth(email, cfg.pat)}`;
    } else {
      this.authHeader = `Bearer ${cfg.pat}`;
    }
  }

  /** Açıklamalı hata: ne oldu + ne yapmalı (Cloud/DC anahtarı, CAPTCHA, yetki, adres ayrı anlatılır). */
  private httpError(action: string, res: Response, notFoundFix?: string): JiraHttpError {
    return new JiraHttpError(action, res.status, {
      target: this.cfg.target,
      deniedReason: res.headers.get('x-authentication-denied-reason'),
      ...(notFoundFix ? { notFoundFix } : {}),
    });
  }

  private jsonHeaders(): Record<string, string> {
    return {
      Authorization: this.authHeader,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Atlassian-Token': 'no-check',
    };
  }

  /** Xray Data Center: yalnızca kimlikleri eşleşen mevcut koşuma ekleme yapar. */
  async saveExecutionEvidence(input: ExecutionEvidenceInput): Promise<ExecutionEvidenceResult> {
    if (this.cfg.target !== 'data-center') {
      throw new ExecutionEvidenceError('Koşuma kanıt eklemek için Jira Data Center bağlantısı seç.');
    }
    const parsed = ExecutionEvidenceInputSchema.safeParse(input);
    if (!parsed.success) throw new ExecutionEvidenceError('Koşum kimliklerini ve kanıtları kontrol et.');
    const [executionKey, scenarioKey] = await this.executionRunKeys(parsed.data);
    const key = JSON.stringify([this.baseUrl, executionKey, scenarioKey]);
    return writeExecutionEvidenceInOrder(key, () => this.updateExecutionRun(executionKey, scenarioKey, parsed.data));
  }

  async listExecutionTests(executionId: string): Promise<ExecutionTestsResult> {
    if (this.cfg.target !== 'data-center') {
      throw new ExecutionEvidenceError('Koşum testlerini okumak için Jira Data Center bağlantısı seç.');
    }
    const input = ExecutionIssueIdSchema.safeParse(executionId);
    if (!input.success) throw new ExecutionEvidenceError('Koşum kaydının anahtarını kontrol et.');
    const executionKey = await this.executionIssueKey(input.data);
    const url = `${this.baseUrl}${XRAY_API_PATH}/testexec/${encodeURIComponent(executionKey)}/test`;
    const headers = this.jsonHeaders();
    const signal = AbortSignal.timeout(this.cfg.timeoutMs ?? 30_000);
    const tests = new Map<string, string>();
    let complete = false;
    for (let page = 1; page <= MAX_EXECUTION_TEST_PAGES && tests.size < MAX_EXECUTION_TESTS; page++) {
      // Sayfa boyutunu Xray'in sunucu ayarına bırak.
      const response = await this.fetchImpl(`${url}?page=${page}`, { headers, signal }).catch(() => null);
      const rows = XrayExecutionTestsSchema.safeParse(response?.ok ? await response.json().catch(() => null) : null);
      if (!rows.success) {
        if (!tests.size) throw new ExecutionEvidenceError('Test listesi okunamadı. Koşum kaydını kontrol et.');
        break;
      }
      if (rows.data.length === 0) {
        complete = true;
        break;
      }
      const previousSize = tests.size;
      for (const { key, summary } of rows.data) {
        if (!tests.has(key)) tests.set(key, summary?.trim() ?? '');
        if (tests.size === MAX_EXECUTION_TESTS) break;
      }
      // Bazı sunucular sayfa numarasını yok sayıp aynı kayıtları döndürür.
      if (tests.size === previousSize) break;
    }

    const unlabelled = [...tests.keys()].filter((key) => !tests.get(key));
    for (let offset = 0; offset < unlabelled.length; offset += 50) {
      const keys = unlabelled.slice(offset, offset + 50);
      const response = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/search`, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({ jql: `key in (${keys.map((key) => `"${key}"`).join(',')})`, fields: ['summary'], maxResults: keys.length }),
      }).catch(() => null);
      if (!response?.ok) break;
      const result = JiraSearchResponseSchema.safeParse(await response.json().catch(() => null));
      if (!result.success) break;
      for (const { key, fields } of result.data.issues) {
        if (keys.includes(key) && fields?.summary) tests.set(key, fields.summary.trim());
      }
    }

    return ExecutionTestsResultSchema.parse({
      executionKey,
      complete,
      tests: [...tests].map(([key, summary]) => ({
        key,
        ...(summary ? { summary: redactText(summary).sanitized.slice(0, 500) } : {}),
      })),
    });
  }

  async listExecutionStatuses(): Promise<z.infer<typeof ExecutionStatusesSchema>> {
    if (this.cfg.target !== 'data-center') {
      throw new ExecutionEvidenceError('Sonuç seçenekleri için Jira Data Center bağlantısı seç.');
    }
    const response = await this.fetchImpl(`${this.baseUrl}${XRAY_API_PATH}/settings/teststatuses`, {
      headers: this.jsonHeaders(),
    }).catch(() => null);
    const parsed = XrayStatusesSchema.safeParse(response?.ok ? await response.json().catch(() => null) : null);
    if (!parsed.success) throw new ExecutionEvidenceError('Sonuç seçenekleri alınamadı.');
    return [...new Set(parsed.data.map(({ name }) => name))];
  }

  async getExecutionRunStatus(ids: ExecutionRunIds): Promise<string> {
    if (this.cfg.target !== 'data-center') {
      throw new ExecutionEvidenceError('Koşum sonucu için Jira Data Center bağlantısı seç.');
    }
    const parsed = ExecutionRunIdsSchema.safeParse(ids);
    if (!parsed.success) throw new ExecutionEvidenceError('Koşum ve test anahtarlarını kontrol et.');
    const [executionKey, scenarioKey] = await this.executionRunKeys(parsed.data);
    const run = await this.readExecutionRun(executionKey, scenarioKey);
    const status = ExecutionStatusNameSchema.safeParse(run.status);
    if (!status.success) throw new ExecutionEvidenceError('Mevcut sonuç okunamadı.');
    return status.data;
  }

  private executionRunKeys({ executionId, scenarioId }: ExecutionRunIds) {
    return Promise.all([this.executionIssueKey(executionId), this.executionIssueKey(scenarioId)]);
  }

  private async readExecutionRun(executionKey: string, scenarioKey: string): Promise<z.infer<typeof XrayTestRunSchema>> {
    const query = new URLSearchParams({ testExecIssueKey: executionKey, testIssueKey: scenarioKey });
    const response = await this.fetchImpl(`${this.baseUrl}${XRAY_API_PATH}/testrun?${query}`, { headers: this.jsonHeaders() }).catch(() => {
      throw new ExecutionEvidenceError('Jira’ya ulaşılamadı. Bağlantıyı kontrol edip tekrar dene.');
    });
    const missingRun = 'Bu iki kimlikle koşum bulunamadı. Senaryonun koşuma eklendiğini kontrol et.';
    if (response.status === 400 || response.status === 404) throw new ExecutionEvidenceError(missingRun);
    if (!response.ok) throw new ExecutionEvidenceError(`Koşum okunamadı (HTTP ${response.status}). Jira erişimini kontrol et.`);
    const run = XrayTestRunSchema.safeParse(await response.json().catch(() => null));
    if (!run.success) throw new ExecutionEvidenceError('Koşum bilgisi okunamadı. Jira’da koşumu kontrol et.');
    if (run.data.testExecKey !== executionKey || run.data.testKey !== scenarioKey) {
      throw new ExecutionEvidenceError(missingRun);
    }
    return run.data;
  }

  /** Koşumun yorumu; hiç yoksa boş metin, okunamadıysa `null` (üzerine yazılmasın). */
  private async readExecutionComment(run: z.infer<typeof XrayTestRunSchema>): Promise<string | null> {
    const response = await this.fetchImpl(`${this.baseUrl}${XRAY_API_PATH}/testrun/${run.id}/comment`, {
      headers: this.jsonHeaders(),
    }).catch(() => null);
    if (response?.status === 204 || response?.status === 404) {
      return typeof run.comment === 'string' ? unixLines(run.comment) : '';
    }
    const parsed = XrayCommentSchema.safeParse(response?.ok ? await response.json().catch(() => null) : null);
    return parsed.success ? unixLines(parsed.data.raw ?? '') : null;
  }

  private async updateExecutionRun(
    executionKey: string,
    scenarioKey: string,
    { outcome, screenshots, files, defectKey, comment }: z.output<typeof ExecutionEvidenceInputSchema>,
  ): Promise<ExecutionEvidenceResult> {
    const run = await this.readExecutionRun(executionKey, scenarioKey);

    const requestedFiles = [...screenshots, ...files];
    const existingNames = run.evidences?.map(({ fileName }) => fileName) ?? [];
    const add = nameNewExecutionEvidence(requestedFiles, existingNames).map(({ filename, data, contentType }) => {
      if (contentType === 'application/zip') return { filename, contentType, data };
      if (contentType === 'text/plain') {
        const text = decodeExecutionEvidenceText(data);
        if (text === null) throw new ExecutionEvidenceError('Özet okunamadı. Paketi kontrol et.');
        const bytes = encodeTextFile(redactText(text).sanitized);
        if (bytes.length > MAX_EXECUTION_EVIDENCE_TEXT_BYTES) {
          throw new ExecutionEvidenceError('Özet çok büyük. Uzun metinleri kısaltıp tekrar dene.');
        }
        return { filename, contentType: UTF8_TEXT_MIME, data: bytesToBase64(bytes) };
      }
      const prefix = 'data:image/png;base64,';
      return { filename, contentType: 'image/png', data: stripImageMetadataFromDataUrl(`${prefix}${data}`).slice(prefix.length) };
    });
    if (add.reduce((total, file) => total + file.data.length, 0) > MAX_EXECUTION_EVIDENCE_BASE64_CHARS) {
      throw new ExecutionEvidenceError('Kanıtlar çok büyük. Birkaç öğeyi çıkarıp tekrar dene.');
    }
    const requestedStatus = outcome === 'keep' ? undefined : typeof outcome === 'string' ? outcome : outcome.status;
    const shouldSetStatus = requestedStatus !== undefined && requestedStatus !== run.status;
    const alreadyLinked = run.defects?.some(({ key }) => key === defectKey) ?? false;
    const shouldLinkDefect = defectKey !== undefined && !alreadyLinked;
    let verifiedRun: typeof run | null = run;
    let writeError: string | undefined;
    const addedComment = comment === undefined ? undefined : unixLines(redactText(comment).sanitized);
    let currentComment = addedComment === undefined ? null : await this.readExecutionComment(run);
    const commentRead = currentComment !== null;
    let nextComment: string | undefined;
    if (addedComment !== undefined) {
      if (currentComment === null) writeError = 'Mevcut yorum okunamadı. Koşum yorumu eklenmedi.';
      else if (!currentComment.includes(addedComment)) {
        // PUT yorumu bütünüyle değiştirebilir: testçinin yazdığı metin korunur, yenisi sonuna eklenir
        const merged = [currentComment.trimEnd(), addedComment].filter(Boolean).join('\n\n');
        if (merged.length <= MAX_JIRA_TEXT_CHARS) nextComment = merged;
        else writeError = 'Koşum yorumu dolu. Yeni yorum eklenmedi.';
      }
    }
    if (add.length || shouldSetStatus || shouldLinkDefect || nextComment !== undefined) {
      const saved = await this.fetchImpl(`${this.baseUrl}${XRAY_API_PATH}/testrun/${run.id}`, {
        method: 'PUT',
        headers: this.jsonHeaders(),
        body: JSON.stringify({
          ...(shouldSetStatus ? { status: requestedStatus } : {}),
          ...(add.length ? { evidences: { add } } : {}),
          ...(shouldLinkDefect ? { defects: { add: [defectKey] } } : {}),
          ...(nextComment !== undefined ? { comment: nextComment } : {}),
        }),
      }).catch(() => null);
      if (saved && !saved.ok) writeError = `Koşum yazma isteği başarısız oldu (HTTP ${saved.status}).`;
      // Yanıt kaybolmuş olsa da yazma uygulanmış olabilir. Aynı koşumdan tekrar oku.
      const observed = await this.readExecutionRun(executionKey, scenarioKey).catch(() => null);
      verifiedRun = observed?.id === run.id ? observed : null;
      if (nextComment !== undefined) currentComment = verifiedRun && await this.readExecutionComment(verifiedRun);
    }

    const observedFiles = verifiedRun?.evidences;
    const names = observedFiles === undefined ? existingNames : (observedFiles ?? []).map(({ fileName }) => fileName);
    const uploadedUuids = new Set(names.map(executionEvidenceUuid).filter(Boolean));
    const evidenceResults = requestedFiles.map(({ filename }) => ({
      filename, status: verificationStatus(uploadedUuids.has(executionEvidenceUuid(filename)), observedFiles !== undefined),
    }));
    const observedDefects = verifiedRun?.defects;
    const defectStatus = verificationStatus(
      observedDefects === undefined ? alreadyLinked : (observedDefects ?? []).some(({ key }) => key === defectKey),
      observedDefects !== undefined,
    );
    return {
      executionKey, scenarioKey, outcome, evidenceResults,
      ...(defectKey ? { defectResult: { issueKey: defectKey, status: defectStatus } } : {}),
      ...(requestedStatus !== undefined ? { outcomeStatus: verificationStatus(verifiedRun?.status === requestedStatus, verifiedRun !== null) } : {}),
      // Okunamayan yoruma hiç yazılmadığı için eklenmediği kesindir
      ...(addedComment !== undefined ? {
        commentStatus: commentRead ? verificationStatus(currentComment?.includes(addedComment) ?? false, currentComment !== null) : 'missing' as const,
      } : {}),
      ...(writeError ? { writeError } : {}),
    };
  }

  private async executionIssueKey(id: string): Promise<string> {
    if (JiraIssueKeySchema.safeParse(id).success) return id;
    const response = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/issue/${id}?fields=key`, {
      headers: this.jsonHeaders(),
    }).catch(() => null);
    const issue = JiraCreateResponseSchema.safeParse(response?.ok ? await response.json().catch(() => null) : null);
    if (!issue.success) throw new ExecutionEvidenceError(`${id} kimlikli Jira kaydı okunamadı. Kimliği ve erişimini kontrol et.`);
    return issue.data.key;
  }

  async verifyConnection(): Promise<JiraUserIdentity> {
    const res = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/myself`, {
      method: 'GET',
      headers: this.jsonHeaders(),
    });
    if (!res.ok) {
      throw this.httpError('Jira bağlantısı doğrulanamadı', res, 'Ayarlar’daki Jira adresini kontrol et.');
    }
    const data = JiraUserResponseSchema.parse(await res.json());
    const username = (this.cfg.target === 'cloud' ? data.accountId : data.name)?.trim();
    if (!username || data.active === false) throw new Error('Jira hesap kimliği doğrulanamadı.');
    return JiraUserIdentitySchema.parse({ displayName: data.displayName?.trim() || username, username });
  }

  /** Kullanıcının görebildiği projeler (anahtara göre sıralı; isteğe bağlı query ile daraltılabilir). */
  async listProjects(query?: string): Promise<JiraProjectSummary[]> {
    const out: JiraProjectSummary[] = [];
    const trimmedQuery = query?.trim();
    if (this.cfg.target === 'cloud') {
      let startAt = 0;
      const queryParam = trimmedQuery ? `&query=${encodeURIComponent(trimmedQuery)}` : '';
      for (let page = 0; page < 200 && out.length < MAX_PROJECTS; page++) {
        const res = await this.fetchImpl(
          `${this.baseUrl}/rest/api/3/project/search?startAt=${startAt}&maxResults=50&orderBy=key${queryParam}`,
          { method: 'GET', headers: this.jsonHeaders() },
        );
        if (!res.ok) throw this.httpError('Jira proje listesi alınamadı', res);
        const json = z.object({
          values: JiraProjectResponseSchema.array(), isLast: z.boolean().optional(),
        }).parse(await res.json());
        const batch = json.values;
        for (const project of batch) if (project.key) out.push({ key: project.key, name: project.name });
        if (batch.length === 0 || json.isLast !== false) break;
        startAt += batch.length;
      }
    } else {
      const res = await this.fetchImpl(`${this.baseUrl}/rest/api/2/project`, {
        method: 'GET',
        headers: this.jsonHeaders(),
      });
      if (!res.ok) throw this.httpError('Jira proje listesi alınamadı', res);
      for (const project of JiraProjectResponseSchema.array().parse(await res.json())) {
        if (project.key) out.push({ key: project.key, name: project.name });
      }
    }
    // Türkçe noktalı ve noktasız i harfleri proje aramasında eşdeğer sayılır.
    const folded = trimmedQuery ? foldProjectSearchText(trimmedQuery) : '';
    const filtered = folded ? out.filter((p) => projectMatchesFoldedQuery(p, folded)) : out;
    return filtered
      .map((p) => JiraProjectSummarySchema.parse(p))
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(0, MAX_PROJECTS);
  }

  private async readMetaPages<T>(
    path: string,
    listKey: 'fields' | 'issueTypes',
    rowsSchema: z.ZodType<T[], z.ZodTypeDef, unknown>,
    rowId: (row: T) => string,
    first?: Response,
  ): Promise<T[]> {
    const rows: T[] = [];
    const seen = new Set<string>();
    for (let pageNumber = 0; pageNumber < MAX_META_PAGES; pageNumber++) {
      const offset = rows.length;
      const res = pageNumber === 0 && first ? first : await this.fetchMetaPage(path, offset);
      if (!res.ok) throw this.httpError('Jira alan listesi alınamadı', res);
      const page = JiraMetaPageSchema.parse(await res.json());
      const batch = rowsSchema.parse(page.values ?? page[listKey]);
      const last = page.isLast ?? page.last;
      const receivedOffset = page.startAt ?? page.start;
      if (receivedOffset !== undefined && receivedOffset !== offset) {
        throw new Error('Jira alan listesi beklenen sayfayı döndürmedi.');
      }
      if (batch.length === 0) {
        if (last === false || (page.total !== undefined && offset < page.total)) break;
        return rows;
      }
      for (const row of batch) {
        const id = rowId(row);
        if (!id || seen.has(id)) throw new Error('Jira alan listesinde yinelenen veya eksik kimlik bulundu.');
        seen.add(id);
        rows.push(row);
      }
      if (last === true || (page.total !== undefined && rows.length >= page.total)) return rows;
    }
    throw new Error('Jira alan listesi tamamı alınmadan sona erdi.');
  }

  private fetchMetaPage(path: string, startAt: number): Promise<Response> {
    return this.fetchImpl(`${path}?startAt=${startAt}&maxResults=${META_PAGE_SIZE}`, {
      method: 'GET', headers: this.jsonHeaders(),
    });
  }

  private issueTypesUrl(projectKey: string): string {
    return `${this.baseUrl}${this.apiBase}/issue/createmeta/${encodeURIComponent(projectKey)}/issuetypes`;
  }

  private canUseLegacyMeta(res: Response): boolean {
    return this.cfg.target === 'data-center' && (res.status === 404 || res.status === 405);
  }

  async listIssueTypes(projectKey: string): Promise<JiraIssueTypeSummary[]> {
    const path = this.issueTypesUrl(projectKey);
    const first = await this.fetchMetaPage(path, 0);
    if (this.canUseLegacyMeta(first)) {
      const legacy = await this.fetchImpl(`${this.baseUrl}/rest/api/2/project/${encodeURIComponent(projectKey)}`, {
        method: 'GET', headers: this.jsonHeaders(),
      });
      if (!legacy.ok) throw this.httpError('Jira kayıt tipleri alınamadı', legacy);
      return z.object({ issueTypes: JiraIssueTypeResponseSchema.array() }).parse(await legacy.json()).issueTypes;
    }
    if (first.status === 404) throw new Error(`Jira’da "${projectKey}" projesi bulunamadı (HTTP 404).`);
    return this.readMetaPages(path, 'issueTypes', JiraIssueTypeResponseSchema.array().max(1000), (type) => type.id, first);
  }

  /** DC 8 eski uç, DC modern sayfalar ve Cloud v3 aynı alan sözleşmesine dönüştürülür. */
  async fetchCreateMeta(projectKey: string, issueTypeName = 'Bug'): Promise<JiraCreateMetaSnapshot> {
    const path = this.issueTypesUrl(projectKey);
    const first = await this.fetchMetaPage(path, 0);
    if (this.canUseLegacyMeta(first)) {
      const legacy = await this.fetchImpl(
        `${this.baseUrl}/rest/api/2/issue/createmeta?projectKeys=${encodeURIComponent(projectKey)}&expand=projects.issuetypes.fields`,
        { method: 'GET', headers: this.jsonHeaders() },
      );
      if (!legacy.ok) throw this.httpError('Jira alan listesi alınamadı', legacy);
      return parseCreateMetaLegacy8(projectKey, issueTypeName, LegacyCreateMetaSchema.parse(await legacy.json()));
    }
    if (!first.ok) {
      throw this.httpError('Jira alan listesi alınamadı', first);
    }
    const types = await this.readMetaPages(path, 'issueTypes', JiraIssueTypeResponseSchema.array().max(1000), (type) => type.id, first);
    const availableIssueTypes = Array.from(new Set(types.map((type) => type.name)));
    const normalizedName = issueTypeName.trim().toLowerCase();
    const foundType = types.find((type) => type.name.trim().toLowerCase() === normalizedName);
    if (!foundType) throw new JiraIssueTypeNotFoundError(projectKey, issueTypeName, availableIssueTypes);

    const fields = await this.readMetaPages(
      `${path}/${encodeURIComponent(foundType.id)}`,
      'fields',
      RawCreateMetaFieldSchema.array().max(1000),
      (field) => field.fieldId ?? field.key ?? '',
    );
    return parseCreateMetaDc9(projectKey, foundType.id, foundType.name, fields, {
      apiFlavor: this.cfg.target === 'cloud' ? 'cloud-v3' : 'dc-9x',
      availableIssueTypes,
      hierarchyLevel: foundType.hierarchyLevel,
    });
  }

  async searchUsers(opts: {
    query: string;
    projectKey?: string;
    issueKey?: string;
    mode?: 'assignable' | 'all';
    maxResults?: number;
  }): Promise<JiraFieldSearchOption[]> {
    const isCloud = this.cfg.target === 'cloud';
    const query = opts.query.trim();
    const maxResults = Math.min(Math.max(opts.maxResults ?? 20, 1), 50);
    const assignable = opts.mode !== 'all';
    if (assignable && !opts.projectKey && !opts.issueKey) return [];

    const params = new URLSearchParams({ [isCloud ? 'query' : 'username']: query });
    const endpoint = `${this.baseUrl}${this.apiBase}/user/${assignable ? 'assignable/search' : 'search'}`;
    if (assignable && opts.projectKey) params.set('project', opts.projectKey);
    if (assignable && opts.issueKey) params.set('issueKey', opts.issueKey);

    // Cloud önce kullanıcı aralığını alır, sonra yetkiyi ve sorguyu uygular. Kısa bir yanıt son sayfa sayılmaz.
    const pageSize = isCloud && assignable && query ? 100 : maxResults;
    const searchLimit = isCloud && assignable && query ? 1000 : pageSize;
    const signal = AbortSignal.timeout(this.cfg.timeoutMs ?? 30_000);
    params.set('maxResults', String(pageSize));
    const seen = new Set<string>();
    const options: JiraFieldSearchOption[] = [];
    for (let startAt = 0; startAt < searchLimit && options.length < maxResults; startAt += pageSize) {
      if (isCloud) params.set('startAt', String(startAt));
      const res = await this.fetchImpl(`${endpoint}?${params}`, { method: 'GET', headers: this.jsonHeaders(), signal });
      if (!res.ok) throw this.httpError('Jira kullanıcı araması yapılamadı', res);
      const raw = JiraUserResponseSchema.array().max(1000).parse(await res.json());
      for (const user of raw) {
        if (user.active === false) continue;
        const value = (isCloud ? user.accountId : user.name)?.trim();
        if (!value || seen.has(value)) continue;
        seen.add(value);
        const label = user.displayName?.trim() || value;
        const name = user.name?.trim();
        options.push(name && name !== label ? { value, label, sublabel: '@' + name } : { value, label });
      }
    }
    return JiraFieldSearchOptionsSchema.parse(options.slice(0, maxResults));
  }

  async searchEpics(opts: {
    query: string;
    projectKey?: string;
    includeAllProjects?: boolean;
    maxResults?: number;
    parentLevel?: number;
    childIssueTypeId?: string;
  }): Promise<JiraFieldSearchOption[]> {
    const query = opts.query.trim();
    const maxResults = Math.min(Math.max(opts.maxResults ?? 20, 1), 50);
    const projectKey = opts.includeAllProjects ? undefined : opts.projectKey;
    const headers = this.jsonHeaders();

    if (this.cfg.target === 'data-center') {
      const params = new URLSearchParams({ searchQuery: query, maxResults: String(maxResults), hideDone: 'true' });
      if (projectKey) params.set('projectKey', projectKey);
      const gh = await this.fetchImpl(`${this.baseUrl}/rest/greenhopper/1.0/epics?${params}`, { headers }).catch(() => null);
      if (gh?.status === 401 || gh?.status === 403) throw new Error('Üst kayıtları arama yetkisi yok.');
      if (gh?.ok) {
        const catalog = GreenHopperResponseSchema.safeParse(await gh.json().catch(() => null));
        if (catalog.success) {
          const options = catalog.data.epicLists.flatMap((list) => list.epicNames)
            .filter((epic) => !epic.done && (!projectKey || epic.key.startsWith(projectKey.toUpperCase() + '-')))
            .map((epic) => issueOption(epic.key, epic.name || epic.summary));
          if (options.length) return uniqueOptions(options, maxResults);
        }
      }
    }

    // Tip kimliği kullanılır. Sunucunun hiyerarşi bilgisi yoksa DC'nin standart Epic adı yalnız açık eşleşmede kullanılır.
    const types = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/issuetype`, { headers });
    if (!types.ok) throw this.httpError('Jira üst kayıt türleri alınamadı', types);
    const issueTypes = JiraIssueTypeResponseSchema.array().max(2000).parse(await types.json());
    const level = opts.parentLevel ?? (opts.childIssueTypeId
      ? issueTypes.find((type) => type.id === opts.childIssueTypeId)?.hierarchyLevel
      : 1);
    if (level === undefined) return [];
    const expectedLevel = opts.childIssueTypeId && opts.parentLevel === undefined ? level + 1 : level;
    const allowedIds = issueTypes
      .filter((type) => type.hierarchyLevel === expectedLevel ||
        (this.cfg.target === 'data-center' && expectedLevel === 1 && type.hierarchyLevel === undefined &&
          (type.untranslatedName ?? type.name).trim().toLowerCase() === 'epic'))
      .map((type) => type.id)
      .filter((id) => /^\d+$/.test(id));
    if (!allowedIds.length) return [];
    const clauses = [`issuetype in (${allowedIds.join(',')})`];
    if (projectKey) clauses.unshift(`project = "${escapeJqlString(projectKey)}"`);
    if (query) {
      const key = JiraIssueKeySchema.safeParse(query.toUpperCase());
      clauses.push(key.success ? `key = "${key.data}"` : `summary ~ "${escapeJqlString(query)}"`);
    }
    const path = this.cfg.target === 'cloud' ? '/search/jql' : '/search';
    const params = new URLSearchParams({
      jql: clauses.join(' AND ') + ' ORDER BY updated DESC',
      maxResults: String(maxResults),
      fields: 'summary',
    });
    const res = await this.fetchImpl(`${this.baseUrl}${this.apiBase}${path}?${params}`, { headers });
    if (!res.ok) throw this.httpError('Jira üst kayıtları alınamadı', res);
    const { issues } = JiraSearchResponseSchema.parse(await res.json());
    return uniqueOptions(issues.map((issue) => issueOption(issue.key, issue.fields?.summary)), maxResults);
  }

  async searchIssues(opts: {
    query: string;
    projectKey?: string;
    currentJql?: string;
    maxResults?: number;
  }): Promise<JiraFieldSearchOption[]> {
    const maxResults = Math.min(Math.max(opts.maxResults ?? 20, 1), 50);
    const params = new URLSearchParams({ query: opts.query.trim(), showSubTasks: 'true', showSubTaskParent: 'true' });
    const project = opts.projectKey ? `project = "${escapeJqlString(opts.projectKey)}" ORDER BY updated DESC` : '';
    const jql = opts.currentJql?.trim() || project;
    if (jql) params.set('currentJQL', jql);

    const res = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/issue/picker?${params}`, {
      headers: this.jsonHeaders(),
    });
    if (!res.ok) throw this.httpError('Jira kayıt araması yapılamadı', res);
    const options = pickerOptions(IssuePickerResponseSchema.parse(await res.json()));
    const prefix = opts.projectKey?.toUpperCase();
    return uniqueOptions(prefix ? options.filter((option) => option.value.startsWith(prefix + '-')) : options, maxResults);
  }

  async searchTeams(opts: { query: string; maxResults?: number; provider?: JiraTeamProvider }): Promise<JiraFieldSearchOption[]> {
    // Cloud liste API'leri kuruluş ve site kapsamı ya da ayrı Tempo kimliği ister.
    if (this.cfg.target === 'cloud') return [];
    const query = opts.query.trim().toLowerCase();
    const maxResults = Math.min(Math.max(opts.maxResults ?? 25, 1), 100);
    const path = opts.provider === 'tempo' ? '/rest/tempo-teams/2/team' : '/rest/teams-api/1.0/team';
    const res = await this.fetchImpl(this.baseUrl + path, { headers: this.jsonHeaders() });
    if (res.status === 404) return [];
    if (!res.ok) throw this.httpError('Jira ekip listesi alınamadı', res);
    const teams = JiraTeamListSchema.parse(await res.json()).map((team) => ({
      value: String(team.id).trim(),
      label: (team.title || team.name || String(team.id)).trim(),
    }));
    return uniqueOptions(teams.filter((team) => team.label.toLowerCase().includes(query)), maxResults);
  }

  async queryAutoCompleteUrl(autoCompleteUrl: string, query: string): Promise<JiraFieldSearchOption[]> {
    const resolvedUrl = resolveJiraRestUrl(this.baseUrl, autoCompleteUrl, query);
    const res = await this.fetchImpl(resolvedUrl.href, { headers: this.jsonHeaders() });
    if (!res.ok) throw this.httpError('Jira alan araması yapılamadı', res);

    const payload: unknown = await res.json();
    const picker = IssuePickerResponseSchema.safeParse(payload);
    if (picker.success) return uniqueOptions(pickerOptions(picker.data), 100);
    const direct = AutoCompleteListSchema.safeParse(payload);
    const envelope = direct.success ? undefined : AutoCompleteResponseSchema.parse(payload);
    const rows = direct.success ? direct.data :
      envelope?.suggestions ?? envelope?.values ?? envelope?.items ?? envelope?.results ?? envelope?.users;
    if (!rows) throw new Error('Jira alan arama yanıtı doğrulanamadı.');
    return uniqueOptions(rows.flatMap((row) => {
      if (typeof row === 'string') return [{ value: row, label: row }];
      const value = row.value ?? row.key ?? row.accountId ?? row.id ?? row.name;
      if (value == null) return [];
      const label = row.label || row.displayName || row.name || row.html || row.summary;
      return [{ value: String(value), label: (label && stripHtmlTags(label)) || String(value) }];
    }), 100);
  }

  /** Başlığı benzer kayıtları mutasyona uğratmamak için yalnız Jira'nın oluşturma yanıtını kullanır. */
  async submitIssue(payload: JiraSubmissionPayload): Promise<JiraSubmissionResult> {
    return this.createAndAttach(payload);
  }

  private async createAndAttach(
    payload: JiraSubmissionPayload,
    labelsStripped = false,
  ): Promise<JiraSubmissionResult> {
    const body = payload.issueBody;

    let createRes: Response;
    try {
      createRes = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/issue`, {
        method: 'POST',
        headers: this.jsonHeaders(),
        body: JSON.stringify(body),
      });
    } catch {
      return unconfirmedCreation();
    }

    // 5xx: sunucu/proxy kaydı oluşturduktan sonra da hata dönmüş olabilir
    if (createRes.status >= 500 || createRes.status < 200 || (createRes.status >= 300 && createRes.status < 400)) {
      return unconfirmedCreation();
    }

    if (!createRes.ok) {
      const parsedError = await this.readJiraError(createRes, 'Jira kaydı oluşturulamadı');
      const fieldErrors = parsedError.fieldErrors;
      const errorMessage = parsedError.errorMessage;

      // `labels` oluşturma ekranında yoksa tüm labels alanını temizleyip tek seferlik yeniden dene
      if (
        !labelsStripped &&
        createRes.status === 400 &&
        fieldErrors &&
        /cannot be set|not on the appropriate screen|ekran.*alan|ekran.*etiket/i.test(fieldErrors.labels ?? '') &&
        'labels' in body.fields
      ) {
        const retryFields = { ...payload.issueBody.fields };
        delete retryFields.labels;
        const retryPayload: JiraSubmissionPayload = {
          ...payload,
          issueBody: { fields: retryFields },
        };
        const retryResult = await this.createAndAttach(retryPayload, true);
        const warning =
          'Jira oluşturma ekranı "labels" alanına izin vermediği için etiketler çıkarılarak kayıt yeniden denendi.';
        return JiraSubmissionResultSchema.parse({
          ...retryResult,
          warnings: [...(retryResult.warnings ?? []), warning],
        });
      }

      return JiraSubmissionResultSchema.parse({
        status: 'failed',
        attachmentResults: [],
        linkResults: [],
        ...(fieldErrors ? { fieldErrors } : {}),
        errorMessage,
      });
    }

    const created = JiraCreateResponseSchema.safeParse(await createRes.json().catch(() => null));
    if (!created.success) return unconfirmedCreation();
    return this.uploadArtifacts(created.data.key, payload.attachments, payload.issueLinks);
  }

  /** Yeniden test (Data Center REST v2): proje durumlarını hata tipinden (pickDefaultIssueType) okur. */
  async listRetestStatuses(projectKey: string, preferredIssueType?: string): Promise<RetestStatusCatalog> {
    if (this.cfg.target !== 'data-center') {
      throw new RetestError('Yeniden test için Jira Data Center bağlantısı seç.');
    }
    const key = RetestProjectKeySchema.safeParse(projectKey);
    if (!key.success) throw new RetestError('Geçerli bir Jira proje anahtarı seç.');
    const res = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/project/${encodeURIComponent(key.data)}/statuses`, {
      method: 'GET',
      headers: this.jsonHeaders(),
    });
    if (!res.ok) throw this.httpError('Proje durumları alınamadı', res);
    const groups = await readRetestResponse(res, RetestProjectStatusesResponseSchema, 'Proje durumları okunamadı');
    const picked = pickDefaultIssueType(groups, preferredIssueType);
    const preferredNorm = preferredIssueType?.trim().toLowerCase();
    const pickedNorm = picked?.name.trim().toLowerCase();
    const matchedBugType = Boolean(
      picked &&
        ((preferredNorm && pickedNorm === preferredNorm) ||
          (pickedNorm && DEFAULT_ISSUE_TYPE_NAMES.includes(pickedNorm))),
    );
    const pickedGroup = picked ? groups.find((g) => g.id === picked.id) : undefined;
    const sourceGroups =
      matchedBugType && pickedGroup && pickedGroup.statuses.length > 0
        ? [pickedGroup]
        : groups.filter((g) => !g.subtask).length > 0
          ? groups.filter((g) => !g.subtask)
          : groups;

    const seen = new Set<string>();
    const statuses: Array<{ id: string; name: string }> = [];
    for (const group of sourceGroups) {
      for (const s of group.statuses) {
        const id = RetestNumericIdSchema.safeParse(s.id);
        const name = s.name.trim();
        if (!id.success || !name || seen.has(id.data)) continue;
        seen.add(id.data);
        statuses.push({ id: id.data, name: name.slice(0, 200) });
      }
    }

    const validIssueTypeId = matchedBugType && picked ? RetestNumericIdSchema.safeParse(picked.id) : null;
    return RetestStatusCatalogSchema.parse({
      projectKey: key.data,
      ...(validIssueTypeId?.success && picked ? { issueTypeId: validIssueTypeId.data, issueTypeName: picked.name.slice(0, 200) } : {}),
      statuses,
    });
  }

  /** Yeniden test (Data Center REST v2): yalnız doğrulanmış proje anahtarı ve sayısal kimliklerle JQL kurar. */
  async listRetestIssues(input: RetestListInput): Promise<RetestIssuesResult> {
    if (this.cfg.target !== 'data-center') {
      throw new RetestError('Yeniden test için Jira Data Center bağlantısı seç.');
    }
    const parsed = RetestListInputSchema.safeParse(input);
    if (!parsed.success) throw new RetestError('Hata listesi süzgeçlerini kontrol et.');
    const { projectKey, statusId, issueTypeId, onlyMine, maxResults = 50 } = parsed.data;
    const clauses = [
      `project = "${projectKey}"`,
      ...(issueTypeId ? [`issuetype = ${issueTypeId}`] : []),
      `status = ${statusId}`,
      ...(onlyMine ? ['(assignee = currentUser() OR reporter = currentUser())'] : []),
    ];
    const jql = `${clauses.join(' AND ')} ORDER BY updated DESC`;
    const res = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/search`, {
      method: 'POST',
      headers: this.jsonHeaders(),
      body: JSON.stringify({
        jql,
        startAt: 0,
        maxResults,
        fields: ['summary', 'status', 'updated', 'assignee', 'reporter', 'issuetype'],
      }),
    });
    if (!res.ok) throw this.httpError('Yeniden test edilecek hatalar alınamadı', res);
    const data = await readRetestResponse(res, JiraRetestSearchResponseSchema, 'Hata listesi okunamadı');
    const issues = data.issues.map((item) => {
      const f = item.fields;
      const statusIdParsed = RetestNumericIdSchema.safeParse(f?.status?.id ?? '');
      const assignee = userLabel(f?.assignee);
      const reporter = userLabel(f?.reporter);
      const issueTypeName = f?.issuetype?.name?.trim();
      const updated = f?.updated?.trim();
      return {
        key: item.key,
        summary: flattenSummary(f?.summary, item.key),
        ...(statusIdParsed.success ? { statusId: statusIdParsed.data } : {}),
        statusName: f?.status?.name?.trim() || 'Bilinmiyor',
        ...(updated ? { updated: updated.slice(0, 64) } : {}),
        ...(assignee ? { assignee } : {}),
        ...(reporter ? { reporter } : {}),
        ...(issueTypeName ? { issueTypeName: issueTypeName.slice(0, 200) } : {}),
      };
    });
    return RetestIssuesResultSchema.parse({
      projectKey,
      issues,
      total: data.total ?? issues.length,
    });
  }

  private async readOptionalRetestPermissions(issueKey: string): Promise<RetestPermissions | undefined> {
    const res = await this.fetchImpl(
      `${this.baseUrl}${this.apiBase}/mypermissions?issueKey=${encodeURIComponent(issueKey)}`,
      { method: 'GET', headers: this.jsonHeaders() },
    ).catch(() => null);
    if (!res?.ok) return undefined;
    const parsed = JiraMyPermissionsResponseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) return undefined;
    const perms = parsed.data.permissions;
    const pick = (keyName: string) => {
      const entry = perms[keyName];
      if (!entry) return null;
      return {
        key: entry.key?.trim() || keyName,
        ...(entry.name?.trim() ? { name: entry.name.trim() } : {}),
        havePermission: entry.havePermission,
      };
    };
    return {
      addComments: pick('ADD_COMMENTS'),
      createAttachments: pick('CREATE_ATTACHMENTS'),
      returnedKeys: Object.keys(perms).slice(0, 200),
    };
  }

  private async readOptionalAttachmentMeta(): Promise<RetestAttachmentMeta | undefined> {
    const res = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/attachment/meta`, {
      method: 'GET',
      headers: this.jsonHeaders(),
    }).catch(() => null);
    if (!res?.ok) return undefined;
    const parsed = JiraAttachmentMetaResponseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) return undefined;
    return {
      enabled: parsed.data.enabled,
      ...(parsed.data.uploadLimit !== undefined ? { uploadLimitBytes: Math.trunc(parsed.data.uploadLimit) } : {}),
    };
  }

  /** Tek bir hata kaydını, yetkilerini ve ek yükleme sınırını okur. */
  async getRetestIssue(issueKey: string): Promise<RetestIssueDetail> {
    if (this.cfg.target !== 'data-center') {
      throw new RetestError('Yeniden test için Jira Data Center bağlantısı seç.');
    }
    const parsedKey = RetestIssueKeyInputSchema.safeParse(issueKey);
    if (!parsedKey.success) throw new RetestError('Geçerli bir Jira kayıt anahtarı gir (ör. QA-412).');
    const key = parsedKey.data;
    const [issueRes, permissions, attachmentMeta] = await Promise.all([
      this.fetchImpl(
        `${this.baseUrl}${this.apiBase}/issue/${encodeURIComponent(key)}?fields=summary,description,status,attachment,updated,assignee,reporter,issuetype`,
        { method: 'GET', headers: this.jsonHeaders() },
      ),
      this.readOptionalRetestPermissions(key),
      this.readOptionalAttachmentMeta(),
    ]);
    if (issueRes.status === 404) {
      throw new RetestError(`${key} kaydı Jira’da bulunamadı (silinmiş olabilir).`);
    }
    if (!issueRes.ok) throw this.httpError(`${key} kaydı okunamadı`, issueRes);
    const data = await readRetestResponse(issueRes, JiraRetestIssueResponseSchema, `${key} kaydı okunamadı`);
    const f = data.fields;
    const statusIdParsed = RetestNumericIdSchema.safeParse(f.status?.id ?? '');
    const rawDesc = f.description ? unixLines(redactText(f.description).sanitized).trim() : '';
    const assignee = userLabel(f.assignee);
    const reporter = userLabel(f.reporter);
    const issueTypeName = f.issuetype?.name?.trim();
    const updated = f.updated?.trim();
    return RetestIssueDetailSchema.parse({
      key: data.key,
      summary: flattenSummary(f.summary, data.key),
      ...(statusIdParsed.success ? { statusId: statusIdParsed.data } : {}),
      statusName: f.status?.name?.trim() || 'Bilinmiyor',
      ...(updated ? { updated: updated.slice(0, 64) } : {}),
      ...(assignee ? { assignee } : {}),
      ...(reporter ? { reporter } : {}),
      ...(issueTypeName ? { issueTypeName: issueTypeName.slice(0, 200) } : {}),
      ...(rawDesc ? { description: rawDesc.slice(0, 16_000) } : {}),
      issueUrl: this.issueUrl(data.key),
      ...(f.attachment ? { attachments: f.attachment.slice(0, 1000).map((a) => ({ filename: a.filename, size: Math.trunc(a.size) })) } : {}),
      ...(permissions ? { permissions } : {}),
      ...(attachmentMeta ? { attachmentMeta } : {}),
    });
  }

  private async findRetestComment(
    issueKey: string,
    marker: string,
  ): Promise<{ state: 'found' | 'absent' | 'unreadable'; errorMessage?: string }> {
    const fetchPage = async (startAt: number) => {
      const res = await this.fetchImpl(
        `${this.baseUrl}${this.apiBase}/issue/${encodeURIComponent(issueKey)}/comment?startAt=${startAt}&maxResults=${COMMENT_PAGE_SIZE}`,
        { method: 'GET', headers: this.jsonHeaders() },
      ).catch(() => null);
      if (!res?.ok) {
        return {
          ok: false as const,
          errorMessage: res ? this.httpError('Jira yorumları okunamadı', res).message : 'Jira yorumlarına ulaşılamadı.',
        };
      }
      const parsed = JiraCommentPageResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) return { ok: false as const, errorMessage: 'Jira yorum yanıtı doğrulanamadı.' };
      return { ok: true as const, page: parsed.data };
    };

    const first = await fetchPage(0);
    if (!first.ok) return { state: 'unreadable', errorMessage: first.errorMessage };
    if (first.page.comments.some((c) => c.body?.includes(marker))) return { state: 'found' };

    let cursor = first.page.startAt + first.page.comments.length;
    if (cursor < first.page.total) {
      // Yorumlar 50'şer gelir: son yorumlar için total üzerinden son sayfaya atlanır.
      let nextStart = Math.max(cursor, first.page.total - (first.page.maxResults || COMMENT_PAGE_SIZE));
      for (let hop = 0; hop < 3; hop++) {
        const next = await fetchPage(nextStart);
        if (!next.ok) return { state: 'unreadable', errorMessage: next.errorMessage };
        if (next.page.comments.some((c) => c.body?.includes(marker))) return { state: 'found' };
        cursor = next.page.startAt + next.page.comments.length;
        if (cursor >= next.page.total || next.page.comments.length === 0) break;
        nextStart = cursor;
      }
    }
    return { state: 'absent' };
  }

  private async readJiraError(
    res: Response,
    fallbackAction: string,
  ): Promise<{ fieldErrors?: Record<string, string>; errorMessage: string }> {
    let fieldErrors: Record<string, string> | undefined;
    let errorMessage = this.httpError(fallbackAction, res).message;
    try {
      const errBody = JiraErrorResponseSchema.parse(await res.json());
      const stripCredentials = (text: string) => {
        const pat = this.cfg.pat.trim();
        const clean = text.replaceAll(this.authHeader, '[gizli]');
        return pat ? clean.replaceAll(pat, '[gizli]') : clean;
      };
      if (errBody.errors && Object.keys(errBody.errors).length > 0) {
        fieldErrors = Object.fromEntries(
          Object.entries(errBody.errors).map(([id, text]) => [stripCredentials(id), stripCredentials(text)]),
        );
      }
      if (errBody.errorMessages?.length) {
        errorMessage = errBody.errorMessages.map(stripCredentials).join(' | ');
      } else if (fieldErrors) {
        errorMessage = describeJiraFieldErrors(fieldErrors);
      }
    } catch {
      // JSON gövde yoksa genel mesaj korunur
    }
    return { ...(fieldErrors ? { fieldErrors } : {}), errorMessage };
  }

  /**
   * Yeniden test kaydına ek ve yorum yazar:
   * 1. Kaydı, yetkiyi ve yükleme sınırını yeniden okur (durum değiştiyse onay ister).
   * 2. Önce ekleri mevcut retryArtifacts ile yükler; biri bile eksikse yorum yazmaz.
   * 3. Tüm ekler doğrulanınca yorumu yazar; yanıt kaybolursa son sayfa yorumları okuyup doğrular.
   */
  async submitRetest(input: RetestSubmitInput): Promise<RetestSubmitResult> {
    if (this.cfg.target !== 'data-center') {
      throw new RetestError('Yeniden test için Jira Data Center bağlantısı seç.');
    }
    const parsed = RetestSubmitInputSchema.safeParse(input);
    if (!parsed.success) throw new RetestError('Yeniden test bilgilerini ve görüntüleri kontrol et.');
    const {
      retestId,
      issueKey: key,
      expectedStatusId,
      allowStatusMismatch,
      comment,
      screenshots,
      commentAttempted,
    } = parsed.data;

    let issue: RetestIssueDetail;
    try {
      issue = await this.getRetestIssue(key);
    } catch (err) {
      if (err instanceof RetestError) {
        return RetestSubmitResultSchema.parse({
          status: 'failed',
          issueKey: key,
          attachmentResults: [],
          commentStatus: 'missing',
          errorMessage: err.message.slice(0, 500),
        });
      }
      throw err;
    }
    const issueUrl = issue.issueUrl ?? this.issueUrl(key);

    if (expectedStatusId && issue.statusId && issue.statusId !== expectedStatusId && !allowStatusMismatch) {
      return RetestSubmitResultSchema.parse({
        status: 'status-changed',
        issueKey: key,
        issueUrl,
        currentStatus: { id: issue.statusId, name: issue.statusName },
        attachmentResults: [],
        commentStatus: 'missing',
      });
    }

    if (screenshots.length > 0 && issue.permissions?.createAttachments?.havePermission === false) {
      const label = issue.permissions.createAttachments.name || issue.permissions.createAttachments.key;
      return RetestSubmitResultSchema.parse({
        status: 'failed',
        issueKey: key,
        issueUrl,
        attachmentResults: [],
        commentStatus: 'missing',
        errorMessage: `Jira ek yükleme yetkisi yok (${label}).`,
      });
    }
    if (issue.permissions?.addComments?.havePermission === false) {
      const label = issue.permissions.addComments.name || issue.permissions.addComments.key;
      return RetestSubmitResultSchema.parse({
        status: 'failed',
        issueKey: key,
        issueUrl,
        attachmentResults: [],
        commentStatus: 'missing',
        errorMessage: `Jira yorum ekleme yetkisi yok (${label}).`,
      });
    }

    const prefix = 'data:image/png;base64,';
    const attachments: JiraAttachmentInput[] = screenshots.map((shot) => {
      const stripped = stripImageMetadataFromDataUrl(`${prefix}${shot.data}`).slice(prefix.length);
      const bytes = decodeBase64ToBytes(stripped);
      return {
        id: shot.filename,
        filename: shot.filename,
        mimeType: 'image/png',
        base64Content: stripped,
        sizeBytes: bytes.byteLength,
      };
    });

    if (attachments.length > 0 && issue.attachmentMeta && !issue.attachmentMeta.enabled) {
      return RetestSubmitResultSchema.parse({
        status: 'failed',
        issueKey: key,
        issueUrl,
        attachmentResults: [],
        commentStatus: 'missing',
        errorMessage: 'Jira’da dosya ekleme özelliği kapalı.',
      });
    }
    const limitBytes = issue.attachmentMeta?.uploadLimitBytes;
    if (attachments.length > 0 && limitBytes !== undefined && limitBytes > 0) {
      const oversized = attachments.find((a) => a.sizeBytes > limitBytes);
      if (oversized) {
        return RetestSubmitResultSchema.parse({
          status: 'failed',
          issueKey: key,
          issueUrl,
          attachmentResults: [],
          commentStatus: 'missing',
          errorMessage: `${oversized.filename} Jira’nın yükleme sınırını (${formatByteLimit(limitBytes)}) aşıyor.`,
        });
      }
    }

    const attachmentResults: RetestAttachmentResult[] = [];
    if (attachments.length > 0) {
      const uploadRes = await this.retryArtifacts(key, attachments, []);
      for (const res of uploadRes.attachmentResults) {
        const errorText = res.error === 'HTTP 404'
          ? 'Ek yükleme Jira’nın yükleme sınırını aşıyor olabilir veya kabul edilmedi (HTTP 404).'
          : res.error;
        attachmentResults.push({
          filename: res.filename,
          status: res.ok ? 'confirmed' : 'missing',
          ...(!res.ok && errorText ? { error: errorText.slice(0, 300) } : {}),
        });
      }
      if (uploadRes.status !== 'created' || attachmentResults.some((item) => item.status !== 'confirmed')) {
        const firstErr = attachmentResults.find((item) => item.error)?.error ?? uploadRes.errorMessage;
        return RetestSubmitResultSchema.parse({
          status: 'partial',
          issueKey: key,
          issueUrl,
          attachmentResults,
          commentStatus: 'missing',
          errorMessage: (firstErr ?? 'Bazı ekran görüntüleri yüklenemedi; yorum eklenmedi.').slice(0, 500),
        });
      }
    }

    // Son maskeleme kapısı: doğrudan istemci çağrılarında da PII geçemez.
    const safeComment = unixLines(redactText(comment).sanitized);
    const marker = retestMarker(retestId);

    const preCheck = await this.findRetestComment(key, marker);
    if (preCheck.state === 'found') {
      return RetestSubmitResultSchema.parse({
        status: 'saved',
        issueKey: key,
        issueUrl,
        attachmentResults,
        commentStatus: 'confirmed',
      });
    }
    if (preCheck.state === 'unreadable') {
      return RetestSubmitResultSchema.parse({
        status: 'partial',
        issueKey: key,
        issueUrl,
        attachmentResults,
        commentStatus: commentAttempted ? 'unconfirmed' : 'missing',
        errorMessage: commentAttempted
          ? 'Önceki yorumun Jira’da yazılıp yazılmadığı doğrulanamadı. Yinelemeyi önlemek için yeni yorum gönderilmedi.'
          : (preCheck.errorMessage ?? 'Jira yorumları okunamadığı için yorum yazılmadı.'),
      });
    }

    let postRes: Response | null = null;
    try {
      postRes = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/issue/${encodeURIComponent(key)}/comment`, {
        method: 'POST',
        headers: this.jsonHeaders(),
        body: JSON.stringify({ body: safeComment }),
      });
    } catch {
      postRes = null;
    }

    if (postRes?.ok) {
      return RetestSubmitResultSchema.parse({
        status: 'saved',
        issueKey: key,
        issueUrl,
        attachmentResults,
        commentStatus: 'confirmed',
      });
    }

    if (postRes && postRes.status >= 400 && postRes.status < 500 && postRes.status !== 429) {
      const { errorMessage } = await this.readJiraError(postRes, 'Yorum eklenemedi');
      return RetestSubmitResultSchema.parse({
        status: 'partial',
        issueKey: key,
        issueUrl,
        attachmentResults,
        commentStatus: 'missing',
        errorMessage: errorMessage.slice(0, 500),
      });
    }

    const postCheck = await this.findRetestComment(key, marker);
    if (postCheck.state === 'found') {
      return RetestSubmitResultSchema.parse({
        status: 'saved',
        issueKey: key,
        issueUrl,
        attachmentResults,
        commentStatus: 'confirmed',
      });
    }
    if (postCheck.state === 'unreadable') {
      return RetestSubmitResultSchema.parse({
        status: 'partial',
        issueKey: key,
        issueUrl,
        attachmentResults,
        commentStatus: 'unconfirmed',
        errorMessage: 'Yorum isteğinin yanıtı kayboldu; Jira’da yazılıp yazılmadığı doğrulanamadı.',
      });
    }
    return RetestSubmitResultSchema.parse({
      status: 'partial',
      issueKey: key,
      issueUrl,
      attachmentResults,
      commentStatus: 'missing',
      errorMessage: 'Yorum Jira’ya yazılamadı. Yeniden dene.',
    });
  }

  /** Tekrar denemeden önce mevcut dosya ve bağlantıları doğrula. */
  private async fetchExistingArtifacts(
    issueKey: string,
    requireAttachments: boolean,
    requireLinks: boolean,
  ): Promise<{ attachments: Map<string, Set<number>>; links: Set<string> } | null> {
    const empty = { attachments: new Map<string, Set<number>>(), links: new Set<string>() };
    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}${this.apiBase}/issue/${encodeURIComponent(issueKey)}?fields=attachment,issuelinks`,
        { method: 'GET', headers: this.jsonHeaders() },
      );
      if (!res.ok) return null;
      const data = ExistingArtifactsSchema.parse(await res.json());
      if ((requireAttachments && !data.fields.attachment) || (requireLinks && !data.fields.issuelinks)) return null;
      for (const a of data.fields?.attachment ?? []) {
        if (!a.filename || typeof a.size !== 'number') continue;
        const sizes = empty.attachments.get(a.filename) ?? new Set<number>();
        sizes.add(a.size);
        empty.attachments.set(a.filename, sizes);
      }
      for (const l of data.fields?.issuelinks ?? []) {
        const other = l.inwardIssue?.key ?? l.outwardIssue?.key;
        if (l.type?.name && other) empty.links.add(`${l.type.name}|${other}`);
      }
      return empty;
    } catch {
      return null;
    }
  }

  /**
   * Kısmi hata kurtarma: Var olan issueKey üzerine yalnızca başarısız ek ve bağlantıları gönderir
   * (mükerrer bug kaydı açmaz!).
   */
  async retryArtifacts(
    issueKey: string,
    attachments: JiraAttachmentInput[],
    issueLinks: JiraIssueLinkInput[],
  ): Promise<JiraSubmissionResult> {
    if (attachments.length === 0 && issueLinks.length === 0) return this.uploadArtifacts(issueKey, attachments, issueLinks);
    const existing = await this.fetchExistingArtifacts(issueKey, attachments.length > 0, issueLinks.length > 0);
    if (existing === null) {
      const error = 'Jira’daki mevcut ek ve bağlantılar doğrulanamadı.';
      return JiraSubmissionResultSchema.parse({
        status: 'partial',
        issueKey,
        issueUrl: this.issueUrl(issueKey),
        attachmentResults: attachments.map(({ filename }) => ({ filename, ok: false, error })),
        linkResults: issueLinks.map(({ targetIssueKey, linkTypeName }) => ({ targetIssueKey, linkTypeName, ok: false, error })),
        errorMessage: error,
      });
    }
    return this.uploadArtifacts(issueKey, attachments, issueLinks, existing);
  }

  private issueUrl(issueKey: string): string {
    return `${this.baseUrl}/browse/${encodeURIComponent(issueKey)}`;
  }

  private async uploadArtifacts(
    issueKey: string,
    attachments: JiraAttachmentInput[],
    issueLinks: JiraIssueLinkInput[],
    existing?: { attachments: Map<string, Set<number>>; links: Set<string> },
  ): Promise<JiraSubmissionResult> {
    const attachmentResults: JiraSubmissionResult['attachmentResults'] = [];
    const linkResults: JiraSubmissionResult['linkResults'] = [];

    for (const att of attachments) {
      try {
        const bytes = decodeBase64ToBytes(att.base64Content);
        // Aynı ad ve aynı boyutlu ek Jira'da zaten varsa tekrar yüklenmez (yinelenen ek yok)
        if (existing?.attachments.get(att.filename)?.has(bytes.byteLength)) {
          attachmentResults.push({ filename: att.filename, ok: true });
          continue;
        }
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const form = new FormData();
        form.append('file', new Blob([copy], { type: att.mimeType }), att.filename);

        const res = await this.fetchImpl(
          `${this.baseUrl}${this.apiBase}/issue/${encodeURIComponent(issueKey)}/attachments`,
          {
            method: 'POST',
            headers: {
              Authorization: this.authHeader,
              'X-Atlassian-Token': 'no-check',
            },
            body: form,
          },
        );
        if (res.ok) {
          attachmentResults.push({ filename: att.filename, ok: true });
        } else {
          attachmentResults.push({ filename: att.filename, ok: false, error: `HTTP ${res.status}` });
        }
      } catch {
        attachmentResults.push({
          filename: att.filename,
          ok: false,
          error: 'Jira yanıtı alınamadı.',
        });
      }
    }

    for (const link of issueLinks) {
      if (existing?.links.has(`${link.linkTypeName}|${link.targetIssueKey}`)) {
        linkResults.push({ targetIssueKey: link.targetIssueKey, linkTypeName: link.linkTypeName, ok: true });
        continue;
      }
      try {
        const body =
          link.direction === 'inward'
            ? {
                type: { name: link.linkTypeName },
                inwardIssue: { key: issueKey },
                outwardIssue: { key: link.targetIssueKey },
              }
            : {
                type: { name: link.linkTypeName },
                inwardIssue: { key: link.targetIssueKey },
                outwardIssue: { key: issueKey },
              };

        const res = await this.fetchImpl(`${this.baseUrl}${this.apiBase}/issueLink`, {
          method: 'POST',
          headers: this.jsonHeaders(),
          body: JSON.stringify(body),
        });
        if (res.ok) {
          linkResults.push({
            targetIssueKey: link.targetIssueKey,
            linkTypeName: link.linkTypeName,
            ok: true,
          });
        } else {
          linkResults.push({
            targetIssueKey: link.targetIssueKey,
            linkTypeName: link.linkTypeName,
            ok: false,
            error: `HTTP ${res.status}`,
          });
        }
      } catch {
        linkResults.push({
          targetIssueKey: link.targetIssueKey,
          linkTypeName: link.linkTypeName,
          ok: false,
          error: 'Jira yanıtı alınamadı.',
        });
      }
    }

    const anyFailed =
      attachmentResults.some((r) => !r.ok) || linkResults.some((r) => !r.ok);

    return JiraSubmissionResultSchema.parse({
      status: anyFailed ? 'partial' : 'created',
      issueKey,
      issueUrl: this.issueUrl(issueKey),
      attachmentResults,
      linkResults,
    });
  }
}
