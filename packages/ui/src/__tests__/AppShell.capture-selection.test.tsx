// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

const bridge = (): HostBridge => ({
  mode: 'web',
  copyText: vi.fn().mockResolvedValue(true),
  downloadBinary: vi.fn(),
  loadPreferences: () => DEFAULT_UI_PREFERENCES,
  savePreferences: vi.fn(),
});

/** Görsel, hata ve adım içermeyen paket: yalnızca ortam ve ek dosya kategorisi doludur. */
function emptyBundle() {
  const b = createSampleEvidenceBundle();
  return { ...b, networkErrors: [], consoleErrors: [], steps: [], files: b.files.filter((f) => f.kind !== 'screenshot') };
}

const categories = () => within(screen.getByRole('main')).getAllByRole('checkbox');
const footerCount = () => Number(/(\d+) kategori seçili/.exec(screen.getByRole('contentinfo').textContent ?? '')?.[1]);

/**
 * Temel 2 (tutarlılık): ekrandaki işaretler alt çubuğun saydığıyla aynıdır. Eskiden boş kategoriler işaretli
 * görünürken alt çubuk "1 kategori seçili" diyordu; testçi hangisinin doğru olduğunu soruyordu.
 */
describe('Adım 1: işaretli kategori sayısı alt çubukla aynıdır', () => {
  it('boş kategoriler işaretsiz ve seçilemez görünür; nedenini satırın kendisi söyler', () => {
    render(<AppShell bridge={bridge()} initialBundle={emptyBundle()} />);
    for (const name of [/Ekran görüntüsü/, /Ağ & konsol hataları/, /Kullanıcı adımları/]) {
      const box = screen.getByRole('checkbox', { name });
      expect(box, String(name)).not.toBeChecked();
      expect(box, String(name)).toBeDisabled();
    }
    expect(screen.getByRole('checkbox', { name: /Ortam & ek dosyalar/ })).toBeChecked();
    expect(screen.getByText('Henüz ekran görüntüsü eklenmedi.')).toBeInTheDocument();
  });

  it('boş pakette ve dolu pakette işaret sayısı alt çubuktaki sayıyla aynıdır', () => {
    for (const bundle of [emptyBundle(), createSampleEvidenceBundle('data:image/png;base64,AAAA')]) {
      render(<AppShell bridge={bridge()} initialBundle={bundle} />);
      expect(categories().filter((c) => (c as HTMLInputElement).checked)).toHaveLength(footerCount());
      cleanup();
    }
  });

  it('boş satıra tıklamak seçimi değiştirmez', async () => {
    render(<AppShell bridge={bridge()} initialBundle={emptyBundle()} />);
    const row = screen.getByText('Henüz ekran görüntüsü eklenmedi.').closest('.qc-list-row') as HTMLElement;
    await userEvent.click(row);
    await userEvent.click(row); // iki tık: seçim gizlice değişseydi işaret geri gelirdi
    expect(screen.getByRole('checkbox', { name: /Ekran görüntüsü/ })).not.toBeChecked();
    expect(footerCount()).toBe(1);
  });

  it('boş satıra tıklamak seçimi gizlice değiştirmez: sonradan gelen hatalar işaretli görünür', async () => {
    const user = userEvent.setup();
    render(<AppShell bridge={bridge()} initialBundle={emptyBundle()} />);
    const row = screen.getByRole('checkbox', { name: /Ağ & konsol hataları/ }).closest('.qc-list-row') as HTMLElement;
    await user.click(row);
    await user.click(screen.getByRole('button', { name: 'cURL veya log metni yapıştır' }));
    await user.type(screen.getByLabelText('cURL, HAR JSON veya Logcat metni'), '12-03 14:00:00.000  1  1 E Net: timeout');
    await user.click(screen.getByRole('button', { name: 'Kanıta ekle' }));
    expect(screen.getByRole('checkbox', { name: /Ağ & konsol hataları/ })).toBeChecked();
    expect(footerCount()).toBe(2);
  });

  it('hatasız pakette tekil ağ istekleri seçilir, maskelenir ve seçilenler rapora girer', async () => {
    const user = userEvent.setup();
    const host = bridge();
    const timestamp = '2026-12-03T14:00:00.000Z';
    render(<AppShell bridge={host} initialBundle={{
      ...emptyBundle(),
      networkRequests: [
        { id: 'req-1', timestamp, method: 'GET', url: 'https://a.test/api/orders/kisi%40example.test', status: 200, durationMs: 22 },
        { id: 'req-2', timestamp, method: 'POST', url: 'https://a.test/api/stock', status: 201 },
      ],
    }} />);

    expect(screen.getByRole('checkbox', { name: 'Ağ & konsol hataları' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Ağ isteklerini incele' }));
    const order = screen.getByRole('checkbox', { name: /GET.*\/api\/orders\// });
    expect(order).not.toBeChecked();
    expect(screen.queryByText(/kisi(?:%40|@)example\.test/)).not.toBeInTheDocument();
    await user.click(order);
    expect(order).toBeChecked();
    await user.click(within(screen.getByRole('contentinfo')).getByRole('button', { name: 'Kontrol Et' }));
    await user.click(screen.getByRole('button', { name: 'Bulgu kaydını hazırla' }));
    await user.click(screen.getByRole('button', { name: 'Raporu kopyala' }));
    const copy = vi.mocked(host.copyText).mock.lastCall?.[0];
    expect(copy).toContain('/api/orders/[REDACTED:EMAIL_1]');
    expect(copy).not.toContain('/api/stock');
    expect(copy).not.toContain('HTTP 200 hatası');
  });

  it('istekler aranır; toplu seçim yalnızca listelenenleri değiştirir', async () => {
    const user = userEvent.setup();
    const request = (id: string, method: string, path: string, status = 200) =>
      ({ id, timestamp: '2026-12-03T14:00:00.000Z', method, url: `https://a.test${path}`, status });
    render(<AppShell bridge={bridge()} initialBundle={{
      ...emptyBundle(),
      networkRequests: [request('r1', 'GET', '/api/orders'), request('r2', 'POST', '/api/orders', 201), request('r3', 'GET', '/api/stock')],
    }} />);
    await user.click(screen.getByRole('button', { name: 'Ağ isteklerini incele' }));
    const list = () => within(screen.getByRole('list', { name: 'Ağ istekleri' }));
    await user.click(list().getByRole('checkbox', { name: /stock/ }));

    const search = screen.getByRole('searchbox', { name: 'İsteklerde ara' });
    await user.type(search, 'post ORDERS');
    expect(list().getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.getByText('3 istekten 1 tanesi listeleniyor')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Listelenenleri seç' }));
    expect(screen.getByText('3 istek, 2 seçili')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Listelenenleri bırak' }));
    expect(screen.getByText('3 istek, 1 seçili')).toBeVisible();

    await user.clear(search);
    await user.type(search, 'yok');
    expect(screen.getByText('Eşleşen istek yok.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Listelenenleri seç' })).toBeDisabled();
    await user.clear(search);
    await user.click(screen.getByRole('button', { name: 'Tümünü seç' }));
    expect(screen.getByText('3 istek, 3 seçili')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Seçimi kaldır' }));
    expect(screen.getByText('3 istek, 0 seçili')).toBeVisible();
  });
});
