import { EvidenceBundleSchema, MAX_BUNDLE_SCREENSHOTS, MAX_LIVE_NETWORK_REQUESTS } from '@qa-copilot/core';
import { z } from 'zod';
import { JiraIssueKeySchema } from './schemas.js';

export const RETEST_ID_RE = /^[a-f0-9]{6,12}$/;
export const RetestIdSchema = z.string().regex(RETEST_ID_RE);

export const MAX_RETEST_COMMENT_CHARS = 8_000;
export const MAX_RETEST_NOTE_CHARS = 2_000;
export const MAX_RETEST_SCREENSHOTS = MAX_BUNDLE_SCREENSHOTS;
export const MAX_RETEST_BASE64_CHARS = 20 * 1024 * 1024;

export const RetestOutcomeSchema = z.enum(['fixed', 'not-fixed']);
export type RetestOutcome = z.infer<typeof RetestOutcomeSchema>;

export const RetestProjectKeySchema = z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9_]{0,99}$/);
export const RetestNumericIdSchema = z.string().trim().regex(/^\d{1,32}$/);
export const RetestIssueKeyInputSchema = z.string().trim().toUpperCase().pipe(JiraIssueKeySchema);

export const RetestAttachmentFilenameSchema = z
  .string()
  .regex(/^yeniden-test-[a-f0-9]{6,12}-[1-8]\.png$/);

/** Günlük paketi (docs/18 §3): ekran görüntüleri ayrı ek olduğu için pakete girmez. */
export const RetestLogsFilenameSchema = z.string().regex(/^yeniden-test-[a-f0-9]{6,12}\.zip$/);
const RetestFilenameSchema = z.union([RetestAttachmentFilenameSchema, RetestLogsFilenameSchema]);

export function retestMarker(retestId: string): string {
  return `yeniden-test-${retestId}`;
}

export function retestScreenshotFilename(retestId: string, index: number): string {
  return `${retestMarker(retestId)}-${index + 1}.png`;
}

export function retestLogsFilename(retestId: string): string {
  return `${retestMarker(retestId)}.zip`;
}

function isBase64(data: string): boolean {
  return data.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(data);
}

export const RetestStatusOptionSchema = z
  .object({
    id: RetestNumericIdSchema,
    name: z.string().trim().min(1).max(200),
  })
  .strict();
export type RetestStatusOption = z.infer<typeof RetestStatusOptionSchema>;

export const RetestStatusCatalogSchema = z
  .object({
    projectKey: RetestProjectKeySchema,
    issueTypeId: RetestNumericIdSchema.optional(),
    issueTypeName: z.string().trim().min(1).max(200).optional(),
    statuses: z.array(RetestStatusOptionSchema).max(500),
  })
  .strict();
export type RetestStatusCatalog = z.infer<typeof RetestStatusCatalogSchema>;

export const RetestListInputSchema = z
  .object({
    projectKey: RetestProjectKeySchema,
    statusId: RetestNumericIdSchema,
    issueTypeId: RetestNumericIdSchema.optional(),
    onlyMine: z.boolean().optional(),
    maxResults: z.number().int().min(1).max(100).optional(),
  })
  .strict();
export type RetestListInput = z.input<typeof RetestListInputSchema>;

export const RetestIssueSummarySchema = z
  .object({
    key: JiraIssueKeySchema,
    summary: z.string().max(500),
    statusId: RetestNumericIdSchema.optional(),
    statusName: z.string().max(200),
    updated: z.string().max(64).optional(),
    assignee: z.string().max(255).optional(),
    reporter: z.string().max(255).optional(),
    issueTypeName: z.string().max(200).optional(),
  })
  .strict();
export type RetestIssueSummary = z.infer<typeof RetestIssueSummarySchema>;

export const RetestIssuesResultSchema = z
  .object({
    projectKey: RetestProjectKeySchema,
    issues: z.array(RetestIssueSummarySchema).max(100),
    total: z.number().int().nonnegative(),
  })
  .strict();
export type RetestIssuesResult = z.infer<typeof RetestIssuesResultSchema>;

export const RetestPermissionEntrySchema = z
  .object({
    key: z.string().max(120),
    name: z.string().max(255).optional(),
    havePermission: z.boolean(),
  })
  .strict();
export type RetestPermissionEntry = z.infer<typeof RetestPermissionEntrySchema>;

export const RetestPermissionsSchema = z
  .object({
    /** Jira yanıtında ilgili anahtar yoksa null döner ve gönderimi engellemez. */
    addComments: RetestPermissionEntrySchema.nullable(),
    createAttachments: RetestPermissionEntrySchema.nullable(),
    returnedKeys: z.array(z.string().max(120)).max(200).optional(),
  })
  .strict();
export type RetestPermissions = z.infer<typeof RetestPermissionsSchema>;

export const RetestAttachmentMetaSchema = z
  .object({
    enabled: z.boolean(),
    uploadLimitBytes: z.number().int().nonnegative().optional(),
  })
  .strict();
export type RetestAttachmentMeta = z.infer<typeof RetestAttachmentMetaSchema>;

export const RetestIssueDetailSchema = RetestIssueSummarySchema.extend({
  description: z.string().max(16_000).optional(),
  issueUrl: z.string().url().optional(),
  attachments: z
    .array(
      z
        .object({
          filename: z.string().max(500),
          size: z.number().int().nonnegative(),
        })
        .strict(),
    )
    .max(1000)
    .optional(),
  permissions: RetestPermissionsSchema.optional(),
  attachmentMeta: RetestAttachmentMetaSchema.optional(),
}).strict();
export type RetestIssueDetail = z.infer<typeof RetestIssueDetailSchema>;

