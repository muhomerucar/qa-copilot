import { MAX_BUNDLE_SCREENSHOTS } from '@qa-copilot/core';
import { z } from 'zod';
import { base64ToBytes } from './image-metadata.js';
import { JiraIssueKeySchema } from './schemas.js';

export const ExecutionIssueIdSchema = z.string().trim().max(255).toUpperCase().pipe(
  z.union([JiraIssueKeySchema, z.string().regex(/^[1-9]\d{0,31}$/)]),
);

export const ExecutionRunIdsSchema = z.object({
  executionId: ExecutionIssueIdSchema,
  scenarioId: ExecutionIssueIdSchema,
}).strict();
export type ExecutionRunIds = z.infer<typeof ExecutionRunIdsSchema>;

// Xray Data Center özel Test Run statüsü adlarında bu karakterlere izin verir.
export const ExecutionStatusNameSchema = z.string().regex(/^[a-zA-Z0-9_/]{2,18}$/);
export const ExecutionStatusesSchema = z.array(ExecutionStatusNameSchema).min(1).max(1000);

export const MAX_EXECUTION_EVIDENCE_BASE64_CHARS = 20 * 1024 * 1024;
export const MAX_EXECUTION_EVIDENCE_TEXT_BYTES = 256 * 1024;
export const MAX_EXECUTION_COMMENT_CHARS = 8_000;
export const MAX_EXECUTION_TESTS = 2_000;
const EVIDENCE_UUID_PATTERN = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const ExecutionEvidenceFilenameSchema = z.string().regex(new RegExp(String.raw`^qa-evidence-${EVIDENCE_UUID_PATTERN}\.png$`));
const ExecutionEvidenceFileNameSchema = z.string().regex(new RegExp(String.raw`^qa-evidence-${EVIDENCE_UUID_PATTERN}\.(zip|txt)$`));
const rawEvidenceName = new RegExp(String.raw`^qa-evidence-(${EVIDENCE_UUID_PATTERN})\.(png|zip|txt)$`);
const datedEvidenceName = new RegExp(String.raw`^(qa-copilot-(?:evidence|paket|ozet) \d{4}-\d{2}-\d{2} \([1-9]\d*\))(?: (${EVIDENCE_UUID_PATTERN}))?\.(?:png|zip|txt)$`);
const evidencePrefixes = {
  'image/png': 'qa-copilot-evidence',
  'application/zip': 'qa-copilot-paket',
  'text/plain': 'qa-copilot-ozet',
};
export const ExecutionOutcomeSchema = z.union([
  z.enum(['keep', 'PASS', 'FAIL']),
  // Özel bir Xray statüsü 'keep' adını taşısa bile seçim ayrı bir değer olarak kalır.
  z.object({ status: ExecutionStatusNameSchema }).strict(),
]);
export type ExecutionOutcome = z.infer<typeof ExecutionOutcomeSchema>;

export const ExecutionTestsResultSchema = z.object({
  executionKey: JiraIssueKeySchema,
  tests: z.array(z.object({
    key: JiraIssueKeySchema,
    summary: z.string().max(500).optional(),
  })).max(MAX_EXECUTION_TESTS),
  complete: z.boolean(),
});
export type ExecutionTestsResult = z.infer<typeof ExecutionTestsResultSchema>;

function isBase64(data: string): boolean {
  return data.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(data);
}

