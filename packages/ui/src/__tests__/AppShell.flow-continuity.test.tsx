// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { JiraCreateMetaSnapshot } from '@qa-copilot/jira-kit';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge, type UiPreferences } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

const SUMMARY = {
  report: {
    charterTitle: 'Kupon denemesi',
    summary: 'Sepet kuponu ve ödeme adımı incelendi.',
    bugsCapturedCount: 1,
    coveredAreas: ['Sepet'],
    risksAndQuestions: [],
    suggestedEdgeCases: [],
  },
  providerId: 'ollama' as const,
  usedFallback: false,
  latencyMs: 30,
  usage: { status: 'measured', inputTokens: 800, outputTokens: 200, attempts: 1 },
};

function setup(prefs: Partial<UiPreferences> = {}) {
  const createMeta: JiraCreateMetaSnapshot = {
    fetchedAt: '2026-12-09T12:00:00Z',
    projectKey: 'TEST',
    issueTypeId: '2',
    issueTypeName: 'Görev',
    apiFlavor: 'dc-9x',
    fields: [{ id: 'customfield_7', label: 'Test ortamı', type: 'text', required: true, visibility: 'always', order: 1 }],
  };
  const submitIssue = vi.fn<NonNullable<HostBridge['jira']>['submitIssue']>(async () => ({
    status: 'created' as const,
    issueKey: 'TEST-7',
    issueUrl: 'https://jira.test/browse/TEST-7',
    attachmentResults: [],
    linkResults: [],
  }));
  const summarizeSession = vi.fn<NonNullable<HostBridge['llm']>['summarizeSession']>().mockResolvedValue(SUMMARY);
  const bridge: HostBridge = {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(true),
    downloadBinary: vi.fn(),
    loadPreferences: () => ({
      ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.test', llmProvider: 'ollama', ...prefs,
    }),
    savePreferences: vi.fn(),
    llm: {
      hasSessionApiKey: vi.fn(async () => false),
      generateDraft: vi.fn().mockRejectedValue(new Error('AI bağlantısı reddedildi. Ayarlar’ı kontrol et.')),
      summarizeSession,
      clearSessionApiKey: vi.fn(),
      testConnection: vi.fn(),
    },
    jira: {
      hasSessionPat: vi.fn(async () => true),
      listProjects: vi.fn(async () => [{ key: 'TEST', name: 'Test Projesi' }]),
      listIssueTypes: vi.fn(async () => [{ id: '1', name: 'Bug', subtask: false }, { id: '2', name: 'Görev', subtask: false }]),
      fetchCreateMeta: vi.fn(async () => createMeta),
      submitIssue,
      retryArtifacts: vi.fn(),
      setSessionPat: vi.fn(),
      clearSessionPat: vi.fn(),
      testConnection: vi.fn(),
    },
  };
  render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);
  return { user: userEvent.setup(), submitIssue, summarizeSession };
}

const step = (name: RegExp) => within(screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' }))
  .getByRole('button', { name });
async function openJira(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: "Jira'ya aktar" }));
  await screen.findByRole('button', { name: 'Bulguya dön' });
}

