import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { z } from 'zod';
import {
  ExecutionEvidenceError,
  ExecutionEvidenceInputSchema,
  ExecutionIssueIdSchema,
  ExecutionRunIdsSchema,
  ExecutionStatusNameSchema,
  ExecutionStatusesSchema,
  JiraAttachmentInputSchema,
  JiraFieldSearchOptionsSchema,
  JiraHttpError,
  JiraIssueKeySchema,
  JiraIssueLinkInputSchema,
  JiraIssueTypeNotFoundError,
  JiraRestClient,
  JiraSubmissionPayloadSchema,
  JiraTeamProviderSchema,
  JiraUrlError,
  JiraUserIdentitySchema,
  RetestError,
  RetestIssueDetailSchema,
  RetestIssueKeyInputSchema,
  RetestIssuesResultSchema,
  RetestListInputSchema,
  RetestProjectKeySchema,
  RetestStatusCatalogSchema,
  RetestSubmitInputSchema,
  type JiraFetchLike,
  type JiraSubmissionResult,
} from '@qa-copilot/jira-kit';
import { JiraTargetSchema } from '@qa-copilot/core';
import { isAllowedJiraBaseUrl, type GatewayAuditEvent } from './security.js';

export interface GatewayAppOptions {
  allowedJiraOrigins?: string[];
  /** Verilmezse CORS kapalıdır (yalnızca aynı origin). */
  corsOrigin?: string;
  /** Yalnızca geliştirme: http:// Jira adreslerine izin verir. */
  allowInsecureHttp?: boolean;
  /** İstek gövdesi üst sınırı (varsayılan 25 MB). */
  bodyLimitBytes?: number;
  /** Jira'ya giden her isteğin zaman aşımı (varsayılan 30 sn). */
  requestTimeoutMs?: number;
  fetchImpl?: JiraFetchLike;
  onAudit?: (event: GatewayAuditEvent) => void;
}

const BaseJiraBodySchema = z.object({
  baseUrl: z.string().max(2048).url(),
  target: JiraTargetSchema.default('data-center'),
  email: z.string().max(320).optional(),
});

const IssueTypesBodySchema = BaseJiraBodySchema.extend({
  projectKey: z.string().min(1).max(100),
});

const CreateMetaBodySchema = BaseJiraBodySchema.extend({
  projectKey: z.string().min(1),
  issueTypeName: z.string().min(1).default('Bug'),
});

const SubmitIssueBodySchema = BaseJiraBodySchema.extend({
  payload: JiraSubmissionPayloadSchema,
});

const RetryArtifactsBodySchema = BaseJiraBodySchema.extend({
  issueKey: JiraIssueKeySchema,
  attachments: z.array(JiraAttachmentInputSchema).default([]),
  issueLinks: z.array(JiraIssueLinkInputSchema).default([]),
});

const DataCenterJiraBodySchema = BaseJiraBodySchema.extend({
  target: z.literal('data-center'),
}).strict();

const ExecutionEvidenceBodySchema = DataCenterJiraBodySchema.extend({
  payload: ExecutionEvidenceInputSchema,
});
const ExecutionTestsBodySchema = DataCenterJiraBodySchema.extend({ executionId: ExecutionIssueIdSchema });
const ExecutionRunStatusBodySchema = DataCenterJiraBodySchema.extend(ExecutionRunIdsSchema.shape);
const RetestStatusesBodySchema = DataCenterJiraBodySchema.extend({
  projectKey: RetestProjectKeySchema,
  preferredIssueType: z.string().max(255).optional(),
});
const RetestIssuesBodySchema = DataCenterJiraBodySchema.extend(RetestListInputSchema.shape);
const RetestIssueBodySchema = DataCenterJiraBodySchema.extend({
  issueKey: RetestIssueKeyInputSchema,
});
const RetestSubmitBodySchema = DataCenterJiraBodySchema.extend({
  payload: RetestSubmitInputSchema,
});

const SearchUsersBodySchema = BaseJiraBodySchema.extend({
  query: z.string().max(120).default(''),
  projectKey: z.string().trim().min(1).max(32).optional(),
  issueKey: JiraIssueKeySchema.optional(),
  mode: z.enum(['assignable', 'all']).optional(),
  maxResults: z.number().int().min(1).max(50).optional(),
});

