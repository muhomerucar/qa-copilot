import { DEFAULT_IGNORED_DOMAINS, DEFAULT_IGNORED_EXTENSIONS } from './noise-filter.js';
import { z } from 'zod';
import { PerformanceThresholdsSchema, type PerformanceThresholds } from './performance.js';

/**
 * Takımın `team-config.json` > `capture` ayarlarının çalışma zamanında kullanılan, doğrulanmış hali.
 * Eklenti arka planı (service worker) team-config'e doğrudan erişemez; bu yapı chrome.storage.local'a
 * yansıtılır ve olay işlenirken okunur.
 */
export interface CaptureSettings {
  ringBufferSteps: number;
  ringBufferErrors: number;
  ignoredDomains: string[];
  ignoredExtensions: string[];
  /** İzin listesi (bkz. NoiseFilterOptions.trackedEndpoints). Boş = tüm servisler izlenir. */
  trackedEndpoints: string[];
  /** İzleme listesinin uygulanıp uygulanmayacağı; kapalıyken liste saklanır ama kısıt yoktur. */
  trackedEndpointsEnabled: boolean;
  /** Performans eşikleri (team-config → capture.performance); yoksa varsayılanlar. */
  performance?: PerformanceThresholds;
}

/** Filtreye verilecek etkin izleme listesi: anahtar kapalıysa boş (kısıt yok). */
export function effectiveTrackedEndpoints(settings: Pick<CaptureSettings, 'trackedEndpoints' | 'trackedEndpointsEnabled'>): string[] {
  return settings.trackedEndpointsEnabled ? settings.trackedEndpoints : [];
}

export const DEFAULT_CAPTURE_SETTINGS: CaptureSettings = {
  ringBufferSteps: 50,
  ringBufferErrors: 30,
  ignoredDomains: [...DEFAULT_IGNORED_DOMAINS],
  ignoredExtensions: [...DEFAULT_IGNORED_EXTENSIONS],
  trackedEndpoints: [],
  trackedEndpointsEnabled: false,
};

const LIMITS = { steps: { max: 500 }, errors: { max: 200 }, listMax: 200, itemMax: 100, endpointMax: 200 } as const;

function resolveCount(value: unknown, fallback: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const n = Math.trunc(value);
  return n < 1 ? fallback : Math.min(n, max);
}

function resolveList(
  value: unknown,
  fallback: string[],
  normalize: (s: string) => string,
  itemMax: number = LIMITS.itemMax,
): string[] {
  if (!Array.isArray(value)) return [...fallback];
  const out: string[] = [];
  for (const item of value) {
    if (out.length >= LIMITS.listMax) break;
    if (typeof item !== 'string') continue;
    const cleaned = normalize(item.trim());
    if (cleaned.length === 0 || cleaned.length > itemMax) continue;
    out.push(cleaned);
  }
  return out;
}

function resolvePerformance(value: unknown): { performance?: PerformanceThresholds } {
  const parsed = PerformanceThresholdsSchema.safeParse(value);
  return parsed.success ? { performance: parsed.data } : {};
}

/** Güvenilmeyen girdiyi (saklanan JSON, team-config) sınırlı ve tutarlı CaptureSettings'e çevirir. */
export function resolveCaptureSettings(raw: unknown): CaptureSettings {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ...DEFAULT_CAPTURE_SETTINGS,
      ignoredDomains: [...DEFAULT_CAPTURE_SETTINGS.ignoredDomains],
      ignoredExtensions: [...DEFAULT_CAPTURE_SETTINGS.ignoredExtensions],
      trackedEndpoints: [...DEFAULT_CAPTURE_SETTINGS.trackedEndpoints],
    };
  }
  const r = raw as Record<string, unknown>;
  return {
    ringBufferSteps: resolveCount(r.ringBufferSteps, DEFAULT_CAPTURE_SETTINGS.ringBufferSteps, LIMITS.steps.max),
    ringBufferErrors: resolveCount(r.ringBufferErrors, DEFAULT_CAPTURE_SETTINGS.ringBufferErrors, LIMITS.errors.max),
    // Boş liste bilinçli bir tercihtir: hiçbir şey elenmez
    ignoredDomains: resolveList(r.ignoredDomains, DEFAULT_CAPTURE_SETTINGS.ignoredDomains, (s) => s.toLowerCase()),
    ignoredExtensions: resolveList(r.ignoredExtensions, DEFAULT_CAPTURE_SETTINGS.ignoredExtensions, (s) => {
      const lower = s.toLowerCase();
      return lower.length === 0 ? lower : lower.startsWith('.') ? lower : `.${lower}`;
    }),
    ...resolvePerformance(r.performance),
    trackedEndpoints: resolveList(
      r.trackedEndpoints,
      DEFAULT_CAPTURE_SETTINGS.trackedEndpoints,
      (s) => s.toLowerCase(),
      LIMITS.endpointMax,
    ),
    // Yalnızca açık `true` etkinleştirir; bozuk/eksik değer güvenli tarafta (kapalı) kalır
    trackedEndpointsEnabled: r.trackedEndpointsEnabled === true,
  };
}
