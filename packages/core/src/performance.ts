import { z } from 'zod';

/**
 * Performans kanıtı (docs/15-performans-kaniti.md). Ölçümler kayıt sırasında testçinin makinesinde alınır;
 * bu dosya yalnızca sözleşmeyi ve saf hesapları tutar (tarayıcı ve Node'da çalışır, ağ ve chrome.* yok).
 */

export const PerformanceRatingSchema = z.enum(['good', 'needs-improvement', 'poor']);
export type PerformanceRating = z.infer<typeof PerformanceRatingSchema>;

const MAX_MS = 600_000;
/** Üst sınırlı süre (ms). */
export const DurationMsSchema = z.number().finite().nonnegative().max(MAX_MS);

const RangeSchema = z
  .object({ good: z.number().finite().nonnegative(), poor: z.number().finite().nonnegative() })
  .strict()
  .refine((r) => r.good <= r.poor, 'İyi eşiği kötü eşiğinden büyük olamaz.');
export type PerformanceRange = z.infer<typeof RangeSchema>;

/** Ekip ayarındaki (team-config.json → capture.performance) eşikler; verilmeyen alan varsayılanı kullanır. */
export const PerformanceThresholdsSchema = z
  .object({
    /** Bu sürenin üstündeki istek ve adım beklemesi "kötü" sayılır. */
    slowRequestMs: z.number().int().positive().max(MAX_MS).optional(),
    lcpMs: RangeSchema.optional(),
    cls: RangeSchema.optional(),
    inpMs: RangeSchema.optional(),
  })
  .strict();
export type PerformanceThresholds = z.infer<typeof PerformanceThresholdsSchema>;

export type PerformanceMetric = 'requestMs' | 'lcpMs' | 'cls' | 'inpMs';
export type ResolvedPerformanceThresholds = Record<PerformanceMetric, PerformanceRange>;

/** Web Vitals eşikleri Google'ın yayımladığı değerlerdir; istek ve adım beklemesi için 1 sn / 3 sn. */
export const DEFAULT_PERFORMANCE_THRESHOLDS: ResolvedPerformanceThresholds = Object.freeze({
  requestMs: { good: 1000, poor: 3000 },
  lcpMs: { good: 2500, poor: 4000 },
  cls: { good: 0.1, poor: 0.25 },
  inpMs: { good: 200, poor: 500 },
});

export function resolvePerformanceThresholds(team: PerformanceThresholds | undefined): ResolvedPerformanceThresholds {
  const d = DEFAULT_PERFORMANCE_THRESHOLDS;
  if (!team) return d;
  const slow = team.slowRequestMs;
  return {
    requestMs: slow === undefined ? d.requestMs : { good: Math.min(d.requestMs.good, slow), poor: slow },
    lcpMs: team.lcpMs ?? d.lcpMs,
    cls: team.cls ?? d.cls,
    inpMs: team.inpMs ?? d.inpMs,
  };
}

/** İyi: değer ≤ iyi eşiği. Kötü: değer > kötü eşiği. Arası: iyileştirilmeli. */
export function ratePerformance(metric: PerformanceMetric, value: number, thresholds: ResolvedPerformanceThresholds): PerformanceRating {
  const range = thresholds[metric];
  if (value <= range.good) return 'good';
  return value > range.poor ? 'poor' : 'needs-improvement';
}

// ── Sözleşme ────────────────────────────────────────────────────────────────

/** Tam sayfa gezinme (belge) başına bir kayıt. Sayfa metni okunmaz: LCP öğesi yalnızca etiket ve kimlikle tanımlanır. */
export const PageVitalsSchema = z
  .object({
    id: z.string().min(1).max(64),
    url: z.string().min(1).max(2048),
    capturedAt: z.string().max(64).datetime({ offset: true }),
    ttfbMs: DurationMsSchema.optional(),
    domContentLoadedMs: DurationMsSchema.optional(),
    loadMs: DurationMsSchema.optional(),
    lcpMs: DurationMsSchema.optional(),
    lcpElement: z.string().min(1).max(120).optional(),
    cls: z.number().finite().nonnegative().max(100).optional(),
    inpMs: DurationMsSchema.optional(),
    inpTarget: z.string().min(1).max(120).optional(),
  })
  .strict();
export type PageVitals = z.infer<typeof PageVitalsSchema>;

export const SlowRequestSchema = z
  .object({
    id: z.string().min(1).max(120),
    method: z.string().min(1).max(32),
    url: z.string().min(1).max(2048),
    status: z.number().int().min(0).max(599).optional(),
    durationMs: DurationMsSchema,
    timestamp: z.string().min(1).max(64),
  })
  .strict();
