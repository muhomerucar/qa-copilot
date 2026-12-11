// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { createRequire } from 'node:module';
import type { EvidenceBundle } from '@qa-copilot/core';
import { createEvidenceZip, type ExecutionTestsResult } from '@qa-copilot/jira-kit';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge, type JiraHostBridge, type UiPreferences } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

const requireFromJiraKit = createRequire(createRequire(import.meta.url).resolve('@qa-copilot/jira-kit'));
const { unzipSync } = requireFromJiraKit('fflate') as { unzipSync(bytes: Uint8Array): Record<string, Uint8Array> };

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const editedPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB10AAAAASUVORK5CYII=';

vi.mock('../components/BlurModal.js', () => ({
  BlurModal: ({ onSave }: { onSave: (url: string, count: number) => void }) => (
    <button type="button" onClick={() => onSave(`data:image/png;base64,${editedPng}`, 1)}>Gizlemeyi uygula</button>
  ),
}));

vi.mock('@qa-copilot/jira-kit', async (importOriginal) => {
  const jiraKit = await importOriginal<typeof import('@qa-copilot/jira-kit')>();
  return { ...jiraKit, createEvidenceZip: vi.fn(jiraKit.createEvidenceZip) };
});

const captureResult = {
  file: { id: 'shot-1', name: 'shot.png', kind: 'screenshot' as const, mimeType: 'image/png', sizeBytes: 68, dataUrl: `data:image/png;base64,${png}` },
};

