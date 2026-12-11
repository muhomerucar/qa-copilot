// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReport } from '@qa-copilot/llm-adapters';
import {
  SessionSummaryCard,
  formatSessionReportMarkdown,
} from '../components/SessionSummaryCard.js';

afterEach(cleanup);

const SAMPLE_REPORT: SessionReport = {
  charterTitle: 'Sepet kupon akışı',
  summary: 'Kupon uygulamasında HTTP 500 hatası gözlemlendi.',
  coveredAreas: ['Sepet özeti', 'Kupon doğrulama API'],
  bugsCapturedCount: 1,
  risksAndQuestions: ['İndirim kuralı boş sepetle nasıl davranır?'],
  suggestedEdgeCases: ['Süresi dolmuş kupon kodu', 'Aynı kuponu iki kez uygulama'],
};

describe('SessionSummaryCard — Keşif Oturumu Özeti (Aşama 3)', () => {
  it('varsayılan kapalı açılır; tıklanınca özet üretip Markdown olarak kopyalar', async () => {
    const onGenerate = vi.fn(async () => ({ report: SAMPLE_REPORT, usedFallback: false }));
    const onCopy = vi.fn(async (_md: string) => true);

    render(
      <SessionSummaryCard
        defaultCharter="Sepet kupon akışı"
        onGenerate={onGenerate}
        onCopyMarkdown={onCopy}
      />,
    );

    const toggle = screen.getByRole('button', { name: 'Oturum özeti' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(screen.getByLabelText('Oturum hedefi')).toHaveValue('Sepet kupon akışı');

    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));
    expect(onGenerate).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Kupon uygulamasında HTTP 500 hatası gözlemlendi.')).toBeInTheDocument();
    expect(screen.getByText('Kupon doğrulama API')).toBeInTheDocument();
    expect(screen.getByText('Süresi dolmuş kupon kodu')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Özeti kopyala' }));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onCopy.mock.calls[0]?.[0]).toContain('# Keşif Oturumu Özeti — Sepet kupon akışı');
    expect(onCopy.mock.calls[0]?.[0]).toContain('## Önerilen Kenar Durumları');
  });

  it('usedFallback true ise sakin yedekleme uyarısı gösterir', async () => {
    const onGenerate = vi.fn(async () => ({ report: SAMPLE_REPORT, usedFallback: true }));
    render(
      <SessionSummaryCard
        defaultCharter="Sepet kupon akışı"
        onGenerate={onGenerate}
        onCopyMarkdown={async () => true}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/yerel oturum özeti kullanıldı/i);
  });

  it('fallbackMessage varsa yedekleme uyarısı NEDENİ de gösterir', async () => {
    const onGenerate = vi.fn(async () => ({
      report: SAMPLE_REPORT,
      usedFallback: true,
      fallbackMessage: 'Kota ya da hız sınırı aşıldı (429); biraz sonra tekrar dene.',
    }));
    render(
      <SessionSummaryCard
        defaultCharter="Sepet kupon akışı"
        onGenerate={onGenerate}
        onCopyMarkdown={async () => true}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(/Kota ya da hız sınırı aşıldı/);
    expect(status).toHaveTextContent(/yerel oturum özeti kullanıldı/i);
  });

  it('yükleme sırasında İptal tıklanınca AbortSignal tetiklenir', async () => {
    let capturedSignal: AbortSignal | undefined;
    const onGenerate = vi.fn(
      (_title: string, signal: AbortSignal) =>
        new Promise<{ report: SessionReport; usedFallback: boolean }>((_resolve, reject) => {
          capturedSignal = signal;
          signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );

    render(
      <SessionSummaryCard
        defaultCharter="Sepet kupon akışı"
        onGenerate={onGenerate}
        onCopyMarkdown={async () => true}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));

    const cancelBtn = await screen.findByRole('button', { name: 'İptal' });
    await userEvent.click(cancelBtn);
    expect(capturedSignal?.aborted).toBe(true);
    expect(await screen.findByRole('status')).toHaveTextContent(/iptal edildi/i);
  });

  it('beklerken İptal durum satırının sonunda durur; odak İptal\'e geçer, iptal edilince "Özet oluştur"a döner', async () => {
    const onGenerate = vi.fn(
      (_title: string, signal: AbortSignal) =>
        new Promise<{ report: SessionReport; usedFallback: boolean }>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    render(<SessionSummaryCard defaultCharter="Sepet kupon akışı" onGenerate={onGenerate} onCopyMarkdown={async () => true} />);
    await userEvent.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));

    const status = await screen.findByRole('status');
    const cancel = screen.getByRole('button', { name: 'İptal' });
    // Önce ne olduğu, sonra nasıl durdurulacağı; ikisi aynı satırda, düğme canlı bölgenin dışında
    expect(status).toHaveTextContent('Oturum özeti hazırlanıyor');
    expect(status.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(cancel.parentElement).toBe(status.parentElement);
    expect(cancel).toHaveFocus();

    await userEvent.click(cancel);
    expect(await screen.findByRole('button', { name: 'Özet oluştur' })).toHaveFocus();
  });

  it('formatSessionReportMarkdown yapısal başlık ve listeleri üretir', () => {
    const md = formatSessionReportMarkdown(SAMPLE_REPORT);
    expect(md).toContain('# Keşif Oturumu Özeti — Sepet kupon akışı');
    expect(md).toContain('- Yakalanan bulgu paketi: 1');
    expect(md).toContain('## Kapsanan Alanlar');
    expect(md).toContain('## Riskler ve Açık Sorular');
    expect(md).toContain('## Önerilen Kenar Durumları');
  });

  it('anahtar gerektiğinde "Ayarlar\'dan API anahtarı gir" gösterir ve tıklandığında yönlendirir', async () => {
    const onGenerate = vi.fn();
    const onOpenSettings = vi.fn();
    const { rerender } = render(
      <SessionSummaryCard
        defaultCharter="Sepet kupon akışı"
        needsKey
        onOpenSettings={onOpenSettings}
        open
        charterTitle="Özel oturum hedefi"
        onGenerate={onGenerate}
        onCopyMarkdown={async () => true}
      />,
    );

    expect(screen.getByLabelText('Oturum hedefi')).toHaveValue('Özel oturum hedefi');
    expect(screen.queryByRole('button', { name: 'Özet oluştur' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: "Ayarlar'dan API anahtarı gir" }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onGenerate).not.toHaveBeenCalled();

    rerender(
      <SessionSummaryCard
        defaultCharter="Sepet kupon akışı"
        needsKey={false}
        onOpenSettings={onOpenSettings}
        open
        charterTitle="Özel oturum hedefi"
        onGenerate={onGenerate}
        onCopyMarkdown={async () => true}
      />,
    );
    expect(screen.getByLabelText('Oturum hedefi')).toHaveValue('Özel oturum hedefi');
    expect(screen.getByRole('button', { name: 'Özet oluştur' })).toBeInTheDocument();
  });

  it('üretim sırasında LLM_KEY_REQUIRED dönerse onKeyRequired callbackini çağırır', async () => {
    const onKeyRequired = vi.fn();
    const err = Object.assign(new Error("Bu AI bağlantısı için Ayarlar'dan API anahtarını ekle."), {
      code: 'LLM_KEY_REQUIRED',
    });
    const onGenerate = vi.fn(async () => {
      throw err;
    });

    render(
      <SessionSummaryCard
        defaultCharter="Sepet kupon akışı"
        onKeyRequired={onKeyRequired}
        onGenerate={onGenerate}
        onCopyMarkdown={async () => true}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/API anahtarını ekle/);
    expect(onKeyRequired).toHaveBeenCalledTimes(1);
  });
});
