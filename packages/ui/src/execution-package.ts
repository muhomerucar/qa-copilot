import type { EvidenceBundle } from '@qa-copilot/core';
import {
  bytesToBase64,
  createEvidenceZip,
  ExecutionEvidenceError,
  formatPlainText,
  MAX_EXECUTION_EVIDENCE_TEXT_BYTES,
  type BugDraft,
  type ExecutionEvidenceFile,
} from '@qa-copilot/jira-kit';
import type { RedactionOptions, RedactionReport } from '@qa-copilot/redaction';

export interface ExecutionFindingPackage {
  sanitized: EvidenceBundle;
  report: RedactionReport;
  draft: BugDraft;
  redactionOptions: RedactionOptions;
}

export type ExecutionPackageFileKind = 'zip' | 'txt';

const utf8 = new TextEncoder();

export function estimateExecutionZipKb({ sanitized, draft, report }: ExecutionFindingPackage): number {
  const { files, ...bundle } = sanitized;
  const imageBytes = files.reduce((total, file) =>
    total + (file.kind === 'screenshot' && file.dataUrl ? file.sizeBytes : 0), 0);
  const fileMetadata = files.map(({ dataUrl: _omit, ...file }) => file);
  const textBytes = utf8.encode(JSON.stringify([bundle, fileMetadata, draft, report])).length;
  // Görseller zaten sıkıştırılmıştır. Metin ve arşiv başlıkları için kaba pay eklenir.
  return Math.ceil((imageBytes + textBytes / 2 + 1024) / 1024);
}

/** SHA-256'nın ayrı yarılarından içerik adresli RFC 9562 UUIDv8 kimlikleri oluşturur. */
function evidenceUuid(digest: Uint8Array, kind: ExecutionPackageFileKind): string {
  const offset = kind === 'zip' ? 0 : 16;
  const bytes = digest.slice(offset, offset + 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export async function createExecutionPackageFiles(
  finding: ExecutionFindingPackage,
  kinds: readonly ExecutionPackageFileKind[],
  capturedOn: string,
): Promise<ExecutionEvidenceFile[]> {
  if (!kinds.length) return [];
  const { sanitized, report, draft, redactionOptions } = finding;
  // Arşiv zamanı kimliğe girmez. Aynı maskeli kapsam, gece yarısından sonraki denemede de aynı adı taşır.
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(JSON.stringify(finding))));
  return kinds.map((kind) => {
    const filename = `qa-evidence-${evidenceUuid(digest, kind)}.${kind}`;
    if (kind === 'zip') {
      const bytes = createEvidenceZip(sanitized, draft, report, { includeJiraArtifacts: true, redactionOptions });
      return { filename, capturedOn, data: bytesToBase64(bytes), contentType: 'application/zip' };
    }
    const bytes = utf8.encode(formatPlainText(draft));
    if (bytes.length > MAX_EXECUTION_EVIDENCE_TEXT_BYTES) {
      throw new ExecutionEvidenceError('Özet çok büyük. Uzun metinleri kısaltıp tekrar dene.');
    }
    return { filename, capturedOn, data: bytesToBase64(bytes), contentType: 'text/plain' };
  });
}
