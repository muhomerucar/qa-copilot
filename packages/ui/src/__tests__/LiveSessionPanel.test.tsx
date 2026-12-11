// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvidenceFile } from '@qa-copilot/core';
import { LiveSessionPanel } from '../components/LiveSessionPanel.js';
import type { LiveSessionSnapshot } from '../host-bridge.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const IMG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

const shot = (id: string): EvidenceFile => ({
  id,
  name: `${id}.png`,
  mimeType: 'image/png',
  sizeBytes: 68,
  kind: 'screenshot',
  dataUrl: IMG,
  blurredAreasCount: 0,
});

const base: LiveSessionSnapshot = {
  recording: true,
  tabTitle: 'Test Mağazası',
  tabUrl: 'https://shop.test.internal/odeme',
  stepsCount: 3,
  errorsCount: 1,
  noiseFilteredCount: 12,
  screenshotsCount: 0,
  startedAt: '2026-12-04T10:00:00.000Z',
};

function setup(
  over: Partial<LiveSessionSnapshot> = {},
  props: {
    capturing?: boolean;
    withFocus?: boolean;
    withMulti?: boolean;
    screenshots?: EvidenceFile[];
    maxScreenshots?: number;
    trackedCount?: number;
  } = {},
) {
  const onCapture = vi.fn();
  const onCaptureScreenshot = vi.fn();
  const onRemoveScreenshot = vi.fn();
  const onStop = vi.fn();
  const onFocusTab = vi.fn();
  render(
    <LiveSessionPanel
      session={{ ...base, ...over }}
      screenshots={props.screenshots}
      maxScreenshots={props.maxScreenshots}
      capturing={props.capturing ?? false}
      {...(props.withMulti === false ? {} : { onCaptureScreenshot, onRemoveScreenshot })}
      onCapture={onCapture}
      onStop={onStop}
      {...(props.withFocus === false ? {} : { onFocusTab })}
      trackedCount={props.trackedCount}
    />,
  );
  return { onCapture, onCaptureScreenshot, onRemoveScreenshot, onStop, onFocusTab };
}

