import { z } from 'zod';
import {
  FindingCategorySchema,
  FindingPreconditionsSchema,
  FindingStepsSchema,
  JiraTargetSchema,
  NetworkRequestSchema,
} from '@qa-copilot/core';

export const BugSeveritySchema = z.enum(['critical', 'high', 'medium', 'low']);
export type BugSeverity = z.infer<typeof BugSeveritySchema>;

export const SuspectedLayerSchema = z.enum(['frontend', 'backend', 'mobile', 'data', 'unknown']);
export type SuspectedLayer = z.infer<typeof SuspectedLayerSchema>;

export const DraftToneSchema = z.enum(['standard', 'short', 'technical']);
export type DraftTone = z.infer<typeof DraftToneSchema>;

/** Araç-agnostik standart bulgu kaydı sözleşmesi (Dalga 5.1: üst uzunluk sınırları) */
export const FindingReportSchema = z.object({
  title: z.string().trim().min(1).max(500),
  findingCategory: FindingCategorySchema.default('functional'),
  severity: BugSeveritySchema,
  suspectedLayer: SuspectedLayerSchema,
  triageReasoning: z.string().min(1).max(4000),
  environmentSummary: z.string().min(1).max(1000),
  preconditions: FindingPreconditionsSchema,
  stepsToReproduce: FindingStepsSchema,
  expectedResult: z.string().min(1).max(2000),
  actualResult: z.string().min(1).max(2000),
  technicalEvidenceJson: z.string().max(30000).optional(),
  /** Testçinin seçimiyle eklenen maskelenmiş çağrılar. Model tarafından üretilmez. */
  networkRequests: z.array(NetworkRequestSchema).optional(),
  /** Seçilen performans kanıtının dereceli özet satırları (perf-N). Model üretmez; paketten deterministik kurulur. */
  performanceLines: z.array(z.string().max(400)).max(5).optional(),
  missingInformation: z.array(z.string().max(500)).max(30),
  evidenceRefs: z.array(z.string().max(120)).max(100),
  redactionsApplied: z.number().int().nonnegative(),
});
export type FindingReport = z.infer<typeof FindingReportSchema>;

/** Geriye dönük uyumluluk için alias */
export const BugDraftSchema = FindingReportSchema;
export type BugDraft = FindingReport;
export const ModelBugDraftSchema = BugDraftSchema.omit({ networkRequests: true, performanceLines: true });
export type ModelBugDraft = z.infer<typeof ModelBugDraftSchema>;

export const JiraUserIdentitySchema = z.object({
  displayName: z.string().trim().min(1).max(255),
  username: z.string().trim().min(1).max(255),
});
export type JiraUserIdentity = z.infer<typeof JiraUserIdentitySchema>;

export const JiraIssueKeySchema = z.string().trim().max(255).regex(/^[A-Z][A-Z0-9_]*-\d+$/);

export const JiraIssueLinkInputSchema = z.object({
  targetIssueKey: JiraIssueKeySchema,
  linkTypeName: z.string().min(1),
  direction: z.enum(['inward', 'outward']).default('outward'),
});
export type JiraIssueLinkInput = z.infer<typeof JiraIssueLinkInputSchema>;

export const JiraAttachmentInputSchema = z.object({
  id: z.string().min(1),
  filename: z.string().min(1),
  mimeType: z.string().min(1),
  base64Content: z.string().min(1),
  sizeBytes: z.number().int().nonnegative(),
});
export type JiraAttachmentInput = z.infer<typeof JiraAttachmentInputSchema>;

export const JiraSubmissionPayloadSchema = z.object({
  target: JiraTargetSchema,
  projectKey: z.string().min(1),
  issueTypeName: z.string().min(1),
  findingRuleId: z.string().optional(),
  /** İstemcinin işlem kimliği. Jira kayıt alanlarına eklenmez. */
  idempotencyKey: z.string().min(1).max(200).optional(),
  issueBody: z.object({
    fields: z.record(z.string(), z.unknown()),
  }),
  attachments: z.array(JiraAttachmentInputSchema).default([]),
  issueLinks: z.array(JiraIssueLinkInputSchema).default([]),
  redactionsApplied: z.number().int().nonnegative(),
});
export type JiraSubmissionPayload = z.infer<typeof JiraSubmissionPayloadSchema>;

export const JiraSubmissionResultSchema = z.object({
  /** unknown: bağlantı koptu ve kaydın oluşup oluşmadığı doğrulanamadı; körlemesine tekrar denenmemeli. */
  status: z.enum(['created', 'partial', 'failed', 'unknown']),
  issueKey: JiraIssueKeySchema.optional(),
  issueUrl: z.string().url().optional(),
  attachmentResults: z.array(
    z.object({
      filename: z.string(),
      ok: z.boolean(),
      error: z.string().optional(),
    }),
  ),
  linkResults: z.array(
    z.object({
      targetIssueKey: z.string(),
      linkTypeName: z.string(),
      ok: z.boolean(),
      error: z.string().optional(),
    }),
  ),
  fieldErrors: z.record(z.string(), z.string()).optional(),
  errorMessage: z.string().optional(),
  warnings: z.array(z.string()).optional(),
}).refine((result) => (result.status !== 'created' && result.status !== 'partial') || Boolean(result.issueKey), {
  path: ['issueKey'],
  message: 'Jira kayıt anahtarı eksik.',
});
export type JiraSubmissionResult = z.infer<typeof JiraSubmissionResultSchema>;
