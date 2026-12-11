import { describe, expect, it } from 'vitest';
import type { EvidenceBundle, PerformanceEvidence } from '@qa-copilot/core';
import { redactEvidenceBundle } from '@qa-copilot/redaction';
import {
  ModelBugDraftSchema,
  buildDraftFromBundle,
  formatJiraCloudAdf,
  formatJiraCloudMarkdown,
  formatJiraWikiMarkup,
  formatPlainText,
  formatStandardMarkdown,
  performanceReportLines,
} from '../index.js';

const T = '2026-12-10T10:00:00.000Z';
const slow: PerformanceEvidence = {
  pages: [{ id: 'page-1', url: 'https://shop.test/odeme', capturedAt: T, lcpMs: 4800, cls: 0.02, inpMs: 180 }],
  slowRequests: [{ id: 'r1', method: 'POST', url: 'https://shop.test/api/odeme', status: 200, durationMs: 6100, timestamp: T }],
  stepWaits: [{ stepId: 's1', waitMs: 6300, requestCount: 2, slowestRequestId: 'r1' }],
};

function bundle(extra: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return {
    id: 'b-perf', createdAt: T, channel: 'web', environment: { platform: 'web', url: 'https://shop.test/odeme' },
    steps: [{ id: 's1', timestamp: T, action: 'click', label: 'Ödemeyi tamamla düğmesine tıklandı' }],
    networkErrors: [], consoleErrors: [], files: [], noiseFilteredCount: 0, ...extra,
  };
}

function draftOf(b: EvidenceBundle) {
  const { sanitized, report } = redactEvidenceBundle(b);
  return buildDraftFromBundle(sanitized, report);
}

describe('performans: rapor ve Jira bölümü (docs/15)', () => {
  it('hata yokken kötü performans varsa yerel taslak "Performans" türünü önerir ve en kötü kalemi yazar', () => {
    const draft = draftOf(bundle({ performance: slow }));
    expect(draft.findingCategory).toBe('performance');
    expect(draft.actualResult).toContain('6,3 sn bekleme');
    expect(draft.expectedResult).toMatch(/kabul edilebilir sürede/);
    expect(draft.evidenceRefs).toEqual(expect.arrayContaining(['perf-1', 'perf-2', 'perf-3']));
    expect(draft.performanceLines).toEqual([
      'kötü: Ödemeyi tamamla düğmesine tıklandı; ardından 6,3 sn bekleme (2 istek)',
      'kötü: En yavaş istek: POST https://shop.test/api/odeme 6,1 sn',
      'kötü: Sayfa https://shop.test/odeme: LCP 4,8 sn, CLS 0,02, INP 180 ms',
    ]);
  });

  it('ağ hatası varsa tür ağ hatasından gelir; performans yine ayrı bölümde durur', () => {
    const draft = draftOf(bundle({
      performance: slow,
      networkErrors: [{ id: 'n1', timestamp: T, method: 'POST', url: 'https://shop.test/api/odeme', status: 500 }],
    }));
    expect(draft.findingCategory).toBe('functional');
    expect(draft.performanceLines).toHaveLength(3);
  });

  it('negatif: performans seçilmediyse ya da eşiği aşan yoksa tür değişmez, bölüm boş kalır', () => {
    expect(draftOf(bundle()).findingCategory).toBe('functional');
    expect(draftOf(bundle())).not.toHaveProperty('performanceLines');
    const calm = draftOf(bundle({ performance: { pages: [{ id: 'page-1', url: 'https://shop.test/', capturedAt: T, lcpMs: 1200 }], slowRequests: [], stepWaits: [] } }));
    expect(calm.findingCategory).toBe('functional');
    expect(calm.performanceLines).toEqual(['iyi: Sayfa https://shop.test/: LCP 1,2 sn']);
  });

  it('kanıtla taşınan ekip eşiği dereceyi değiştirir (Yakala ekranıyla aynı karar)', () => {
    const lenient = { ...slow, thresholds: { slowRequestMs: 10000 } };
    expect(performanceReportLines(bundle({ performance: lenient }))[0]).toMatch(/^iyileştirilmeli: /);
  });

  it('Wiki, Cloud Markdown, ADF ve genel Markdown aynı başlıkla aynı satırları yazar', () => {
    const draft = draftOf(bundle({ performance: slow }));
    const title = 'Performans (bu oturumda, bu makinede ölçüldü)';
    const wiki = formatJiraWikiMarkup(draft);
    expect(wiki).toContain(`h3. ${title}`);
    expect(wiki).toContain('* kötü: En yavaş istek: POST https://shop.test/api/odeme 6,1 sn');
    expect(formatJiraCloudMarkdown(draft)).toContain(`### ${title}`);
    expect(formatStandardMarkdown(draft)).toContain(`### ${title}`);
    expect(JSON.stringify(formatJiraCloudAdf(draft))).toContain('6,3 sn bekleme');
    expect(formatJiraWikiMarkup(draftOf(bundle()))).not.toContain(title);
  });

  it('düz metin kopyası ölçümleri taşır; ölçüm yoksa bölüm açılmaz', () => {
    const text = formatPlainText(draftOf(bundle({ performance: slow })));
    expect(text).toContain('PERFORMANS (BU OTURUMDA, BU MAKİNEDE ÖLÇÜLDÜ)\n- kötü: Ödemeyi tamamla');
    expect(text).toContain('- kötü: En yavaş istek: POST https://shop.test/api/odeme 6,1 sn');
    expect(formatPlainText(draftOf(bundle()))).not.toContain('PERFORMANS');
  });

  it('model performans satırı yazamaz (yanıt şeması bu alanı tanımaz)', () => {
    expect(Object.keys(ModelBugDraftSchema.shape)).not.toContain('performanceLines');
  });
});
