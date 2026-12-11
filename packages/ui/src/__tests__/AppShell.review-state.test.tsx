// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FindingReview } from '@qa-copilot/core';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge } from '../host-bridge.js';
import { reviewScopeKey } from '../review-scope.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

const ALL = { screenshot: true, errors: true, steps: true, files: true };

function makeBridge(extra: Partial<HostBridge> = {}): HostBridge {
  return {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(true),
    downloadBinary: vi.fn(),
    loadPreferences: () => DEFAULT_UI_PREFERENCES,
    savePreferences: vi.fn(),
    ...extra,
  };
}

const nav = () => screen.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
const stepBtn = (name: RegExp) => within(nav()).getByRole('button', { name });
/** Adım 3 başındaki satır içi uyarı (sayfada başka canlı bölgeler de var; metne göre seçilir). */
const notice = (text: RegExp) =>
  screen.getAllByRole('status').find((el) => text.test(el.textContent ?? '')) as HTMLElement;

describe('Adım modeli: konum ile tamamlanma ayrıdır (T1)', () => {
  it('testçinin seçtiği ana ağ hatasını rapora ve geri yüklemeye taşır', async () => {
    const bundle = createSampleEvidenceBundle();
    const first = bundle.networkErrors[0]!;
    bundle.networkErrors.push({
      ...first,
      id: 'catalog-error',
      method: 'GET',
      url: 'https://shop.example.test/api/catalog',
      status: 404,
    });
    const saved: FindingReview[] = [];
    const bridge = makeBridge({ saveFindingReview: async (review) => { saved.push(review); } });
    const user = userEvent.setup();
    const { unmount } = render(<AppShell bridge={bridge} initialBundle={bundle} />);

    await user.click(screen.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }));
    await user.click(screen.getByRole('button', { name: /404\s+GET \/api\/catalog/ }));
    await user.click(screen.getByRole('button', { name: 'Ana hata olarak seç' }));
    expect(screen.getByRole('button', { name: 'Ana hata olarak seç' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(stepBtn(/Bulgu Kaydı/));
    expect(screen.getByRole('textbox', { name: 'Bulgu başlığı' })).toHaveValue('[WEB] GET /api/catalog HTTP 404 hatası');
    const expected = screen.getByRole('textbox', { name: 'Beklenen' });
    await user.clear(expected);
    await user.type(expected, 'Sipariş onayı gösterilmeli');
    const review = saved.at(-1)!;
    expect(review.primaryNetworkErrorIndex).toBe(1);
    unmount();

    render(<AppShell bridge={makeBridge({ loadPendingBundle: async () => ({ bundle, review }) })} />);
    expect(await screen.findByRole('textbox', { name: 'Bulgu başlığı' })).toHaveValue('[WEB] GET /api/catalog HTTP 404 hatası');
    await user.click(stepBtn(/Yakala/));
    await user.click(screen.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }));
    await user.click(screen.getByRole('button', { name: /404\s+GET \/api\/catalog/ }));
    await user.click(screen.getByRole('button', { name: 'Ana hata olarak seç' }));
    await user.click(stepBtn(/Bulgu Kaydı/));
    expect(screen.getByRole('textbox', { name: 'Bulgu başlığı' })).toHaveValue('[WEB] POST /api/cart/coupon HTTP 500 hatası');
    expect(screen.getByRole('textbox', { name: 'Beklenen' })).toHaveValue('Sipariş onayı gösterilmeli');
  });

  it('Adım 2 görülmeden doğrudan Adım 3\'e atlanınca "Kontrol Et" tamamlandı SAYILMAZ; ekran okuyucu ve rapor bunu söyler', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Bulgu Kaydı/));

    expect(stepBtn(/Yakala/)).toHaveAccessibleName(/tamamlandı/);
    expect(stepBtn(/Kontrol Et/)).not.toHaveAccessibleName(/tamamlandı/);
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/henüz kontrol edilmedi/);
    expect(stepBtn(/Bulgu Kaydı/)).toHaveAttribute('aria-current', 'step');
    // Dar ekranda da görünen satır içi uyarı + kontrole dönüş
    expect(notice(/Gizlilik kontrolü yapılmadı/)).toBeInTheDocument();
    // Özet paneli hazır iddiası kurmaz; uyarıyı yinelemek yerine sıradaki adımı söyler
    expect(screen.getByLabelText('Paket özeti')).toHaveTextContent('Sıradaki: Gizlilik kontrolü');
    expect(screen.getByLabelText('Paket özeti')).not.toHaveTextContent('Kopyalamaya veya .zip indirmeye hazır');
  });

  it('Adım 2\'ye girip ilerleyince tamamlanır; rapor uyarısı kalkar, özet hazır der', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Kontrol Et/));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));

    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/tamamlandı/);
    expect(screen.queryByText('Gizlilik kontrolü yapılmadı')).toBeNull();
    expect(screen.getByLabelText('Paket özeti')).toHaveTextContent('Kopyalamaya veya .zip indirmeye hazır');
  });

  it('kontrolden sonra kapsam değişirse (kategori çıkarıldı) yeniden kontrol gerekir', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Kontrol Et/));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/tamamlandı/);

    await userEvent.click(stepBtn(/Yakala/));
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanıcı adımları/ }));
    await userEvent.click(stepBtn(/Bulgu Kaydı/));

    expect(stepBtn(/Kontrol Et/)).not.toHaveAccessibleName(/tamamlandı/);
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/kapsam değişti/);
    expect(notice(/Kapsam değişti/)).toBeInTheDocument();
  });

  it('kontrolden sonra not değişirse yeniden kontrol gerekir', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Kontrol Et/));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    await userEvent.click(stepBtn(/Yakala/));
    await userEvent.type(screen.getByRole('textbox', { name: /Kısa notun/ }), ' Müşteri Ayşe Yılmaz');
    await userEvent.click(stepBtn(/Bulgu Kaydı/));
    expect(stepBtn(/Kontrol Et/)).not.toHaveAccessibleName(/tamamlandı/);
    expect(notice(/Kapsam değişti/)).toBeInTheDocument();
  });

  it('kontrolden sonra bir maskeleme kuralı kapatılırsa yeniden kontrol gerekir; açılınca onay geri gelir', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Kontrol Et/));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    const toggle = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Ayarlar' }));
      await userEvent.click(screen.getByRole('switch', { name: 'TCKN maskeleme' }));
      await userEvent.click(screen.getByRole('button', { name: /Teste dön/ }));
    };
    await toggle();
    expect(stepBtn(/Kontrol Et/)).not.toHaveAccessibleName(/tamamlandı/);
    expect(notice(/Kapsam değişti/)).toBeInTheDocument();
    await toggle();
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/tamamlandı/);
  });

  it('uyarıdaki "Kontrol Et" Adım 2\'ye döner', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Bulgu Kaydı/));
    await userEvent.click(within(notice(/Gizlilik kontrolü yapılmadı/)).getByRole('button', { name: /Kontrol Et/ }));
    expect(stepBtn(/Kontrol Et/)).toHaveAttribute('aria-current', 'step');
  });

  it('Yeni kayıt ve örnek vakayı yeniden yüklemek önceki kontrolü taşımaz', async () => {
    render(<AppShell bridge={makeBridge()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));
    await userEvent.click(stepBtn(/Kontrol Et/));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/tamamlandı/);

    await userEvent.click(screen.getByRole('button', { name: 'Yeni kayıt' }));
    await userEvent.click(screen.getByRole('button', { name: /Sil ve yeni kayıt/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));
    await userEvent.click(stepBtn(/Bulgu Kaydı/));
    expect(stepBtn(/Kontrol Et/)).not.toHaveAccessibleName(/tamamlandı/);
  });

  it('kontrol durumu kaydedilir ve geri yüklenir (yalnızca aynı kapsamda geçerli)', async () => {
    const bundle = createSampleEvidenceBundle();
    const saved: FindingReview[] = [];
    const bridge = makeBridge({
      saveFindingReview: async (r) => {
        saved.push(r);
      },
    });
    const { unmount } = render(<AppShell bridge={bridge} initialBundle={bundle} />);
    await userEvent.click(stepBtn(/Kontrol Et/));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    const last = saved.at(-1)!;
    expect(last.reviewedKey).toBe(reviewScopeKey(bundle, ALL));
    unmount();

    const restoreWith = async (reviewedKey: string | undefined) => {
      render(
        <AppShell
          bridge={makeBridge({
            loadPendingBundle: async () => ({
              bundle,
              review: { ...last, step: 3, ...(reviewedKey ? { reviewedKey } : { reviewedKey: undefined }) },
            }),
          })}
        />,
      );
      await screen.findByText('Son yakalanan bulgu geri yüklendi');
    };
    await restoreWith(reviewScopeKey(bundle, ALL));
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/tamamlandı/);
    cleanup();
    await restoreWith('baska-kapsam');
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/kapsam değişti/);
    cleanup();
    await restoreWith(undefined);
    expect(stepBtn(/Kontrol Et/)).toHaveAccessibleName(/henüz kontrol edilmedi/);
  });
});

