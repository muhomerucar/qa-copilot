// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BugDraft } from '@qa-copilot/jira-kit';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

/** Adım 3'te biçim sekmeleri ve ton katlanır satırın arkasındadır; kapalıysa açar. */
async function openFormatPanel() {
  const toggle = screen.queryByRole('button', { name: /^Biçim ve yazım tonu/, expanded: false });
  if (toggle) await userEvent.click(toggle);
}

afterEach(cleanup);

/**
 * BYO-Chat (kendi sohbetin) API yoluyla aynı sözleşmeye bağlıdır:
 * kopyalanan istem testçinin seçtiği ana hatayı taşır, yapıştırılan yanıtın referansları yalnızca
 * kopyalanan istemde duran kimliklerden olabilir.
 */
function setup() {
  const copyText = vi.fn<(text: string) => Promise<boolean>>().mockResolvedValue(true);
  const bridge: HostBridge = {
    mode: 'web',
    copyText,
    downloadBinary: vi.fn(),
    loadPreferences: () => ({ ...DEFAULT_UI_PREFERENCES, llmProvider: 'byo-chat' }),
    savePreferences: vi.fn(),
  };
  const bundle = createSampleEvidenceBundle();
  bundle.networkErrors.push({
    ...bundle.networkErrors[0]!,
    id: 'catalog-error',
    method: 'GET',
    url: 'https://shop.example.test/api/catalog',
    status: 404,
  });
  return { bridge, bundle, copyText };
}

const BYO_RESPONSE = JSON.stringify({
  title: '[WEB] BYO başlık',
  findingCategory: 'functional',
  severity: 'high',
  suspectedLayer: 'backend',
  triageReasoning: 'Sunucu hata döndü.',
  environmentSummary: 'Chrome 131',
  preconditions: [],
  stepsToReproduce: ['Kuponu uygula'],
  expectedResult: 'İndirim uygulanmalı',
  actualResult: '500 döndü',
  missingInformation: [],
  // n1 istemde var; ekran görüntüsü kimliği isteme yazılmaz; üçüncüsü uydurma
  evidenceRefs: ['n1', 'f-shot-1', 'uydurma-kayit'],
  redactionsApplied: 99,
});

/** Örnek vakada yakalanan ortam; sohbet yanıtı bunu yalnızca "Chrome 131" diye kısaltıyor. */
const CAPTURED_ENV = 'Chrome 131, macOS 15, 1440×900, https://shop.test.internal/checkout';

const stepBtn = (name: RegExp) => screen.getAllByRole('button', { name })[0]!;

async function pasteAndApply(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Yanıtı yapıştır' }));
  await user.click(screen.getByLabelText('AI JSON yanıtı'));
  await user.paste(BYO_RESPONSE);
  await user.click(screen.getByRole('button', { name: 'Taslağa uygula' }));
  await screen.findByText('Sohbetten gelen bulgu taslağı doğrulandı');
  await openFormatPanel();
  await user.click(screen.getByRole('button', { name: 'JSON' }));
  await user.click(screen.getByRole('button', { name: 'Kopyalanacak metni göster' }));
  return JSON.parse(screen.getByRole('region', { name: 'Kopyalanacak metin' }).querySelector('pre')!.textContent!) as BugDraft;
}

describe('BYO-Chat kopyalanan istemle yapıştırılan yanıtı aynı kanıt kümesine bağlar', () => {
  it('seçilen ana hata kopyalanan istemde odak yönergesiyle yer alır', async () => {
    const { bridge, bundle, copyText } = setup();
    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={bundle} />);

    await user.click(screen.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }));
    await user.click(screen.getByRole('button', { name: /404\s+GET \/api\/catalog/ }));
    await user.click(screen.getByRole('button', { name: 'Ana hata olarak seç' }));
    await user.click(stepBtn(/Bulgu Kaydı/));
    await user.click(screen.getByRole('button', { name: 'İstem kopyala' }));

    expect(copyText).toHaveBeenCalledTimes(1);
    expect(copyText.mock.calls[0]![0]).toContain('ana hata olarak seçtiği ağ kaydı: "catalog-error"');
  });

  it('kopyalamadan sonra yapıştırılan yanıtta yalnız istemdeki kimlikler kalır, sayı yerelden gelir', async () => {
    const { bridge, bundle } = setup();
    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={bundle} />);

    await user.click(stepBtn(/Bulgu Kaydı/));
    await user.click(screen.getByRole('button', { name: 'İstem kopyala' }));
    const json = await pasteAndApply(user);

    expect(json.evidenceRefs).toEqual(['n1']);
    expect(json.redactionsApplied).not.toBe(99);
    // Sohbet yalnızca "Chrome 131" yazdı; yakalanan işletim sistemi ve adres kaybolmaz
    expect(json.environmentSummary).toBe(CAPTURED_ENV);
  });

  it('kopyalama yapılmadan yapıştırılan yanıtın hiçbir referansı kabul edilmez', async () => {
    const { bridge, bundle } = setup();
    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={bundle} />);

    await user.click(stepBtn(/Bulgu Kaydı/));
    const json = await pasteAndApply(user);

    expect(json.evidenceRefs).toEqual([]);
    expect(json.redactionsApplied).not.toBe(99);
    expect(json.environmentSummary).toBe(CAPTURED_ENV);
  });

  it('sohbet taslağından dönmek otomatik önerileri getirir ve elle yazılanı korur', async () => {
    const { bridge, bundle } = setup();
    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={bundle} />);

    await user.click(stepBtn(/Bulgu Kaydı/));
    const title = screen.getByLabelText<HTMLInputElement>('Bulgu başlığı');
    const localTitle = title.value;
    const actual = screen.getByLabelText('Gerçekleşen', { exact: true });
    await user.clear(actual);
    await user.type(actual, 'Kendi gözlemim');
    await pasteAndApply(user);
    expect(title).toHaveValue('[WEB] BYO başlık');

    await user.click(screen.getByRole('button', { name: 'Yerel taslağa dön' }));
    expect(title).toHaveValue(localTitle);
    expect(actual).toHaveValue('Kendi gözlemim');
  });

  it('sohbetten gelen taslak düzenlenen başlığı ve testçi metnini dışa aktarımda korur', async () => {
    const { bridge, bundle, copyText } = setup();
    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={bundle} />);

    await user.click(stepBtn(/Bulgu Kaydı/));
    await user.selectOptions(screen.getByLabelText('Bulgu türü'), 'ui-ux');
    const edits = {
      'Bulgu başlığı': 'Kupon onay ekranı açılmıyor',
      Beklenen: 'İndirimli toplam gösterilir.',
      Gerçekleşen: 'İşlem yükleniyor durumunda kalır.',
    };
    for (const [label, value] of Object.entries(edits)) {
      const field = screen.getByLabelText(label, { exact: true });
      await user.clear(field);
      await user.type(field, value);
    }

    const draft = await pasteAndApply(user);
    const expected = {
      title: edits['Bulgu başlığı'],
      findingCategory: 'ui-ux',
      expectedResult: edits.Beklenen,
      actualResult: edits.Gerçekleşen,
      triageReasoning: 'Sunucu hata döndü.',
    };
    expect(draft).toMatchObject(expected);

    await user.click(screen.getByRole('button', { name: 'JSON kopyala' }));
    expect(JSON.parse(copyText.mock.lastCall![0])).toMatchObject(expected);
  });
});
