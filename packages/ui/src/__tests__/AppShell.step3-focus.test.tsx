// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

function makeBridge(): HostBridge {
  return {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(true),
    downloadBinary: vi.fn(),
    loadPreferences: () => DEFAULT_UI_PREFERENCES,
    savePreferences: vi.fn(),
  };
}

async function openStep3() {
  const user = userEvent.setup();
  render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
  const nav = screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
  await user.click(within(nav).getByRole('button', { name: /Bulgu Kaydı/ }));
  return user;
}

/**
 * Adım 3 odaklı düzen (docs: Adım 3 düzen prototipleri, yön A): rapor önde; kanıt kartı, zaman çizgisi ve
 * keşif oturumu özeti tek bir "Kanıt ve zaman çizgisi" satırının arkasında, varsayılan kapalı.
 */
describe('Adım 3 odaklı düzen: kanıt ve zaman çizgisi katlanır', () => {
  it('varsayılan kapalıdır: rapor görünür, zaman çizgisi ve oturum özeti DOM\'da yoktur', async () => {
    await openStep3();
    expect(screen.getByLabelText('Gerçekleşen')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Kanıtı göster' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('heading', { name: 'Neler yaşandı' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Oturum özeti' })).toBeNull();
  });

  it('kapalıyken ne olduğunu söyler: olay sayısı satırda görünür', async () => {
    await openStep3();
    const section = screen.getByRole('region', { name: 'Kanıt ve zaman çizgisi' });
    expect(section).toHaveTextContent(/\d+ olay/);
  });

  it('"Kanıtı göster" kanıt kartını, zaman çizgisini ve oturum özetini açar; yeniden basınca kapanır', async () => {
    const user = await openStep3();
    await user.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    const hide = screen.getByRole('button', { name: 'Kanıtı gizle' });
    expect(hide).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(hide.getAttribute('aria-controls')!);
    expect(panel).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Neler yaşandı' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Oturum özeti' })).toBeInTheDocument();

    // P5: Başlık, Kanıt, Neler yaşandı ve Oturum özeti tek bir kapsayıcı kartta durur (iç içe/kopuk .qc-card yok)
    const section = screen.getByRole('region', { name: 'Kanıt ve zaman çizgisi' });
    expect(section).toHaveClass('qc-card');
    expect(section.contains(panel)).toBe(true);
    expect(panel!.querySelectorAll('.qc-card')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: 'Kanıt' }).tagName).toBe('H3');
    expect(screen.getByRole('heading', { name: 'Neler yaşandı' }).tagName).toBe('H3');

    await user.click(hide);
    expect(screen.queryByRole('heading', { name: 'Neler yaşandı' })).toBeNull();
  });

  it('gizlilik durumu katlanmaz: kontrol yapılmadıysa uyarı kapalı bölüm olmadan görünür, Paylaşılacaklar yinelemez', async () => {
    await openStep3();
    const alert = screen.getAllByRole('status').find((el) => /Gizlilik kontrolü yapılmadı/.test(el.textContent ?? ''));
    expect(alert).toBeDefined();
    expect(alert!.closest('[hidden]')).toBeNull();
    expect(screen.getByRole('region', { name: 'Paylaşılacaklar' })).not.toHaveTextContent('Gizlilik kontrolü yapılmadı');
  });
});

const formatToggle = () => screen.getByRole('button', { name: /^Biçim ve yazım tonu/ });