function setup(
  prefs: Partial<UiPreferences> = {},
  hasPat: boolean | JiraHostBridge['hasSessionPat'] = true,
  initialBundle: EvidenceBundle | null = null,
  listExecutionTests?: JiraHostBridge['listExecutionTests'],
  statusBridge?: Pick<JiraHostBridge, 'listExecutionStatuses' | 'getExecutionRunStatus'>,
) {
  const captureExecutionScreenshot = vi.fn<NonNullable<HostBridge['captureExecutionScreenshot']>>().mockResolvedValue(captureResult);
  const saveExecutionEvidence = vi.fn<NonNullable<JiraHostBridge['saveExecutionEvidence']>>()
    .mockImplementation(async (_conn, input) => ({
      executionKey: input.executionId,
      scenarioKey: input.scenarioId,
      outcome: input.outcome,
      evidenceResults: [...input.screenshots, ...(input.files ?? [])].map(({ filename }) => ({ filename, status: 'confirmed' })),
      ...(input.outcome === 'keep' ? {} : { outcomeStatus: 'confirmed' }),
      ...(input.comment ? { commentStatus: 'confirmed' as const } : {}),
      ...(input.defectKey ? { defectResult: { issueKey: input.defectKey, status: 'confirmed' } } : {}),
    }));
  const submitIssue = vi.fn<JiraHostBridge['submitIssue']>().mockResolvedValue({
    status: 'created', issueKey: 'QA-30', attachmentResults: [], linkResults: [],
  });
  const requestSitePermission = vi.fn().mockResolvedValue(true);
  const startSession = vi.fn();
  const { unmount } = render(<AppShell initialBundle={initialBundle} bridge={{
    mode: 'extension',
    startSession,
    captureExecutionScreenshot,
    requestSitePermission,
    loadPreferences: () => ({ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.example.test', ...prefs }),
    copyText: vi.fn(), downloadBinary: vi.fn(), savePreferences: vi.fn(),
    jira: { saveExecutionEvidence, ...(listExecutionTests ? { listExecutionTests } : {}), ...statusBridge,
      hasSessionPat: typeof hasPat === 'function' ? hasPat : vi.fn().mockResolvedValue(hasPat), setSessionPat: vi.fn(), clearSessionPat: vi.fn(),
      testConnection: vi.fn(), fetchCreateMeta: vi.fn(), submitIssue, retryArtifacts: vi.fn() },
  }} />);
  return { captureExecutionScreenshot, saveExecutionEvidence, submitIssue, requestSitePermission, startSession, unmount };
}

afterEach(() => {
  cleanup();
  vi.mocked(createEvidenceZip).mockClear();
  vi.restoreAllMocks();
});

it.each([
  ['Jira adresi yokken', { jiraBaseUrl: '' }, true, 'Jira Data Center adresini ekle.'],
  ['yalnızca Jira Cloud bağlıyken', { jiraTarget: 'cloud' as const }, true, 'Jira ortamını Data Center olarak seç.'],
  ['erişim anahtarı yokken', {}, false, 'Jira erişim anahtarını ekle.'],
])('%s sekme görünür, eksik bağlantıyı söyler ve Jira ayarlarını açar', async (_case, prefs, hasPat, description) => {
  const { saveExecutionEvidence } = setup(prefs, hasPat);
  const user = userEvent.setup();
  expect(screen.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  expect(await screen.findByText('Jira bağlantısı gerekiyor')).toBeVisible();
  expect(screen.getByText(description)).toBeVisible();
  expect(screen.queryByLabelText('Koşum kaydı')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Jira ayarlarını aç' }));
  expect(await screen.findByRole('heading', { name: 'Jira bağlantısı' })).toBeVisible();
  expect(screen.queryByRole('tablist', { name: 'Çalışma alanı' })).not.toBeInTheDocument();
  expect(saveExecutionEvidence).not.toHaveBeenCalled();
});

it('web panelinde sekme görünür ve eklenti gerektiğini söyler', async () => {
  render(<AppShell initialBundle={null} bridge={{ mode: 'web', copyText: vi.fn(), downloadBinary: vi.fn(),
    loadPreferences: () => ({ ...DEFAULT_UI_PREFERENCES, jiraBaseUrl: 'https://jira.example.test' }), savePreferences: vi.fn() }} />);
  await userEvent.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  expect(screen.getByText('Tarayıcı eklentisi gerekiyor')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Jira ayarlarını aç' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Bulgu kaydına dön' }));
  expect(screen.getByRole('tab', { name: 'Bulgu kaydı' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('button', { name: 'Örnek vakayla dene' })).toBeVisible();
});

it('kanıt eklemeden yalnız koşum sonucu kaydedilir', async () => {
  const { saveExecutionEvidence } = setup({}, true, null, undefined, {
    listExecutionStatuses: vi.fn().mockResolvedValue(['PASS', 'FAIL']),
    getExecutionRunStatus: vi.fn().mockResolvedValue('TODO'),
  });
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  await screen.findByRole('option', { name: 'Geçti (PASS)' });
  expect(screen.queryByRole('button', { name: 'Koşuma kaydet' })).not.toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Koşum sonucu'), 'PASS');
  const save = screen.getByRole('button', { name: 'Koşuma kaydet' });
  expect(save).toHaveClass('qc-btn-primary');
  expect(screen.getByRole('button', { name: 'Ekran görüntüsü al' })).not.toHaveClass('qc-btn-primary');
  await user.click(save);
  expect(await screen.findByText('QA-10 / QA-20 koşumunun sonucu “Geçti (PASS)” olarak kaydedildi.')).toBeVisible();
  expect(saveExecutionEvidence.mock.calls[0]?.[1]).toEqual({
    executionId: 'QA-10', scenarioId: 'QA-20', outcome: { status: 'PASS' }, screenshots: [],
  });
  expect(screen.queryByRole('button', { name: 'Koşuma kaydet' })).not.toBeInTheDocument();
});

it('sekme değişiminde koşum taslağını korur ve yalnız düzenlenen görüntüyü gönderir', async () => {
  const { captureExecutionScreenshot, saveExecutionEvidence, startSession } = setup({}, true, null, undefined, {
    listExecutionStatuses: vi.fn().mockResolvedValue(['FAIL']),
    getExecutionRunStatus: vi.fn().mockResolvedValue('TODO'),
  });
  const user = userEvent.setup();
  const finding = screen.getByRole('tab', { name: 'Bulgu kaydı' });
  const execution = screen.getByRole('tab', { name: 'Koşum kanıtı' });
  expect(finding).toHaveAttribute('aria-selected', 'true');
  finding.focus();
  await user.keyboard('{ArrowRight}');
  expect(execution).toHaveFocus();
  await user.type(screen.getByLabelText('Koşum kaydı'), 'qa-10');
  await user.type(screen.getByLabelText('Test kaydı'), 'QA-20');
  await screen.findByRole('option', { name: 'Başarısız (FAIL)' });
  await user.selectOptions(screen.getByLabelText('Koşum sonucu'), 'FAIL');
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  await user.click(await screen.findByRole('button', { name: 'Görseli düzenle' }));
  await user.click(screen.getByRole('button', { name: 'Gizlemeyi uygula' }));
  expect(screen.getByText('1 alan gizlendi', { exact: true })).toBeVisible();
  expect(screen.queryByText(/önceki görüntü/i)).not.toBeInTheDocument();
  await user.click(finding);
  expect(screen.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
  await user.click(execution);
  expect(screen.getByLabelText('Koşum kaydı')).toHaveValue('qa-10');
  await waitFor(() => expect(screen.getByLabelText('Koşum sonucu')).toHaveValue('FAIL'));
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  await waitFor(() => expect(saveExecutionEvidence).toHaveBeenCalledWith({ target: 'data-center', baseUrl: 'https://jira.example.test' }, {
    executionId: 'QA-10', scenarioId: 'QA-20', outcome: { status: 'FAIL' },
    screenshots: [{
      filename: expect.stringMatching(/^qa-evidence-.*\.png$/),
      capturedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      data: editedPng,
    }],
  }));
  expect(await screen.findByText('QA-10 / QA-20 koşumunda 1 görüntü kayıtlı. Sonuç “Başarısız (FAIL)” olarak kaydedildi.')).toBeVisible();
  expect(startSession).not.toHaveBeenCalled();
  expect(captureExecutionScreenshot).toHaveBeenCalledOnce();
});

it('panel kapanınca görsel düzenleme bildiriminin zamanlayıcısını iptal eder', async () => {
  const { unmount } = setup();
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  await user.click(await screen.findByRole('button', { name: 'Görseli düzenle' }));
  const apply = screen.getByRole('button', { name: 'Gizlemeyi uygula' });
  const scheduleTimeout = vi.spyOn(window, 'setTimeout');
  const clearTimeout = vi.spyOn(window, 'clearTimeout');
  fireEvent.click(apply);
  const toastTimerIndex = scheduleTimeout.mock.calls.findIndex(([, delay]) => delay === 2600);
  const toastTimer = scheduleTimeout.mock.results[toastTimerIndex]?.value;
  expect(toastTimer).toBeDefined();
  unmount();
  expect(clearTimeout).toHaveBeenCalledWith(toastTimer);
});

it('izin ve gönderim hatasından sonra taslakla yeniden dener', async () => {
  const { captureExecutionScreenshot, saveExecutionEvidence, requestSitePermission } = setup();
  captureExecutionScreenshot.mockResolvedValueOnce({ file: null, issue: 'permission-required' });
  saveExecutionEvidence.mockRejectedValueOnce(new Error('Koşum bulunamadı.'));
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  await user.click(await screen.findByRole('button', { name: 'Site izni ver' }));
  expect(requestSitePermission).toHaveBeenCalledWith({ refreshRecording: false });
  await user.type(screen.getByLabelText('Koşum kaydı'), 'QA-10');
  await user.type(screen.getByLabelText('Test kaydı'), 'QA-20');
  const submit = screen.getByRole('button', { name: 'Koşuma kaydet' });
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('Koşum bulunamadı.');
  expect(screen.getByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toBeVisible();
  await user.click(submit);
  expect(saveExecutionEvidence.mock.calls[1]).toEqual(saveExecutionEvidence.mock.calls[0]);
});

it('belirsiz yükleme sonrası düzenleyince önceki koşumu gösterir ve yeni sürümü ayrı gönderir', async () => {
  const { saveExecutionEvidence } = setup();
  saveExecutionEvidence.mockRejectedValueOnce(new Error('Kaydın sonucu doğrulanamadı.'));
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  const execution = screen.getByLabelText('Koşum kaydı');
  await user.type(execution, 'QA-10');
  await user.type(screen.getByLabelText('Test kaydı'), 'QA-20');
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  const submit = screen.getByRole('button', { name: 'Koşuma kaydet' });
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('Kaydın sonucu doğrulanamadı.');
  await user.clear(execution);
  await user.type(execution, 'QA-11');
  await user.click(screen.getByRole('button', { name: 'Görseli düzenle' }));
  await user.click(screen.getByRole('button', { name: 'Gizlemeyi uygula' }));
  const warning = await screen.findByText(/önceki görüntü yüklenmiş olabilir/i);
  expect(warning).toHaveTextContent('QA-10 / QA-20');
  await user.click(submit);
  await waitFor(() => expect(saveExecutionEvidence).toHaveBeenCalledTimes(2));
  const original = saveExecutionEvidence.mock.calls[0]![1].screenshots[0]!;
  const edited = saveExecutionEvidence.mock.calls[1]![1].screenshots[0]!;
  expect(edited.filename).not.toBe(original.filename);
  expect(edited.data).toBe(editedPng);
  expect(warning).toBeVisible();
});

it('erişim anahtarı düşerse taslak korunur; Ayarlar’dan dönünce form kaldığı yerden sürer', async () => {
  const hasSessionPat = vi.fn().mockResolvedValue(true);
  setup({}, hasSessionPat);
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  expect(await screen.findByRole('button', { name: 'Koşuma kaydet' })).toBeVisible();
  hasSessionPat.mockResolvedValue(false);
  await user.click(screen.getByRole('tab', { name: 'Bulgu kaydı' }));
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  await user.click(await screen.findByRole('button', { name: 'Jira ayarlarını aç' }));
  hasSessionPat.mockResolvedValue(true);
  await user.click(screen.getByRole('button', { name: /Ayarlar/ }));
  expect(await screen.findByLabelText('Koşum kaydı')).toHaveValue('QA-10');
  expect(screen.getByRole('button', { name: 'Koşuma kaydet' })).toBeVisible();
});

it('yalnız Xray’den gelen seçenekleri ve seçili koşumun mevcut sonucunu gösterir', async () => {
  setup({}, true, null, undefined, {
    listExecutionStatuses: vi.fn().mockResolvedValue(['PASS', 'Blocked/QA']),
    getExecutionRunStatus: vi.fn().mockResolvedValue('FAIL'),
  });
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  expect(await screen.findByText('Mevcut sonuç “Başarısız (FAIL)”')).toBeVisible();
  const outcome = screen.getByRole('combobox', { name: 'Koşum sonucu' });
  const options = within(outcome).getAllByRole('option').map((option) => option.textContent);
  expect(options).toEqual(['Mevcut sonucu koru', 'Geçti (PASS)', 'Blocked/QA']);
  expect(outcome).toHaveValue('');
});

it('statü listesi beklenirken sonuç kapalıdır, alınamazsa Geçti ve Başarısız seçilebilir', async () => {
  let rejectCatalog!: (error: Error) => void;
  const { saveExecutionEvidence } = setup({}, true, createSampleEvidenceBundle(), undefined, {
    listExecutionStatuses: vi.fn().mockImplementation(() => new Promise((_resolve, reject) => { rejectCatalog = reject; })),
    getExecutionRunStatus: vi.fn().mockResolvedValue('Blocked/QA'),
  });
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  await user.click(screen.getByRole('checkbox', { name: 'Okunur özet (.txt)' }));
  const save = screen.getByRole('button', { name: 'Koşuma kaydet' });
  const outcome = screen.getByRole('combobox', { name: 'Koşum sonucu' });
  expect(await screen.findByText('Mevcut sonuç “Blocked/QA”')).toBeVisible();
  expect(screen.getByText('Sonuç seçenekleri okunuyor…')).toBeVisible();
  expect(outcome).toBeDisabled();
  expect(save).toBeEnabled();
  await act(async () => { rejectCatalog(new Error('Xray API unavailable')); });
  expect(screen.getByText('Sonuç listesi alınamadı. Temel sonuçları seçebilirsin.')).toBeVisible();
  expect(within(outcome).getAllByRole('option').map((option) => option.textContent))
    .toEqual(['Mevcut sonucu koru', 'Geçti (PASS)', 'Başarısız (FAIL)']);
  expect(outcome).toHaveValue('');
  await user.click(save);
  await waitFor(() => expect(saveExecutionEvidence.mock.calls[0]?.[1]).toMatchObject({ outcome: 'keep' }));
});

it('liste alınamadığında seçilen sonucu eski ağ geçidinin de tanıdığı biçimde kaydeder', async () => {
  const { saveExecutionEvidence } = setup({}, true, createSampleEvidenceBundle(), undefined, {
    listExecutionStatuses: vi.fn().mockRejectedValue(new Error('HTTP 404')),
    getExecutionRunStatus: vi.fn().mockResolvedValue('TODO'),
  });
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  await user.click(screen.getByRole('checkbox', { name: 'Okunur özet (.txt)' }));
  await screen.findByRole('option', { name: 'Başarısız (FAIL)' });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Koşum sonucu' }), 'FAIL');
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  await waitFor(() => expect(saveExecutionEvidence.mock.calls[0]?.[1]).toMatchObject({ outcome: 'FAIL' }));
  expect(await screen.findByText(/Sonuç “Başarısız \(FAIL\)” olarak kaydedildi/)).toBeVisible();
});

it('test değişince sonuç seçimini temizler ve geç gelen eski statüyü göstermez', async () => {
  let resolveOld!: (status: string) => void;
  const getExecutionRunStatus = vi.fn<NonNullable<JiraHostBridge['getExecutionRunStatus']>>()
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValue('FAIL');
  setup({}, true, null, undefined, {
    listExecutionStatuses: vi.fn().mockResolvedValue(['PASS', 'Blocked/QA']),
    getExecutionRunStatus,
  });
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  await waitFor(() => expect(getExecutionRunStatus).toHaveBeenCalledOnce());
  const outcome = screen.getByRole('combobox', { name: 'Koşum sonucu' });
  await user.selectOptions(outcome, 'Blocked/QA');
  fireEvent.change(screen.getByLabelText('Test kaydı'), { target: { value: 'QA-21' } });
  expect(outcome).toHaveValue('');
  expect(await screen.findByText('Mevcut sonuç “Başarısız (FAIL)”')).toBeVisible();
  await act(async () => { resolveOld('TODO'); });
  expect(screen.queryByText('Mevcut sonuç “Bekliyor (TODO)”')).not.toBeInTheDocument();
});

async function openExecutionWithIds(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  await user.type(screen.getByLabelText('Koşum kaydı'), 'QA-10');
  await user.type(screen.getByLabelText('Test kaydı'), 'QA-20');
}

it('bulgu paketi yokken dosya grubu görünmez', async () => {
  setup();
  await openExecutionWithIds(userEvent.setup());
  expect(screen.queryByRole('group', { name: 'Bulgu paketinden' })).not.toBeInTheDocument();
});

it('yalnız güncel koşumun testlerini sunar ve eski istek geç biterse listeyi geri almaz', async () => {
  let resolveOld!: (result: ExecutionTestsResult) => void;
  const list = vi.fn<NonNullable<JiraHostBridge['listExecutionTests']>>()
    .mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; }))
    .mockResolvedValueOnce({ executionKey: 'QA-11', tests: [{ key: 'QA-21', summary: 'Kupon kontrolü' }], complete: true });
  const { saveExecutionEvidence } = setup({}, true, createSampleEvidenceBundle(), list);
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  const execution = screen.getByLabelText('Koşum kaydı');
  fireEvent.change(execution, { target: { value: 'qa-10' } });
  await waitFor(() => expect(list).toHaveBeenCalledTimes(1));
  fireEvent.change(execution, { target: { value: 'QA-11' } });
  const picker = await screen.findByRole('combobox', { name: 'Test kaydı' });
  await within(picker).findByRole('option', { name: 'QA-21 — Kupon kontrolü' });
  resolveOld({ executionKey: 'QA-10', tests: [{ key: 'QA-20', summary: 'Eski test' }], complete: true });
  await user.selectOptions(picker, 'QA-21');
  expect(within(picker).queryByRole('option', { name: /Eski test/ })).not.toBeInTheDocument();
  await user.click(screen.getByRole('checkbox', { name: 'Okunur özet (.txt)' }));
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  await waitFor(() => expect(saveExecutionEvidence.mock.calls[0]?.[1]).toMatchObject({
    executionId: 'QA-11', scenarioId: 'QA-21',
  }));
});

it('test listesi alınamazsa elle girilen test kaydıyla devam edilebilir', async () => {
  const list = vi.fn<NonNullable<JiraHostBridge['listExecutionTests']>>().mockRejectedValueOnce(new Error('Jira kullanılamıyor'));
  setup({}, true, createSampleEvidenceBundle(), list);
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  await user.type(screen.getByLabelText('Koşum kaydı'), 'QA-10');
  expect(await screen.findByText('Test listesi alınamadı. Test anahtarını gir.')).toBeVisible();
  await user.type(screen.getByRole('textbox', { name: 'Test kaydı' }), 'QA-20');
  await user.click(screen.getByRole('checkbox', { name: 'Okunur özet (.txt)' }));
  expect(screen.getByRole('button', { name: 'Koşuma kaydet' })).toBeEnabled();
});

it('ulaşan paketi ve eksik özeti gösterir, yeniden denemeye izin verir', async () => {
  const { saveExecutionEvidence } = setup({}, true, createSampleEvidenceBundle());
  saveExecutionEvidence.mockImplementationOnce(async (_conn, input) => ({
    executionKey: 'QA-10', scenarioKey: 'QA-20', outcome: 'keep',
    evidenceResults: input.files!.map((file) => ({
      filename: file.filename, status: file.contentType === 'application/zip' ? 'confirmed' : 'missing',
    })),
  }));
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  await user.click(screen.getByRole('checkbox', { name: 'Maskelenmiş bulgu paketi (.zip)' }));
  await user.click(screen.getByRole('checkbox', { name: 'Okunur özet (.txt)' }));
  await user.click(screen.getByRole('checkbox', { name: 'Koşum yorumu' }));
  const save = screen.getByRole('button', { name: 'Koşuma kaydet' });
  await user.click(save);
  expect(await screen.findByText('Bulgu paketi kayıtlı.')).toBeVisible();
  expect(screen.getByText('Okunur özet eksik.')).toBeVisible();
  expect(screen.getByText('Koşum yorumu doğrulanamadı.')).toBeVisible();
  expect(save).toBeEnabled();
  await user.click(save);
  expect(await screen.findByText(/koşumunda bulgu paketi, okunur özet ve koşum yorumu kayıtlı/)).toBeVisible();
  expect(saveExecutionEvidence.mock.calls[1]?.[1].files?.map((file) => file.filename))
    .toEqual(saveExecutionEvidence.mock.calls[0]?.[1].files?.map((file) => file.filename));
});

it('yalnız ZIP ile kaydeder, aynı içerikle yeniden dener ve düzenlenen bulguya yeni dosya adı verir', async () => {
  const { saveExecutionEvidence } = setup({}, true, createSampleEvidenceBundle());
  saveExecutionEvidence.mockRejectedValueOnce(new Error('Kaydın sonucu doğrulanamadı.'));
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  const group = screen.getByRole('group', { name: 'Bulgu paketinden' });
  const zip = within(group).getByRole('checkbox', { name: 'Maskelenmiş bulgu paketi (.zip)' });
  const txt = within(group).getByRole('checkbox', { name: 'Okunur özet (.txt)' });
  const submit = screen.getByRole('button', { name: 'Koşuma kaydet' });
  const comment = within(group).getByRole('checkbox', { name: 'Koşum yorumu' });
  expect(within(group).getAllByRole('checkbox')).toEqual([zip, txt, comment]);
  expect(comment).not.toBeChecked();
  expect(zip).not.toBeChecked();
  expect(txt).not.toBeChecked();
  expect(group).toHaveTextContent(/\d+ hassas veri maskelendi/);
  expect(group).toHaveTextContent(/Yaklaşık \d+ KB/i);
  expect(submit).toBeDisabled();
  await user.click(zip);
  expect(submit).toBeEnabled();
  expect(createEvidenceZip).not.toHaveBeenCalled();
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('Kaydın sonucu doğrulanamadı.');

  const first = saveExecutionEvidence.mock.calls[0]![1];
  expect(first.screenshots).toEqual([]);
  expect(first).not.toHaveProperty('comment');
  expect(first.files).toEqual([expect.objectContaining({
    filename: expect.stringMatching(/^qa-evidence-.*\.zip$/),
    contentType: 'application/zip',
    data: expect.stringMatching(/^UEsDB/),
  })]);
  await user.click(submit);
  await waitFor(() => expect(saveExecutionEvidence).toHaveBeenCalledTimes(2));
  expect(saveExecutionEvidence.mock.calls[1]![1].files?.[0]?.filename).toBe(first.files?.[0]?.filename);
  expect(await screen.findByText(/koşumunda bulgu paketi kayıtlı/)).toBeVisible();

  await user.click(screen.getByRole('tab', { name: 'Bulgu kaydı' }));
  await user.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
  fireEvent.change(screen.getByLabelText('Bulgu başlığı'), { target: { value: 'Düzenlenen bulgu' } });
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  expect(zip).not.toBeChecked();
  await user.click(zip);
  await user.click(submit);
  await waitFor(() => expect(saveExecutionEvidence).toHaveBeenCalledTimes(3));
  expect(saveExecutionEvidence.mock.calls[2]![1].files?.[0]?.filename).not.toBe(first.files?.[0]?.filename);
});

it('koşum yorumu yalnız seçilen bilgileri taşır, önizlemeyle aynıdır ve kaydedilince yinelenmez', async () => {
  const { saveExecutionEvidence } = setup({ executionCommentFields: ['environment', 'steps'] }, true, {
    ...createSampleEvidenceBundle(),
    steps: [{ id: 's1', timestamp: '14:20:01', action: 'input', label: "E-posta alanına 'musteri@example.test' değeri girildi" }],
  });
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  const box = screen.getByRole('checkbox', { name: 'Koşum yorumu' });
  expect(box).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Koşuma kaydet' })).toBeDisabled();
  await user.click(box);
  expect(box).toHaveAccessibleDescription('Ortam ve tarayıcı, test adımları');
  await user.click(screen.getByRole('button', { name: 'Yorumu önizle' }));
  const preview = screen.getByRole('region', { name: 'Maskelenmiş koşum yorumu' }).textContent!;
  expect(preview).toMatch(/^\*Ortam:\* .+\n\n\*Test adımları\*\n1\. E-posta alanına/);
  expect(preview).not.toContain('musteri@example.test');
  expect(preview).not.toMatch(/Bulgu:|Zaman:|hataları/);
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  expect(await screen.findByText('QA-10 / QA-20 koşumunda koşum yorumu kayıtlı.')).toBeVisible();
  expect(saveExecutionEvidence.mock.calls[0]?.[1]).toMatchObject({ comment: preview, screenshots: [] });
  expect(box).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Koşuma kaydet' })).toBeDisabled();
});

it('Ayarlar’da hiç bilgi seçilmediyse yorum gönderilemez', async () => {
  setup({ executionCommentFields: [] }, true, createSampleEvidenceBundle());
  await openExecutionWithIds(userEvent.setup());
  const box = screen.getByRole('checkbox', { name: 'Koşum yorumu' });
  expect(box).toBeDisabled();
  expect(box).not.toBeChecked();
  expect(box).toHaveAccessibleDescription('Ayarlar’da bilgi seçilmedi');
  expect(screen.queryByRole('button', { name: 'Yorumu önizle' })).not.toBeInTheDocument();
});

it('ZIP üretilmeden önce paket maskelidir ve iki çıktı da düzenlenen maskeli taslağı içerir', async () => {
  const email = 'musteri@example.test';
  const titleEmail = 'baslik@example.test';
  const tckn = '10000000146';
  const orderNumber = '10000000147';
  const { saveExecutionEvidence, submitIssue } = setup({ jiraProjectKey: 'QA', enableIban: false }, true, {
    ...createSampleEvidenceBundle(),
    userNote: `Müşteri ${email}, TCKN ${tckn}, sipariş ${orderNumber}.`,
  });
  const user = userEvent.setup();
  await user.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
  fireEvent.change(screen.getByLabelText('Bulgu başlığı'), { target: { value: `Ödeme hatası: ${titleEmail}` } });
  await openExecutionWithIds(user);
  expect(screen.queryByRole('checkbox', { name: 'Jira bulgusunu koşuma bağla' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Özeti önizle' }));
  const preview = screen.getByRole('region', { name: 'Maskelenmiş özet' }).textContent;
  expect(preview).toContain('Ödeme hatası: [REDACTED:EMAIL_1]');
  expect(preview).not.toContain('TEKNİK KANIT ÖZETİ');
  expect(saveExecutionEvidence).not.toHaveBeenCalled();
  expect(createEvidenceZip).not.toHaveBeenCalled();
  await user.click(screen.getByRole('checkbox', { name: 'Maskelenmiş bulgu paketi (.zip)' }));
  await user.click(screen.getByRole('checkbox', { name: 'Okunur özet (.txt)' }));
  await user.click(screen.getByRole('checkbox', { name: 'Koşum yorumu' }));
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  expect(await screen.findByText(/koşumunda bulgu paketi, okunur özet ve koşum yorumu kayıtlı/)).toBeVisible();

  // ZIP'in kendi son kapısı ham paketi de maskeleyebilirdi. Girdiyi ayrıca denetle.
  const [source, draft, report, options] = vi.mocked(createEvidenceZip).mock.calls[0]!;
  expect(source.userNote).toMatch(/Müşteri \[REDACTED:EMAIL_\d+\], TCKN \[REDACTED:TCKN_\d+\], sipariş 10000000147\./);
  expect(draft.title).toBe('Ödeme hatası: [REDACTED:EMAIL_1]');
  expect(report.totalRedactions).toBeGreaterThan(0);
  expect(options).toMatchObject({ includeJiraArtifacts: true, redactionOptions: { enableBuiltinTckn: true } });

  const files = saveExecutionEvidence.mock.calls[0]![1].files!;
  const zip = files.find((file) => file.contentType === 'application/zip')!;
  const txt = files.find((file) => file.contentType === 'text/plain')!;
  const entries = unzipSync(Buffer.from(zip.data, 'base64'));
  expect(entries['jira-wiki-markup.txt']).toBeDefined();
  const unzipped = Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [name, Buffer.from(bytes).toString()]));
  const summary = Buffer.from(txt.data, 'base64').toString();
  // BOM: Windows ve Xray görüntüleyicileri Türkçe karakterleri UTF-8 olarak okur
  expect(summary).toBe(`\uFEFF${preview}`);
  expect(summary).toContain(draft.title);
  expect(unzipped['finding-report.txt']).toContain(draft.title);
  expect(unzipped['evidence-bundle-redacted.json']).toContain(orderNumber);
  expect(summary).toContain('YENİDEN ÜRETME ADIMLARI');
  expect(summary).toContain('BEKLENEN / GERÇEKLEŞEN');
  expect(summary).toContain('500');
  const outgoingText = Object.values(unzipped).concat(summary).join('\n');
  for (const pii of [email, titleEmail, tckn]) expect(outgoingText).not.toContain(pii);

  await user.click(screen.getByRole('tab', { name: 'Bulgu kaydı' }));
  await user.click(screen.getByRole('button', { name: "Jira'ya aktar" }));
  await user.click(await screen.findByRole('button', { name: 'Jira kaydı oluştur' }));
  await waitFor(() => expect(submitIssue).toHaveBeenCalledTimes(1));
  const jiraZip = submitIssue.mock.calls[0]![1].attachments.find((file) => file.mimeType === 'application/zip')!;
  expect(unzipSync(Buffer.from(jiraZip.base64Content, 'base64'))).toEqual(entries);
  const [jiraSource, jiraDraft, jiraReport, jiraOptions] = vi.mocked(createEvidenceZip).mock.calls[1]!;
  expect(jiraSource).toBe(source);
  expect(jiraDraft).toBe(draft);
  expect(jiraReport).toBe(report);
  expect(jiraOptions?.redactionOptions).toBe(options?.redactionOptions);

  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  const link = screen.getByRole('checkbox', { name: 'Jira bulgusunu koşuma bağla' });
  expect(link).not.toBeChecked();
  expect(screen.getByText('QA-30', { exact: true })).toBeVisible();
  await user.click(link);
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  expect(await screen.findByText(/QA-30 koşuma bağlandı/)).toBeVisible();
  expect(saveExecutionEvidence.mock.calls[1]?.[1]).toMatchObject({ defectKey: 'QA-30', screenshots: [] });
  expect(submitIssue).toHaveBeenCalledTimes(1);
});
