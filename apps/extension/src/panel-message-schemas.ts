import { JiraTargetSchema, NetworkRequestSchema } from '@qa-copilot/core';
import {
  ExecutionEvidenceInputSchema,
  ExecutionIssueIdSchema,
  ExecutionRunIdsSchema,
  JiraAttachmentInputSchema,
  JiraIssueKeySchema,
  JiraIssueLinkInputSchema,
  JiraSubmissionPayloadSchema,
  JiraTeamProviderSchema,
  RetestEvidenceSchema,
  RetestIssueKeyInputSchema,
  RetestListInputSchema,
  RetestProjectKeySchema,
  RetestReviewSchema,
  RetestSubmitInputSchema,
} from '@qa-copilot/jira-kit';
import { LlmConnectionTargetSchema, LlmRequestIdSchema, LlmTestConnectionRequestSchema } from '@qa-copilot/ui/llm-runtime';
import { z } from 'zod';

/**
 * Side panelin gönderdiği (yükü ayrıca doğrulanmayan) mesajların tam şemaları. AGENTS.md §2: hiçbir mesaj
 * Zod'dan geçmeden işlenmez. Her şema `.strict()`: bilinmeyen alan (ör. PAT sızdırma denemesi) mesajı
 * reddettirir. Yalnız servis çalışanının mesaj sınırı kullanır; side panel paketine (JS bütçesi) girmez.
 * Panelin bütün mesajları `extension-bridge.ts`'ten çıkar; gidiş-dönüş testi gerçek köprüyle bunu sınar.
 */

/** `@qa-copilot/ui` `JiraConnectionSettings` ile iki yönde eşit (testte tip düzeyinde denetlenir). */
export const JiraConnectionSettingsSchema = z
  .object({
    target: JiraTargetSchema,
    // Boşluk denetimi işleyicide: ağ geçidi kullanılsa da alan taşınır, burada yalnız biçim ve boyut
    baseUrl: z.string().max(2048),
    gatewayUrl: z.string().max(2048).optional(),
    email: z.string().max(320).optional(),
  })
  .strict();

/**
 * Oturumluk sır (Jira PAT, LLM anahtarı): boş, yalnız boşluk veya aşırı uzun kabul edilmez (değer değiştirilmez;
 * kırpma panelin işi). Boşluk kabul edilseydi işleyici kayıtlı anahtarı silip başarı dönerdi. Değer loglanmaz.
 */
const SessionSecretSchema = z
  .string()
  .max(8192)
  .refine((value) => value.trim().length > 0);
const JiraProjectKeySchema = z.string().min(1).max(255);

const bare = <T extends string>(type: T) => z.object({ type: z.literal(type) }).strict();
const JiraDataCenterConnectionSchema = JiraConnectionSettingsSchema.extend({ target: z.literal('data-center') });

