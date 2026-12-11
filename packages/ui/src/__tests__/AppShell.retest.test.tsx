// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import {
  DEFAULT_UI_PREFERENCES,
  type HostBridge,
  type JiraHostBridge,
  type UiPreferences,
} from '../host-bridge.js';
import type { LiveSessionSnapshot } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';
import type { EvidenceBundle } from '@qa-copilot/core';
import type { PendingRetest, RetestCapture } from '@qa-copilot/jira-kit';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const editedPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB10AAAAASUVORK5CYII=';

vi.mock('../components/BlurModal.js', () => ({
  BlurModal: ({ onSave }: { onSave: (url: string, count: number) => void }) => (
    <button type="button" onClick={() => onSave(`data:image/png;base64,${editedPng}`, 1)}>
      Gizlemeyi uygula
    </button>
  ),
}));

const captureResult = {
  file: {
    id: 'shot-1',
    name: 'shot.png',
    kind: 'screenshot' as const,
    mimeType: 'image/png',
    sizeBytes: 68,
    dataUrl: `data:image/png;base64,${png}`,
  },
};

function setup(
  prefs: Partial<UiPreferences> = {},
  hasPat: boolean | JiraHostBridge['hasSessionPat'] = true,
  overrides: Partial<JiraHostBridge> = {},
  hostOverrides: Partial<HostBridge> = {},
) {
  let savedPrefs = {
    ...DEFAULT_UI_PREFERENCES,
    jiraBaseUrl: 'https://jira.example.test',
    ...prefs,
  };
  const savePreferences = vi.fn((next: UiPreferences) => {
    savedPrefs = next;
  });
  const captureExecutionScreenshot = vi.fn<NonNullable<HostBridge['captureExecutionScreenshot']>>()
    .mockResolvedValue(captureResult);
  const listProjects = vi.fn<NonNullable<JiraHostBridge['listProjects']>>()
    .mockResolvedValue([{ key: 'QA', name: 'Kalite Ekibi' }]);
  const listRetestStatuses = vi.fn<NonNullable<JiraHostBridge['listRetestStatuses']>>()
    .mockResolvedValue({
      projectKey: 'QA',
      issueTypeId: '10004',
      issueTypeName: 'Bug',
      statuses: [
        { id: '1', name: 'Open' },
        { id: '10100', name: 'Test Aşaması' },
      ],
    });
  const listRetestIssues = vi.fn<NonNullable<JiraHostBridge['listRetestIssues']>>()
    .mockResolvedValue({
      projectKey: 'QA',
      total: 2,
      issues: [
        { key: 'QA-412', summary: 'Kupon indirimi uygulanmıyor', statusId: '10100', statusName: 'Test Aşaması' },
        { key: 'QA-410', summary: 'Sepet toplamı yanlış', statusId: '10100', statusName: 'Test Aşaması' },
      ],
    });
  const getRetestIssue = vi.fn<NonNullable<JiraHostBridge['getRetestIssue']>>()
    .mockResolvedValue({
      key: 'QA-412',
      summary: 'Kupon indirimi uygulanmıyor',
      description: '1. Sepete git\n2. Kupon uygula',
      statusId: '10100',
      statusName: 'Test Aşaması',
      issueUrl: 'https://jira.example.test/browse/QA-412',
      permissions: {
        addComments: { key: 'ADD_COMMENTS', name: 'Yorum Ekleme', havePermission: true },
        createAttachments: { key: 'CREATE_ATTACHMENTS', name: 'Ek Ekleme', havePermission: true },
      },
      attachmentMeta: { enabled: true, uploadLimitBytes: 10_485_760 },
    });
  const submitRetest = vi.fn<NonNullable<JiraHostBridge['submitRetest']>>()
    .mockImplementation(async (_conn, payload) => ({
      status: 'saved',
      issueKey: payload.issueKey,
      issueUrl: `https://jira.example.test/browse/${payload.issueKey}`,
      attachmentResults: payload.screenshots.map(({ filename }) => ({ filename, status: 'confirmed' })),
      commentStatus: 'confirmed',
    }));

  const utils = render(
    <AppShell
      initialBundle={createSampleEvidenceBundle()}
      bridge={{
        mode: 'extension',
        captureExecutionScreenshot,
        loadPreferences: () => savedPrefs,
        savePreferences,
        copyText: vi.fn(),
        downloadBinary: vi.fn(),
        jira: {
          hasSessionPat: typeof hasPat === 'function' ? hasPat : vi.fn().mockResolvedValue(hasPat),
          setSessionPat: vi.fn(),
          clearSessionPat: vi.fn(),
          testConnection: vi.fn(),
          fetchCreateMeta: vi.fn(),
          submitIssue: vi.fn(),
          retryArtifacts: vi.fn(),
          listProjects,
          listRetestStatuses,
          listRetestIssues,
          getRetestIssue,
          submitRetest,
          ...overrides,
        },
        ...hostOverrides,
      }}
    />,
  );

  return {
    ...utils,
    captureExecutionScreenshot,
    listProjects,
    listRetestStatuses,
    listRetestIssues,
    getRetestIssue,
    submitRetest,
    savePreferences,
    getSavedPrefs: () => savedPrefs,
  };
}

