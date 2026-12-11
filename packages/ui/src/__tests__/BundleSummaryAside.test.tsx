// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BundleSummaryAside, type BundleSummaryAsideProps } from '../components/BundleSummaryAside.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

function renderAside(over: Partial<BundleSummaryAsideProps> = {}) {
  const props: BundleSummaryAsideProps = {
    bundle: createSampleEvidenceBundle('data:image/png;base64,AAAA'),
    step: 3,
    privacyReview: 'done',
    selectedCount: 4,
    categoryCount: 6,
    activeErrorCount: 2,
    totalRedactions: 4,
    screenshotCount: 1,
    totalBlurredAreas: 0,
    ...over,
  };
  render(<BundleSummaryAside {...props} />);
  return within(screen.getByRole('complementary', { name: 'Paket özeti' }));
}

describe('BundleSummaryAside — ürün vaadi vitrini ve başarı anı', () => {
  it('sayılar değişince yerine oturur (bir kez); ilk görünüşte ve aynı değerde oynamaz', () => {
    const base: BundleSummaryAsideProps = {
      bundle: createSampleEvidenceBundle('data:image/png;base64,AAAA'),
      step: 1,
      privacyReview: 'pending',
      selectedCount: 4,
      categoryCount: 6,
      activeErrorCount: 2,
      totalRedactions: 4,
      screenshotCount: 1,
      totalBlurredAreas: 0,
    };
    const { rerender } = render(<BundleSummaryAside {...base} />);
    const aside = within(screen.getByRole('complementary', { name: 'Paket özeti' }));
    expect(aside.getByText('4', { selector: '.qc-summary-figure' })).not.toHaveClass('qc-bump');
    expect(document.querySelectorAll('.qc-bump')).toHaveLength(0);

    // Testçi bir kanıtı çıkarır ve görselde iki alan gizler: üç sayı da değişir
    rerender(<BundleSummaryAside {...base} totalRedactions={3} selectedCount={3} totalBlurredAreas={2} />);
    expect(aside.getByText('3', { selector: '.qc-summary-figure' })).toHaveClass('qc-bump');
    // Sayı ayrı öğede oynar; satır yine bütün okunur
    const row = (text: string) => aside.getByText((_, el) => el?.tagName === 'SPAN' && el.textContent === text);
    expect(row('3/6 kategori')).toBeInTheDocument();
    expect(row('2 alan')).toBeInTheDocument();
    expect(document.querySelectorAll('.qc-bump')).toHaveLength(3);

    // Aynı değerlerle yeniden çizim yeniden oynatmaz (öğe yenilenmez)
    const figure = aside.getByText('3', { selector: '.qc-summary-figure' });
    rerender(<BundleSummaryAside {...base} totalRedactions={3} selectedCount={3} totalBlurredAreas={2} step={2} />);
    expect(aside.getByText('3', { selector: '.qc-summary-figure' })).toBe(figure);
  });

  it('maskelenen veri sayısı tek büyük rakam olarak öne çıkar; aynı bilgi satır olarak tekrarlanmaz', () => {
    const aside = renderAside({ totalRedactions: 4 });
    expect(aside.getByText('4', { selector: '.qc-summary-figure' })).toBeInTheDocument();
    expect(aside.getByText('hassas veri yerelde maskelendi')).toBeInTheDocument();
    expect(aside.queryByText('Maskelenen veri')).toBeNull();
  });

  it('hiç hassas veri yoksa yanlış güvence verilmez: "maskelendi" denmez, neden söylenir', () => {
    const aside = renderAside({ totalRedactions: 0 });
    expect(aside.getByText('0', { selector: '.qc-summary-figure' })).toBeInTheDocument();
    expect(aside.getByText('maskelenecek hassas veri bulunmadı')).toBeInTheDocument();
    expect(aside.queryByText('hassas veri yerelde maskelendi')).toBeNull();
  });

  it('durum satırı adıma göre değişir; Adım 3\'te kopyalama sonrası başarı mesajı gösterilir', () => {
    const { unmount } = render(<div />);
    unmount();
    expect(renderAside({ step: 1 }).getByText('Sıradaki: Gizlilik kontrolü')).toBeInTheDocument();
    cleanup();
    expect(renderAside({ step: 2 }).getByText('Sıradaki: Bulgu kaydını oluştur')).toBeInTheDocument();
    cleanup();
    expect(renderAside({ step: 3 }).getByText('Kopyalamaya veya .zip indirmeye hazır')).toBeInTheDocument();
    cleanup();
    const copied = renderAside({ step: 3, reportCopied: true });
    expect(copied.getByText('Rapor panoya kopyalandı')).toBeInTheDocument();
    expect(copied.queryByText('Kopyalamaya veya .zip indirmeye hazır')).toBeNull();
  });

  it('Adım 3\'te gizlilik kontrolü yapılmadıysa "hazır" denmez; uyarıyı yinelemeden sıradaki adımı söyler', () => {
    const pending = renderAside({ step: 3, privacyReview: 'pending' });
    expect(pending.getByText('Sıradaki: Gizlilik kontrolü')).toBeInTheDocument();
    expect(pending.queryByText('Kopyalamaya veya .zip indirmeye hazır')).toBeNull();
    cleanup();
    const stale = renderAside({ step: 3, privacyReview: 'stale' });
    expect(stale.getByText('Sıradaki: Gizlilik kontrolünü yenile')).toBeInTheDocument();
  });

  it('kopyalama mesajı yalnızca Adım 3\'te geçerlidir (eski bayrak başka adımda sızmaz)', () => {
    const aside = renderAside({ step: 2, reportCopied: true });
    expect(aside.queryByText('Rapor panoya kopyalandı')).toBeNull();
    expect(aside.getByText('Sıradaki: Bulgu kaydını oluştur')).toBeInTheDocument();
  });
});
