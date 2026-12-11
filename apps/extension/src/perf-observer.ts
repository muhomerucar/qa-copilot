/**
 * MAIN world performans gözlemcisi (docs/15). Yalnızca kayıt başlatılan sekmeye enjekte edilir.
 *
 * - Pasiftir: sayfanın hiçbir işlevini sarmalamaz, olay durdurmaz; tarayıcının kendi ölçümlerini okur.
 * - `buffered: true`: kayıt sayfa yüklendikten sonra başlasa da o sayfanın LCP'si ve yükleme aşamaları okunur.
 * - Sayfa metni ve alan değeri okunmaz. LCP öğesi yalnızca etiket + id / data-testid ile tanımlanır, 6+ hane maskelenir.
 * - Oturum işareti (`__qaCopilotCapture`) yoksa hiçbir şey yayınlamaz: kayıt bitince susar.
 * - Ham kayma ve etkileşimleri yollar; CLS ve INP arka planda çekirdekteki saf fonksiyonlarla hesaplanır
 *   (çekirdek buraya alınmaz: zod enjekte edilen betiği şişirir).
 */
import { PAGE_BRIDGE_EVENT } from './messages.js';

interface Report {
  pageId: string;
  url: string;
  ttfbMs?: number;
  domContentLoadedMs?: number;
  loadMs?: number;
  lcpMs?: number;
  lcpElement?: string;
  shifts: Array<{ startTime: number; value: number; hadRecentInput?: true }>;
  interactions: Array<{ interactionId: number; duration: number }>;
}

(() => {
  const w = window as unknown as { __qaCopilotPerfV2?: () => void; __qaCopilotCapture?: unknown };
  // Aynı belgeye yeniden enjekte (aynı sekmede yeni kayıt): gözlemci ikinci kez kurulmaz, ölçüm yeni oturuma yeniden yollanır
  if (typeof w.__qaCopilotPerfV2 === 'function') {
    w.__qaCopilotPerfV2();
    return;
  }
  if (typeof PerformanceObserver !== 'function') return;

  // Sayfa sonradan bu nesneleri değiştirse de köprü kurulduğu andaki asıllarını kullanır
  const Event = CustomEvent;
  const dispatch = EventTarget.prototype.dispatchEvent;
  const stringify = JSON.stringify;
  const doc = document;
  const MAX_ENTRIES = 300;
  const FLUSH_MS = 1000;

  const active = () => Boolean(w.__qaCopilotCapture);
  const ms = (value: number) => Math.min(600_000, Math.max(0, Math.round(value)));
  const report: Report = {
    pageId: `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    url: location.href,
    shifts: [],
    interactions: [],
  };
  let dirty = false;
  let timer: number | undefined;

  const describe = (el: Element | null | undefined): string | undefined => {
    if (!el || typeof el.tagName !== 'string') return undefined;
    const testId = el.getAttribute('data-testid');
    const label = el.tagName.toLowerCase() + (el.id ? `#${el.id}` : testId ? `[data-testid="${testId}"]` : '');
    return label.replace(/\d{6,}/g, '#').slice(0, 120);
  };

  const flush = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (!dirty || !active()) return;
    dirty = false;
    try {
      dispatch.call(doc, new Event(PAGE_BRIDGE_EVENT, { detail: stringify({ kind: 'PAGE_VITALS', payload: report }) }));
    } catch {
      // Köprü yayınlanamazsa ölçüm sayfayı etkilemeden düşer
    }
  };
  // İlk yayın gecikmeli: içerik betiği dinleyicisini bu betikten sonra kurar
  const schedule = () => {
    dirty = true;
    if (timer === undefined) timer = setTimeout(flush, FLUSH_MS) as unknown as number;
  };

  const observe = (type: string, handle: (entries: PerformanceEntryList) => void, extra: Record<string, unknown> = {}) => {
    try {
      new PerformanceObserver((list) => {
        try {
          handle(list.getEntries());
          schedule();
        } catch {
          // Tek bir bozuk girdi diğer ölçümleri durdurmaz
        }
      }).observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
    } catch {
      // Tarayıcı bu türü desteklemiyorsa ölçülemedi sayılır
    }
  };

  observe('navigation', (entries) => {
    const nav = entries[entries.length - 1] as PerformanceNavigationTiming | undefined;
    if (!nav) return;
    if (nav.responseStart > 0) report.ttfbMs = ms(nav.responseStart);
    if (nav.domContentLoadedEventEnd > 0) report.domContentLoadedMs = ms(nav.domContentLoadedEventEnd);
    if (nav.loadEventEnd > 0) report.loadMs = ms(nav.loadEventEnd);
  });

  observe('largest-contentful-paint', (entries) => {
    const last = entries[entries.length - 1] as (PerformanceEntry & { element?: Element | null }) | undefined;
    if (!last) return;
    report.lcpMs = ms(last.startTime);
    const element = describe(last.element);
    if (element) report.lcpElement = element;
  });

  observe('layout-shift', (entries) => {
    for (const entry of entries as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) {
      if (report.shifts.length >= MAX_ENTRIES) break;
      if (!Number.isFinite(entry.value) || entry.value < 0) continue;
      report.shifts.push({
        startTime: ms(entry.startTime),
        value: Math.min(100, entry.value),
        ...(entry.hadRecentInput ? { hadRecentInput: true as const } : {}),
      });
    }
  });

  observe('event', (entries) => {
    for (const entry of entries as Array<PerformanceEntry & { interactionId?: number }>) {
      if (report.interactions.length >= MAX_ENTRIES) break;
      if (entry.interactionId) report.interactions.push({ interactionId: entry.interactionId, duration: ms(entry.duration) });
    }
  }, { durationThreshold: 40 });

  w.__qaCopilotPerfV2 = schedule;

  // Sayfadan ayrılırken bekleyen ölçüm hemen yollanır
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') flush();
  });
  addEventListener('pagehide', flush);
})();