const SearchEpicsBodySchema = BaseJiraBodySchema.extend({
  query: z.string().max(120).default(''),
  projectKey: z.string().trim().min(1).max(32).optional(),
  includeAllProjects: z.boolean().optional(),
  parentLevel: z.number().int().min(0).max(30).optional(),
  childIssueTypeId: z.string().regex(/^\d{1,32}$/).optional(),
  maxResults: z.number().int().min(1).max(50).optional(),
});

const SearchIssuesBodySchema = BaseJiraBodySchema.extend({
  query: z.string().max(120).default(''),
  projectKey: z.string().trim().min(1).max(32).optional(),
  maxResults: z.number().int().min(1).max(50).optional(),
});

const SearchTeamsBodySchema = BaseJiraBodySchema.extend({
  query: z.string().max(120).default(''),
  provider: JiraTeamProviderSchema.optional(),
  maxResults: z.number().int().min(1).max(100).optional(),
});

const FieldAutoCompleteBodySchema = BaseJiraBodySchema.extend({
  autoCompleteUrl: z.string().min(1).max(2048),
  query: z.string().max(120).default(''),
});

function unknownResult(): JiraSubmissionResult {
  return {
    status: 'unknown',
    attachmentResults: [],
    linkResults: [],
    errorMessage: "Beklenmeyen hata; kaydın Jira'da oluşup oluşmadığı doğrulanamadı. Tekrar göndermeden önce Jira'da kontrol edin.",
  };
}

/**
 * Opsiyonel İnce Kurumsal BFF (Hono — MIT).
 * Standalone Web Paneli için Jira CORS köprüsü, SSRF koruması ve stateless PAT aktarımı sağlar.
 */