export const RetestScreenshotInputSchema = z
  .object({
    filename: RetestAttachmentFilenameSchema,
    data: z
      .string()
      .min(12)
      .max(MAX_RETEST_BASE64_CHARS)
      .refine((data) => data.length <= MAX_RETEST_BASE64_CHARS && data.startsWith('iVBORw0KGgo') && isBase64(data)),
  })
  .strict();
export type RetestScreenshotInput = z.infer<typeof RetestScreenshotInputSchema>;

export const RetestLogsInputSchema = z
  .object({
    filename: RetestLogsFilenameSchema,
    data: z
      .string()
      .max(MAX_RETEST_BASE64_CHARS)
      .refine((data) => data.length <= MAX_RETEST_BASE64_CHARS && data.startsWith('UEsD') && isBase64(data)),
  })
  .strict();

export const RetestSubmitInputSchema = z
  .object({
    retestId: RetestIdSchema,
    issueKey: RetestIssueKeyInputSchema,
    expectedStatusId: RetestNumericIdSchema.optional(),
    allowStatusMismatch: z.boolean().optional(),
    outcome: RetestOutcomeSchema,
    comment: z.string().trim().min(1).max(MAX_RETEST_COMMENT_CHARS),
    screenshots: z.array(RetestScreenshotInputSchema).max(MAX_RETEST_SCREENSHOTS),
    logs: RetestLogsInputSchema.optional(),
    /** Önceki denemede yorum POST'u atıldıysa yinelemeyi önlemek için okuma başarısızlığında durulur. */
    commentAttempted: z.boolean().optional(),
  })
  .strict()
  .refine(({ retestId, screenshots, logs }) => {
    const prefix = `${retestMarker(retestId)}-`;
    const totalBase64 = screenshots.reduce((sum, item) => sum + item.data.length, logs?.data.length ?? 0);
    return (
      totalBase64 <= MAX_RETEST_BASE64_CHARS &&
      new Set(screenshots.map((item) => item.filename)).size === screenshots.length &&
      screenshots.every((item) => item.filename.startsWith(prefix)) &&
      (!logs || logs.filename === retestLogsFilename(retestId))
    );
  });
export type RetestSubmitInput = z.input<typeof RetestSubmitInputSchema>;

export const RetestAttachmentResultSchema = z
  .object({
    filename: RetestFilenameSchema,
    status: z.enum(['confirmed', 'missing']),
    error: z.string().max(300).optional(),
  })
  .strict();
export type RetestAttachmentResult = z.infer<typeof RetestAttachmentResultSchema>;

export const RetestCommentStatusSchema = z.enum(['confirmed', 'missing', 'unconfirmed']);
export type RetestCommentStatus = z.infer<typeof RetestCommentStatusSchema>;

export const RetestSubmitResultSchema = z
  .object({
    status: z.enum(['saved', 'partial', 'failed', 'status-changed']),
    issueKey: JiraIssueKeySchema,
    issueUrl: z.string().url().optional(),
    currentStatus: z
      .object({
        id: RetestNumericIdSchema.optional(),
        name: z.string().max(200),
      })
      .strict()
      .optional(),
    attachmentResults: z.array(RetestAttachmentResultSchema).max(MAX_RETEST_SCREENSHOTS + 1),
    commentStatus: RetestCommentStatusSchema,
    errorMessage: z.string().max(500).optional(),
  })
  .strict();
export type RetestSubmitResult = z.infer<typeof RetestSubmitResultSchema>;

/** Testçinin girdikleri; panel kapanınca kaybolmasın diye kanıttan ayrı saklanır (docs/18 A13). */
export const RetestReviewSchema = z
  .object({
    issueKey: JiraIssueKeySchema,
    retestId: RetestIdSchema,
    testedAt: z.string().max(64),
    outcome: RetestOutcomeSchema.nullable(),
    note: z.string().max(MAX_RETEST_NOTE_CHARS),
    steps: z.boolean(),
    /** Yok: sonuca göre (Düzelmemiş ise seçili). */
    errors: z.boolean().optional(),
    requestIds: z.array(z.string().max(120)).max(MAX_LIVE_NETWORK_REQUESTS),
    /** Jira'ya yüklendiği doğrulanan ekler: yeniden açılınca ikinci kez yüklenmez. */
    uploaded: z.array(RetestFilenameSchema).max(MAX_RETEST_SCREENSHOTS + 1),
    commentAttempted: z.boolean(),
  })
  .strict();
export type RetestReview = z.infer<typeof RetestReviewSchema>;

export const RetestEvidenceSchema = z
  .object({ issueKey: JiraIssueKeySchema, bundle: EvidenceBundleSchema })
  .strict();

/** Saklanan yarım yeniden test: kanıt, testçinin girdikleri ya da ikisi birden. */
export const PendingRetestSchema = z
  .object({
    issueKey: JiraIssueKeySchema,
    bundle: EvidenceBundleSchema.optional(),
    review: RetestReviewSchema.optional(),
  })
  .strict();
export type PendingRetest = z.infer<typeof PendingRetestSchema>;

/** Biten yeniden test kaydı; hiçbir şey toplanmadıysa `bundle` null. */
export const RetestCaptureSchema = z
  .object({ issueKey: JiraIssueKeySchema, bundle: EvidenceBundleSchema.nullable() })
  .strict();
export type RetestCapture = z.infer<typeof RetestCaptureSchema>;

export class RetestError extends Error {}
