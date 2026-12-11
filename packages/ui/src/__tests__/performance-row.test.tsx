// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_PERFORMANCE_THRESHOLDS, type PerformanceEvidence } from '@qa-copilot/core';
import { PerformanceRow, isPerformanceSelected } from '../components/PerformanceRow.js';
import { reviewScopeKey } from '../review-scope.js';

const T = '2026-12-10T10:00:00.000Z';
const slow: PerformanceEvidence = {
  pages: [{ id: 'page-1', url: 'https://shop.test/odeme', capturedAt: T, lcpMs: 4800, cls: 0.02, inpMs: 180 }],
  slowRequests: [{ id: 'r1', method: 'POST', url: 'https://shop.test/api/odeme', status: 200, durationMs: 6100, timestamp: T }],
  stepWaits: [{ stepId: 's1', waitMs: 6300, requestCount: 2, slowestRequestId: 'r1' }],
};
const calm: PerformanceEvidence = {
  pages: [{ id: 'page-1', url: 'https://shop.test/', capturedAt: T, lcpMs: 1200, cls: 0 }],
  slowRequests: [],
  stepWaits: [],
};

describe('isPerformanceSelected — varsayılan seçim', () => {
  it('kötü kalem varsa kendiliğinden seçili, yoksa değil; açık tercih önce gelir; ölçüm yoksa hiç', () => {
    expect(isPerformanceSelected({}, slow, DEFAULT_PERFORMANCE_THRESHOLDS)).toBe(true);
    expect(isPerformanceSelected({}, calm, DEFAULT_PERFORMANCE_THRESHOLDS)).toBe(false);
    expect(isPerformanceSelected({ performance: false }, slow, DEFAULT_PERFORMANCE_THRESHOLDS)).toBe(false);
    expect(isPerformanceSelected({ performance: true }, calm, DEFAULT_PERFORMANCE_THRESHOLDS)).toBe(true);
    expect(isPerformanceSelected({ performance: true }, undefined, DEFAULT_PERFORMANCE_THRESHOLDS)).toBe(false);
  });
});

describe('PerformanceRow — Yakala adımındaki kanıt satırı', () => {
  afterEach(cleanup);
  const props = {
    steps: [{ id: 's1', timestamp: T, action: 'click' as const, label: 'Ödemeyi tamamla düğmesine tıklandı' }],
    thresholds: DEFAULT_PERFORMANCE_THRESHOLDS,
    onRowClick: vi.fn(),
  };

  it('yavaşlık sayısını söyler; İncele dereceli satırları açar, "kötü" hata tonunda', async () => {
    const onExpandedChange = vi.fn();
    const { rerender } = render(
      <PerformanceRow {...props} perf={slow} selected onSelectedChange={vi.fn()} expanded={false} onExpandedChange={onExpandedChange} />,
    );
    expect(screen.getByText('3 yavaşlık bulundu')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Performans/ })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Performans ölçümlerini incele' }));
    expect(onExpandedChange).toHaveBeenCalledWith(true);

    rerender(<PerformanceRow {...props} perf={slow} selected onSelectedChange={vi.fn()} expanded onExpandedChange={onExpandedChange} />);
    const list = screen.getByRole('list', { name: 'Performans ölçümleri' });
    expect(list).toHaveTextContent('Ödemeyi tamamla düğmesine tıklandı; ardından 6,3 sn bekleme (2 istek)');
    expect(list).toHaveTextContent('LCP 4,8 sn, CLS 0,02, INP 180 ms');
    const badges = screen.getAllByText('kötü');
    expect(badges).toHaveLength(3);
    for (const badge of badges) expect(badge).toHaveClass('is-danger');
  });

  it('birden çok yavaş istek varsa hepsi derecesiyle listelenir', async () => {
    const perf = { ...slow, slowRequests: [...slow.slowRequests, { ...slow.slowRequests[0]!, id: 'r2', method: 'GET', url: 'https://shop.test/api/sepet', durationMs: 2500 }] };
    render(<PerformanceRow {...props} perf={perf} selected onSelectedChange={vi.fn()} expanded onExpandedChange={vi.fn()} />);
    await userEvent.click(screen.getByText('Yavaş istekler (2)'));
    const list = screen.getByRole('list', { name: 'Yavaş istekler' });
    expect(list).toHaveTextContent('GET https://shop.test/api/sepet 2,5 sn');
    expect(list.querySelectorAll('li')).toHaveLength(2);
  });

  it('eşiği aşan yoksa sakin dille söyler; işaret testçinin seçimini değiştirir', async () => {
    const onSelectedChange = vi.fn();
    render(<PerformanceRow {...props} perf={calm} selected={false} onSelectedChange={onSelectedChange} expanded={false} onExpandedChange={vi.fn()} />);
    expect(screen.getByText('Ölçüldü; eşiği aşan yavaşlık yok')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /Performans/ }));
    expect(onSelectedChange).toHaveBeenCalledWith(true);
  });
});

describe('reviewScopeKey — performans', () => {
  const base = { id: 'b', files: [], steps: [], networkErrors: [], consoleErrors: [] };
  const ALL = { screenshot: true, errors: true, steps: true, files: true };
  it('ölçümsüz pakette anahtar değişmez; ölçümlü pakette etkin seçim anahtara girer', () => {
    expect(reviewScopeKey(base, ALL, true)).toBe(reviewScopeKey(base, ALL, false));
    const withPerf = { ...base, performance: slow };
    expect(reviewScopeKey(withPerf, ALL, true)).not.toBe(reviewScopeKey(withPerf, ALL, false));
    // Kendiliğinden seçili ile açıkça seçili aynı kapsamdır
    expect(reviewScopeKey(withPerf, ALL, true)).toBe(reviewScopeKey(withPerf, { ...ALL, performance: true }, true));
  });
});