export function createGatewayApp(options: GatewayAppOptions = {}) {
  const app = new Hono();
  const allowedOrigins = options.allowedJiraOrigins ?? [];
  const audit = options.onAudit ?? (() => {});

  const timeoutMs = options.requestTimeoutMs ?? 30_000;
  const baseFetch: JiraFetchLike = options.fetchImpl ?? fetch;
  /** Redirect takip edilmez (SSRF atlatma) ve her istek zaman aşımına bağlıdır. */
  const guardedFetch: JiraFetchLike = (input, init) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
    return baseFetch(input, { ...init, redirect: 'manual', signal });
  };
  const urlOptions = options.allowInsecureHttp ? { allowInsecureHttp: true } : {};

  if (options.corsOrigin) {
    app.use(
      '*',
      cors({
        origin: options.corsOrigin,
        allowHeaders: ['Content-Type', 'X-Jira-Pat'],
        allowMethods: ['GET', 'POST', 'OPTIONS'],
      }),
    );
  }

  app.use(
    '*',
    bodyLimit({
      maxSize: options.bodyLimitBytes ?? 25 * 1024 * 1024,
      onError: (c) => c.json({ error: 'İstek gövdesi çok büyük.' }, 413),
    }),
  );

  app.get('/health', (c) =>
    c.json({ ok: true, service: 'qa-copilot-gateway', mode: 'stateless-bff' }),
  );

  function extractPat(c: { req: { header: (name: string) => string | undefined } }): string | null {
    const pat = c.req.header('x-jira-pat')?.trim();
    return pat && pat.length > 0 ? pat : null;
  }

  function makeClient(baseUrl: string, target: 'data-center' | 'cloud', pat: string, email?: string) {
    return new JiraRestClient({
      baseUrl,
      target,
      pat,
      ...(email ? { email } : {}),
      allowInsecureHttp: options.allowInsecureHttp,
      fetchImpl: guardedFetch,
    });
  }

  function missingCloudEmailError(target: 'data-center' | 'cloud', email?: string): string | null {
    if (target === 'cloud' && !email?.trim()) {
      return 'Jira Cloud bağlantısı için e-posta adresi zorunludur (Basic Auth).';
    }
    return null;
  }

  app.post('/api/v1/jira/myself', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = BaseJiraBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz istek gövdesi.' }, 400);

    const emailErr = missingCloudEmailError(parsed.data.target, parsed.data.email);
    if (emailErr) return c.json({ error: emailErr }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    try {
      const user = await makeClient(check.normalizedBaseUrl, parsed.data.target, pat, parsed.data.email).verifyConnection();
      audit({
        timestamp: new Date().toISOString(),
        action: 'jira.myself',
        targetOrigin: check.normalizedOrigin,
        status: 'ok',
        durationMs: Date.now() - started,
      });
      return c.json(JiraUserIdentitySchema.parse(user));
    } catch (err) {
      audit({
        timestamp: new Date().toISOString(),
        action: 'jira.myself',
        targetOrigin: check.normalizedOrigin,
        status: 'error',
        durationMs: Date.now() - started,
      });
      if (err instanceof JiraHttpError && (err.status === 401 || err.status === 403)) {
        return c.json({ error: err.message }, err.status);
      }
      // Açıklamalı Jira hatası (adres, CAPTCHA, kota…) genel metinle ezilmez; anahtar içermez.
      if (err instanceof JiraHttpError) return c.json({ error: err.message }, 502);
      return c.json({ error: 'Jira bağlantısı doğrulanamadı. Adresi ve erişim anahtarını kontrol et.' }, 502);
    }
  });

  app.post('/api/v1/jira/projects', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = BaseJiraBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz istek gövdesi.' }, 400);

    const emailErr = missingCloudEmailError(parsed.data.target, parsed.data.email);
    if (emailErr) return c.json({ error: emailErr }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    try {
      const projects = await makeClient(check.normalizedBaseUrl, parsed.data.target, pat, parsed.data.email).listProjects();
      audit({ timestamp: new Date().toISOString(), action: 'jira.projects', targetOrigin: check.normalizedOrigin, status: 'ok', durationMs: Date.now() - started });
      return c.json(projects);
    } catch (err) {
      audit({ timestamp: new Date().toISOString(), action: 'jira.projects', targetOrigin: check.normalizedOrigin, status: 'error', durationMs: Date.now() - started });
      return c.json({ error: err instanceof JiraHttpError ? err.message : 'Jira proje listesi alınamadı.' }, 502);
    }
  });

  app.post('/api/v1/jira/issuetypes', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = IssueTypesBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz istek gövdesi.' }, 400);

    const emailErr = missingCloudEmailError(parsed.data.target, parsed.data.email);
    if (emailErr) return c.json({ error: emailErr }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    try {
      const types = await makeClient(check.normalizedBaseUrl, parsed.data.target, pat, parsed.data.email).listIssueTypes(
        parsed.data.projectKey,
      );
      audit({ timestamp: new Date().toISOString(), action: 'jira.issuetypes', targetOrigin: check.normalizedOrigin, projectKey: parsed.data.projectKey, status: 'ok', durationMs: Date.now() - started });
      return c.json(types);
    } catch (err) {
      audit({ timestamp: new Date().toISOString(), action: 'jira.issuetypes', targetOrigin: check.normalizedOrigin, projectKey: parsed.data.projectKey, status: 'error', durationMs: Date.now() - started });
      return c.json({ error: err instanceof JiraHttpError ? err.message : 'Jira kayıt tipleri alınamadı.' }, 502);
    }
  });

  app.post('/api/v1/jira/createmeta', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = CreateMetaBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz createmeta isteği.' }, 400);

    const emailErr = missingCloudEmailError(parsed.data.target, parsed.data.email);
    if (emailErr) return c.json({ error: emailErr }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    try {
      const meta = await makeClient(check.normalizedBaseUrl,
        parsed.data.target,
        pat,
        parsed.data.email,
      ).fetchCreateMeta(parsed.data.projectKey, parsed.data.issueTypeName);
      audit({
        timestamp: new Date().toISOString(),
        action: 'jira.createmeta',
        targetOrigin: check.normalizedOrigin,
        projectKey: parsed.data.projectKey,
        status: 'ok',
        durationMs: Date.now() - started,
      });
      return c.json(meta);
    } catch (err) {
      audit({
        timestamp: new Date().toISOString(),
        action: 'jira.createmeta',
        targetOrigin: check.normalizedOrigin,
        projectKey: parsed.data.projectKey,
        status: 'error',
        durationMs: Date.now() - started,
      });
      if (err instanceof JiraIssueTypeNotFoundError) {
        return c.json({ error: err.message, availableIssueTypes: err.availableIssueTypes }, 422);
      }
      return c.json({ error: err instanceof JiraHttpError ? err.message : 'Jira alan listesi doğrulanamadı.' }, 502);
    }
  });

  app.post('/api/v1/jira/issues', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = SubmitIssueBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz Jira aktarım paketi.' }, 400);

    const emailErr = missingCloudEmailError(parsed.data.target, parsed.data.email);
    if (emailErr) return c.json({ error: emailErr }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    let result: JiraSubmissionResult;
    try {
      result = await makeClient(
        check.normalizedBaseUrl,
        parsed.data.target,
        pat,
        parsed.data.email,
      ).submitIssue(parsed.data.payload);
    } catch {
      // Beklenmeyen hata: kaydın oluşup oluşmadığı bilinmiyor
      result = unknownResult();
    }

    audit({
      timestamp: new Date().toISOString(),
      action: 'jira.submit',
      targetOrigin: check.normalizedOrigin,
      projectKey: parsed.data.payload.projectKey,
      ...(result.issueKey ? { issueKey: result.issueKey } : {}),
      status: result.status === 'created' ? 'ok' : result.status === 'partial' ? 'partial' : 'error',
      durationMs: Date.now() - started,
    });

    return c.json(result, result.status === 'failed' ? 400 : result.status === 'unknown' ? 502 : 200);
  });

  app.post('/api/v1/jira/retry-artifacts', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = RetryArtifactsBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz tekrar deneme isteği.' }, 400);

    const emailErr = missingCloudEmailError(parsed.data.target, parsed.data.email);
    if (emailErr) return c.json({ error: emailErr }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    let result: JiraSubmissionResult;
    try {
      result = await makeClient(
        check.normalizedBaseUrl,
        parsed.data.target,
        pat,
        parsed.data.email,
      ).retryArtifacts(parsed.data.issueKey, parsed.data.attachments, parsed.data.issueLinks);
    } catch {
      result = { ...unknownResult(), issueKey: parsed.data.issueKey };
    }

    audit({
      timestamp: new Date().toISOString(),
      action: 'jira.retry-artifacts',
      targetOrigin: check.normalizedOrigin,
      issueKey: parsed.data.issueKey,
      status: result.status === 'created' ? 'ok' : result.status === 'partial' ? 'partial' : 'error',
      durationMs: Date.now() - started,
    });

    return c.json(result, result.status === 'unknown' ? 502 : 200);
  });

  app.post('/api/v1/jira/execution-evidence', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = ExecutionEvidenceBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz koşum kanıtı isteği.' }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    const auditRun = (status: GatewayAuditEvent['status']) => audit({
      timestamp: new Date().toISOString(),
      action: 'jira.execution-evidence',
      targetOrigin: check.normalizedOrigin,
      status,
      durationMs: Date.now() - started,
    });
    try {
      const result = await makeClient(check.normalizedBaseUrl, 'data-center', pat).saveExecutionEvidence(parsed.data.payload);
      const pending = result.evidenceResults?.some(({ status }) => status !== 'confirmed') ||
        (result.defectResult && result.defectResult.status !== 'confirmed') ||
        (result.outcomeStatus && result.outcomeStatus !== 'confirmed') ||
        (result.commentStatus && result.commentStatus !== 'confirmed');
      auditRun(pending ? 'partial' : 'ok');
      return c.json(result);
    } catch (err) {
      auditRun('error');
      const error = err instanceof ExecutionEvidenceError
        ? err.message
        : 'Koşumun kaydedildiği doğrulanamadı. Jira’da koşumu kontrol et.';
      return c.json({ error }, 502);
    }
  });

  app.post('/api/v1/jira/execution-tests', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);
    const parsed = ExecutionTestsBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz koşum testi isteği.' }, 400);
    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    const auditList = (status: GatewayAuditEvent['status']) => audit({
      timestamp: new Date().toISOString(),
      action: 'jira.execution-tests',
      targetOrigin: check.normalizedOrigin,
      status,
      durationMs: Date.now() - started,
    });
    try {
      const result = await makeClient(check.normalizedBaseUrl, 'data-center', pat).listExecutionTests(parsed.data.executionId);
      auditList(result.complete ? 'ok' : 'partial');
      return c.json(result);
    } catch (err) {
      auditList('error');
      const error = err instanceof ExecutionEvidenceError ? err.message : 'Koşumdaki testler okunamadı.';
      return c.json({ error }, 502);
    }
  });

  function registerJiraReadRoute<
    TSchema extends z.ZodType<z.infer<typeof BaseJiraBodySchema>, z.ZodTypeDef, unknown>,
  >(
    path: string,
    action: GatewayAuditEvent['action'],
    schema: TSchema,
    failureMessage: string,
    runner: (
      client: JiraRestClient,
      data: z.infer<TSchema>,
    ) => Promise<unknown>,
    resultSchema: z.ZodType<unknown> = JiraFieldSearchOptionsSchema,
  ) {
    app.post(path, async (c) => {
      const started = Date.now();
      const pat = extractPat(c);
      if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

      const parsed = schema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'Geçersiz istek gövdesi.' }, 400);

      const emailErr = missingCloudEmailError(parsed.data.target, parsed.data.email);
      if (emailErr) return c.json({ error: emailErr }, 400);

      const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
      if (!check.ok) return c.json({ error: check.reason }, 403);

      try {
        const client = makeClient(check.normalizedBaseUrl, parsed.data.target, pat, parsed.data.email);
        const result = resultSchema.parse(await runner(client, parsed.data));
        audit({
          timestamp: new Date().toISOString(),
          action,
          targetOrigin: check.normalizedOrigin,
          status: 'ok',
          durationMs: Date.now() - started,
        });
        return c.json(result);
      } catch (err) {
        audit({
          timestamp: new Date().toISOString(),
          action,
          targetOrigin: check.normalizedOrigin,
          status: 'error',
          durationMs: Date.now() - started,
        });
        if (err instanceof JiraUrlError) return c.json({ error: err.message }, 400);
        if (err instanceof RetestError) return c.json({ error: err.message }, 502);
        return c.json({ error: err instanceof JiraHttpError ? err.message : failureMessage }, 502);
      }
    });
  }

  registerJiraReadRoute(
    '/api/v1/jira/execution-statuses',
    'jira.execution-statuses',
    DataCenterJiraBodySchema,
    'Sonuç seçenekleri alınamadı.',
    (client) => client.listExecutionStatuses(),
    ExecutionStatusesSchema,
  );

  registerJiraReadRoute(
    '/api/v1/jira/execution-run-status',
    'jira.execution-run-status',
    ExecutionRunStatusBodySchema,
    'Mevcut sonuç okunamadı.',
    (client, { executionId, scenarioId }) => client.getExecutionRunStatus({ executionId, scenarioId }),
    ExecutionStatusNameSchema,
  );

  registerJiraReadRoute(
    '/api/v1/jira/retest-statuses',
    'jira.retest-statuses',
    RetestStatusesBodySchema,
    'Proje durumları alınamadı.',
    (client, { projectKey, preferredIssueType }) => client.listRetestStatuses(projectKey, preferredIssueType),
    RetestStatusCatalogSchema,
  );

  registerJiraReadRoute(
    '/api/v1/jira/retest-issues',
    'jira.retest-issues',
    RetestIssuesBodySchema,
    'Yeniden test edilecek hatalar alınamadı.',
    (client, { projectKey, statusId, issueTypeId, onlyMine, maxResults }) =>
      client.listRetestIssues({
        projectKey,
        statusId,
        ...(issueTypeId ? { issueTypeId } : {}),
        ...(onlyMine !== undefined ? { onlyMine } : {}),
        ...(maxResults !== undefined ? { maxResults } : {}),
      }),
    RetestIssuesResultSchema,
  );

  registerJiraReadRoute(
    '/api/v1/jira/retest-issue',
    'jira.retest-issue',
    RetestIssueBodySchema,
    'Hata kaydı okunamadı.',
    (client, { issueKey }) => client.getRetestIssue(issueKey),
    RetestIssueDetailSchema,
  );

  app.post('/api/v1/jira/retest-submit', async (c) => {
    const started = Date.now();
    const pat = extractPat(c);
    if (!pat) return c.json({ error: 'X-Jira-Pat başlığı eksik.' }, 401);

    const parsed = RetestSubmitBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Geçersiz yeniden test isteği.' }, 400);

    const check = isAllowedJiraBaseUrl(parsed.data.baseUrl, allowedOrigins, urlOptions);
    if (!check.ok) return c.json({ error: check.reason }, 403);

    const auditRetest = (status: GatewayAuditEvent['status']) =>
      audit({
        timestamp: new Date().toISOString(),
        action: 'jira.retest-submit',
        targetOrigin: check.normalizedOrigin,
        issueKey: parsed.data.payload.issueKey,
        status,
        durationMs: Date.now() - started,
      });

    try {
      const result = await makeClient(check.normalizedBaseUrl, 'data-center', pat).submitRetest(parsed.data.payload);
      auditRetest(result.status === 'saved' ? 'ok' : result.status === 'partial' ? 'partial' : 'error');
      return c.json(result);
    } catch (err) {
      auditRetest('error');
      const error =
        err instanceof RetestError || err instanceof JiraHttpError
          ? err.message
          : 'Yeniden test sonucu kaydedilemedi. Jira’da kaydı kontrol et.';
      return c.json({ error }, 502);
    }
  });

  registerJiraReadRoute(
    '/api/v1/jira/search-users',
    'jira.search-users',
    SearchUsersBodySchema,
    'Jira kullanıcı araması başarısız',
    (client, data) =>
      client.searchUsers({
        query: data.query,
        ...(data.projectKey ? { projectKey: data.projectKey } : {}),
        ...(data.issueKey ? { issueKey: data.issueKey } : {}),
        ...(data.mode ? { mode: data.mode } : {}),
        ...(data.maxResults !== undefined ? { maxResults: data.maxResults } : {}),
      }),
  );

  registerJiraReadRoute(
    '/api/v1/jira/search-epics',
    'jira.search-epics',
    SearchEpicsBodySchema,
    'Jira epic araması başarısız',
    (client, data) =>
      client.searchEpics({
        query: data.query,
        ...(data.projectKey ? { projectKey: data.projectKey } : {}),
        ...(data.includeAllProjects !== undefined ? { includeAllProjects: data.includeAllProjects } : {}),
        ...(data.parentLevel !== undefined ? { parentLevel: data.parentLevel } : {}),
        ...(data.childIssueTypeId ? { childIssueTypeId: data.childIssueTypeId } : {}),
        ...(data.maxResults !== undefined ? { maxResults: data.maxResults } : {}),
      }),
  );

  registerJiraReadRoute(
    '/api/v1/jira/search-issues',
    'jira.search-issues',
    SearchIssuesBodySchema,
    'Jira kayıt araması başarısız',
    (client, data) =>
      client.searchIssues({
        query: data.query,
        ...(data.projectKey ? { projectKey: data.projectKey } : {}),
        ...(data.maxResults !== undefined ? { maxResults: data.maxResults } : {}),
      }),
  );

  registerJiraReadRoute(
    '/api/v1/jira/search-teams',
    'jira.search-teams',
    SearchTeamsBodySchema,
    'Jira ekip araması başarısız',
    (client, data) =>
      client.searchTeams({
        query: data.query,
        ...(data.provider ? { provider: data.provider } : {}),
        ...(data.maxResults !== undefined ? { maxResults: data.maxResults } : {}),
      }),
  );

  registerJiraReadRoute(
    '/api/v1/jira/field-autocomplete',
    'jira.field-autocomplete',
    FieldAutoCompleteBodySchema,
    'Jira alan araması başarısız',
    (client, data) => client.queryAutoCompleteUrl(data.autoCompleteUrl, data.query),
  );

  return app;
}