export function decodeExecutionEvidenceText(data: string): string | null {
  const bytes = base64ToBytes(data);
  if (!bytes || bytes.length > MAX_EXECUTION_EVIDENCE_TEXT_BYTES) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

const ExecutionEvidenceFileSchema = z.object({
  filename: ExecutionEvidenceFileNameSchema,
  contentType: z.enum(['application/zip', 'text/plain']),
  capturedOn: z.string().date().optional(),
  data: z.string(),
}).strict().refine(({ filename, contentType, data }) => {
  if (contentType === 'application/zip') {
    // İlk dört bayt ZIP yerel dosya başlığı (PK\x03\x04) olmalı.
    return filename.endsWith('.zip') && data.length <= MAX_EXECUTION_EVIDENCE_BASE64_CHARS
      && /^UEsDB[A-P]/.test(data) && isBase64(data);
  }
  return filename.endsWith('.txt') && data.length <= Math.ceil(MAX_EXECUTION_EVIDENCE_TEXT_BYTES / 3) * 4
    && isBase64(data) && decodeExecutionEvidenceText(data) !== null;
});
export type ExecutionEvidenceFile = z.infer<typeof ExecutionEvidenceFileSchema>;

export const ExecutionEvidenceInputSchema = ExecutionRunIdsSchema.extend({
  outcome: ExecutionOutcomeSchema,
  defectKey: JiraIssueKeySchema.optional(),
  /** Koşumun yorum alanına eklenecek metin; var olan yorumun yerine geçmez. */
  comment: z.string().trim().min(1).max(MAX_EXECUTION_COMMENT_CHARS).optional(),
  screenshots: z.array(z.object({
    filename: ExecutionEvidenceFilenameSchema,
    capturedOn: z.string().date().optional(),
    data: z.string().min(12).max(MAX_EXECUTION_EVIDENCE_BASE64_CHARS).refine((data) =>
      data.length <= MAX_EXECUTION_EVIDENCE_BASE64_CHARS && data.startsWith('iVBORw0KGgo') && isBase64(data),
    ),
  }).strict()).max(MAX_BUNDLE_SCREENSHOTS),
  files: z.array(ExecutionEvidenceFileSchema).max(2).default([]),
}).strict().refine(({ outcome, screenshots, files, defectKey, comment }) => {
  const items = [...screenshots, ...files];
  // Yalnız sonuç da kaydedilebilir; hiçbir şey değiştirmeyen istek geçersizdir
  return (items.length > 0 || defectKey !== undefined || comment !== undefined || outcome !== 'keep') &&
    items.reduce((total, item) => total + item.data.length, 0) <= MAX_EXECUTION_EVIDENCE_BASE64_CHARS &&
    new Set(items.map((item) => item.filename)).size === items.length;
});
export type ExecutionEvidenceInput = z.input<typeof ExecutionEvidenceInputSchema>;

const ExecutionVerificationSchema = z.enum(['confirmed', 'missing', 'unconfirmed']);
export type ExecutionVerification = z.infer<typeof ExecutionVerificationSchema>;

export const ExecutionEvidenceResultSchema = z.object({
  executionKey: JiraIssueKeySchema,
  scenarioKey: JiraIssueKeySchema,
  outcome: ExecutionOutcomeSchema,
  // Eski Gateway yanıtları doğrulama alanlarını taşımayabilir.
  evidenceResults: z.array(z.object({
    filename: z.union([ExecutionEvidenceFilenameSchema, ExecutionEvidenceFileNameSchema]),
    status: ExecutionVerificationSchema,
  })).max(MAX_BUNDLE_SCREENSHOTS + 2).optional(),
  defectResult: z.object({
    issueKey: JiraIssueKeySchema,
    status: ExecutionVerificationSchema,
  }).optional(),
  outcomeStatus: ExecutionVerificationSchema.optional(),
  commentStatus: ExecutionVerificationSchema.optional(),
  writeError: z.string().max(300).optional(),
});
export type ExecutionEvidenceResult = z.infer<typeof ExecutionEvidenceResultSchema>;

export class ExecutionEvidenceError extends Error {}

const pendingWrites = new Map<string, Promise<void>>();

/** Aynı süreçte bir koşumun kanıtları okunup yazılırken sıra numaraları paylaşılır. */
export async function writeExecutionEvidenceInOrder<T>(key: string, write: () => Promise<T>): Promise<T> {
  const result = (pendingWrites.get(key) ?? Promise.resolve()).then(write);
  const done = result.then(() => undefined, () => undefined);
  pendingWrites.set(key, done);
  try {
    return await result;
  } finally {
    if (pendingWrites.get(key) === done) pendingWrites.delete(key);
  }
}

/** Xray'deki UUID yeniden denemeyi, tarih ve sıra numarası ise okunabilir adı belirler. */
export function executionEvidenceUuid(filename: string): string | undefined {
  return datedEvidenceName.exec(filename)?.[2] ?? rawEvidenceName.exec(filename)?.[1];
}

export function nameNewExecutionEvidence(
  items: readonly (ExecutionEvidenceInput['screenshots'][number] | ExecutionEvidenceFile)[],
  existingNames: readonly string[],
) {
  const uploadedUuids = new Set<string>();
  const usedNumbers = new Set<string>();
  for (const filename of existingNames) {
    const dated = datedEvidenceName.exec(filename);
    if (dated) usedNumbers.add(dated[1]!);
    const uuid = executionEvidenceUuid(filename);
    if (uuid) uploadedUuids.add(uuid);
  }

  return items.flatMap((item) => {
    const { filename, capturedOn, data } = item;
    const [, uuid, extension] = rawEvidenceName.exec(filename) ?? [];
    if (!uuid || !extension || uploadedUuids.has(uuid)) return [];
    const contentType = 'contentType' in item ? item.contentType : undefined;
    if (!capturedOn && !contentType) return [{ filename, data }];

    const prefix = `${evidencePrefixes[contentType ?? 'image/png']} ${capturedOn ?? new Date().toISOString().slice(0, 10)}`;
    let number = 1;
    let numberedName = `${prefix} (${number})`;
    while (usedNumbers.has(numberedName)) {
      number++;
      numberedName = `${prefix} (${number})`;
    }
    usedNumbers.add(numberedName);
    return [{
      filename: `${numberedName} ${uuid}.${extension}`, data,
      ...(contentType ? { contentType } : {}),
    }];
  });
}