describe('Oturum özeti başlığı bulguyla birlikte kalır', () => {
  it('yazılan başlık kaydedilir; panel yeniden açılınca (geri yükleme) aynı başlık gelir', async () => {
    const bundle = createSampleEvidenceBundle();
    const saved: FindingReview[] = [];
    const user = userEvent.setup();
    const { unmount } = render(
      <AppShell bridge={makeBridge({ saveFindingReview: async (r) => { saved.push(r); } })} initialBundle={bundle} />,
    );
    await user.click(stepBtn(/Bulgu Kaydı/));
    await user.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    await user.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    const charter = screen.getByLabelText('Oturum hedefi');
    await user.clear(charter);
    await user.type(charter, 'Kupon ve ödeme keşfi');
    const last = saved.at(-1)!;
    expect(last.sessionCharterTitle).toBe('Kupon ve ödeme keşfi');
    unmount();

    render(<AppShell bridge={makeBridge({ loadPendingBundle: async () => ({ bundle, review: last }) })} />);
    await screen.findByText('Son yakalanan bulgu geri yüklendi');
    await user.click(screen.getByRole('button', { name: 'Kanıtı göster' }));
    await user.click(screen.getByRole('button', { name: 'Oturum özeti' }));
    expect(screen.getByLabelText('Oturum hedefi')).toHaveValue('Kupon ve ödeme keşfi');
  });
});