export const PANEL_MESSAGE_SCHEMAS = {
  GET_SESSION_STATE: bare('GET_SESSION_STATE'),
  START_SESSION: z.object({ type: z.literal('START_SESSION'), retestIssueKey: JiraIssueKeySchema.optional() }).strict(),
  STOP_SESSION: bare('STOP_SESSION'),
  DISCARD_SESSION: bare('DISCARD_SESSION'),
  GET_LIVE_NETWORK: z.object({ type: z.literal('GET_LIVE_NETWORK'), startedAt: z.string().datetime() }).strict(),
  SET_LIVE_NETWORK_REQUEST_INCLUDED: z.object({
    type: z.literal('SET_LIVE_NETWORK_REQUEST_INCLUDED'), startedAt: z.string().datetime(),
    id: NetworkRequestSchema.shape.id, included: z.boolean(),
  }).strict(),
  CAPTURE_SCREENSHOT: z
    .object({ type: z.literal('CAPTURE_SCREENSHOT'), addToSession: z.boolean().optional() })
    .strict(),
  CAPTURE_EXECUTION_SCREENSHOT: bare('CAPTURE_EXECUTION_SCREENSHOT'),
  GET_SESSION_SCREENSHOTS: bare('GET_SESSION_SCREENSHOTS'),
  CAPTURE_BUG_NOW: z
    .object({ type: z.literal('CAPTURE_BUG_NOW'), skipNewScreenshot: z.boolean().optional() })
    .strict(),
  FINISH_RETEST: bare('FINISH_RETEST'),
  GET_PENDING_RETEST: bare('GET_PENDING_RETEST'),
  SAVE_RETEST_EVIDENCE: z.object({ type: z.literal('SAVE_RETEST_EVIDENCE'), payload: RetestEvidenceSchema }).strict(),
  SAVE_RETEST_REVIEW: z.object({ type: z.literal('SAVE_RETEST_REVIEW'), payload: RetestReviewSchema }).strict(),
  CLEAR_PENDING_RETEST: bare('CLEAR_PENDING_RETEST'),
  GET_PENDING_BUNDLE: bare('GET_PENDING_BUNDLE'),
  CLEAR_PENDING_BUNDLE: bare('CLEAR_PENDING_BUNDLE'),
  FOCUS_RECORDED_TAB: bare('FOCUS_RECORDED_TAB'),
  RETRY_CAPTURE_INJECTION: bare('RETRY_CAPTURE_INJECTION'),
  JIRA_HAS_PAT: z.object({ type: z.literal('JIRA_HAS_PAT'), conn: JiraConnectionSettingsSchema.optional() }).strict(),
  JIRA_SET_PAT: z.object({ type: z.literal('JIRA_SET_PAT'), pat: SessionSecretSchema, conn: JiraConnectionSettingsSchema.optional() }).strict(),
  JIRA_CLEAR_PAT: bare('JIRA_CLEAR_PAT'),
  JIRA_GET_SESSION_USER: z
    .object({
      type: z.literal('JIRA_GET_SESSION_USER'),
      conn: JiraConnectionSettingsSchema.optional(),
    })
    .strict(),
  JIRA_TEST_CONNECTION: z
    .object({ type: z.literal('JIRA_TEST_CONNECTION'), conn: JiraConnectionSettingsSchema, candidatePat: SessionSecretSchema.optional() })
    .strict(),
  JIRA_SAVE_EXECUTION_EVIDENCE: z.object({
    type: z.literal('JIRA_SAVE_EXECUTION_EVIDENCE'),
    conn: JiraDataCenterConnectionSchema,
    payload: ExecutionEvidenceInputSchema,
  }).strict(),
  JIRA_LIST_EXECUTION_TESTS: z.object({
    type: z.literal('JIRA_LIST_EXECUTION_TESTS'),
    conn: JiraDataCenterConnectionSchema,
    executionId: ExecutionIssueIdSchema,
  }).strict(),
  JIRA_LIST_EXECUTION_STATUSES: z.object({
    type: z.literal('JIRA_LIST_EXECUTION_STATUSES'), conn: JiraDataCenterConnectionSchema,
  }).strict(),
  JIRA_GET_EXECUTION_RUN_STATUS: ExecutionRunIdsSchema.extend({
    type: z.literal('JIRA_GET_EXECUTION_RUN_STATUS'), conn: JiraDataCenterConnectionSchema,
  }),
  JIRA_LIST_RETEST_STATUSES: z.object({
    type: z.literal('JIRA_LIST_RETEST_STATUSES'),
    conn: JiraDataCenterConnectionSchema,
    projectKey: RetestProjectKeySchema,
    preferredIssueType: z.string().max(255).optional(),
  }).strict(),
  JIRA_LIST_RETEST_ISSUES: z.object({
    type: z.literal('JIRA_LIST_RETEST_ISSUES'),
    conn: JiraDataCenterConnectionSchema,
    input: RetestListInputSchema,
  }).strict(),
  JIRA_GET_RETEST_ISSUE: z.object({
    type: z.literal('JIRA_GET_RETEST_ISSUE'),
    conn: JiraDataCenterConnectionSchema,
    issueKey: RetestIssueKeyInputSchema,
  }).strict(),
  JIRA_SUBMIT_RETEST: z.object({
    type: z.literal('JIRA_SUBMIT_RETEST'),
    conn: JiraDataCenterConnectionSchema,
    payload: RetestSubmitInputSchema,
  }).strict(),
  JIRA_LIST_PROJECTS: z
    .object({ type: z.literal('JIRA_LIST_PROJECTS'), conn: JiraConnectionSettingsSchema })
    .strict(),
  JIRA_LIST_ISSUE_TYPES: z
    .object({
      type: z.literal('JIRA_LIST_ISSUE_TYPES'),
      conn: JiraConnectionSettingsSchema,
      projectKey: JiraProjectKeySchema,
    })
    .strict(),
  JIRA_FETCH_CREATEMETA: z
    .object({
      type: z.literal('JIRA_FETCH_CREATEMETA'),
      conn: JiraConnectionSettingsSchema,
      projectKey: JiraProjectKeySchema,
      issueTypeName: z.string().min(1).max(255),
    })
    .strict(),
  JIRA_SUBMIT_ISSUE: z
    .object({
      type: z.literal('JIRA_SUBMIT_ISSUE'),
      conn: JiraConnectionSettingsSchema,
      payload: JiraSubmissionPayloadSchema,
    })
    .strict(),
  JIRA_RETRY_ARTIFACTS: z
    .object({
      type: z.literal('JIRA_RETRY_ARTIFACTS'),
      conn: JiraConnectionSettingsSchema,
      issueKey: JiraIssueKeySchema,
      attachments: z.array(JiraAttachmentInputSchema),
      issueLinks: z.array(JiraIssueLinkInputSchema),
    })
    .strict(),
  JIRA_SEARCH_USERS: z
    .object({
      type: z.literal('JIRA_SEARCH_USERS'),
      conn: JiraConnectionSettingsSchema,
      query: z.string().max(120),
      projectKey: z.string().trim().min(1).max(32).optional(),
      issueKey: JiraIssueKeySchema.optional(),
      mode: z.enum(['assignable', 'all']).optional(),
      maxResults: z.number().int().min(1).max(50).optional(),
    })
    .strict(),
  JIRA_SEARCH_EPICS: z
    .object({
      type: z.literal('JIRA_SEARCH_EPICS'),
      conn: JiraConnectionSettingsSchema,
      query: z.string().max(120),
      projectKey: z.string().trim().min(1).max(32).optional(),
      includeAllProjects: z.boolean().optional(),
      parentLevel: z.number().int().min(0).max(30).optional(),
      childIssueTypeId: z.string().regex(/^\d{1,32}$/).optional(),
      maxResults: z.number().int().min(1).max(50).optional(),
    })
    .strict(),
  JIRA_SEARCH_ISSUES: z
    .object({
      type: z.literal('JIRA_SEARCH_ISSUES'),
      conn: JiraConnectionSettingsSchema,
      query: z.string().max(120),
      projectKey: z.string().trim().min(1).max(32).optional(),
      maxResults: z.number().int().min(1).max(50).optional(),
    })
    .strict(),
  JIRA_SEARCH_TEAMS: z
    .object({
      type: z.literal('JIRA_SEARCH_TEAMS'),
      conn: JiraConnectionSettingsSchema,
      query: z.string().max(120),
      provider: JiraTeamProviderSchema.optional(),
      maxResults: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  JIRA_FIELD_AUTOCOMPLETE: z
    .object({
      type: z.literal('JIRA_FIELD_AUTOCOMPLETE'),
      conn: JiraConnectionSettingsSchema,
      autoCompleteUrl: z.string().min(1).max(2048),
      query: z.string().max(120),
    })
    .strict(),
  LLM_HAS_KEY: z.object({ type: z.literal('LLM_HAS_KEY'), target: LlmConnectionTargetSchema }).strict(),
  LLM_TEST_API_KEY: z.object({
    type: z.literal('LLM_TEST_API_KEY'),
    payload: LlmTestConnectionRequestSchema,
    apiKey: SessionSecretSchema,
  }).strict(),
  LLM_SAVE_KEY: z.object({
    type: z.literal('LLM_SAVE_KEY'),
    target: LlmConnectionTargetSchema,
    apiKey: SessionSecretSchema,
  }).strict(),
  LLM_CLEAR_KEY: bare('LLM_CLEAR_KEY'),
  LLM_ABORT: z.object({ type: z.literal('LLM_ABORT'), requestId: LlmRequestIdSchema }).strict(),
} as const;

export type PanelMessageType = keyof typeof PANEL_MESSAGE_SCHEMAS;

/** Reddedilince neden metni (panel `{ ok, error }` yanıtında gösterir). */
export const PANEL_MESSAGE_REJECTION: Partial<Record<PanelMessageType, string>> = {
  JIRA_SET_PAT: 'Geçersiz Jira erişim anahtarı.',
  LLM_HAS_KEY: 'Geçersiz AI bağlantı hedefi.',
  LLM_SAVE_KEY: 'Geçersiz AI API anahtarı.',
  LLM_TEST_API_KEY: 'Geçersiz bağlantı testi isteği.',
  JIRA_TEST_CONNECTION: 'Geçersiz Jira bağlantı ayarı.',
  JIRA_SAVE_EXECUTION_EVIDENCE: 'Koşum kimliklerini ve kanıtları kontrol et.',
  JIRA_LIST_EXECUTION_TESTS: 'Koşum kaydının anahtarını kontrol et.',
  JIRA_LIST_EXECUTION_STATUSES: 'Geçersiz Jira bağlantı ayarı.',
  JIRA_GET_EXECUTION_RUN_STATUS: 'Koşum ve test anahtarlarını kontrol et.',
  JIRA_LIST_RETEST_STATUSES: 'Geçersiz Jira proje isteği.',
  JIRA_LIST_RETEST_ISSUES: 'Geçersiz yeniden test liste isteği.',
  JIRA_GET_RETEST_ISSUE: 'Geçersiz Jira kayıt anahtarı.',
  JIRA_SUBMIT_RETEST: 'Yeniden test bilgilerini ve görüntüleri kontrol et.',
  JIRA_LIST_PROJECTS: 'Geçersiz Jira bağlantı ayarı.',
  JIRA_LIST_ISSUE_TYPES: 'Geçersiz Jira proje isteği.',
  JIRA_FETCH_CREATEMETA: 'Geçersiz Jira alan isteği.',
  JIRA_SUBMIT_ISSUE: 'Geçersiz Jira kayıt isteği.',
  JIRA_RETRY_ARTIFACTS: 'Geçersiz Jira ek dosya isteği.',
  JIRA_SEARCH_USERS: 'Geçersiz Jira kullanıcı arama isteği.',
  JIRA_SEARCH_EPICS: 'Geçersiz Jira epic arama isteği.',
  JIRA_SEARCH_ISSUES: 'Geçersiz Jira kayıt arama isteği.',
  JIRA_SEARCH_TEAMS: 'Geçersiz Jira ekip arama isteği.',
  JIRA_FIELD_AUTOCOMPLETE: 'Geçersiz Jira alan arama isteği.',
};
