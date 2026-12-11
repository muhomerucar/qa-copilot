// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countMaskedValues, redactEvidenceBundle } from '@qa-copilot/redaction';
import type { EvidenceFile } from '@qa-copilot/core';
import userEvent from '@testing-library/user-event';
import { PrivacyReviewStep, type PrivacyReviewStepProps } from '../components/PrivacyReviewStep.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

function props(blurred: number): PrivacyReviewStepProps {
  const bundle = createSampleEvidenceBundle('data:image/png;base64,AAAA');
  const { sanitized, report } = redactEvidenceBundle(bundle, {});
  const shots = bundle.files.filter((f) => f.kind === 'screenshot') as EvidenceFile[];
  return {
    report,
    maskedBundle: sanitized,
    totalRedactions: countMaskedValues(report),
    screenshotFiles: shots.map((f) => ({ ...f, blurredAreasCount: blurred })),
    screenshotSelected: true,
    totalBlurredAreas: blurred,
    redactionCategoryFilter: null,
    onCategoryFilterChange: vi.fn(),
    onBlurTarget: vi.fn(),
  };
}

const sentence = (re: RegExp) => screen.getByText((_, el) => el?.tagName === 'DIV' && re.test(el.textContent ?? ''));

describe('Kontrol Et: gizlenen alan sayısı değişince yerine oturur', () => {
  it('görselde alan gizlenince sayı bir kez oynar; cümle bütün okunur', () => {
    const { rerender } = render(<PrivacyReviewStep {...props(0)} />);
    expect(screen.getByText('Görselde gizlenen alan yok.')).toBeInTheDocument();
    expect(document.querySelectorAll('.qc-bump')).toHaveLength(0);

    rerender(<PrivacyReviewStep {...props(2)} />);
    const line = sentence(/^Görselde 2 alan kalıcı olarak gizlendi\.$/);
    expect(line.querySelector('.qc-bump')).toHaveTextContent('2');

    rerender(<PrivacyReviewStep {...props(3)} />);
    expect(sentence(/^Görselde 3 alan kalıcı olarak gizlendi\.$/).querySelector('.qc-bump')).toHaveTextContent('3');
  });

  it('adıma zaten gizlenmiş alanla girilince sayı oynamaz (olay yok)', () => {
    render(<PrivacyReviewStep {...props(2)} />);
    expect(sentence(/^Görselde 2 alan kalıcı olarak gizlendi\.$/).querySelector('.qc-bump')).toBeNull();
  });

  it('maskelenen veri sayısı cümlenin içinde sayı olarak durur; ilk görünüşte oynamaz', () => {
    const p = props(0);
    render(<PrivacyReviewStep {...p} />);
    const summary = screen.getByText((_, el) =>
      el?.tagName === 'SPAN' && el.textContent === `${p.totalRedactions} hassas veri yerelde güvenli etiketlere çevrildi.`,
    );
    expect(summary.querySelector('b')).toHaveTextContent(String(p.totalRedactions));
    expect(summary.querySelector('.qc-bump')).toBeNull();
  });
});

describe('Kontrol Et: yinelenen bulgu ve görsel önizlemesi', () => {
  it('100 istekte geçen aynı TCKN tek satırdır; ×100 ve geçtiği yerler görünür', async () => {
    const bundle = createSampleEvidenceBundle('data:image/png;base64,AAAA');
    bundle.networkErrors = [];
    bundle.steps = [];
    bundle.consoleErrors = Array.from({ length: 100 }, (_, i) => ({
      id: `c${i}`, timestamp: '2026-12-10T10:00:00.000Z', level: 'error' as const, message: 'Kimlik 10000000146 bulunamadı',
    }));
    bundle.consoleErrors.push({ id: 'c-mail', timestamp: '2026-12-10T10:00:00.000Z', level: 'error', message: 'ali@test.internal' });
    const { sanitized, report } = redactEvidenceBundle(bundle, {});
    expect(report.findings.filter((f) => f.category === 'TCKN')).toHaveLength(100);
    const { container } = render(<PrivacyReviewStep {...props(0)} report={report} maskedBundle={sanitized} totalRedactions={countMaskedValues(report)} />);
    const rows = [...container.querySelectorAll<HTMLElement>('.qc-list-row')].filter((row) => row.textContent?.includes('[REDACTED:TCKN_1]'));
    expect(rows).toHaveLength(1);
    expect(within(rows[0]!).getByLabelText('100 kez')).toHaveTextContent('×100');
    expect(screen.getByRole('button', { name: 'TCKN (1)' })).toBeVisible();
    await userEvent.click(within(rows[0]!).getByText('99 yerde daha'));
    expect(within(rows[0]!).getAllByRole('listitem')).toHaveLength(99);
  });

  it('kayıtta maskelenip gelen veri türüyle adlanır; etiket ikinci kez önizleme diye yazılmaz', () => {
    const bundle = createSampleEvidenceBundle('data:image/png;base64,AAAA');
    bundle.networkErrors = [];
    bundle.steps = [];
    bundle.consoleErrors = [{ id: 'c', timestamp: '2026-12-10T10:00:00.000Z', level: 'error', message: 'TCKN [REDACTED:TCKN_1] bulunamadı' }];
    const { sanitized, report } = redactEvidenceBundle(bundle, { reportPreviouslyMasked: true });
    const { container } = render(<PrivacyReviewStep {...props(0)} report={report} maskedBundle={sanitized} totalRedactions={countMaskedValues(report)} />);
    const row = [...container.querySelectorAll<HTMLElement>('.qc-list-row')].find((el) => el.textContent?.includes('[REDACTED:TCKN_1]'))!;
    expect(within(row).getByText('TCKN')).toBeVisible();
    expect(row).not.toHaveTextContent('Daha önce maskelenmiş');
    expect(row).not.toHaveTextContent('Önizleme');
  });

  it('negatif: iki farklı e-posta ayrı satırda kalır', () => {
    const bundle = createSampleEvidenceBundle('data:image/png;base64,AAAA');
    bundle.networkErrors = [];
    bundle.steps = [];
    bundle.consoleErrors = ['ali@test.internal', 'veli@test.internal'].map((message, i) => ({
      id: `c${i}`, timestamp: '2026-12-10T10:00:00.000Z', level: 'error' as const, message,
    }));
    const { sanitized, report } = redactEvidenceBundle(bundle, {});
    render(<PrivacyReviewStep {...props(0)} report={report} maskedBundle={sanitized} totalRedactions={countMaskedValues(report)} />);
    expect(screen.getByText('[REDACTED:EMAIL_1]', { selector: '.qc-pill' })).toBeVisible();
    expect(screen.getByText('[REDACTED:EMAIL_2]', { selector: '.qc-pill' })).toBeVisible();
  });

  it('tek ve çok görselde küçük önizleme vardır', () => {
    const p = props(0);
    const { container, rerender } = render(<PrivacyReviewStep {...p} />);
    expect(container.querySelectorAll('img.qc-thumb')).toHaveLength(1);
    const shot = p.screenshotFiles[0]!;
    rerender(<PrivacyReviewStep {...p} screenshotFiles={[shot, { ...shot, id: 'ikinci' }]} />);
    expect(container.querySelectorAll('img.qc-thumb')).toHaveLength(2);
  });
});
