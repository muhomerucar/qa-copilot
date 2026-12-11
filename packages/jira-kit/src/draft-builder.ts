import { JIRA_SUMMARY_MAX, normalizeSummary, truncateAtWordBoundary } from './formatters.js';
import {
  FINDING_LINE_MAX,
  FINDING_STEPS_MAX,
  PERFORMANCE_RATING_LABELS,
  countPoorPerformance,
  extractCorrelationIds,
  performanceThresholdsOf,
  summarizePerformance,
  type EvidenceBundle,
  type FindingCategory,
  type NetworkError,
  type PerformanceSummaryLine,
  type UserStep,
} from '@qa-copilot/core';
import { countMaskedValues, type RedactionReport } from '@qa-copilot/redaction';
import {
  BugDraftSchema,
  type BugDraft,
  type BugSeverity,
  type DraftTone,
  type SuspectedLayer,
} from './schemas.js';

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Pakette seçili performans kanıtının özet satırları (Yakala ekranındakiyle aynı eşik ve sözcükler). */
export function performanceSummaryOf(bundle: EvidenceBundle): PerformanceSummaryLine[] {
  if (!bundle.performance) return [];
  const labels = new Map(bundle.steps.map((s) => [s.id, s.label]));
  return summarizePerformance(bundle.performance, performanceThresholdsOf(bundle.performance), labels);
}

/** Rapor ve Jira satırı: "kötü: En yavaş istek: POST /api/odeme 6,1 sn". */
export function performanceReportLines(bundle: EvidenceBundle): string[] {
  return performanceSummaryOf(bundle).map((line) => clip(`${PERFORMANCE_RATING_LABELS[line.rating]}: ${line.text}`, 400));
}

function hasPoorPerformance(bundle: EvidenceBundle): boolean {
  return bundle.performance ? countPoorPerformance(bundle.performance, performanceThresholdsOf(bundle.performance)) > 0 : false;
}

function reproductionStepLabel(step: UserStep): string {
  if (step.action !== 'sensitive-input-blocked') return step.label;
  // Eklenti, örnek vaka ve eski kayıtlar alan adını farklı biçimlerde yazdı.
  const blocked = /^(?:"(.+)"|(.+?)) (?:gizli )?alanı(?: otomatik)? engellendi(?: \(değer okunmadı\))?$/.exec(step.label);
  const field = blocked?.[1] ?? blocked?.[2];
  return field ? `"${field}" alanını doldur (değer kaydedilmedi)` : step.label;
}

/**
 * Ortam satırı: yakalanan olgudur (tarayıcı, sürüm, işletim sistemi, görünüm, adres). Yerel taslak, AI ve
 * BYO-Chat taslağı aynı satırı kullanır; model bunu yeniden yazmaz. Maskelenmiş paketle çağrılmalıdır.
 */
export function formatEnvironmentSummary(bundle: EvidenceBundle): string {
  return clip(formatEnvironment(bundle), 1000);
}

