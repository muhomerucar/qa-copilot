import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { launchExtension, takeExtensionErrors } from './launch.js';

/**
 * Performans kanıtı (docs/15) gerçek eklentide: geç gelen büyük içerik (LCP), yerleşim kayması (CLS) ve
 * tıklamadan sonra 3,5 sn süren ödeme isteği. Ölçüm panele ve pakete gelir, kayıt bitince gözlemci susar.
 */
const PAGE = `<!doctype html><title>Ödeme</title><body style="margin:0">
<main id="icerik"><h1>Ödeme</h1>
<button id="ode">Ödemeyi tamamla</button><p id="sonuc"></p></main>
<script>
window.vitalsEvents = 0;
document.addEventListener('qa-copilot:page-event', (e) => {
  try { if (JSON.parse(e.detail).kind === 'PAGE_VITALS') window.vitalsEvents++; } catch {}
});
// Geç gelen büyük içerik (LCP adayı)
setTimeout(() => {
  const hero = document.createElement('p');
  hero.id = 'hero';
  hero.style.fontSize = '40px';
  hero.textContent = 'Siparişiniz hazır. '.repeat(12);
  document.getElementById('icerik').prepend(hero);
}, 600);
// Kullanıcı girdisi olmadan yerleşim kayması (CLS'ye sayılır)
setTimeout(() => {
  const banner = document.createElement('div');
  banner.style.height = '120px';
  banner.textContent = 'Kampanya';
  document.body.prepend(banner);
}, 300);
document.getElementById('ode').addEventListener('click', () => {
  fetch('/api/odeme?email=perf.musteri@example.test', { method: 'POST' })
    .then((res) => res.text())
    .then(() => { document.getElementById('sonuc').textContent = 'Tamamlandı'; });
});
</script></body>`;

const vitalsEvents = (page: Page) => page.evaluate(() => (window as unknown as { vitalsEvents: number }).vitalsEvents);

test('gerçek eklenti: yavaş istek, adım beklemesi ve sayfa ölçümü pakete girer; kayıt bitince gözlemci susar', async () => {
  test.setTimeout(60_000);
  const temp = mkdtempSync(join(tmpdir(), 'qa-performance-'));
  const extensionPath = join(temp, 'extension');
  let context: BrowserContext | undefined;
  try {
    cpSync(resolve(import.meta.dirname, '../dist'), extensionPath, { recursive: true });
    const manifestPath = join(extensionPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(manifestPath, JSON.stringify({ ...manifest, host_permissions: ['http://127.0.0.1/*'] }));
    context = await launchExtension(join(temp, 'profile'), {
      channel: 'chromium', headless: true,
      args: ['--disable-extensions-except=' + extensionPath, '--load-extension=' + extensionPath],
    });
    await context.route('http://127.0.0.1/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/odeme') {
        await new Promise((done) => setTimeout(done, 3500));
        return route.fulfill({ status: 200, json: { ok: true } });
      }
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE });
    });
    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 900 });
    await panel.goto(`chrome-extension://${new URL(sw.url()).host}/sidepanel.html`);
    const rpc = (type: string) => panel.evaluate((type) => chrome.runtime.sendMessage({ type }), type);

    const recorded = await context.newPage();
    await recorded.goto('http://127.0.0.1/odeme');
    await expect(recorded.locator('#hero')).toBeVisible();
    await recorded.bringToFront();
    // Kayıt sayfa yüklendikten sonra başlar: LCP ve kayma `buffered` ile yine okunur
    expect(await rpc('START_SESSION')).toMatchObject({ recording: true });
    await recorded.waitForFunction(() => typeof (window as unknown as Record<string, unknown>).__qaCopilotPerfV2 === 'function');

    await recorded.click('#ode');
    await expect(recorded.locator('#sonuc')).toHaveText('Tamamlandı', { timeout: 10_000 });
    await expect.poll(() => vitalsEvents(recorded), { timeout: 5_000 }).toBeGreaterThan(0);
    await expect.poll(async () => (await rpc('GET_SESSION_STATE')).stepsCount).toBeGreaterThan(0);

    await panel.bringToFront();
    await panel.getByRole('button', { name: 'Kaydı durdur' }).click();
    await expect.poll(async () => Boolean((await rpc('GET_PENDING_BUNDLE'))?.bundle?.performance)).toBe(true);
    const performance = (await rpc('GET_PENDING_BUNDLE')).bundle.performance;

    expect(performance.slowRequests).toHaveLength(1);
    expect(performance.slowRequests[0].method).toBe('POST');
    expect(performance.slowRequests[0].durationMs).toBeGreaterThanOrEqual(3400);
    expect(JSON.stringify(performance)).not.toContain('perf.musteri@example.test');
    expect(performance.stepWaits).toHaveLength(1);
    expect(performance.stepWaits[0]).toMatchObject({ requestCount: 1, slowestRequestId: performance.slowRequests[0].id });
    expect(performance.stepWaits[0].waitMs).toBeGreaterThanOrEqual(3400);
    expect(performance.pages).toHaveLength(1);
    expect(performance.pages[0].lcpMs).toBeGreaterThan(0);
    expect(performance.pages[0].lcpElement).toBe('p#hero');
    expect(performance.pages[0].cls).toBeGreaterThan(0);

    // Panel: 3 sn'yi aşan istek "kötü" sayılır, satır kendiliğinden seçili gelir
    const row = panel.getByRole('checkbox', { name: /Performans/ });
    await expect(row).toBeChecked();
    await panel.getByRole('button', { name: 'Performans ölçümlerini incele' }).click();
    const list = panel.getByRole('list', { name: 'Performans ölçümleri' });
    await expect(list).toContainText('"Ödemeyi tamamla" öğesine tıklandı; ardından');
    await expect(list).toContainText(/En yavaş istek: POST http:\/\/127\.0\.0\.1\/api\/odeme \d,\d sn/);
    await expect(list.getByText('kötü').first()).toBeVisible();

    // Hata yokken yerel taslak "Performans" türünü önerir
    await panel.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    await expect(panel.locator('#draft-category')).toHaveValue('performance');

    // Kayıt bitti: sayfa yenilenmese de gözlemci yayın yapmaz
    const before = await vitalsEvents(recorded);
    await recorded.evaluate(() => {
      const banner = document.createElement('div');
      banner.style.height = '200px';
      document.body.prepend(banner);
    });
    await recorded.waitForTimeout(1_500);
    expect(await vitalsEvents(recorded)).toBe(before);

    expect(await takeExtensionErrors(context)).toEqual([]);
  } finally {
    await context?.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
