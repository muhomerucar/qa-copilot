import { MAX_BUNDLE_SCREENSHOTS } from '@qa-copilot/core';
import { z } from 'zod';
import { JiraIssueKeySchema } from './schemas.js';

export const ExecutionIssueIdSchema = z.string().trim().max(255).toUpperCase().pipe(
  z.union([JiraIssueKeySchema, z.string().regex(/^[1-9]\d{0,31}$/)]),
);

const MAX_BASE64_CHARS = 20 * 1024 * 1024;
const EVIDENCE_UUID_PATTERN = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const ExecutionEvidenceFilenameSchema = z.string().regex(new RegExp(String.raw`^qa-evidence-${EVIDENCE_UUID_PATTERN}\.png$`));
const datedEvidenceName = new RegExp(String.raw`^(qa-copilot-evidence \d{4}-\d{2}-\d{2} \([1-9]\d*\))(?: (${EVIDENCE_UUID_PATTERN}))?\.png$`);
export const ExecutionOutcomeSchema = z.enum(['keep', 'PASS', 'FAIL']);
export type ExecutionOutcome = z.infer<typeof ExecutionOutcomeSchema>;

export const ExecutionEvidenceInputSchema = z.object({
  executionId: ExecutionIssueIdSchema,
  scenarioId: ExecutionIssueIdSchema,
  outcome: ExecutionOutcomeSchema,
  screenshots: z.array(z.object({
    filename: ExecutionEvidenceFilenameSchema,
    capturedOn: z.string().date().optional(),
    data: z.string().min(12).max(MAX_BASE64_CHARS).refine((data) =>
      data.length % 4 === 0 && /^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(data),
    ),
  }).strict()).min(1).max(MAX_BUNDLE_SCREENSHOTS),
}).strict().refine(({ screenshots }) =>
  screenshots.reduce((total, shot) => total + shot.data.length, 0) <= MAX_BASE64_CHARS &&
  new Set(screenshots.map((shot) => shot.filename)).size === screenshots.length,
);
export type ExecutionEvidenceInput = z.infer<typeof ExecutionEvidenceInputSchema>;

export const ExecutionEvidenceResultSchema = z.object({
  executionKey: JiraIssueKeySchema,
  scenarioKey: JiraIssueKeySchema,
  outcome: ExecutionOutcomeSchema,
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
export function nameNewExecutionEvidence(
  screenshots: ExecutionEvidenceInput['screenshots'],
  existingNames: readonly string[],
) {
  const uploadedFilenames = new Set(existingNames);
  const usedNumbers = new Set<string>();
  for (const filename of existingNames) {
    const match = datedEvidenceName.exec(filename);
    if (!match) continue;
    const [, numberedName, uuid] = match;
    usedNumbers.add(numberedName!);
    if (uuid) uploadedFilenames.add(`qa-evidence-${uuid}.png`);
  }

  return screenshots.flatMap(({ filename, capturedOn, data }) => {
    if (uploadedFilenames.has(filename)) return [];
    if (!capturedOn) return [{ filename, data }];

    const uuid = filename.slice('qa-evidence-'.length, -'.png'.length);
    const prefix = `qa-copilot-evidence ${capturedOn}`;
    let number = 1;
    let numberedName = `${prefix} (${number})`;
    while (usedNumbers.has(numberedName)) {
      number++;
      numberedName = `${prefix} (${number})`;
    }
    usedNumbers.add(numberedName);
    return [{ filename: `${numberedName} ${uuid}.png`, data }];
  });
}
