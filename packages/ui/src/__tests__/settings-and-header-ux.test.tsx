// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppHeader } from '../components/AppHeader.js';
import { SettingsView } from '../components/SettingsView.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge } from '../host-bridge.js';

afterEach(cleanup);

describe('Faz 2 — SettingsView otomatik kaydet+test, bağlı kullanıcı rozeti ve sürüm görünürlüğü', () => {
  it('Jira bağlantı testi yeni anahtarı aday olarak gönderir ve başarıda bağlı kullanıcıyı gösterir', async () => {
    const setSessionPat = vi.fn(async () => undefined);
    const testConnection = vi.fn(async () => ({ displayName: 'Ömer Uçar', username: 'omer.u' }));
    const onJiraUserChange = vi.fn();

    const bridge: HostBridge = {
      mode: 'extension',
      appVersion: '0.3.17',
      loadPreferences: () => DEFAULT_UI_PREFERENCES,
      savePreferences: vi.fn(),
      copyText: vi.fn(async () => true),
      downloadBinary: vi.fn(),
      jira: {
        hasSessionPat: vi.fn(async () => false),
        setSessionPat,
        clearSessionPat: vi.fn(async () => undefined),
        testConnection,
        fetchCreateMeta: vi.fn(),
        submitIssue: vi.fn(),
        retryArtifacts: vi.fn(),
      },
    };

    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.example.com' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
        jiraUser={null}
        onJiraUserChange={onJiraUserChange}
      />,
    );

    expect(screen.getByText('v0.3.17')).toBeInTheDocument();
    expect(screen.getByText('Sürüm 0.3.17')).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText(/Kişisel erişim anahtarı/), 'secret-pat-val');
    const jiraGroup = screen.getByRole('group', { name: 'Jira bağlantı testi' });
    await userEvent.click(within(jiraGroup).getByRole('button', { name: 'Bağlantıyı test et' }));

    expect(setSessionPat).not.toHaveBeenCalled();
    expect(testConnection).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'https://jira.example.com' }), 'secret-pat-val');
    expect(onJiraUserChange).toHaveBeenCalledWith({ displayName: 'Ömer Uçar', username: 'omer.u' });
    expect(await screen.findByText('Bağlandı: Ömer Uçar')).toBeInTheDocument();
  });

  it('AI API anahtarı ayrı kaydetmeden Bağlantıyı test et ile doğrulanıp oturumda etkinleşir', async () => {
    const candidate = ['dummy', 'proj', 'test123'].join('-');
    let storedTarget = '';
    const hasSessionApiKey = vi.fn(async (target: { provider: string; endpoint?: string | undefined }) =>
      storedTarget === `${target.provider}|${target.endpoint ?? ''}`,
    );
    const testConnection = vi.fn(async (req: { provider: string; endpoint?: string | undefined }, candidateApiKey?: string) => {
      if (candidateApiKey) storedTarget = `${req.provider}|${req.endpoint ?? ''}`;
      return { ok: true as const, message: 'AI bağlantısı hazır', latencyMs: 50 };
    });

    const bridge: HostBridge = {
      mode: 'extension',
      appVersion: '0.3.17',
      loadPreferences: () => DEFAULT_UI_PREFERENCES,
      savePreferences: vi.fn(),
      copyText: vi.fn(async () => true),
      downloadBinary: vi.fn(),
      llm: {
        hasSessionApiKey,
        clearSessionApiKey: vi.fn(async () => undefined),
        testConnection,
        generateDraft: vi.fn(),
        summarizeSession: vi.fn(),
      },
    };

    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, llmProvider: 'openai' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: 'Anahtarı kaydet' })).toBeNull();
    await userEvent.type(screen.getByLabelText(/AI API anahtarı/), candidate);
    await userEvent.click(screen.getByRole('button', { name: 'Bağlantıyı test et' }));

    expect(testConnection).toHaveBeenCalledWith(expect.objectContaining({ provider: 'openai' }), candidate);
    expect(await screen.findByRole('status')).toHaveTextContent('AI bağlantısı hazır');
    expect(screen.getByLabelText(/AI API anahtarı/)).toBeInTheDocument();
    expect(screen.getByText(/Oturumda aktif/)).toBeInTheDocument();
  });

  it('oturumdan gelen jiraUser ayarı açıldığında Jira kartında kalıcı Bağlı rozeti gösterir', async () => {
    const bridge: HostBridge = {
      mode: 'extension',
      appVersion: '0.3.17',
      loadPreferences: () => DEFAULT_UI_PREFERENCES,
      savePreferences: vi.fn(),
      copyText: vi.fn(async () => true),
      downloadBinary: vi.fn(),
      jira: {
        hasSessionPat: vi.fn(async () => true),
        setSessionPat: vi.fn(async () => undefined),
        clearSessionPat: vi.fn(async () => undefined),
        testConnection: vi.fn(),
        fetchCreateMeta: vi.fn(),
        submitIssue: vi.fn(),
        retryArtifacts: vi.fn(),
      },
    };

    render(
      <SettingsView
        bridge={bridge}
        prefs={{ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.example.test' }}
        onChangePrefs={vi.fn()}
        onBack={vi.fn()}
        onNotify={vi.fn()}
        onDownloadConfig={vi.fn()}
        onImportConfig={vi.fn()}
        jiraUser={{ displayName: 'Ömer Uçar', username: 'omer.u' }}
      />,
    );

    expect(await screen.findByText('Bağlı: Ömer Uçar')).toBeInTheDocument();
  });

  it('AppHeader sürüm rozetini normalde gösterir ve canlı kayıt rozeti açıkken gizler', () => {
    const { rerender } = render(
      <AppHeader
        hasBundle={false}
        showSettings={false}
        showJiraExportView={false}
        extensionRecording={false}
        liveStartedAt={undefined}
        onStopLive={vi.fn()}
        onNewRecord={vi.fn()}
        onOpenGuide={vi.fn()}
        onToggleSettings={vi.fn()}
        appVersion="0.3.17"
      />,
    );
    expect(screen.getByText('v0.3.17')).toBeInTheDocument();

    rerender(
      <AppHeader
        hasBundle={false}
        showSettings={true}
        showJiraExportView={false}
        extensionRecording={true}
        liveStartedAt="2026-12-07T12:00:00Z"
        onStopLive={vi.fn()}
        onNewRecord={vi.fn()}
        onOpenGuide={vi.fn()}
        onToggleSettings={vi.fn()}
        appVersion="0.3.17"
      />,
    );
    expect(screen.queryByText('v0.3.17')).not.toBeInTheDocument();
  });
});