export type SlowRequest = z.infer<typeof SlowRequestSchema>;

export const StepWaitSchema = z
  .object({
    stepId: z.string().min(1).max(120),
    waitMs: DurationMsSchema,
    requestCount: z.number().int().positive().max(1000),
    slowestRequestId: z.string().min(1).max(120).optional(),
  })
  .strict();
export type StepWait = z.infer<typeof StepWaitSchema>;

export const MAX_PERFORMANCE_PAGES = 10;
export const MAX_PERFORMANCE_ITEMS = 10;

export const PerformanceEvidenceSchema = z
  .object({
    pages: z.array(PageVitalsSchema).max(MAX_PERFORMANCE_PAGES),
    slowRequests: z.array(SlowRequestSchema).max(MAX_PERFORMANCE_ITEMS),
    stepWaits: z.array(StepWaitSchema).max(MAX_PERFORMANCE_ITEMS),
    /** Ekip eşiği (team-config): Yakala ekranı, rapor, Jira ve AI aynı dereceyi versin diye kanıtla taşınır. */
    thresholds: PerformanceThresholdsSchema.optional(),
  })
  .strict();
export type PerformanceEvidence = z.infer<typeof PerformanceEvidenceSchema>;

/** Kanıtın taşıdığı ekip eşiği + varsayılanlar. */
export function performanceThresholdsOf(perf: PerformanceEvidence): ResolvedPerformanceThresholds {
  return resolvePerformanceThresholds(perf.thresholds);
}

export const PERFORMANCE_RATING_LABELS: Record<PerformanceRating, string> = {
  good: 'iyi',
  'needs-improvement': 'iyileştirilmeli',
  poor: 'kötü',
};

// ── Saf hesaplar ────────────────────────────────────────────────────────────

/** CLS: kullanıcı girdisi dışındaki kaymalar oturum pencerelerine toplanır (boşluk > 1 sn veya pencere > 5 sn yeni pencere); en büyük pencere. */
export function computeCls(shifts: ReadonlyArray<{ startTime: number; value: number; hadRecentInput?: boolean | undefined }>): number {
  let best = 0;
  let sum = 0;
  let windowStart = -Infinity;
  let last = -Infinity;
  for (const shift of [...shifts].sort((a, b) => a.startTime - b.startTime)) {
    if (shift.hadRecentInput || !Number.isFinite(shift.value) || shift.value < 0) continue;
    if (shift.startTime - last > 1000 || shift.startTime - windowStart > 5000) {
      sum = 0;
      windowStart = shift.startTime;
    }
    sum += shift.value;
    last = shift.startTime;
    best = Math.max(best, sum);
  }
  return best;
}

/** INP: etkileşim başına en uzun olay; 50'den az etkileşimde en kötüsü, fazlasında 98. yüzdelik (her 50 etkileşimde bir aykırı atılır). */
export function computeInp(events: ReadonlyArray<{ interactionId: number; duration: number }>): number | undefined {
  const worst = new Map<number, number>();
  for (const e of events) {
    if (!e.interactionId || !Number.isFinite(e.duration)) continue;
    worst.set(e.interactionId, Math.max(worst.get(e.interactionId) ?? 0, e.duration));
  }
  if (worst.size === 0) return undefined;
  const sorted = [...worst.values()].sort((a, b) => b - a);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length / 50))];
}

export interface RequestTiming {
  id: string;
  method: string;
  url: string;
  status?: number | undefined;
  durationMs?: number | undefined;
  /** İsteğin başlangıç zamanı (ISO). */
  timestamp: string;
}

/** İyi eşiğinin üstündeki istekler, en yavaştan başlayarak. Hatalı istek de girer: yavaş bir 503 de bulgudur. */
export function pickSlowRequests(
  requests: ReadonlyArray<RequestTiming>,
  thresholds: ResolvedPerformanceThresholds,
  limit = MAX_PERFORMANCE_ITEMS,
): SlowRequest[] {
  return requests
    .filter((r): r is RequestTiming & { durationMs: number } => typeof r.durationMs === 'number' && r.durationMs > thresholds.requestMs.good)
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, limit)
    .map((r) => ({
      id: r.id,
      method: r.method,
      url: r.url,
      ...(r.status !== undefined ? { status: r.status } : {}),
      durationMs: Math.round(r.durationMs),
      timestamp: r.timestamp,
    }));
}

