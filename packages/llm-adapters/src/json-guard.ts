import type { EvidenceBundle } from '@qa-copilot/core';
import {
  BugDraftSchema,
  ModelBugDraftSchema,
  buildDraftFromBundle,
  formatEnvironmentSummary,
  performanceReportLines,
  performanceSummaryOf,
  type BugDraft,
} from '@qa-copilot/jira-kit';
import { SessionReportSchema, type SessionReport } from '@qa-copilot/prompts';
import {
  countMaskedValues,
  redactHeaders,
  redactObject,
  redactText,
  type RedactionOptions,
  type RedactionReport,
} from '@qa-copilot/redaction';
import {
  normalizeBugDraftCandidate,
  normalizeSessionReportCandidate,
  type SessionReportFallbacks,
} from './output-normalize.js';

const MAX_CANDIDATE_PROBES = 100;

/**
 * String literalleri (`"..."`) ve ters eğik çizgi kaçışlarını (`\"`, `\\`) doğru izleyerek
 * ham LLM cevabındaki İLK geçerli, dengeli `{ ... }` JSON nesnesini çıkarır.
 *
 * - Önceki açgözlü `firstBrace..lastBrace` hatasını kapatır.
 * - Markdown ```json ... ``` çitlerini, başta/sonda açıklama metnini ve geçersiz `{not json}`
 *   parçalarını güvenle atlayıp ilk geçerli dengeli JSON nesnesini döndürür.
 */
export function extractFirstBalancedJson(raw: string): string {
  let pos = 0;
  let probes = 0;
  let lastParseError: string | undefined;

  while (pos < raw.length && probes < MAX_CANDIDATE_PROBES) {
    const start = raw.indexOf('{', pos);
    if (start === -1) break;
    probes++;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = start; i < raw.length; i++) {
      const ch = raw[i]!;
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else if (ch === '"') {
        inString = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }

    if (end === -1) {
      // Bu `{` dengelenmedi; içeride sonradan başlayan dengeli bir JSON olabilir
      pos = start + 1;
      continue;
    }

    const candidate = raw.slice(start, end + 1);
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return candidate;
      }
    } catch (err) {
      lastParseError = err instanceof Error ? err.message : String(err);
    }

    // Dengeli ama geçerli JSON değildi (ör. başta `{not json}`); sonrasından devam et
    pos = end + 1;
  }

  throw new Error(
    lastParseError
      ? `LLM yanıtı geçerli JSON değil: ${lastParseError}`
      : 'LLM yanıtında dengeli ve geçerli bir JSON nesnesi bulunamadı.',
  );
}

/**
 * LLM'in döndürdüğü ham yanıt içinden ilk dengeli JSON nesnesini çıkarır, küçük biçim sapmalarını ve yerelde
 * ezilen alanları normalize eder (içerik uydurmaz) ve Zod `BugDraftSchema` ile doğrular.
 * Geçersiz çıktı UI'a asla ulaşamaz (AGENTS.md §2).
 */
export function parseJsonBugDraft(rawText: string): BugDraft {
  const jsonSlice = extractFirstBalancedJson(rawText);
  const parsed: unknown = JSON.parse(jsonSlice);
  return ModelBugDraftSchema.parse(normalizeBugDraftCandidate(parsed));
}

/** Geriye dönük uyumluluk için alias. */
export function parseAndValidateBugDraftJson(rawText: string): BugDraft {
  return parseJsonBugDraft(rawText);
}

/**
 * LLM'in döndürdüğü ham oturum özeti yanıtından ilk dengeli JSON nesnesini çıkarır ve
 * Zod `SessionReportSchema` ile doğrular.
 */
export function parseJsonSessionReport(rawText: string, fallbacks?: SessionReportFallbacks): SessionReport {
  const jsonSlice = extractFirstBalancedJson(rawText);
  const parsed: unknown = JSON.parse(jsonSlice);
  return SessionReportSchema.parse(normalizeSessionReportCandidate(parsed, fallbacks));
}