describe('Tek mesaj, tek yer (SKILL §1 Temel 2)', () => {
  it('örnek vaka yüklenince bildirim içeriğin üstüne binmez; odak yeni adımın başlığına geçer', async () => {
    render(<AppShell bridge={makeBridge()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Örnek vakayla dene' }));
    // Ekranın kendisi değişti; ekran okuyucu yeni başlığı odaktan duyar
    expect(screen.getByRole('heading', { name: 'Pakete dahil edilecek kanıtları seç' })).toHaveFocus();
    expect(screen.queryByText('Örnek vaka yüklendi')).toBeNull();
  });

  it('gizlilik kontrolü yapılmadıysa Adım 3 bunu bir kez, eylemiyle söyler; özet paneli sıradakini gösterir', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Bulgu Kaydı/));
    expect(screen.getAllByText(/Gizlilik kontrolü yapılmadı/, { ignore: 'script, style, .qc-sr-only' })).toHaveLength(1);
    expect(within(notice(/Gizlilik kontrolü yapılmadı/)).getByRole('button', { name: /Kontrol Et/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Paket özeti')).toHaveTextContent('Sıradaki: Gizlilik kontrolü');
  });

  it('kapsam değiştiyse de tek uyarı: "kapsam değişti" bir kez geçer', async () => {
    render(<AppShell bridge={makeBridge()} initialBundle={createSampleEvidenceBundle()} />);
    await userEvent.click(stepBtn(/Kontrol Et/));
    await userEvent.click(screen.getByRole('button', { name: /Bulgu kaydını hazırla/ }));
    await userEvent.click(stepBtn(/Yakala/));
    await userEvent.click(screen.getByRole('checkbox', { name: /Kullanıcı adımları/ }));
    await userEvent.click(stepBtn(/Bulgu Kaydı/));
    // Adım çubuğunun ekran okuyucu notu adımın durumudur (görünür metin değil); görünür uyarı bir kez geçer
    expect(screen.getAllByText(/[Kk]apsam değişti/, { ignore: 'script, style, .qc-sr-only' })).toHaveLength(1);
  });
});