function formatEnvironment(bundle: EvidenceBundle): string {
  const env = bundle.environment;
  const parts = [
    env.browser,
    env.device,
    env.os,
    env.appVersion ? `App ${env.appVersion}` : undefined,
    env.viewport,
    env.url,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : `Platform: ${bundle.channel}`;
}

function inferLayerSeverityCategory(bundle: EvidenceBundle, preferredNetworkError?: NetworkError): {
  layer: SuspectedLayer;
  severity: BugSeverity;
  category: FindingCategory;
  reasoning: string;
  networkError?: NetworkError;
} {
  const note = bundle.userNote ?? '';
  const isRegressionHint = /regresyon|regression|önceki sürüm|eskiden çalış/i.test(note);

  const networkError = preferredNetworkError
    ?? bundle.networkErrors.find((error) => error.status >= 500 || error.status === 0)
    ?? bundle.networkErrors.find((error) => error.status >= 400);
  if (networkError) {
    return {
      layer: 'backend',
      severity: networkError.status >= 500 || networkError.status === 0 ? 'high' : 'medium',
      category: isRegressionHint ? 'regression' : bundle.channel === 'api' ? 'api-integration' : 'functional',
      // Dahili kanıt kimliği (n1, har-3) rapora yazılmaz: Jira okuru için anlamsızdır; bağ `evidenceRefs`'te kalır
      reasoning: `${networkError.method} ${networkError.url} isteği ${statusClause(networkError.status)}.`,
      networkError,
    };
  }

  if (bundle.consoleErrors.length > 0) {
    const first = bundle.consoleErrors[0]!;
    return {
      layer: bundle.channel === 'mobile' ? 'mobile' : 'frontend',
      severity: /fatal|crash|sigabrt/i.test(first.message) ? 'critical' : 'high',
      category: isRegressionHint ? 'regression' : 'functional',
      reasoning: `İstemci / cihaz logunda hata yakalandı: ${first.message.slice(0, 100)}.`,
    };
  }

  if (hasPoorPerformance(bundle)) {
    const worst = performanceSummaryOf(bundle).find((line) => line.rating === 'poor');
    return {
      layer: 'unknown',
      severity: 'medium',
      category: isRegressionHint ? 'regression' : 'performance',
      reasoning: `Kayıt sırasında eşiği aşan yavaşlık ölçüldü${worst ? `: ${worst.text}` : ''}.`,
    };
  }

  return {
    layer: 'unknown',
    severity: 'medium',
    category: isRegressionHint ? 'regression' : /taşma|görsel|hiza|tasarım|buton/i.test(note) ? 'ui-ux' : 'functional',
    reasoning: bundle.networkRequests?.length
      ? 'Seçilen ağ istekleri akışın bağlamını gösteriyor. Beklenen davranışı testçi gözlemiyle karşılaştır.'
      : 'Ağ veya konsol hatası bulunmadı; kanıtlar görsel/not bazlı inceleme gerektirir.',
  };
}

/**
 * Maskelenmiş EvidenceBundle paketinden LLM çağrısı gerektirmeden (deterministik / Mock mod)
 * araç-agnostik bir FindingReport / BugDraft üretir.
 */
/** status 0: yanıt alınamadı (ağ hatası / zaman aşımı / yanıtı bilinmeyen cURL); diğerleri HTTP kodu. */
function statusClause(status: number): string {
  return status === 0 ? 'yanıt alınamadı' : `HTTP ${status} döndü`;
}

export function buildDraftFromBundle(
  sanitizedBundle: EvidenceBundle,
  report: RedactionReport,
  tone: DraftTone = 'standard',
  primaryNetworkErrorIndex?: number,
): BugDraft {
  const preferredNetworkError = primaryNetworkErrorIndex === undefined
    ? undefined
    : sanitizedBundle.networkErrors[primaryNetworkErrorIndex];
  const { layer, severity, category, reasoning, networkError } = inferLayerSeverityCategory(
    sanitizedBundle,
    preferredNetworkError,
  );
  const primaryNetworkError = networkError ?? sanitizedBundle.networkErrors[0];
  const firstCon = sanitizedBundle.consoleErrors[0];
  const evidenceRefs: string[] = [
    ...sanitizedBundle.networkErrors.map((n) => n.id),
    ...(sanitizedBundle.networkRequests ?? []).map((n) => n.id),
    ...sanitizedBundle.consoleErrors.map((c) => c.id),
    ...sanitizedBundle.files.map((f) => f.id),
    ...performanceSummaryOf(sanitizedBundle).map((line) => line.id),
  ];

  const channelTag = `[${sanitizedBundle.channel.toUpperCase()}]`;
  const env = sanitizedBundle.environment;
  const rawContext = env.dialogTitle?.trim() || env.moduleName?.trim() || env.pageTitle?.trim() || '';
  const contextLabel = rawContext ? truncateAtWordBoundary(rawContext, 36) : '';
  const titlePrefix = contextLabel ? `${channelTag} ${contextLabel} — ` : `${channelTag} `;
  const withContext = (coreText: string): string => titlePrefix + coreText;

  const baseTitle = primaryNetworkError
    ? withContext(
        networkTitle(primaryNetworkError, JIRA_SUMMARY_MAX - titlePrefix.length),
      )
    : firstCon
      ? withContext(truncateAtWordBoundary(firstCon.message, 72))
      : sanitizedBundle.userNote?.trim()
        ? withContext(truncateAtWordBoundary(sanitizedBundle.userNote.trim(), 72))
        : rawContext
          ? `${channelTag} ${truncateAtWordBoundary(rawContext, 48)} ekranında gözlemlenen bulgu`
          : `${channelTag} Keşifsel test sırasında gözlemlenen bulgu`;

  const rawSteps =
    sanitizedBundle.steps.length > 0
      ? sanitizedBundle.steps.map(reproductionStepLabel)
      : primaryNetworkError
        ? [`${primaryNetworkError.method} ${primaryNetworkError.url} isteğini tetikle ve yanıtı gözlemle.`]
        : ['İlgili ekranda test akışını tekrarla ve ekli kanıtları incele.'];

  const actualParts: string[] = [];
  if (primaryNetworkError) {
    const duration = tone !== 'short' && primaryNetworkError.durationMs ? ` (${primaryNetworkError.durationMs}ms)` : '';
    actualParts.push(
      `${primaryNetworkError.method} ${safePath(primaryNetworkError.url)} isteği ${statusClause(primaryNetworkError.status)}${duration}.`,
    );
  }
  if (firstCon) {
    actualParts.push(`Log hatası: ${firstCon.message}`);
  }
  const perfLines = performanceReportLines(sanitizedBundle);
  if (!primaryNetworkError && !firstCon && hasPoorPerformance(sanitizedBundle)) {
    const worst = performanceSummaryOf(sanitizedBundle).find((line) => line.rating === 'poor');
    if (worst) actualParts.push(`Ölçülen yavaşlık: ${worst.text}.`);
  }
  if (sanitizedBundle.userNote?.trim()) {
    actualParts.push(
      tone === 'technical'
        ? `Gözlem: ${sanitizedBundle.userNote.trim()}`
        : `Testçi notu: "${sanitizedBundle.userNote.trim()}"`,
    );
  }

  const missingActual = sanitizedBundle.networkRequests?.length
    ? 'Seçilen ağ istekleri kaydedildi. Gözlemlenen sonucu belirt.'
    : 'Ekli kanıtlarda beklenmeyen hata gözlemlendi.';
  const actualResult = actualParts.length > 0 ? actualParts.join(' ') : missingActual;

  const expectedResult = primaryNetworkError
    ? 'İstek başarılı (2xx) dönmeli veya kullanıcıya kontrollü doğrulama mesajı gösterilmelidir.'
    : category === 'performance'
      ? 'İşlem kabul edilebilir sürede tamamlanmalı ve sayfa takılmadan tepki vermelidir.'
      : 'İşlem hata/çökme olmadan beklenen sonucu üretmelidir.';

  const missingInformation: string[] = [];
  if (!sanitizedBundle.userNote?.trim()) {
    missingInformation.push('Beklenen davranışa dair testçi gözlemi eklenmedi; kısa doğrulama önerilir.');
  }
  if (sanitizedBundle.steps.length === 0) {
    missingInformation.push('Otomatik tıklama adımı yok; yeniden üretme adımlarını gözden geçir.');
  }
  const { browser, os, device } = sanitizedBundle.environment;
  if (!browser && !os && !device) {
    missingInformation.push('Ortam bilgisi yok; cihaz, tarayıcı ve sürümü ekle.');
  }

  const technicalSummary =
    primaryNetworkError || firstCon
      ? JSON.stringify(
          {
            networkError: primaryNetworkError
              ? {
                  method: primaryNetworkError.method,
                  url: primaryNetworkError.url,
                  status: primaryNetworkError.status,
                  durationMs: primaryNetworkError.durationMs,
                  headers: primaryNetworkError.requestHeaders,
                  correlationIds: correlationIdsOf(primaryNetworkError),
                  responsePreview: primaryNetworkError.responseBody?.slice(0, 400),
                }
              : undefined,
            consoleError: firstCon
              ? {
                  level: firstCon.level,
                  message: firstCon.message,
                  source: firstCon.source,
                }
              : undefined,
          },
          null,
          2,
        )
      : undefined;

  const candidate: BugDraft = {
    title: normalizeSummary(baseTitle),
    findingCategory: category,
    severity,
    suspectedLayer: layer,
    triageReasoning: clip(reasoning, 4000),
    environmentSummary: formatEnvironmentSummary(sanitizedBundle),
    preconditions: sanitizedBundle.environment.url
      ? [clip(`Kullanıcı ${sanitizedBundle.environment.url} sayfasındadır.`, 500)]
      : [],
    stepsToReproduce: rawSteps.slice(0, FINDING_STEPS_MAX).map((s) => clip(s, FINDING_LINE_MAX)),
    expectedResult: clip(expectedResult, 2000),
    actualResult: clip(actualResult, 2000),
    missingInformation: missingInformation.slice(0, 30).map((m) => clip(m, 500)),
    evidenceRefs: evidenceRefs.slice(0, 100).map((ref) => clip(ref, 120)),
    redactionsApplied: countMaskedValues(report),
    ...(sanitizedBundle.networkRequests?.length ? { networkRequests: sanitizedBundle.networkRequests } : {}),
    ...(perfLines.length ? { performanceLines: perfLines } : {}),
  };

  if (technicalSummary) candidate.technicalEvidenceJson = clip(technicalSummary, 30000);

  return BugDraftSchema.parse(candidate);
}

/** Backend logunda aranacak izleme kimlikleri (`ad: değer`); yoksa JSON'da hiç görünmesin diye undefined. */
function correlationIdsOf(item: NetworkError): Record<string, string> | undefined {
  const ids = extractCorrelationIds(item);
  return ids.length > 0 ? Object.fromEntries(ids.map((id) => [id.name, id.value])) : undefined;
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname || url;
  } catch {
    return url;
  }
}

function networkTitle(error: NetworkError, maxLength: number): string {
  const status = error.status === 0 ? 'yanıt alınamadı' : `HTTP ${error.status} hatası`;
  const path = truncateAtWordBoundary(safePath(error.url), maxLength - error.method.length - status.length - 2);
  return `${error.method} ${path} ${status}`;
}
