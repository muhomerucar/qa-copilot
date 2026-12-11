import { networkRequestAddress, type EvidenceBundle } from '@qa-copilot/core';
import { MAX_EXECUTION_COMMENT_CHARS } from './execution-evidence.js';
import { escapeWikiInline, truncateAtWordBoundary } from './formatters.js';
import type { BugDraft } from './schemas.js';

/** Testçinin Ayarlar'da seçtiği koşum yorumu bilgileri. Sıra, yorumdaki sıradır. */
export const EXECUTION_COMMENT_FIELDS = ['summary', 'environment', 'time', 'steps', 'network', 'console'] as const;
export type ExecutionCommentField = (typeof EXECUTION_COMMENT_FIELDS)[number];

const MAX_ERROR_LINES = 10;
const MAX_LINE_CHARS = 300;
const dateTime = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short' });

const line = (text: string) => escapeWikiInline(truncateAtWordBoundary(text.replace(/\s+/g, ' '), MAX_LINE_CHARS));

/** Aynı satırı bir kez yazar, yinelenme sayısını sonuna ekler. */
function errorLines(entries: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry, (counts.get(entry) ?? 0) + 1);
  const lines = [...counts].map(([entry, count]) => `- ${line(entry)}${count > 1 ? ` (×${count})` : ''}`);
  return lines.length <= MAX_ERROR_LINES ? lines
    : [...lines.slice(0, MAX_ERROR_LINES), `- ${lines.length - MAX_ERROR_LINES} farklı hata daha`];
}

function section(title: string, lines: string[]): string {
  return lines.length ? [`*${title}*`, ...lines].join('\n') : '';
}

/**
 * Xray koşumunun yorum alanı için yalnızca seçilen bilgileri yazar. Maskelenmiş paketle çağrılmalıdır.
 * Aynı girdi hep aynı metni verir: yeniden denemede yorum yinelenmez.
 */
export function formatExecutionComment(
  { sanitized, draft }: { sanitized: EvidenceBundle; draft: BugDraft },
  fields: readonly ExecutionCommentField[],
): string {
  const captured = new Date(sanitized.createdAt);
  const blocks: Record<ExecutionCommentField, () => string> = {
    summary: () => [
      `*Bulgu:* ${line(draft.title)}`,
      `*Beklenen:* ${line(draft.expectedResult)}`,
      `*Gerçekleşen:* ${line(draft.actualResult)}`,
    ].join('\n'),
    environment: () => `*Ortam:* ${line(draft.environmentSummary)}`,
    time: () => Number.isNaN(captured.getTime()) ? '' : `*Zaman:* ${dateTime.format(captured)}`,
    steps: () => section('Test adımları', draft.stepsToReproduce.map((step, index) => `${index + 1}. ${line(step)}`)),
    network: () => section('Ağ hataları', errorLines(sanitized.networkErrors.map(({ method, url, status, errorText }) =>
      `${method} ${networkRequestAddress(url) ?? url}: ${status || errorText || 'yanıt alınamadı'}`))),
    console: () => section('Konsol hataları', errorLines(sanitized.consoleErrors.map(({ message }) => message))),
  };
  const comment = EXECUTION_COMMENT_FIELDS.filter((field) => fields.includes(field))
    .map((field) => blocks[field]()).filter(Boolean).join('\n\n');
  if (comment.length <= MAX_EXECUTION_COMMENT_CHARS) return comment;
  // Satır ortasından kesilmez: yarım kalan maske etiketi ya da kaçış yorumun biçimini bozardı
  const kept = comment.slice(0, MAX_EXECUTION_COMMENT_CHARS - 2);
  return `${kept.slice(0, kept.lastIndexOf('\n')).trimEnd()}\n…`;
}
