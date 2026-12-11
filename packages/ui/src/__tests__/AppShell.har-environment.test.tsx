// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../AppShell.js';
import { DEFAULT_UI_PREFERENCES, type HostBridge } from '../host-bridge.js';
import { createSampleEvidenceBundle } from '../sample-data.js';

afterEach(cleanup);

/**
 * İçe aktarılan HAR başka bir makinede kaydedilmiş olabilir: ortam paneli açan tarayıcıdan değil HAR'dan gelir.
 * Canlı kayıt ya da yüklü bir paket varsa onun yakalanan ortamı korunur (HAR yalnızca kanıt ekler).
 */
const FIREFOX_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const HAR = JSON.stringify({
  log: {
    pages: [{ id: 'page_1', title: 'https://shop.test/checkout' }],
    entries: [
      {
        startedDateTime: '2026-12-06T10:00:00.000Z',
        request: { method: 'POST', url: 'https://shop.test/api/pay', headers: [{ name: 'User-Agent', value: FIREFOX_WIN }] },
        response: { status: 500, content: { text: '{"error":"x"}' } },
      },
    ],
  },
});

function bridge(): HostBridge {
  return {
    mode: 'web',
    copyText: vi.fn().mockResolvedValue(true),
    downloadBinary: vi.fn(),
    loadPreferences: () => DEFAULT_UI_PREFERENCES,
    savePreferences: vi.fn(),
  };
}

async function reportText(): Promise<string> {
  const nav = await screen.findByRole('navigation', { name: 'Bulgu kaydı adımları' });
  await userEvent.click(within(nav).getByRole('button', { name: /Bulgu Kaydı/ }));
  // Ortam, katlanan "Ortam ve maskeleme" bölümünde her biri ayrı satırdır (ilk satır maskeleme sayısı)
  const lines = [...document.querySelectorAll('ul[aria-label="Ortam"] li')].slice(1).map((li) => li.textContent ?? '');
  return lines.join(', ');
}

describe('HAR içe aktarma: ortam HAR\'ın kaynağından gelir', () => {
  it('boş uygulamaya yüklenen HAR\'ın ortamı Firefox 133, Windows ve sayfa adresidir; panelin tarayıcısı yazılmaz', async () => {
    const { container } = render(<AppShell bridge={bridge()} />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File([HAR], 'kayit.har', { type: 'application/json' })] } });
    const text = await reportText();
    expect(text).toContain('Firefox 133, Windows 10/11, https://shop.test/checkout');
    expect(text).not.toMatch(/HappyDOM|Linux/); // test ortamının (paneli açan tarayıcının) bilgisi
  });

  it('HAR sayfa adresindeki gizli sorgu değeri ortam satırına maskelenmiş girer', async () => {
    const secret = ['tok', 'har', '998877'].join('_');
    const leaky = HAR.replace('https://shop.test/checkout', `https://shop.test/checkout?token=${secret}`);
    const { container } = render(<AppShell bridge={bridge()} />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File([leaky], 'kayit.har', { type: 'application/json' })] } });
    const text = await reportText();
    expect(text).toContain('Firefox 133, Windows 10/11, https://shop.test/checkout?token=');
    expect(text).not.toContain(secret);
  });

  it('yakalanmış bir pakete eklenen HAR, yakalanan ortamı değiştirmez', async () => {
    const { container } = render(<AppShell bridge={bridge()} initialBundle={createSampleEvidenceBundle()} />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [new File([HAR], 'kayit.har', { type: 'application/json' })] } });
    await screen.findByText(/HAR ayrıştırıldı/);
    const text = await reportText();
    expect(text).toContain('Chrome 131, macOS 15');
    expect(text).not.toContain('Firefox 133');
  });

  const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
  const add = (container: HTMLElement, file: File) =>
    fireEvent.change(container.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [file] } });

  it('yalnız görselden kurulan pakete mobil kanal ve panelin tarayıcısı yazılmaz; eksik ortam söylenir', async () => {
    const { container } = render(<AppShell bridge={bridge()} />);
    add(container, new File([PNG], 'ekran.png', { type: 'image/png' }));
    expect(await screen.findByText('Ortam bilgisi yok')).toBeVisible();
    expect(await reportText()).not.toMatch(/HappyDOM|Linux|macOS|mobile/i);
    expect((screen.getByLabelText('Bulgu başlığı') as HTMLInputElement).value).not.toContain('[MOBILE]');
    expect(document.querySelector<HTMLTextAreaElement>('#draft-checks')!.value).toContain(
      'Ortam bilgisi yok; cihaz, tarayıcı ve sürümü ekle.',
    );
  });

  it('önce görsel sonra HAR eklenince ortam yine HAR\'dan gelir', async () => {
    const { container } = render(<AppShell bridge={bridge()} />);
    add(container, new File([PNG], 'ekran.png', { type: 'image/png' }));
    await screen.findByText('Ortam bilgisi yok');
    add(container, new File([HAR], 'kayit.har', { type: 'application/json' }));
    await screen.findByText(/HAR ayrıştırıldı/);
    expect(await reportText()).toContain('Firefox 133, Windows 10/11');
  });

  it('mobil loga panelin tarayıcısı yazılmaz', async () => {
    const { container } = render(<AppShell bridge={bridge()} />);
    add(container, new File(['12-03 14:00:00.000  1  1 E Net: timeout'], 'cihaz.logcat', { type: 'text/plain' }));
    expect(await screen.findByText('Ortam bilgisi yok')).toBeVisible();
    expect((await reportText())).not.toMatch(/HappyDOM|Linux|macOS/);
  });
});
