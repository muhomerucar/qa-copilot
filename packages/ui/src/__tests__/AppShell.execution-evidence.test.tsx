// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { createRequire } from 'node:module';
import type { EvidenceBundle } from '@qa-copilot/core';
import { createEvidenceZip } from '@qa-copilot/jira-kit';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function setup(prefs: Partial<UiPreferences> = {}, hasPat = true, initialBundle: EvidenceBundle | null = null) {
  const captureExecutionScreenshot = vi.fn<NonNullable<HostBridge['captureExecutionScreenshot']>>().mockResolvedValue(captureResult);
  const saveExecutionEvidence = vi.fn<NonNullable<JiraHostBridge['saveExecutionEvidence']>>()
    .mockResolvedValue({ executionKey: 'QA-10', scenarioKey: 'QA-20', outcome: 'FAIL' });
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
    jira: { saveExecutionEvidence, hasSessionPat: vi.fn().mockResolvedValue(hasPat), setSessionPat: vi.fn(), clearSessionPat: vi.fn(),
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
  ['Jira adresi yokken', { jiraBaseUrl: '' }],
  ['yalnızca Jira Cloud bağlıyken', { jiraTarget: 'cloud' as const }],
])('%s koşum kanıtı sekmeleri görünmez; bulgu akışı tek odak kalır', (_case, prefs) => {
  setup(prefs);
  expect(screen.queryByRole('tablist', { name: 'Çalışma alanı' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Koşum kanıtı' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
});

it('sekme değişiminde koşum taslağını korur ve yalnız düzenlenen görüntüyü gönderir', async () => {
  const { captureExecutionScreenshot, saveExecutionEvidence, startSession } = setup();
  const user = userEvent.setup();
  const finding = screen.getByRole('tab', { name: 'Bulgu kaydı' });
  const execution = screen.getByRole('tab', { name: 'Koşum kanıtı' });
  expect(finding).toHaveAttribute('aria-selected', 'true');
  finding.focus();
  await user.keyboard('{ArrowRight}');
  expect(execution).toHaveFocus();
  await user.type(screen.getByLabelText('Koşum kaydı'), 'qa-10');
  await user.type(screen.getByLabelText('Test kaydı'), 'QA-20');
  await user.selectOptions(screen.getByLabelText('Koşum sonucu'), 'FAIL');
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  await user.click(await screen.findByRole('button', { name: 'Gizle veya vurgula' }));
  await user.click(screen.getByRole('button', { name: 'Gizlemeyi uygula' }));
  expect(screen.getByText('1 alan gizlendi', { exact: true })).toBeVisible();
  expect(screen.queryByText(/önceki görüntü/i)).not.toBeInTheDocument();
  await user.click(finding);
  expect(screen.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
  await user.click(execution);
  expect(screen.getByLabelText('Koşum kaydı')).toHaveValue('qa-10');
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  await waitFor(() => expect(saveExecutionEvidence).toHaveBeenCalledWith({ target: 'data-center', baseUrl: 'https://jira.example.test' }, {
    executionId: 'QA-10', scenarioId: 'QA-20', outcome: 'FAIL',
    screenshots: [{
      filename: expect.stringMatching(/^qa-evidence-.*\.png$/),
      capturedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      data: editedPng,
    }],
  }));
  expect(await screen.findByText('QA-10 / QA-20 koşumunda 1 görüntü kayıtlı. Sonuç “Başarısız” olarak kaydedildi.')).toBeVisible();
  expect(startSession).not.toHaveBeenCalled();
  expect(captureExecutionScreenshot).toHaveBeenCalledOnce();
});

it('panel kapanınca görsel düzenleme bildiriminin zamanlayıcısını iptal eder', async () => {
  const { unmount } = setup();
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  await user.click(await screen.findByRole('button', { name: 'Gizle veya vurgula' }));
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
  await user.click(screen.getByRole('button', { name: 'Gizle veya vurgula' }));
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

it('erişim anahtarı yoksa kaydetmeden önce söyler ve Ayarlar’a götürür', async () => {
  const { saveExecutionEvidence } = setup({}, false);
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  expect(await screen.findByText(/Kaydetmek için Jira erişim anahtarı gerekir/)).toBeVisible();
  await user.type(screen.getByLabelText('Koşum kaydı'), 'QA-10');
  await user.type(screen.getByLabelText('Test kaydı'), 'QA-20');
  await user.click(screen.getByRole('button', { name: 'Ekran görüntüsü al' }));
  expect(await screen.findByRole('button', { name: 'Koşuma kaydet' })).toBeDisabled();
  expect(saveExecutionEvidence).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Ayarlar’dan bağlan' }));
  expect(await screen.findByRole('heading', { name: 'Ayarlar' })).toBeVisible();
});

it('sonuç seçenekleri Türkçedir, Xray’e PASS/FAIL olarak gider', async () => {
  setup();
  const user = userEvent.setup();
  await user.click(screen.getByRole('tab', { name: 'Koşum kanıtı' }));
  const options = [...(screen.getByLabelText('Koşum sonucu') as HTMLSelectElement).options].map((o) => [o.value, o.text]);
  expect(options).toEqual([['keep', 'Mevcut sonucu koru'], ['PASS', 'Geçti'], ['FAIL', 'Başarısız']]);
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

it('yalnız ZIP ile kaydeder, aynı içerikle yeniden dener ve düzenlenen bulguya yeni dosya adı verir', async () => {
  const { saveExecutionEvidence } = setup({}, true, createSampleEvidenceBundle());
  saveExecutionEvidence.mockRejectedValueOnce(new Error('Kaydın sonucu doğrulanamadı.'));
  const user = userEvent.setup();
  await openExecutionWithIds(user);
  const group = screen.getByRole('group', { name: 'Bulgu paketinden' });
  const zip = within(group).getByRole('checkbox', { name: 'Maskelenmiş bulgu paketi (.zip)' });
  const txt = within(group).getByRole('checkbox', { name: 'Okunur özet (.txt)' });
  const submit = screen.getByRole('button', { name: 'Koşuma kaydet' });
  expect(within(group).getAllByRole('checkbox')).toHaveLength(2);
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
  await user.click(screen.getByRole('checkbox', { name: 'Maskelenmiş bulgu paketi (.zip)' }));
  await user.click(screen.getByRole('checkbox', { name: 'Okunur özet (.txt)' }));
  await user.click(screen.getByRole('button', { name: 'Koşuma kaydet' }));
  expect(await screen.findByText(/koşumunda bulgu paketi ve okunur özet kayıtlı/)).toBeVisible();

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
});
