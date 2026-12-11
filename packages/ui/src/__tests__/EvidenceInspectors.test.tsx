// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleError, NetworkError, UserStep } from '@qa-copilot/core';
import {
  NetworkErrorInspector,
  StepTimelineList,
  formatRedactionCategory,
} from '../components/EvidenceInspectors.js';

afterEach(cleanup);

const MASKED_NET: NetworkError[] = [
  {
    id: 'n1',
    timestamp: '14:20:07',
    method: 'POST',
    url: 'https://shop.example.test/api/cart/coupon',
    status: 500,
    durationMs: 412,
    requestHeaders: {
      Authorization: '[REDACTED:HEADER_SECRET_1]',
      'Content-Type': 'application/json',
    },
    requestBody: '{"coupon":"INDIRIM25","email":"[REDACTED:EMAIL_1]"}',
    responseBody: '{"error":"Internal server error"}',
  },
  {
    id: 'n2',
    timestamp: '14:20:09',
    method: 'POST',
    url: 'https://shop.example.test/api/cart/coupon?retry=1',
    status: 500,
    durationMs: 390,
  },
  {
    id: 'n3',
    timestamp: '14:20:10',
    method: 'GET',
    url: 'https://shop.example.test/api/profile',
    status: 404,
  },
  {
    id: 'n4',
    timestamp: '14:20:11',
    method: 'POST',
    url: 'https://shop.example.test/api/telemetry',
    status: 0,
    errorText: 'Failed to fetch',
  },
];

const MASKED_CONSOLE: ConsoleError[] = [
  {
    id: 'c1',
    timestamp: '14:20:08',
    level: 'error',
    message: 'Uncaught TypeError: Cannot read discount of null',
    source: 'checkout.js',
    line: 42,
    stack: 'TypeError: Cannot read discount\n    at applyCoupon (checkout.js:42:11)',
  },
  {
    id: 'c2',
    timestamp: '14:20:09',
    level: 'warn',
    message: 'Slow network response detected',
  },
];

describe('NetworkErrorInspector (Dalga 8.3)', () => {
  it('aynı method + path + status ağ hatalarını ×N olarak gruplar ve durum rozetlerini gösterir', () => {
    render(
      <NetworkErrorInspector
        networkErrors={MASKED_NET}
        consoleErrors={MASKED_CONSOLE}
        onCopyText={() => {}}
      />,
    );
    expect(screen.getByText('×2')).toBeInTheDocument();
    expect(screen.getByText('500')).toHaveClass('is-danger');
    expect(screen.getByText('404')).toHaveClass('is-warn');
    expect(screen.getByText('Ağ')).toHaveClass('is-danger');
    expect(screen.getByText('412 ms')).toBeInTheDocument();
  });

  it('detay çekmecesi maskelenmiş başlık/gövde ve tekrar saatlerini gösterir', async () => {
    render(
      <NetworkErrorInspector
        networkErrors={MASKED_NET}
        consoleErrors={MASKED_CONSOLE}
        onCopyText={() => {}}
      />,
    );
    const toggle = screen.getByRole('button', { name: /^500 POST \/api\/cart\/coupon/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/\[REDACTED:HEADER_SECRET_1\]/)).toBeInTheDocument();
    expect(screen.getByText(/\[REDACTED:EMAIL_1\]/)).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['1. 14:20:07, 412 ms', '2. 14:20:09, 390 ms']);
  });

  it('×N içindeki her tekrarın kendi ayrıntısı açılır ve ana hata seçilebilir', async () => {
    const onPrimary = vi.fn();
    const onCopy = vi.fn();
    render(
      <NetworkErrorInspector networkErrors={MASKED_NET} consoleErrors={[]} onCopyText={onCopy} onPrimaryNetworkErrorChange={onPrimary} />,
    );
    await userEvent.click(screen.getByRole('button', { name: /^500 POST \/api\/cart\/coupon/i }));
    await userEvent.selectOptions(screen.getByLabelText('Gösterilen tekrar'), '2. 14:20:09, 390 ms');
    expect(screen.getByText('https://shop.example.test/api/cart/coupon?retry=1')).toBeVisible();
    expect(screen.queryByText(/\[REDACTED:HEADER_SECRET_1\]/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'cURL olarak kopyala' }));
    expect(onCopy.mock.calls[0]?.[0]).toContain('retry=1');
    await userEvent.click(screen.getByRole('button', { name: 'Ana hata olarak seç' }));
    expect(onPrimary).toHaveBeenCalledWith(1);
  });

  it('tek tıkla kopyalama yalnızca maskelenmiş veriyi onCopyText ile iletir', async () => {
    const onCopy = vi.fn();
    render(
      <NetworkErrorInspector
        networkErrors={MASKED_NET}
        consoleErrors={MASKED_CONSOLE}
        onCopyText={onCopy}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Maskelenmiş isteği kopyala: POST \/api\/cart\/coupon/i }),
    );
    expect(onCopy).toHaveBeenCalledTimes(1);
    const copiedText = onCopy.mock.calls[0]?.[0] as string;
    expect(copiedText).toContain('[REDACTED:HEADER_SECRET_1]');
    expect(copiedText).toContain('[REDACTED:EMAIL_1]');
    expect(copiedText).toContain('[×2]');

    const consoleCopyButtons = screen.getAllByRole('button', {
      name: 'Maskelenmiş konsol hatasını kopyala',
    });
    await userEvent.click(consoleCopyButtons[0]!);
    expect(onCopy).toHaveBeenCalledTimes(2);
    expect(onCopy.mock.calls[1]?.[0]).toContain('checkout.js:42');
  });
});

