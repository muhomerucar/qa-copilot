import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext } from '@playwright/test';
import { launchExtension } from './launch.js';

test('boş sekmede başlayan kayıt ağ ayrıntısını sonraki sitede toplar; kayıt sürerken toplanan kanıt silinmez', async () => {
  test.setTimeout(60_000);
  const directory = mkdtempSync(join(tmpdir(), 'qc-recording-continuity-'));
  const extensionPath = join(directory, 'extension');
  let context: BrowserContext | undefined;
  try {
    cpSync(resolve(import.meta.dirname, '../dist'), extensionPath, { recursive: true });
    const manifestPath = join(extensionPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { optional_host_permissions: string[] };
    const origin = 'http://127.0.0.1/*';
    // Yerel test sitesi için verilmiş izni temsil eder; dağıtım manifestine dokunulmaz.
    writeFileSync(manifestPath, JSON.stringify({
      ...manifest, host_permissions: [origin],
      optional_host_permissions: manifest.optional_host_permissions.filter((entry) => entry !== origin),
    }));
    context = await launchExtension(join(directory, 'profile'), {
      channel: 'chromium', headless: true,
      args: ['--disable-extensions-except=' + extensionPath, '--load-extension=' + extensionPath],
    });
    await context.route('http://127.0.0.1/**', (route) =>
      new URL(route.request().url()).pathname.startsWith('/api/')
        ? route.fulfill({ json: { result: 'stok yok', email: 'testci@example.test' } })
        : route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>Stok</title><h1>Stok</h1>' }));
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`);
    const rpc = (message: Record<string, unknown>) => panel.evaluate((msg) => chrome.runtime.sendMessage(msg), message);
    const state = () => rpc({ type: 'GET_SESSION_STATE' });

    const page = await context.newPage();
    await page.bringToFront();
    const started = await rpc({ type: 'START_SESSION', networkDetails: true });
    expect(started).toMatchObject({ recording: true });
    await page.goto('http://127.0.0.1/stock');
    await expect.poll(state).toMatchObject({ networkDetails: true });
    await expect.poll(() => page.evaluate(() => Boolean((window as Window & { __qaCopilotNetworkScope?: unknown }).__qaCopilotNetworkScope))).toBe(true);
    await page.evaluate(() => fetch('/api/stock').then((res) => res.text()));
    await expect.poll(async () => (await state()).networkRequestsCount).toBe(1);
    const live = await rpc({ type: 'GET_LIVE_NETWORK', startedAt: started.startedAt });
    expect(live.requests[0].responseBody).toContain('stok yok');
    expect(live.requests[0].responseBody).not.toContain('testci@example.test');

    // Kayıt sürerken panel başka paket açtırmaz; saklanan bulguyu silmek toplananlara dokunmaz
    await panel.bringToFront();
    await expect(panel.getByText('Kayıt açık', { exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Örnek vakayla dene' })).toHaveCount(0);
    await rpc({ type: 'CLEAR_PENDING_BUNDLE' });
    expect(await state()).toMatchObject({ recording: true, networkDetails: true, networkRequestsCount: 1 });

    await panel.getByRole('button', { name: 'Kaydı durdur' }).click();
    await expect(panel.getByRole('button', { name: 'Ağ isteklerini incele' })).toBeVisible();

    // "Kaydı sil": toplananlar incelemeye alınmadan silinir, sayfada yakalama durur
    await panel.getByRole('button', { name: 'Yeni kayıt' }).click();
    await panel.getByRole('button', { name: 'Sil ve yeni kayıt' }).click();
    await page.bringToFront();
    await rpc({ type: 'START_SESSION', networkDetails: true });
    await page.evaluate(() => fetch('/api/stock').then((res) => res.text()));
    await expect.poll(async () => (await state()).networkRequestsCount).toBe(1);
    await panel.bringToFront();
    await panel.getByRole('button', { name: 'Kaydı sil' }).click();
    const confirm = panel.getByRole('alertdialog', { name: 'Kayıt silinsin mi?' });
    await confirm.getByRole('button', { name: 'Kaydı sil' }).click();
    await expect(panel.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
    expect(await state()).toMatchObject({ recording: false, stepsCount: 0, errorsCount: 0, screenshotsCount: 0 });
    expect((await state()).networkRequestsCount).toBeUndefined();
    expect(await rpc({ type: 'GET_PENDING_BUNDLE' })).toBeNull();
    await expect.poll(() => page.evaluate(() => Boolean((window as Window & { __qaCopilotNetworkScope?: unknown }).__qaCopilotNetworkScope))).toBe(false);
  } finally {
    await context?.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
