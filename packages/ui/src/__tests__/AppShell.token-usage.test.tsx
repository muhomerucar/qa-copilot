// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReport } from '@qa-copilot/llm-adapters';
import { AppShell } from '../AppShell.js';
import { SessionSummaryCard } from '../components/SessionSummaryCard.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge, type LlmGenerateDraftResponse } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

const DRAFT: LlmGenerateDraftResponse['draft'] = {
  title: '[WEB] Kupon uygulanınca toplam güncellenmiyor',
  findingCategory: 'functional',
  severity: 'high',
  suspectedLayer: 'backend',
  triageReasoning: 'Kupon isteği 500 döndü.',
  environmentSummary: 'Chrome 131',
  preconditions: [],
  stepsToReproduce: ['Kuponu uygula.'],
  expectedResult: '200 OK',
  actualResult: '500',
  missingInformation: [],
  evidenceRefs: [],
  redactionsApplied: 0,
};

function bridgeWith(res: Partial<LlmGenerateDraftResponse>): HostBridge {
  return {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(true),
    downloadBinary: vi.fn(),
    loadPreferences: () => ({ ...DEFAULT_UI_PREFERENCES, llmProvider: 'ollama' }),
    savePreferences: vi.fn(),
    llm: {
      hasSessionApiKey: vi.fn(async () => false),
      clearSessionApiKey: vi.fn(),
      generateDraft: vi.fn(async () => ({ draft: DRAFT, providerId: 'ollama' as const, usedFallback: false, latencyMs: 40, ...res })),
      summarizeSession: vi.fn(),
      testConnection: vi.fn(),
    },
  };
}

async function generate(bridge: HostBridge) {
  render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);
  await userEvent.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
  await userEvent.click(await screen.findByRole('button', { name: 'AI ile geliştir' }));
}

describe('AI yanıtında sağlayıcı token kullanımı (v0.4 T4)', () => {
  it('ölçülen kullanım bildirimin altında tek satırdır; tahmin yalnızca ipucundadır', async () => {
    await generate(
      bridgeWith({
        estimatedTokens: 1100,
        usage: { status: 'measured', inputTokens: 1240, outputTokens: 310, cacheReadTokens: 900, attempts: 1 },
      }),
    );
    const line = await screen.findByTestId('llm-usage');
    expect(line).toHaveTextContent('1.240 giriş (900 önbellekten), 310 çıkış tokenı');
    expect(line).not.toHaveTextContent('tahmin');
    await userEvent.click(screen.getByRole('button', { name: 'Token sayısı hakkında' }));
    expect(screen.getByText(/Yerel tahmin: ~1\.100 token/)).toBeInTheDocument();
  });

  it('sayaç gelmezse "bildirmedi" yazar', async () => {
    await generate(bridgeWith({ usage: { status: 'unreported', attempts: 1 } }));
    expect(await screen.findByTestId('llm-usage')).toHaveTextContent('Sağlayıcı token kullanımını bildirmedi.');
  });

  it('yedek taslakta okunan uzak kullanım "Uzak deneme" olarak gösterilir', async () => {
    await generate(
      bridgeWith({
        usedFallback: true,
        fallbackMessage: 'Yanıt token sınırında kesildi.',
        usage: { status: 'measured', inputTokens: 1240, outputTokens: 4096, attempts: 2, finishReason: 'length' },
      }),
    );
    expect(await screen.findByTestId('llm-usage')).toHaveTextContent('Uzak deneme: 1.240 giriş, 4.096 çıkış tokenı (2 deneme)');
  });

  it('negatif: şemaya uymayan kullanım alanı (eklenti mesajı) gösterilmez', async () => {
    await generate(bridgeWith({ usage: { status: 'measured', inputTokens: '<img>', outputTokens: 1, attempts: 1 } }));
    await screen.findByText(/^AI .+\.$/);
    expect(screen.queryByTestId('llm-usage')).toBeNull();
  });

  it('oturum özeti kartı da kullanım satırını gösterir', async () => {
    const report: SessionReport = {
      charterTitle: 'Kupon keşfi',
      summary: 'Kupon akışı denendi.',
      bugsCapturedCount: 1,
      coveredAreas: ['Kupon'],
      risksAndQuestions: [],
      suggestedEdgeCases: [],
    };
    render(
      <SessionSummaryCard
        defaultCharter="Kupon keşfi"
        onGenerate={async () => ({ report, usedFallback: false, usage: { text: '800 giriş, 200 çıkış tokenı' } })}
        onCopyMarkdown={async () => true}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await userEvent.click(screen.getByRole('button', { name: 'Özet oluştur' }));
    expect(await screen.findByTestId('llm-usage')).toHaveTextContent('800 giriş, 200 çıkış tokenı');
  });
});