function clampString(value: string, maxLen: number): string {
  return value.length <= maxLen ? value : value.slice(0, maxLen);
}

function redactAndClamp(value: string, maxLen: number, options?: RedactionOptions): string {
  const sanitized = redactText(value, options).sanitized;
  return clampString(sanitized, maxLen);
}

function isStringRecord(val: unknown): val is Record<string, string> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  return Object.values(val).every((v) => typeof v === 'string');
}

function redactHeaderMapsRecursively(node: unknown, options?: RedactionOptions): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => redactHeaderMapsRecursively(item, options));
  }
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (/^(?:request|response)?headers$/i.test(k) && isStringRecord(v)) {
      out[k] = redactHeaders(v, options).sanitized;
    } else {
      out[k] = redactHeaderMapsRecursively(v, options);
    }
  }
  return out;
}

function redactTechnicalEvidenceJson(raw: string, options?: RedactionOptions): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const withSafeHeaders = redactHeaderMapsRecursively(parsed, options);
      const cleaned = redactObject(withSafeHeaders, options).sanitized;
      const serialized = raw.includes('\n') ? JSON.stringify(cleaned, null, 2) : JSON.stringify(cleaned);
      if (serialized.length <= 30_000) return serialized;
      const compact = JSON.stringify(cleaned);
      return clampString(compact, 30_000);
    } catch {
      // Geçerli JSON değilse metin katmanıyla maskele
    }
  }
  return redactAndClamp(raw, 30_000, options);
}

/**
 * BugDraft üzerindeki TÜM metin alanlarını (`technicalEvidenceJson` dahil) `redactText` /
 * `redactObject` ile maskeler ve `BugDraftSchema.parse` ile yeniden doğrular.
 */
export function redactBugDraftTextFields(
  draft: BugDraft,
  redactionOptions?: RedactionOptions,
): BugDraft {
  const sanitized: Record<string, unknown> = {
    ...draft,
    title: redactAndClamp(draft.title, 500, redactionOptions),
    triageReasoning: redactAndClamp(draft.triageReasoning, 4000, redactionOptions),
    environmentSummary: redactAndClamp(draft.environmentSummary, 1000, redactionOptions),
    preconditions: draft.preconditions
      .slice(0, 30)
      .map((p) => redactAndClamp(p, 500, redactionOptions)),
    stepsToReproduce: draft.stepsToReproduce
      .slice(0, 50)
      .map((s) => redactAndClamp(s, 500, redactionOptions)),
    expectedResult: redactAndClamp(draft.expectedResult, 2000, redactionOptions),
    actualResult: redactAndClamp(draft.actualResult, 2000, redactionOptions),
    missingInformation: draft.missingInformation
      .slice(0, 30)
      .map((m) => redactAndClamp(m, 500, redactionOptions)),
  };

  if (draft.technicalEvidenceJson !== undefined) {
    sanitized['technicalEvidenceJson'] = redactTechnicalEvidenceJson(
      draft.technicalEvidenceJson,
      redactionOptions,
    );
  }

  return BugDraftSchema.parse(sanitized);
}

/**
 * Madde 5.1 — LLM BugDraft Çıktı Doğrulama ve Temizleme Kapısı:
 * 1. `evidenceRefs` dizisini `sanitizedBundle` içindeki gerçek ID'lerle kesiştirir (halüsinasyon ID'ler
 *    ayıklanır, yinelenenler tekilleştirilir). `allowedIds` verilirse (uzak model çıktısı) yalnızca
 *    modele GERÇEKTEN gönderilen kimlikler kalır: bütçede elenen kayda verilen referans, model o kaydı
 *    görmediği için kabul edilmez.
 * 2. `redactionsApplied` değerini yerel `countMaskedValues(redactionReport)` ile, `environmentSummary`
 *    değerini maskelenmiş paketteki yakalanan ortamla zorunlu olarak ezer.
 * 3. Tüm metin alanlarında (`technicalEvidenceJson` dahil) PII maskelemesi uygular.
 * 4. Sonucu `BugDraftSchema.parse` ile doğrular.
 */
