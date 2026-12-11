import { z } from 'zod';
import { computeCls, computeInp, DurationMsSchema, type PageVitals } from './performance.js';

// Yalnız arka plan çalıştırır; ayrı dosyada durduğu için yan panelin paketine girmez.

// ── Sayfadan gelen ham rapor (eklenti: perf-observer → content → arka plan) ──

export const MAX_PAGE_VITALS_ENTRIES = 300;

/** Sayfa betiği ham kaymaları ve etkileşimleri yollar; CLS ve INP arka planda bu saf fonksiyonlarla hesaplanır. */
export const PageVitalsReportSchema = z
  .object({
    pageId: z.string().regex(/^page-[a-z0-9-]{1,40}$/),
    url: z.string().min(1).max(2048),
    ttfbMs: DurationMsSchema.optional(),
    domContentLoadedMs: DurationMsSchema.optional(),
    loadMs: DurationMsSchema.optional(),
    lcpMs: DurationMsSchema.optional(),
    lcpElement: z.string().min(1).max(120).optional(),
    shifts: z
      .array(z.object({ startTime: DurationMsSchema, value: z.number().finite().nonnegative().max(100), hadRecentInput: z.literal(true).optional() }).strict())
      .max(MAX_PAGE_VITALS_ENTRIES),
    interactions: z
      .array(z.object({ interactionId: z.number().int().positive(), duration: DurationMsSchema }).strict())
      .max(MAX_PAGE_VITALS_ENTRIES),
  })
  .strict();
export type PageVitalsReport = z.infer<typeof PageVitalsReportSchema>;

export function pageVitalsFromReport(report: PageVitalsReport, capturedAt: string): PageVitals {
  const inp = computeInp(report.interactions);
  return {
    id: report.pageId,
    url: report.url,
    capturedAt,
    ...(report.ttfbMs !== undefined ? { ttfbMs: report.ttfbMs } : {}),
    ...(report.domContentLoadedMs !== undefined ? { domContentLoadedMs: report.domContentLoadedMs } : {}),
    ...(report.loadMs !== undefined ? { loadMs: report.loadMs } : {}),
    ...(report.lcpMs !== undefined ? { lcpMs: report.lcpMs } : {}),
    ...(report.lcpElement !== undefined ? { lcpElement: report.lcpElement } : {}),
    cls: Math.round(computeCls(report.shifts) * 1000) / 1000,
    ...(inp !== undefined ? { inpMs: inp } : {}),
  };
}
