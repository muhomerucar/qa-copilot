import { redactText, type RedactionOptions } from '@qa-copilot/redaction';
import { escapeWikiInline, truncateAtWordBoundary } from './formatters.js';
import {
  MAX_RETEST_COMMENT_CHARS,
  MAX_RETEST_NOTE_CHARS,
  retestMarker,
  type RetestOutcome,
} from './retest.js';

export interface RetestCommentInput {
  retestId: string;
  outcome: RetestOutcome;
  environment?: string | undefined;
  testedAt: string;
  pagePath?: string | undefined;
  note?: string | undefined;
  screenshots?: readonly { filename: string }[] | undefined;
  steps?: readonly string[] | undefined;
  requests?: readonly string[] | undefined;
  zipFilename?: string | undefined;
  redactionOptions?: RedactionOptions | undefined;
}

const MAX_LINE_CHARS = 300;
const dateTime = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short' });

const inline = (text: string) =>
  escapeWikiInline(truncateAtWordBoundary(text.replace(/\s+/g, ' '), MAX_LINE_CHARS));

function safeNoteLines(raw: string, redactionOptions?: RedactionOptions): string[] {
  // Önce maskele, sonra kırp: sınırda bölünen bir sır hiçbir kurala uymaz ve ham kalırdı.
  const redacted = redactText(raw.trim(), redactionOptions).sanitized.slice(0, MAX_RETEST_NOTE_CHARS);
  const out: string[] = [];
  for (const part of redacted.split(/\r?\n/)) {
    const clean = part.trim();
    if (!clean) continue;
    const escaped = escapeWikiInline(clean)
      // Çok satırlı notta Jira Wiki satır başı blok sözdizimini (başlık, alıntı, ayraç, liste) etkisizleştir.
      .replace(/^((?:h[1-6]|bq)\.)/i, '\\$1')
      .replace(/^(-{4,}|[*#]+(?=\s))/, '\\$1');
    if (escaped) out.push(escaped);
  }
  return out;
}

/**
 * Yeniden test yorumunu Jira Data Center Wiki Markup biçiminde üretir.
 * Aynı girdi her zaman aynı metni üretir ve kısa test kimliğini (`yeniden-test-<id>`) taşır;
 * böylece yanıt kaybında yorum yinelenmeden doğrulanabilir.
 */
export function formatRetestComment({
  retestId,
  outcome,
  environment,
  testedAt,
  pagePath,
  note,
  screenshots = [],
  steps = [],
  requests = [],
  zipFilename,
  redactionOptions,
}: RetestCommentInput): string {
  const marker = retestMarker(retestId);
  const outcomeLabel = outcome === 'fixed' ? 'Düzelmiş' : 'Düzelmemiş';
  const headerLines = [`*Yeniden test: ${outcomeLabel}*`];

  const cleanEnv = environment?.trim() ? redactText(environment.trim(), redactionOptions).sanitized : '';
  if (cleanEnv) headerLines.push(`*Ortam:* ${inline(cleanEnv)}`);

  const captured = new Date(testedAt);
  if (!Number.isNaN(captured.getTime())) {
    headerLines.push(`*Zaman:* ${dateTime.format(captured)}`);
  }

  const cleanPath = pagePath?.trim() ? redactText(pagePath.trim(), redactionOptions).sanitized : '';
  if (cleanPath) headerLines.push(`*Sayfa:* ${inline(cleanPath)}`);

  const sections: string[] = [headerLines.join('\n')];

  const noteLines = note ? safeNoteLines(note, redactionOptions) : [];
  if (noteLines.length === 1) {
    sections.push(`*Not:* ${noteLines[0]}`);
  } else if (noteLines.length > 1) {
    sections.push(['*Not*', ...noteLines].join('\n'));
  }

  const cleanSteps = steps
    .map((step) => redactText(step, redactionOptions).sanitized)
    .map(inline)
    .filter(Boolean);
  if (cleanSteps.length > 0) {
    sections.push(['*Adımlar*', ...cleanSteps.map((step, i) => `${i + 1}. ${step}`)].join('\n'));
  }

  const cleanRequests = requests
    .map((req) => redactText(req, redactionOptions).sanitized)
    .map(inline)
    .filter(Boolean);
  if (cleanRequests.length > 0) {
    sections.push(['*İstekler*', ...cleanRequests.map((req) => `- ${req}`)].join('\n'));
  }

  const attachmentLines: string[] = [];
  for (const shot of screenshots) {
    attachmentLines.push(`!${shot.filename}|thumbnail!`);
  }
  if (zipFilename) {
    attachmentLines.push(`Günlükler: [^${zipFilename}]`);
  }
  attachmentLines.push(`_Test kimliği: ${marker}_`);
  sections.push(attachmentLines.join('\n'));

  const full = sections.join('\n\n');
  if (full.length <= MAX_RETEST_COMMENT_CHARS) return full;

  // Adım listesi kırpılır; ek göndermeleri kalır, yoksa yüklenen dosyalar yorumda görünmezdi.
  const tail = `\n…\n\n${attachmentLines.join('\n')}`;
  const budget = Math.max(0, MAX_RETEST_COMMENT_CHARS - tail.length);
  const kept = full.slice(0, budget);
  const cut = kept.lastIndexOf('\n');
  const prefix = (cut > 0 ? kept.slice(0, cut) : kept).trimEnd();
  return `${prefix}${tail}`;
}