export function sanitizeBugDraftOutput(
  draft: BugDraft,
  sanitizedBundle: EvidenceBundle,
  redactionReport: RedactionReport,
  redactionOptions?: RedactionOptions,
  allowedIds?: ReadonlySet<string>,
): BugDraft {
  const validIds = new Set<string>(
    [
      ...sanitizedBundle.steps.map((s) => s.id),
      ...sanitizedBundle.networkErrors.map((n) => n.id),
      ...(sanitizedBundle.networkRequests ?? []).map((n) => n.id),
      ...sanitizedBundle.consoleErrors.map((c) => c.id),
      ...sanitizedBundle.files.map((f) => f.id),
      ...performanceSummaryOf(sanitizedBundle).map((line) => line.id),
    ].filter((id) => allowedIds === undefined || allowedIds.has(id)),
  );

  const seen = new Set<string>();
  const groundedRefs: string[] = [];
  for (const ref of draft.evidenceRefs) {
    if (validIds.has(ref) && !seen.has(ref)) {
      seen.add(ref);
      groundedRefs.push(ref);
    }
  }

  // Performans satırları olgudur: modelin yazdığı (ya da uydurduğu) yerine maskelenmiş paketten
  const { performanceLines: _modelPerformance, ...modelDraft } = draft;
  const perfLines = performanceReportLines(sanitizedBundle);
  const normalized: BugDraft = {
    ...modelDraft,
    ...(perfLines.length ? { performanceLines: perfLines } : {}),
    evidenceRefs: groundedRefs.slice(0, 100),
    redactionsApplied: countMaskedValues(redactionReport),
    // Yakalanan ortam olgudur: modelin kısalttığı/uydurduğu satır yerine maskelenmiş paketten
    environmentSummary: formatEnvironmentSummary(sanitizedBundle),
    ...(draft.networkRequests || sanitizedBundle.networkRequests?.length ? {
      networkRequests: sanitizedBundle.networkRequests?.length ? sanitizedBundle.networkRequests : undefined,
    } : {}),
  };
  // Sözleşme gereği model teknik kanıtı yazmaz; yerel deterministik (zaten maskelenmiş paketten) özeti ekle
  if (normalized.technicalEvidenceJson === undefined) {
    const local = buildDraftFromBundle(sanitizedBundle, redactionReport, 'standard').technicalEvidenceJson;
    if (local !== undefined) normalized.technicalEvidenceJson = local;
  }

  return redactBugDraftTextFields(normalized, redactionOptions);
}

/**
 * Madde 5.1 — LLM SessionReport Çıktı Temizleme Kapısı:
 * Tüm metin alanlarını `redactText` ile maskeler ve `SessionReportSchema.parse` ile doğrular.
 */
export function sanitizeSessionReportOutput(
  report: SessionReport,
  redactionOptions?: RedactionOptions,
): SessionReport {
  return SessionReportSchema.parse({
    ...report,
    charterTitle: redactAndClamp(report.charterTitle, 300, redactionOptions),
    summary: redactAndClamp(report.summary, 4000, redactionOptions),
    coveredAreas: report.coveredAreas
      .slice(0, 50)
      .map((a) => redactAndClamp(a, 500, redactionOptions)),
    risksAndQuestions: report.risksAndQuestions
      .slice(0, 50)
      .map((r) => redactAndClamp(r, 500, redactionOptions)),
    suggestedEdgeCases: report.suggestedEdgeCases
      .slice(0, 50)
      .map((e) => redactAndClamp(e, 500, redactionOptions)),
  });
}

export function extractBase64FromDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match || !match[1] || !match[2]) return null;
  return { mimeType: match[1], data: match[2] };
}