describe('LiveSessionPanel — aktif kayıt', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-04T10:00:42.000Z'));
  });

  it('izleme listesi açıkken izlenen servis sayısını ve izleme dışı kalan hatayı söyler', () => {
    setup({ untrackedCount: 3 }, { trackedCount: 2 });
    const panel = screen.getByRole('region', { name: 'Canlı kayıt' });
    expect(within(panel).getByText('2 servis izleniyor, 3 hata izleme dışında kaldı')).toBeInTheDocument();
  });

  it('negatif: filtre kapalı ve izleme dışı hata yokken filtre satırı hiç görünmez', () => {
    setup();
    const panel = screen.getByRole('region', { name: 'Canlı kayıt' });
    expect(within(panel).queryByText(/servis izleniyor|izleme dışında/)).not.toBeInTheDocument();
  });

  it('liste ortada kapatılsa da izleme dışı kalan hata görünür kalır', () => {
    setup({ untrackedCount: 1 });
    expect(screen.getByText('Tüm servisler izleniyor, 1 hata izleme dışında kaldı')).toBeInTheDocument();
  });

  it('kaydın açık olduğunu, geçen süreyi ve sekmeyi gösterir', () => {
    setup();
    const panel = screen.getByRole('region', { name: 'Canlı kayıt' });
    expect(within(panel).getByText('Kayıt açık')).toBeInTheDocument();
    expect(within(panel).getByText('00:42')).toBeInTheDocument();
    expect(within(panel).getByText('Test Mağazası')).toBeInTheDocument();
    expect(within(panel).getByText('https://shop.test.internal/odeme')).toBeInTheDocument();
  });

  it('süre her saniye ilerler', () => {
    setup();
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('00:47')).toBeInTheDocument();
  });

  it('sayaçları (adım, hata, görsel) etiketleriyle gösterir', () => {
    setup({ screenshotsCount: 2 });
    const stats = screen.getByRole('list', { name: 'Kayıt sayaçları' });
    const items = within(stats).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['3adım', '1hata', '2görsel']);
  });

  it('sekme başlığı yoksa "Aktif sekme" der', () => {
    const { tabTitle: _omit, ...noTitle } = base;
    void _omit;
    render(
      <LiveSessionPanel session={noTitle} capturing={false} onCapture={() => {}} onStop={() => {}} />,
    );
    expect(screen.getByText('Aktif sekme')).toBeInTheDocument();
  });

  it('görsel yokken tek birincil eylem "Ekran görüntüsü ekle"dir (kısayolu yazar); en az 1 görsel olunca birincil eylem "Bulguyu incele"ye geçer', async () => {
    vi.useRealTimers();
    const { onCaptureScreenshot, onCapture } = setup();
    let primaries = screen
      .getAllByRole('button')
      .filter((b) => b.className.includes('qc-btn-primary'));
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toHaveTextContent('Ekran görüntüsü ekle');
    expect(primaries[0]).toHaveTextContent('Alt+Shift+B');
    await userEvent.click(primaries[0]!);
    expect(onCaptureScreenshot).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /Bulguyu incele/ }));
    expect(onCapture).toHaveBeenCalledTimes(1);

    // En az 1 görsel biriktiğinde baskın birincil eylem "Bulguyu incele" olur (her zaman TEK birincil buton)
    cleanup();
    const second = setup({}, { screenshots: [shot('s1'), shot('s2')] });
    primaries = screen
      .getAllByRole('button')
      .filter((b) => b.className.includes('qc-btn-primary'));
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toHaveTextContent('Bulguyu incele');
    expect(screen.getByText('2/8')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ekran görüntüsü 1 kaldır' }));
    expect(second.onRemoveScreenshot).toHaveBeenCalledWith('s1');
  });

  it('görsel üst sınırına ulaşılınca "Ekran görüntüsü ekle" devre dışı kalır', () => {
    setup({}, { screenshots: [shot('s1'), shot('s2')], maxScreenshots: 2 });
    const btn = screen.getByRole('button', { name: /En fazla 2 görsel eklendi/ });
    expect(btn).toBeDisabled();
  });

  it('yakalama sürerken birincil düğme devre dışı ve "Yakalanıyor…" der', () => {
    setup({}, { capturing: true });
    const btn = screen.getByRole('button', { name: /Yakalanıyor/ });
    expect(btn).toBeDisabled();
  });

  it('Kaydı durdur onStop çağırır', async () => {
    vi.useRealTimers();
    const { onStop } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Kaydı durdur' }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('yakalama kısıtlıysa yönlendirmeyi role=status ile gösterir; yoksa göstermez', () => {
    setup({ captureLimited: 'restricted-page' });
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.getByText('Bu sayfada yakalama yapılamaz; başka sekme dene.')).toBeInTheDocument();
    cleanup();
    setup();
    expect(screen.queryByText(/yakalama yapılamaz/)).toBeNull();
  });

  it('ekran görüntüsü sorununu da yönlendirme olarak gösterir', () => {
    setup({ screenshotIssue: 'background-tab' });
    expect(screen.getByText('Ekran görüntüsü alınamadı; sekme arka planda.')).toBeInTheDocument();
  });

  it('site erişim izni eksikliğinde "Site izni ver" düğmesini gösterir ve onRequestSitePermission çağırır', async () => {
    vi.useRealTimers();
    const onRequestSitePermission = vi.fn();
    render(
      <LiveSessionPanel
        session={{ ...base, screenshotIssue: 'permission-required' }}
        capturing={false}
        onCapture={() => {}}
        onStop={() => {}}
        onRequestSitePermission={onRequestSitePermission}
      />,
    );
    expect(screen.getByText('Ekran görüntüsü için site erişim izni gerekli.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Site izni ver' }));
    expect(onRequestSitePermission).toHaveBeenCalledTimes(1);
  });

  it('gizlilik güvencesini yazar', () => {
    setup();
    expect(screen.getByText(/Şifre, kart ve kod alanlarının değeri hiç okunmaz/)).toBeInTheDocument();
  });

  it('kayıtlı sekme arka plandaysa tek satır ipucu ve "Sekmeye dön" eylemi gösterir', async () => {
    vi.useRealTimers();
    const { onFocusTab } = setup({ tabContext: 'background' });
    expect(screen.getByText('Kayıtlı sekme arka planda.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sekmeye dön' }));
    expect(onFocusTab).toHaveBeenCalledTimes(1);
  });

  it('arka plan ipucu eski sınır ipucunu YIĞMAZ: yalnızca tek yönlendirme görünür', () => {
    setup({ tabContext: 'background', captureLimited: 'restricted-page', screenshotIssue: 'capture-failed' });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByText('Kayıtlı sekme arka planda.')).toBeInTheDocument();
    expect(screen.queryByText(/yakalama yapılamaz/)).toBeNull();
  });

  it('sekme aktifse ya da bağlam yoksa arka plan ipucu ve eylemi görünmez', () => {
    setup({ tabContext: 'active' });
    expect(screen.queryByRole('button', { name: 'Sekmeye dön' })).toBeNull();
    cleanup();
    setup();
    expect(screen.queryByText('Kayıtlı sekme arka planda.')).toBeNull();
  });

  it('eylem verilmediyse "Sekmeye dön" düğmesi çizilmez ama ipucu kalır', () => {
    setup({ tabContext: 'background' }, { withFocus: false });
    expect(screen.getByText('Kayıtlı sekme arka planda.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sekmeye dön' })).toBeNull();
  });

  it('kısayol etiketi platforma uyar (Mac: ⌥⇧B)', () => {
    vi.useRealTimers();
    vi.stubGlobal('navigator', { platform: 'MacIntel', userAgent: '' });
    setup();
    expect(screen.getByRole('button', { name: /Ekran görüntüsü ekle/ })).toHaveTextContent('⌥⇧B');
    vi.unstubAllGlobals();
  });
});