/** Bekleme üreten adımlar: kullanıcı bir şey başlattı (tıklama, gönderim, gezinme). Yazma ve gizli alan değil. */
const WAITING_ACTIONS = new Set(['click', 'submit', 'navigate']);
export const STEP_REQUEST_WINDOW_MS = 1000;

/**
 * Adımdan sonraki 1 sn içinde (ve bir sonraki adımdan önce) başlayan istekler o adıma bağlanır; bekleme, adımdan
 * en geç biten isteğe kadardır. Sezgiseldir: raporda "adımdan sonra başlayan istekler" denir, nedensellik iddia edilmez.
 */
export function computeStepWaits(
  steps: ReadonlyArray<{ id: string; timestamp: string; action: string }>,
  requests: ReadonlyArray<RequestTiming>,
  thresholds: ResolvedPerformanceThresholds,
  limit = MAX_PERFORMANCE_ITEMS,
): StepWait[] {
  const timed = steps
    .map((s) => ({ ...s, t: Date.parse(s.timestamp) }))
    .filter((s) => Number.isFinite(s.t))
    .sort((a, b) => a.t - b.t);
  const starts = requests
    .map((r) => ({ r, t: Date.parse(r.timestamp) }))
    .filter((x): x is { r: RequestTiming & { durationMs: number }; t: number } => Number.isFinite(x.t) && typeof x.r.durationMs === 'number');

  const waits: StepWait[] = [];
  timed.forEach((step, i) => {
    if (!WAITING_ACTIONS.has(step.action)) return;
    const next = timed[i + 1]?.t ?? Infinity;
    const end = Math.min(step.t + STEP_REQUEST_WINDOW_MS, next);
    const linked = starts.filter((x) => x.t >= step.t && x.t <= end && x.t < next);
    if (linked.length === 0) return;
    const waitMs = Math.round(Math.max(...linked.map((x) => x.t + x.r.durationMs)) - step.t);
    if (waitMs <= thresholds.requestMs.good) return;
    const slowest = linked.reduce((a, b) => (b.r.durationMs > a.r.durationMs ? b : a));
    waits.push({ stepId: step.id, waitMs, requestCount: linked.length, slowestRequestId: slowest.r.id });
  });
  return waits.sort((a, b) => b.waitMs - a.waitMs).slice(0, limit);
}

// ── Özet (rapor, Jira ve AI aynı satırları kullanır) ─────────────────────────

export function formatDurationTr(value: number): string {
  const rounded = Math.round(value);
  if (rounded < 1000) return `${rounded} ms`;
  return `${(rounded / 1000).toFixed(1).replace('.', ',')} sn`;
}

const formatCls = (value: number) => value.toFixed(2).replace('.', ',');
const RATING_ORDER: Record<PerformanceRating, number> = { good: 0, 'needs-improvement': 1, poor: 2 };
const worse = (a: PerformanceRating, b: PerformanceRating) => (RATING_ORDER[b] > RATING_ORDER[a] ? b : a);

export interface PerformanceSummaryLine {
  /** Kanıt kimliği (`perf-1`…): AI çıktısındaki evidenceRefs ile eşleşir. */
  id: string;
  kind: 'step-wait' | 'slow-request' | 'page';
  rating: PerformanceRating;
  text: string;
}

function pageRating(page: PageVitals, t: ResolvedPerformanceThresholds): PerformanceRating | undefined {
  const ratings = [
    page.lcpMs !== undefined ? ratePerformance('lcpMs', page.lcpMs, t) : undefined,
    page.cls !== undefined ? ratePerformance('cls', page.cls, t) : undefined,
    page.inpMs !== undefined ? ratePerformance('inpMs', page.inpMs, t) : undefined,
  ].filter((r): r is PerformanceRating => r !== undefined);
  return ratings.length ? ratings.reduce(worse) : undefined;
}

function pageText(page: PageVitals): string | undefined {
  const parts = [
    page.lcpMs !== undefined ? `LCP ${formatDurationTr(page.lcpMs)}` : undefined,
    page.cls !== undefined ? `CLS ${formatCls(page.cls)}` : undefined,
    page.inpMs !== undefined ? `INP ${formatDurationTr(page.inpMs)}` : undefined,
  ].filter(Boolean);
  return parts.length ? `Sayfa ${page.url}: ${parts.join(', ')}` : undefined;
}

export const MAX_PERFORMANCE_SUMMARY_LINES = 5;

/**
 * En fazla 5 satır: en uzun adım beklemesi, en yavaş istek, sonra sayfalar (en kötüden). Yalnızca iyi olmayan
 * bekleme ve istekler yazılır; sayfa ölçümü bağlam olduğu için iyi olsa da yazılır.
 */
