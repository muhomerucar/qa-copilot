import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { launchExtension, takeExtensionErrors } from './launch.js';

/**
 * Kayıtlı sayfa eklentinin iç trafiğini görmez. Tanımadığı mesajı `console.error` ile bildiren sayfa (yaygın kalıp)
 * eskiden sonsuz döngüye girip kilitleniyordu: hata → postMessage → "bilinmeyen mesaj" hatası → postMessage → …
 */
const PAGE = `<!doctype html><title>Uygulama</title><h1>Uygulama</h1><script>
window.counts = { messages: 0, bridge: 0 };
window.addEventListener('message', (e) => {
  window.counts.messages++;
  // Test sayfasını kilitlememek için üst sınır; döngü varsa sayaç bu sınıra koşar
  if (window.counts.messages < 500) console.error('Bilinmeyen mesaj', e.data && e.data.kind);
});
document.addEventListener('qa-copilot:page-event', () => { window.counts.bridge++; });
</script>`;

type Counts = { messages: number; bridge: number };
const counts = (page: Page) => page.evaluate(() => (window as unknown as { counts: Counts }).counts);

test('kayıtlı sayfa eklentinin trafiğini görmez, sitenin hataları eklentiye yazılmaz, kayıt bitince yakalayıcı susar', async () => {
  test.setTimeout(60_000);
  const temp = mkdtempSync(join(tmpdir(), 'qa-page-isolation-'));
  const extensionPath = join(temp, 'extension');
  let context: BrowserContext | undefined;
  try {
    cpSync(resolve(import.meta.dirname, '../dist'), extensionPath, { recursive: true });
    const manifestPath = join(extensionPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*', 'http://localhost/*'] }));
    // launchExtension geliştirici modunu ve hata toplamayı açar; kapanışta Hatalar listesi boş olmalıdır
    context = await launchExtension(join(temp, 'profile'), {
      channel: 'chromium', headless: true,
      args: ['--disable-extensions-except=' + extensionPath, '--load-extension=' + extensionPath],
    });
    await context.route(/^http:\/\/(127\.0\.0\.1|localhost)\//, (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/kapali') return route.abort('connectionrefused');
      return pathname.startsWith('/api/')
        ? route.fulfill({ status: 500, json: { problem: 'stok yok' } })
        : route.fulfill({ contentType: 'text/html', body: PAGE });
    });
    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');

    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${new URL(sw.url()).host}/sidepanel.html`);
    const rpc = (type: string) => panel.evaluate((type) => chrome.runtime.sendMessage({ type }), type);

    const other = await context.newPage();
    await other.goto('http://localhost/diger');
    const recorded = await context.newPage();
    await recorded.goto('http://127.0.0.1/kayit');
    await recorded.bringToFront();
    await rpc('START_SESSION');
    await recorded.waitForFunction(() => Boolean((window as unknown as Record<string, unknown>).__qaCopilotPageV2));

    // Kayıt sürerken: hata ve ağ hatası yakalanır ama sayfanın message kanalına tek ileti düşmez
    await recorded.evaluate(() => { setTimeout(() => console.error('Ödeme ekranı açılamadı'), 0); });
    await recorded.evaluate(() => fetch('/api/odeme').then((res) => res.text()));
    await expect.poll(async () => (await rpc('GET_SESSION_STATE')).errorsCount).toBe(2);
    await recorded.waitForTimeout(300);
    expect((await counts(recorded)).messages).toBe(0);
    expect((await rpc('GET_SESSION_STATE')).errorsCount).toBe(2);

    // Kayıt dışı sekme: hiçbir şey enjekte edilmez, tarayıcının kendi fetch ve console'u kalır
    expect(await other.evaluate(() => ({
      installed: Boolean((window as unknown as Record<string, unknown>).__qaCopilotPageV2),
      fetch: window.fetch.toString().includes('[native code]'),
      console: console.error.toString().includes('[native code]'),
    }))).toEqual({ installed: false, fetch: true, console: true });

    // Kayıt bitince sayfa yenilenmese de yakalayıcı susar: olay yayınlanmaz, döngü kurulamaz
    await rpc('STOP_SESSION');
    const before = (await counts(recorded)).bridge;
    await recorded.evaluate(() => { setTimeout(() => console.error('kayıt sonrası hata'), 0); });
    await recorded.evaluate(() => fetch('/api/odeme').then((res) => res.text()));
    // Sitenin yakalamadığı ağ hatası: sarmalayıcıdan geçer ama site hatası olarak kalır
    await recorded.evaluate(() => { void fetch('/api/kapali'); });
    await recorded.waitForTimeout(300);
    expect(await counts(recorded)).toEqual({ messages: 0, bridge: before });

    // Aynı sekmede (yenilemeden) yeni kayıt: yakalayıcı yeniden çalışır
    await recorded.bringToFront();
    await rpc('START_SESSION');
    await recorded.evaluate(() => { setTimeout(() => console.error('ikinci kayıtta hata'), 0); });
    await expect.poll(async () => (await rpc('GET_SESSION_STATE')).errorsCount).toBe(1);
    expect((await counts(recorded)).messages).toBe(0);

    // Sitenin console.error'ları ve yakalanmamış fetch hatası eklentinin hata listesine yazılmaz
    expect(await takeExtensionErrors(context)).toEqual([]);
    // Ölçümün kendisi çalışıyor: eklentinin gerçek hatası listeye düşer (okunup silinir, kapanış koruması temiz kalır)
    await sw.evaluate(() => console.error('Kontrol: arka plan hatası'));
    await expect.poll(() => takeExtensionErrors(context!)).toEqual([expect.stringContaining('Kontrol: arka plan hatası')]);
  } finally {
    await context?.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