describe('NetworkErrorInspector — istek ayrıntısı sekmeleri', () => {
  it('başlık ve gövdeler sekmelerde, JSON girintili görünür; klavyeyle gezilir', async () => {
    render(<NetworkErrorInspector networkErrors={MASKED_NET} consoleErrors={[]} onCopyText={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /^500 POST/ }));
    const tabs = screen.getByRole('tablist', { name: 'İstek ayrıntısı' });
    expect(within(tabs).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Başlıklar', 'İstek', 'Yanıt']);
    const response = within(tabs).getByRole('tab', { name: 'Yanıt' });
    expect(response).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Yanıt' })).toHaveTextContent('Internal server error');
    expect(screen.getByLabelText('Yanıt gövdesi', { selector: 'pre' }).textContent).toBe('{\n  "error": "Internal server error"\n}');
    response.focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('İstek');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('INDIRIM25');
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Authorization: [REDACTED:HEADER_SECRET_1]');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Başlık kaydedilmedi.');
  });

  it('gövde yoksa nedeni yazar; form alanları ayrı satırda okunur', async () => {
    render(<NetworkErrorInspector consoleErrors={[]} onCopyText={() => {}} networkErrors={[{
      id: 'n1', timestamp: '14:20:07', method: 'POST', url: 'https://shop.example.test/api/form', status: 500,
      requestBody: 'sehir=%C4%B0zmir&not=iki+kelime', bodyCapture: { request: 'captured', requestForm: true, response: 'too-large' },
    }]} />);
    await userEvent.click(screen.getByRole('button', { name: /^500 POST/ }));
    expect(screen.getByLabelText('İstek gövdesi', { selector: 'pre' }).textContent).toBe('sehir=İzmir\nnot=iki kelime');
    await userEvent.click(screen.getByRole('tab', { name: 'Yanıt' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Gövde boyut sınırını aştı.');
  });

  it('iki sunucudaki aynı yol ayrı satırdır ve sunucu adıyla ayrılır', () => {
    const entry = (id: string, host: string): NetworkError => (
      { id, timestamp: '14:20:07', method: 'GET', url: `https://${host}/health`, status: 503 });
    render(<NetworkErrorInspector consoleErrors={[]} onCopyText={() => {}}
      networkErrors={[entry('a', 'stok.example.test'), entry('b', 'odeme.example.test'), entry('c', 'stok.example.test')]} />);
    expect(screen.getByRole('button', { name: /^503 GET stok\.example\.test\/health/ })).toHaveTextContent('×2');
    expect(screen.getByRole('button', { name: /^503 GET odeme\.example\.test\/health/ })).not.toHaveTextContent('×');
  });
});

describe('StepTimelineList & formatRedactionCategory (Dalga 8.3)', () => {
  const steps: UserStep[] = [
    { id: 's1', timestamp: '14:20:01', action: 'navigate', label: 'Sepet sayfası açıldı' },
    { id: 's2', timestamp: '14:20:03', action: 'sensitive-input-blocked', label: 'Şifre alanı engellendi', masked: true },
    { id: 's3', timestamp: '14:20:06', action: 'click', label: 'Uygula butonuna tıklandı' },
  ];

  it('eylem etiketlerini listeler ve tek adım çıkarma çağrısını iletir', async () => {
    const onRemove = vi.fn();
    render(<StepTimelineList steps={steps} onRemoveStep={onRemove} />);
    expect(screen.getByText('Sayfa')).toBeInTheDocument();
    expect(screen.getByText('Engellendi')).toHaveClass('is-safe');
    expect(screen.getByText('Tıkla')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Adımı çıkar: Uygula butonuna tıklandı' }));
    expect(onRemove).toHaveBeenCalledWith('s3');
  });

  it('bilinen maskeleme kategorilerini Türkçe etikete çevirir', () => {
    expect(formatRedactionCategory('HEADER_SECRET')).toBe('İstek başlığı');
    expect(formatRedactionCategory('EMAIL')).toBe('E-posta');
    expect(formatRedactionCategory('UNKNOWN_CAT')).toBe('UNKNOWN_CAT');
  });
});

describe('NetworkErrorInspector — izleme kimliği ve cURL', () => {
  const WITH_ID: NetworkError[] = [
    {
      ...MASKED_NET[0]!,
      responseHeaders: { 'X-Request-Id': 'req-7f3a', 'x-powered-by': 'yalnizca-yanitta-gecen-baslik' },
    },
  ];

  it('açılan çekmecede izleme kimliği öne çıkar; diğer yanıt başlıkları Başlıklar sekmesinde kalır', async () => {
    render(<NetworkErrorInspector networkErrors={WITH_ID} consoleErrors={[]} onCopyText={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /^500 POST \/api\/cart\/coupon/i }));
    expect(screen.getByText('İzleme kimliği')).toBeInTheDocument();
    expect(screen.getByText('x-request-id: req-7f3a')).toBeInTheDocument();
    const other = screen.getByText(/yalnizca-yanitta-gecen-baslik/);
    expect(other).not.toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Başlıklar' }));
    expect(other).toBeVisible();
    expect(other).toHaveAccessibleName('Yanıt başlıkları');
  });

  it('satır kopyası izleme kimliğini içerir', async () => {
    const onCopy = vi.fn();
    render(<NetworkErrorInspector networkErrors={WITH_ID} consoleErrors={[]} onCopyText={onCopy} />);
    await userEvent.click(screen.getByRole('button', { name: /Maskelenmiş isteği kopyala/i }));
    expect(onCopy.mock.calls[0]?.[0]).toContain('İzleme kimliği: x-request-id: req-7f3a');
  });

  it('negatif: kimlik yoksa satır hiç çıkmaz', async () => {
    render(<NetworkErrorInspector networkErrors={[MASKED_NET[0]!]} consoleErrors={[]} onCopyText={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: /^500 POST \/api\/cart\/coupon/i }));
    expect(screen.queryByText('İzleme kimliği')).toBeNull();
  });

  it('"cURL olarak kopyala" yalnızca maskelenmiş veriden komut üretir ve etiketle iletir', async () => {
    const onCopy = vi.fn();
    render(<NetworkErrorInspector networkErrors={WITH_ID} consoleErrors={[]} onCopyText={onCopy} />);
    expect(screen.queryByRole('button', { name: /cURL olarak kopyala/i })).toBeNull(); // çekmece kapalıyken yok
    await userEvent.click(screen.getByRole('button', { name: /^500 POST \/api\/cart\/coupon/i }));
    await userEvent.click(screen.getByRole('button', { name: /cURL olarak kopyala/i }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    const [text, label] = onCopy.mock.calls[0] as [string, string];
    expect(text).toContain("curl 'https://shop.example.test/api/cart/coupon'");
    expect(text).toContain('-X POST');
    expect(text).toContain('[REDACTED:HEADER_SECRET_1]');
    expect(text).toContain("--data-raw '{\"coupon\":\"INDIRIM25\",\"email\":\"[REDACTED:EMAIL_1]\"}'");
    expect(text).toContain('# Not: [REDACTED:…]');
    expect(label).toBe('Maskelenmiş cURL komutu kopyalandı');
  });
});