describe('Bulgu kaydı ve Jira arasında çalışma kaldığı yerden sürer', () => {
  it('Jira başarı ekranından bulguya döner ve silmeden önce onay alır', async () => {
    const { user, submitIssue } = setup({ jiraProjectKey: 'TEST' });
    await user.click(step(/^Bulgu Kaydı/));
    await openJira(user);
    await user.type(await screen.findByLabelText(/Test ortamı/), 'Deneme ortamı qa@example.test');
    await user.click(screen.getByRole('button', { name: 'Jira kaydı oluştur' }));
    await screen.findByText('TEST-7 Jira kaydı oluşturuldu.');
    expect(submitIssue.mock.lastCall?.[1].issueBody.fields.customfield_7).toBe('Deneme ortamı [REDACTED:EMAIL_1]');
    await user.click(screen.getByRole('button', { name: 'Bulguya dön' }));
    expect(screen.getByRole('heading', { name: 'Bulgu kaydı' })).toHaveFocus();

    await openJira(user);
    await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'Yeni kayıt' }));
    const dialog = within(screen.getByRole('alertdialog'));
    expect(submitIssue).toHaveBeenCalledTimes(1);
    await user.click(dialog.getByRole('button', { name: /Sil ve yeni kayıt/ }));
    expect(screen.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));
    await user.click(step(/^Bulgu Kaydı/));
    await openJira(user);
    expect(await screen.findByRole('button', { name: 'Jira kaydı oluştur' })).toBeEnabled();
  });

  it('Jira projesi, kayıt tipi ve alanlar aynı bulguya dönüldüğünde geri gelir', async () => {
    const { user } = setup();
    await user.click(step(/^Bulgu Kaydı/));
    await openJira(user);
    await user.type(await screen.findByRole('combobox', { name: 'Jira projesi' }), 'Test Projesi');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Kayıt tipi' }), 'Görev');
    await user.type(await screen.findByLabelText(/Test ortamı/), 'Sürüm 1.2');
    await user.click(screen.getByRole('checkbox', { name: /\.zip/i }));
    await user.click(screen.getByRole('button', { name: 'Bulguya dön' }));

    await openJira(user);
    expect(await screen.findByRole('combobox', { name: 'Jira projesi' })).toHaveValue('Test Projesi');
    expect(await screen.findByRole('combobox', { name: 'Kayıt tipi' })).toHaveValue('Görev');
    expect(await screen.findByLabelText(/Test ortamı/)).toHaveValue('Sürüm 1.2');
    expect(screen.getByRole('checkbox', { name: /\.zip/i })).not.toBeChecked();

    await user.selectOptions(screen.getByRole('combobox', { name: 'Kayıt tipi' }), 'Bug');
    expect(await screen.findByLabelText(/Test ortamı/)).toHaveValue('');
  });

  it('oturum özeti ve kullanım, başlık düzenlemesinde ve Ayarlar ile Jira dönüşünde korunur', async () => {
    const { user, summarizeSession } = setup();
    await user.click(step(/^Bulgu Kaydı/));
    await user.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    await user.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await user.click(screen.getByRole('button', { name: 'Özet oluştur' }));
    await screen.findByText(SUMMARY.report.summary);

    await user.type(screen.getByLabelText('Bulgu başlığı'), ' güncellendi');
    expect(screen.getByText(SUMMARY.report.summary)).toBeInTheDocument();
    await user.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Ayarlar' }));
    await user.click(screen.getByRole('button', { name: 'Teste dön' }));
    expect(screen.getByText(SUMMARY.report.summary)).toBeInTheDocument();
    await openJira(user);
    await user.click(screen.getByRole('button', { name: 'Bulguya dön' }));
    expect(screen.getByText(SUMMARY.report.summary)).toBeInTheDocument();
    expect(screen.getByTestId('llm-usage')).toHaveTextContent('800 giriş, 200 çıkış tokenı');
    expect(summarizeSession).toHaveBeenCalledTimes(1);

    await user.click(step(/^Yakala/));
    await user.click(screen.getByRole('checkbox', { name: 'Ağ & konsol hataları' }));
    await user.click(step(/^Bulgu Kaydı/));
    expect(screen.queryByText(SUMMARY.report.summary)).toBeNull();
    expect(screen.getByRole('button', { name: 'Özet oluştur' })).toBeEnabled();
  });

  it('kanıt değişince sürmekte olan özet iptal edilir ve geç yanıt gösterilmez', async () => {
    const { user, summarizeSession } = setup();
    let finish: (value: typeof SUMMARY) => void = () => undefined;
    summarizeSession.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await user.click(step(/^Bulgu Kaydı/));
    await user.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    await user.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    await user.click(screen.getByRole('button', { name: 'Özet oluştur' }));
    await openJira(user);
    await user.click(screen.getByRole('button', { name: 'Bulguya dön' }));
    expect(summarizeSession.mock.lastCall?.[0].signal?.aborted).toBe(false);
    await user.click(step(/^Yakala/));
    await user.click(screen.getByRole('checkbox', { name: 'Ağ & konsol hataları' }));
    expect(summarizeSession.mock.lastCall?.[0].signal?.aborted).toBe(true);
    await act(async () => finish(SUMMARY));
    await user.click(step(/^Bulgu Kaydı/));
    expect(screen.queryByText(SUMMARY.report.summary)).toBeNull();
  });
});

describe('Taslak hatası işlemin yapıldığı panelde kalır', () => {
  it.each(['ollama', 'byo-chat'] as const)('%s hata bildirimi raporun içindedir', async (llmProvider) => {
    const { user } = setup({ llmProvider });
    await user.click(step(/^Bulgu Kaydı/));
    if (llmProvider === 'ollama') {
      await user.click(screen.getByRole('button', { name: 'AI ile geliştir' }));
    } else {
      await user.click(screen.getByRole('button', { name: 'Yanıtı yapıştır' }));
      await user.type(screen.getByLabelText('AI JSON yanıtı'), 'Eksik yanıt');
      await user.click(screen.getByRole('button', { name: 'Taslağa uygula' }));
    }
    const report = screen.getByLabelText('Bulgu başlığı').closest<HTMLElement>('.qc-report')!;
    expect(await within(report).findByRole('alert')).toHaveTextContent(llmProvider === 'ollama'
      ? 'AI bağlantısı reddedildi'
      : 'Geçerli taslak JSON biçimi bulunamadı');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });
});