afterEach(cleanup);

describe('Yeniden test sekmesi (Dalga 1)', () => {
  it.each([
    ['Jira adresi yokken', { jiraBaseUrl: '' }, true, 'Jira Data Center adresini ekle.'],
    ['Jira Cloud seçiliyken', { jiraTarget: 'cloud' as const }, true, 'Jira ortamını Data Center olarak seç.'],
    ['erişim anahtarı yokken', {}, false, 'Jira erişim anahtarını ekle.'],
  ])('A1: %s uyarı ve Jira ayarlarını aç düğmesini gösterir', async (_case, prefs, hasPat, desc) => {
    setup(prefs, hasPat);
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    expect(await screen.findByText('Jira bağlantısı gerekiyor')).toBeVisible();
    expect(screen.getByText(desc)).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Jira ayarlarını aç' }));
    expect(await screen.findByRole('heading', { name: 'Jira bağlantısı' })).toBeVisible();
  });

  it('A1: web panelinde eklenti gerektiğini söyler ve bulgu kaydına döner', async () => {
    render(
      <AppShell
        bridge={{
          mode: 'web',
          copyText: vi.fn(),
          downloadBinary: vi.fn(),
          loadPreferences: () => DEFAULT_UI_PREFERENCES,
          savePreferences: vi.fn(),
        }}
      />,
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    expect(await screen.findByText('Tarayıcı eklentisi gerekiyor')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Bulgu kaydına dön' }));
    expect(screen.getByRole('tab', { name: 'Bulgu kaydı' })).toHaveAttribute('aria-selected', 'true');
  });

  it('A2–A5 & A8–A9: ilk açılışta proje ve durum seçilir, hatırlanır; nottaki TCKN maskelenir, sipariş no korunur', async () => {
    const { listRetestStatuses, listRetestIssues, submitRetest, getSavedPrefs } = setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));

    await screen.findByRole('option', { name: /QA/ });
    await user.selectOptions(screen.getByLabelText('Jira projesi'), 'QA');
    await waitFor(() => expect(listRetestStatuses).toHaveBeenCalledWith(expect.anything(), 'QA', undefined));
    await user.selectOptions(await screen.findByLabelText('Test durumu'), '10100');
    await user.click(screen.getByRole('button', { name: 'Hataları listele' }));

    expect(getSavedPrefs()).toMatchObject({
      retestProjectKey: 'QA',
      retestStatusId: '10100',
      retestStatusName: 'Test Aşaması',
      retestIssueTypeId: '10004',
    });

    await waitFor(() => expect(listRetestIssues).toHaveBeenCalled());
    const issueBtn = await screen.findByRole('button', { name: /QA-412/ });
    await user.click(issueBtn);

    expect(await screen.findByRole('heading', { name: 'Kupon indirimi uygulanmıyor' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Açıklama' }));
    expect(screen.getByText(/Sepete git/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
    expect(await screen.findByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Görseli düzenle' }));
    await user.click(screen.getByRole('button', { name: 'Gizlemeyi uygula' }));
    expect(screen.getByText('1 alan gizlendi')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Düzelmiş' }));
    const tckn = '10000000146';
    const orderNo = '10000000147';
    await user.type(
      screen.getByLabelText('Not (isteğe bağlı)'),
      `Müşteri tester@example.test, TCKN ${tckn}, sipariş ${orderNo}`,
    );
    expect(screen.getByText('2 veri maskelendi')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Yorumu önizle' }));
    const preview = screen.getByRole('region', { name: 'Maskelenmiş yeniden test yorumu' });
    expect(preview).not.toHaveTextContent(tckn);
    expect(preview).not.toHaveTextContent('tester@example.test');
    expect(preview).toHaveTextContent(orderNo);
    expect(preview).toHaveTextContent(/!yeniden-test-[a-f0-9]+-1\.png\|thumbnail!/);

    await user.click(screen.getByRole('button', { name: "Jira'ya ekle" }));
    expect(await screen.findByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();
    expect(submitRetest).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        issueKey: 'QA-412',
        outcome: 'fixed',
        screenshots: [{ filename: expect.stringMatching(/^yeniden-test-[a-f0-9]+-1\.png$/), data: editedPng }],
      }),
    );
    expect(screen.getByRole('link', { name: /Jira'da aç/ })).toHaveAttribute(
      'href',
      'https://jira.example.test/browse/QA-412',
    );
  });

  it('A4: test bekleyen hata yoksa anahtarla ekleme çalışır', async () => {
    const { getRetestIssue } = setup(
      { retestProjectKey: 'QA', retestStatusId: '10100', retestStatusName: 'Test' },
      true,
      {
        listRetestIssues: vi.fn().mockResolvedValue({ projectKey: 'QA', total: 0, issues: [] }),
      },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    expect(await screen.findByText('Test bekleyen hata yok')).toBeVisible();

    await user.type(screen.getByLabelText('Anahtarla ekle'), 'qa-412');
    await user.click(screen.getByRole('button', { name: 'Aç' }));
    await waitFor(() => expect(getRetestIssue).toHaveBeenCalledWith(expect.anything(), 'QA-412'));
    expect(await screen.findByRole('heading', { name: 'Kupon indirimi uygulanmıyor' })).toBeVisible();
  });

  it('A10 & A12: durum değişince onay ister; kısmi ek hatasında Yeniden dene aynı kimlikle çalışır', async () => {
    const submitRetest = vi.fn<NonNullable<JiraHostBridge['submitRetest']>>()
      .mockResolvedValueOnce({
        status: 'status-changed',
        issueKey: 'QA-412',
        currentStatus: { id: '6', name: 'Closed' },
        attachmentResults: [],
        commentStatus: 'missing',
      })
      .mockResolvedValueOnce({
        status: 'partial',
        issueKey: 'QA-412',
        attachmentResults: [{ filename: 'yeniden-test-12345678-1.png', status: 'missing', error: 'HTTP 500' }],
        commentStatus: 'missing',
        errorMessage: 'Ek yüklenemedi; yorum eklenmedi.',
      })
      .mockResolvedValueOnce({
        status: 'saved',
        issueKey: 'QA-412',
        issueUrl: 'https://jira.example.test/browse/QA-412',
        attachmentResults: [{ filename: 'yeniden-test-12345678-1.png', status: 'confirmed' }],
        commentStatus: 'confirmed',
      });

    setup(
      { retestProjectKey: 'QA', retestStatusId: '10100', retestStatusName: 'Test' },
      true,
      { submitRetest },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
    await user.click(screen.getByRole('button', { name: 'Düzelmemiş' }));
    await user.click(screen.getByRole('button', { name: "Jira'ya ekle" }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('QA-412 artık “Closed” durumunda');
    await user.click(within(dialog).getByRole('button', { name: 'Yine de ekle' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Ek yüklenemedi; yorum eklenmedi.');
    const retryBtn = screen.getByRole('button', { name: 'Yeniden dene' });
    await user.click(retryBtn);

    expect(await screen.findByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();
    expect(submitRetest.mock.calls[2]?.[1].retestId).toBe(submitRetest.mock.calls[1]?.[1].retestId);
    expect(submitRetest.mock.calls[2]?.[1].allowStatusMismatch).toBe(true);
  });

  it('yetkisiz kullanıcı ve silinmiş kayıt durumlarını açıkça gösterir', async () => {
    const getRetestIssue = vi.fn<NonNullable<JiraHostBridge['getRetestIssue']>>()
      .mockResolvedValueOnce({
        key: 'QA-412',
        summary: 'Yorum izni yok',
        statusId: '10100',
        statusName: 'Test',
        permissions: {
          addComments: { key: 'ADD_COMMENTS', name: 'Yorum Ekleme', havePermission: false },
          createAttachments: null,
        },
      })
      .mockRejectedValueOnce(new Error('QA-999 kaydı Jira’da bulunamadı (silinmiş olabilir).'));

    setup(
      { retestProjectKey: 'QA', retestStatusId: '10100', retestStatusName: 'Test' },
      true,
      { getRetestIssue },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Yorum Ekleme');
    expect(screen.getByRole('button', { name: "Jira'ya ekle" })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Başka hata seç' }));
    await user.type(screen.getByLabelText('Anahtarla ekle'), 'QA-999');
    await user.click(screen.getByRole('button', { name: 'Aç' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('silinmiş olabilir');
  });

  it('bulgu kaydı açıkken Yeniden test sekmesine geçmek bulgu kaydını bozmaz', async () => {
    setup({ retestProjectKey: 'QA', retestStatusId: '10100', retestStatusName: 'Test' });
    const user = userEvent.setup();
    // Bulgu kaydında Adım 3'e geçip başlığı düzenle
    await user.click(screen.getByRole('button', { name: /Bulgu Kaydı/ }));
    const titleInput = screen.getByLabelText('Bulgu başlığı');
    await user.clear(titleInput);
    await user.type(titleInput, 'Özel bulgu başlığı');

    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    await user.click(screen.getByRole('button', { name: 'Düzelmiş' }));
    await user.click(screen.getByRole('button', { name: "Jira'ya ekle" }));
    expect(await screen.findByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();

    await user.click(screen.getByRole('tab', { name: 'Bulgu kaydı' }));
    expect(screen.getByLabelText('Bulgu başlığı')).toHaveValue('Özel bulgu başlığı');
  });
});

const ready = { retestProjectKey: 'QA', retestStatusId: '10100', retestStatusName: 'Test' };
const idleSession: LiveSessionSnapshot = { recording: false, stepsCount: 0, errorsCount: 0, noiseFilteredCount: 0 };

/** Kanıt: 2 adım, 1 ağ hatası, 2 istek (biri kayıtta seçilmiş), 1 görüntü. */
function recordedBundle(): EvidenceBundle {
  const at = '2026-12-11T10:00:00.000Z';
  return {
    id: 'retest-bundle',
    createdAt: at,
    channel: 'web',
    environment: { platform: 'web', url: 'https://shop.test.internal/sepet' },
    steps: [
      { id: 's1', timestamp: at, action: 'input', label: "Müşteri no alanına '10000000146' değeri girildi" },
      { id: 's2', timestamp: at, action: 'click', label: '"Kuponu uygula" öğesine tıklandı' },
    ],
    networkErrors: [{ id: 'n1', timestamp: at, method: 'GET', url: 'https://shop.test.internal/api/bozuk', status: 500 }],
    consoleErrors: [],
    networkRequests: [
      { id: 'r1', timestamp: at, method: 'POST', url: 'https://shop.test.internal/api/kupon', status: 200 },
      { id: 'r2', timestamp: at, method: 'GET', url: 'https://shop.test.internal/api/sepet', status: 200 },
    ],
    capturedNetworkRequestIds: ['r1'],
    files: [captureResult.file],
    noiseFilteredCount: 0,
  };
}

function setupRecording(
  pending: PendingRetest | null = null,
  session: Partial<LiveSessionSnapshot> = {},
  jira: Partial<JiraHostBridge> = {},
  prefs: Partial<UiPreferences> = {},
) {
  let capture: ((value: RetestCapture) => void) | undefined;
  let update: ((value: LiveSessionSnapshot) => void) | undefined;
  const retest = {
    finish: vi.fn().mockResolvedValue(undefined),
    onCaptured: vi.fn((listener: (value: RetestCapture) => void) => {
      capture = listener;
      return () => undefined;
    }),
    load: vi.fn().mockResolvedValue(pending),
    saveEvidence: vi.fn().mockResolvedValue(undefined),
    saveReview: vi.fn().mockResolvedValue(undefined),
    clear: vi.fn().mockResolvedValue(undefined),
  } satisfies NonNullable<HostBridge['retest']>;
  const live = { ...idleSession, recording: true, startedAt: new Date().toISOString() };
  const startSession = vi.fn(async (retestIssueKey?: string): Promise<LiveSessionSnapshot> => ({
    ...live,
    ...(retestIssueKey ? { retestIssueKey } : {}),
  }));
  const utils = setup({ ...ready, ...prefs }, true, jira, {
    retest,
    startSession,
    captureScreenshot: vi.fn().mockResolvedValue(null),
    stopSession: vi.fn().mockResolvedValue(idleSession),
    discardSession: vi.fn().mockResolvedValue(idleSession),
    getSessionState: vi.fn().mockResolvedValue({ ...idleSession, ...session }),
    subscribeSessionUpdates: (listener) => {
      update = listener;
      return () => undefined;
    },
  });
  return {
    ...utils,
    retest,
    startSession,
    capture: (value: RetestCapture) => act(() => {
      update?.(idleSession);
      capture?.(value);
    }),
  };
}

describe('Yeniden test: canlı kayıt ve kanıt seçimi (Dalga 2)', () => {
  it('A5: kayıt hatayla başlar, biten kaydın kanıtı sonuç formuna gelir ve seçilenler yorumla .zip olarak gider', async () => {
    const { startSession, retest, capture, submitRetest } = setupRecording();
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    expect(screen.queryByRole('button', { name: 'Düzelmiş' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Kaydı başlat' }));
    expect(startSession).toHaveBeenCalledWith('QA-412');
    expect(await screen.findByRole('heading', { name: 'QA-412 yeniden test ediliyor' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Kaydı durdur' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sonucu gir' }));
    expect(retest.finish).toHaveBeenCalledOnce();
    capture({ issueKey: 'QA-412', bundle: recordedBundle() });

    expect(await screen.findByRole('checkbox', { name: 'Adımlar, gönderime ekle' })).toBeChecked();
    expect(screen.getByText('2 istek, 1 seçili')).toBeVisible();
    expect(screen.getByText('1 veri maskelendi')).toBeVisible();
    // Kayıttan gelen kanıt zaten saklıdır; panel yalnızca değiştirince yazar
    expect(retest.saveEvidence).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Düzelmiş' }));
    await user.click(screen.getByRole('button', { name: 'Yorumu önizle' }));
    const preview = screen.getByRole('region', { name: 'Maskelenmiş yeniden test yorumu' });
    expect(preview).toHaveTextContent('POST /api/kupon: 200');
    expect(preview).not.toHaveTextContent('/api/sepet');
    expect(preview).not.toHaveTextContent('/api/bozuk');
    expect(preview).not.toHaveTextContent('10000000146');

    await user.click(screen.getByRole('button', { name: "Jira'ya ekle" }));
    expect(await screen.findByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();
    const payload = submitRetest.mock.calls[0]![1];
    expect(payload.logs?.filename).toBe(`yeniden-test-${payload.retestId}.zip`);
    expect(payload.comment).toContain(`[^${payload.logs?.filename}]`);
    expect(retest.clear).toHaveBeenCalledOnce();
  });

  it('düzelmiş hatada yakalanan hatalar seçili gelmez, düzelmemişte gelir; elle seçim korunur', async () => {
    const { capture } = setupRecording();
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    capture({ issueKey: 'QA-412', bundle: recordedBundle() });
    const errors = await screen.findByRole('checkbox', { name: 'Hatalar, gönderime ekle' });
    await user.click(screen.getByRole('button', { name: 'Düzelmemiş' }));
    expect(errors).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Düzelmiş' }));
    expect(errors).not.toBeChecked();
    await user.click(errors);
    await user.click(screen.getByRole('button', { name: 'Düzelmemiş' }));
    await user.click(screen.getByRole('button', { name: 'Düzelmiş' }));
    expect(errors).toBeChecked();
  });

  it('hiçbir günlük seçilmezse .zip ve yorumdaki dosya bağlantısı oluşmaz', async () => {
    const { capture, submitRetest } = setupRecording();
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    capture({ issueKey: 'QA-412', bundle: { ...recordedBundle(), capturedNetworkRequestIds: [] } });
    await user.click(await screen.findByRole('checkbox', { name: 'Adımlar, gönderime ekle' }));
    await user.click(screen.getByRole('button', { name: 'Düzelmiş' }));
    await user.click(screen.getByRole('button', { name: "Jira'ya ekle" }));
    await screen.findByRole('heading', { name: 'Yeniden test kaydedildi' });
    const payload = submitRetest.mock.calls[0]![1];
    expect(payload.logs).toBeUndefined();
    expect(payload.comment).not.toContain('Günlükler');
    expect(payload.comment).not.toContain('*Adımlar*');
  });

  it('A13: saklanan yarım test sonucu, notu ve seçimleriyle geri gelir', async () => {
    const { getRetestIssue, retest } = setupRecording({
      issueKey: 'QA-412',
      bundle: recordedBundle(),
      review: {
        issueKey: 'QA-412', retestId: 'abcdef12', testedAt: '2026-12-11T10:05:00.000Z', outcome: 'not-fixed',
        note: 'Hâlâ 500 dönüyor', steps: false, errors: true, requestIds: ['r2'],
        uploaded: ['yeniden-test-abcdef12-1.png'], commentAttempted: false,
      },
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    expect(await screen.findByLabelText('Not (isteğe bağlı)')).toHaveValue('Hâlâ 500 dönüyor');
    expect(getRetestIssue).toHaveBeenCalledWith(expect.anything(), 'QA-412');
    expect(screen.getByRole('button', { name: 'Düzelmemiş' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('checkbox', { name: 'Adımlar, gönderime ekle' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Hatalar, gönderime ekle' })).toBeChecked();
    // Yüklenmiş ek yeniden denemede tanınır
    expect(screen.getByText(/yeniden-test-abcdef12-1\.png.*Jira’da kayıtlı/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Yeniden dene' })).toBeVisible();
    expect(retest.saveEvidence).not.toHaveBeenCalled();
  });

  it('yüklemeden sonra seçim değişirse ekler yeni kimlikle gider', async () => {
    const submitRetest = vi.fn<NonNullable<JiraHostBridge['submitRetest']>>().mockImplementation(async (_conn, payload) => ({
      status: 'partial',
      issueKey: 'QA-412',
      attachmentResults: [
        ...payload.screenshots.map(({ filename }) => ({ filename, status: 'confirmed' as const })),
        { filename: payload.logs!.filename, status: 'missing' as const },
      ],
      commentStatus: 'missing',
      errorMessage: 'Bazı ekler yüklenemedi; yorum eklenmedi.',
    }));
    const { capture } = setupRecording(null, {}, { submitRetest });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    capture({ issueKey: 'QA-412', bundle: recordedBundle() });
    await user.click(await screen.findByRole('button', { name: 'Düzelmemiş' }));
    await user.click(screen.getByRole('button', { name: "Jira'ya ekle" }));
    expect(await screen.findByText(/^Günlükler .*eksik, yeniden denenecek\.$/)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(submitRetest).toHaveBeenCalledTimes(2));
    await user.click(await screen.findByRole('checkbox', { name: 'Adımlar, gönderime ekle' }));
    await user.click(screen.getByRole('button', { name: 'Yeniden dene' }));
    await waitFor(() => expect(submitRetest).toHaveBeenCalledTimes(3));
    const ids = submitRetest.mock.calls.map(([, payload]) => payload.retestId);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it('başka hata seçmek toplanan kanıtı sormadan silmez', async () => {
    const { capture, retest } = setupRecording();
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    capture({ issueKey: 'QA-412', bundle: recordedBundle() });
    await screen.findByRole('checkbox', { name: 'Adımlar, gönderime ekle' });
    await user.click(screen.getByRole('button', { name: 'Başka hata seç' }));
    expect(retest.clear).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Vazgeç' }));
    expect(screen.getByRole('checkbox', { name: 'Adımlar, gönderime ekle' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Başka hata seç' }));
    await user.click(screen.getByRole('button', { name: 'Sil ve hata seç' }));
    expect(retest.clear).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: /QA-410/ })).toBeVisible();
  });

  it('A7: bulgu kaydı sürerken yeniden test kaydı başlatılamaz', async () => {
    const { startSession } = setupRecording(null, { recording: true, startedAt: new Date().toISOString() });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: /QA-412/ }));
    expect(await screen.findByText('Bulgu kaydı sürüyor')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Kaydı başlat' })).toBeNull();
    expect(startSession).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Bulgu kaydına dön' }));
    expect(screen.getByRole('tab', { name: 'Bulgu kaydı' })).toHaveAttribute('aria-selected', 'true');
  });

  it('kayıt panel yeniden açıldığında da sürer; Jira bağlantısı o an yokken bile bitirilebilir', async () => {
    const { retest } = setupRecording(
      null,
      { recording: true, startedAt: new Date().toISOString(), retestIssueKey: 'QA-412' },
      {},
      { jiraBaseUrl: '' },
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    await user.click(await screen.findByRole('button', { name: 'Sonucu gir' }));
    expect(retest.finish).toHaveBeenCalledOnce();
  });

  it('paketlenmeden durmuş kayıt kendiliğinden toplanır', async () => {
    const { retest } = setupRecording(null, { retestIssueKey: 'QA-412' });
    await waitFor(() => expect(retest.finish).toHaveBeenCalledOnce());
  });

  it('saklanan hata Jira’dan okunamazsa neden görünür ve tekrar denenir', async () => {
    const getRetestIssue = vi.fn<NonNullable<JiraHostBridge['getRetestIssue']>>()
      .mockRejectedValueOnce(new Error('Jira yanıt vermedi.'))
      .mockResolvedValueOnce({ key: 'QA-412', summary: 'Kupon', statusId: '10100', statusName: 'Test' });
    setupRecording({ issueKey: 'QA-412', bundle: recordedBundle() }, {}, { getRetestIssue });
    const user = userEvent.setup();
    await user.click(screen.getByRole('tab', { name: 'Yeniden test' }));
    expect(await screen.findByText('QA-412 açılamadı')).toBeVisible();
    expect(screen.getByText('Jira yanıt vermedi.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Tekrar dene' }));
    expect(await screen.findByRole('checkbox', { name: 'Adımlar, gönderime ekle' })).toBeVisible();
  });
});
