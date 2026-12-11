// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import {
  DEFAULT_UI_PREFERENCES,
  type HostBridge,
  type JiraHostBridge,
  type UiPreferences,
} from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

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

    await user.selectOptions(await screen.findByLabelText('Jira projesi'), 'QA');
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