export function summarizePerformance(
  perf: PerformanceEvidence,
  thresholds: ResolvedPerformanceThresholds,
  stepLabels: ReadonlyMap<string, string> = new Map(),
): PerformanceSummaryLine[] {
  const lines: Omit<PerformanceSummaryLine, 'id'>[] = [];
  const wait = perf.stepWaits[0];
  if (wait) {
    const label = stepLabels.get(wait.stepId);
    // Etiket çoğu zaman kendi tırnağını taşır ("Öde" öğesine tıklandı): yeniden tırnağa alınmaz
    const subject = label ? `${label}; ardından` : 'Bir adımdan sonra';
    lines.push({
      kind: 'step-wait',
      rating: ratePerformance('requestMs', wait.waitMs, thresholds),
      text: `${subject} ${formatDurationTr(wait.waitMs)} bekleme (${wait.requestCount} istek)`,
    });
  }
  const slow = perf.slowRequests[0];
  if (slow) {
    lines.push({
      kind: 'slow-request',
      rating: ratePerformance('requestMs', slow.durationMs, thresholds),
      text: `En yavaş istek: ${slow.method} ${slow.url} ${formatDurationTr(slow.durationMs)}`,
    });
  }
  const pages = perf.pages
    .map((page) => ({ rating: pageRating(page, thresholds), text: pageText(page) }))
    .filter((p): p is { rating: PerformanceRating; text: string } => p.rating !== undefined && p.text !== undefined)
    .sort((a, b) => RATING_ORDER[b.rating] - RATING_ORDER[a.rating]);
  for (const page of pages) lines.push({ kind: 'page', ...page });
  return lines.slice(0, MAX_PERFORMANCE_SUMMARY_LINES).map((line, i) => ({ id: `perf-${i + 1}`, ...line }));
}

/** "Kötü" derecedeki kalem sayısı (adım beklemesi, yavaş istek, sayfa): grup rozeti ve varsayılan seçim için. */
export function countPoorPerformance(perf: PerformanceEvidence, thresholds: ResolvedPerformanceThresholds): number {
  return (
    perf.stepWaits.filter((w) => ratePerformance('requestMs', w.waitMs, thresholds) === 'poor').length +
    perf.slowRequests.filter((r) => ratePerformance('requestMs', r.durationMs, thresholds) === 'poor').length +
    perf.pages.filter((p) => pageRating(p, thresholds) === 'poor').length
  );
}

export function hasPerformanceEvidence(perf: PerformanceEvidence | undefined): perf is PerformanceEvidence {
  return Boolean(perf && (perf.pages.length || perf.slowRequests.length || perf.stepWaits.length));
}

/** Aynı belge yeniden raporlarsa yerinde güncellenir; sınır aşılınca en eski belge düşer. */
export function upsertPageVitals(pages: ReadonlyArray<PageVitals>, page: PageVitals): PageVitals[] {
  const rest = pages.filter((p) => p.id !== page.id);
  return [...rest, page].slice(-MAX_PERFORMANCE_PAGES);
}

/**
 * Paketin performans alanı: ölçüm yoksa `undefined` (eski paketlerle aynı görünür). İstek süreleri oturumdaki
 * süre halkasından gelir; canlı istek listesi yalnızca son 50 isteği tuttuğu için oradan hesaplanmaz.
 */
export function buildPerformanceEvidence(input: {
  pages: ReadonlyArray<PageVitals>;
  steps: ReadonlyArray<{ id: string; timestamp: string; action: string }>;
  requests: ReadonlyArray<RequestTiming>;
  /** Ekip eşiği (yoksa varsayılan): kanıtla birlikte saklanır. */
  thresholds?: PerformanceThresholds | undefined;
}): PerformanceEvidence | undefined {
  const resolved = resolvePerformanceThresholds(input.thresholds);
  const perf: PerformanceEvidence = {
    pages: input.pages.slice(-MAX_PERFORMANCE_PAGES),
    slowRequests: pickSlowRequests(input.requests, resolved),
    stepWaits: computeStepWaits(input.steps, input.requests, resolved),
    ...(input.thresholds ? { thresholds: input.thresholds } : {}),
  };
  return hasPerformanceEvidence(perf) ? perf : undefined;
}

export const MAX_REQUEST_TIMINGS = 300;

export function pushRequestTiming(timings: ReadonlyArray<RequestTiming>, timing: RequestTiming): RequestTiming[] {
  return [...timings, timing].slice(-MAX_REQUEST_TIMINGS);
}