describe('Adım 3 odaklı düzen: biçim ve yazım tonu katlanır (A2)', () => {
  it('varsayılan kapalıdır ama neyin hangi biçimde kopyalanacağını ve tonu başlık satırında yazar', async () => {
    await openStep3();
    expect(formatToggle()).toHaveAttribute('aria-expanded', 'false');
    expect(formatToggle()).toHaveTextContent('Markdown, standart ton');
    expect(screen.queryByRole('group', { name: 'Kopyalama biçimi' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Yazım tonu' })).toBeNull();
    // Kapalıyken rapor gövdesi yine düzenlenebilir önizlemedir
    expect(screen.getByLabelText('Gerçekleşen')).toBeVisible();
  });

  it('açınca kopyalama biçimi ve ton görünür; kapatınca seçim başlık satırında yazar', async () => {
    const user = await openStep3();
    await user.click(formatToggle());
    expect(formatToggle()).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(formatToggle().getAttribute('aria-controls')!)).toBeVisible();
    const format = screen.getByRole('group', { name: 'Kopyalama biçimi' });
    expect(within(format).getByRole('button', { name: 'Markdown' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(format).getByRole('button', { name: 'JSON' }));
    expect(within(format).getByRole('button', { name: 'JSON' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(within(screen.getByRole('group', { name: 'Yazım tonu' })).getByRole('button', { name: 'Kısa' }));
    await user.click(formatToggle());
    expect(screen.queryByRole('group', { name: 'Kopyalama biçimi' })).toBeNull();
    expect(formatToggle()).toHaveTextContent('JSON, kısa ton');
  });
});

describe('Adım 3: temel alanlar açık, ayrıntılar başlığa katlanır (tasarım §2.4)', () => {
  it('temel alanlar görünür; ayrıntı bölümleri kapalı başlar ve özetini söyler', async () => {
    await openStep3();
    for (const label of ['Bulgu başlığı', 'Beklenen', 'Gerçekleşen']) expect(screen.getByLabelText(label), label).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Yeniden üretme adımları' })).toBeVisible();
    const sections: Array<[RegExp, RegExp]> = [
      [/^Ön değerlendirme/, /Sunucu veya API/],
      [/^Doğrulanması önerilen noktalar/, /nokta/],
      [/^Ortam ve maskeleme/, /veri maskelendi, Chrome 131/],
      [/^Biçim ve yazım tonu/, /Markdown/],
      [/^Teknik kanıt özeti/, /JSON/],
    ];
    for (const [name, summary] of sections) {
      const toggle = screen.getByRole('button', { name });
      expect(toggle, String(name)).toHaveAttribute('aria-expanded', 'false');
      expect(toggle, String(name)).toHaveTextContent(summary);
    }
    expect(screen.getByLabelText('Ön değerlendirme')).not.toBeVisible();
  });

  it('kaynak göstergesi kapalı bölümde de görünür; açık bölüm tercihlere yazılır', async () => {
    const bridge = makeBridge();
    const user = userEvent.setup();
    render(<AppShell bridge={bridge} initialBundle={createSampleEvidenceBundle()} />);
    await user.click(screen.getAllByRole('button', { name: /Bulgu Kaydı/ })[0]!);
    expect(document.getElementById('draft-triage-meta')).toBeVisible();
    await user.click(screen.getByRole('button', { name: /^Ön değerlendirme/ }));
    expect(screen.getByLabelText('Ön değerlendirme')).toBeVisible();
    expect(bridge.savePreferences).toHaveBeenLastCalledWith(expect.objectContaining({ openReportSections: ['triage'] }));
  });
});

describe('Adım 3: görünüm ile kopyalama biçimi ayrıdır (Temel 1: seçim yazılan alanı gizlemez)', () => {
  it('sekme yoktur; biçim değişince düzenleme alanları yerinde kalır ve alt çubuk o biçimi kopyalar', async () => {
    const user = await openStep3();
    await user.click(formatToggle());
    // Çalışma alanı sekmeleri dışında sekme yok
    expect(screen.getByRole('tablist')).toHaveAccessibleName('Çalışma alanı');
    for (const name of ['Düz metin', 'JSON', 'Markdown']) {
      await user.click(within(screen.getByRole('group', { name: 'Kopyalama biçimi' })).getByRole('button', { name }));
      expect(screen.getByLabelText('Beklenen'), `${name}: Beklenen`).toBeInTheDocument();
      expect(screen.getByLabelText('Gerçekleşen'), `${name}: Gerçekleşen`).toBeInTheDocument();
    }
    await user.click(within(screen.getByRole('group', { name: 'Kopyalama biçimi' })).getByRole('button', { name: 'JSON' }));
    expect(screen.getByRole('button', { name: /JSON kopyala/ })).toBeInTheDocument();
  });

  it('ham metin istenince ayrı açılır: seçili biçimin kopyalanacak metnini salt okunur gösterir', async () => {
    const user = await openStep3();
    await user.click(formatToggle());
    await user.click(within(screen.getByRole('group', { name: 'Kopyalama biçimi' })).getByRole('button', { name: 'JSON' }));
    const show = screen.getByRole('button', { name: 'Kopyalanacak metni göster' });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region', { name: 'Kopyalanacak metin' })).toBeNull();
    await user.click(show);
    const raw = screen.getByRole('region', { name: 'Kopyalanacak metin' });
    expect(raw).toHaveTextContent('"title"');
    expect(screen.getByRole('button', { name: 'Kopyalanacak metni gizle' })).toHaveAttribute('aria-expanded', 'true');
    // Ham metin açıkken de düzenleme yüzeyi yerindedir
    expect(screen.getByLabelText('Gerçekleşen')).toBeInTheDocument();
  });
});

describe('Adım 3 odaklı düzen: Paylaşılacaklar kısa (A3)', () => {
  it('tek "Değiştir" vardır ve kapsam seçimine (Adım 1) götürür', async () => {
    const user = await openStep3();
    const summary = screen.getByRole('region', { name: 'Paylaşılacaklar' });
    const edits = within(summary).getAllByRole('button');
    expect(edits).toHaveLength(1);
    expect(edits[0]).toHaveAccessibleName('Paylaşılacakları değiştir');
    await user.click(edits[0]!);
    const nav = screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
    expect(within(nav).getByRole('button', { name: /Yakala/ })).toHaveAttribute('aria-current', 'step');
  });

  it('gidecek her şeyi bir liste olarak söyler: hatalar, adımlar, adres', async () => {
    await openStep3();
    const summary = screen.getByRole('region', { name: 'Paylaşılacaklar' });
    const items = within(summary).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(expect.arrayContaining(['Görsel yok', '1 ağ, 1 konsol hatası', '3 adım']));
    expect(summary).toHaveTextContent('Sayfa adresi: https://shop.test.internal/checkout');
  });
});

describe('Adım 3 odaklı düzen: rapor kartı sıkı (A4)', () => {
  it('alan durumu (otomatik / düzenlendi) ayrı satır değil, etiketle aynı satırdadır ve alanı hâlâ tanımlar', async () => {
    await openStep3();
    for (const [metaId, fieldLabel] of [
      ['draft-title-meta', 'Bulgu başlığı'],
      ['draft-expected-meta', 'Beklenen'],
      ['draft-actual-meta', 'Gerçekleşen'],
    ] as const) {
      const meta = document.getElementById(metaId)!;
      const label = screen.getByText(fieldLabel, { selector: 'label' });
      expect(meta.parentElement!.contains(label), `${fieldLabel}: durum etiket satırında`).toBe(true);
      // Baş satır yalnız etiket + durum taşır; giriş kutusu altında kalır (durum için ayrı satır yok)
      expect(meta.parentElement!.contains(screen.getByLabelText(fieldLabel)), `${fieldLabel}: kutu baş satırda değil`).toBe(false);
      expect(screen.getByLabelText(fieldLabel)).toHaveAttribute('aria-describedby', metaId);
      expect(meta).toHaveTextContent('Kanıttan dolduruldu');
    }
  });

  it('önizleme bulgu türünü tekrar etmez (hemen üstteki seçimde var); maskeleme sayısı kalır', async () => {
    await openStep3();
    // Yalnız rapor kartı (geniş ekrandaki yan özet ayrı bir sütundur)
    const report = document.querySelector('.qc-report') as HTMLElement;
    const repeated = within(report).queryAllByText('Fonksiyonel Bulgu').filter((el) => el.tagName !== 'OPTION');
    expect(repeated).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^Ortam ve maskeleme/ })).toHaveTextContent(/\d+ veri maskelendi/);
  });
});
