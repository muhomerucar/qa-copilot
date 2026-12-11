import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type BrowserContext } from '@playwright/test';
import { launchExtension } from './launch.js';

const requireJiraKit = createRequire(new URL('../../../packages/jira-kit/package.json', import.meta.url));
const { unzipSync } = requireJiraKit('fflate') as { unzipSync(bytes: Uint8Array): Record<string, Uint8Array> };

test('canlı ağ ayrıntıları maskelenir ve seçilen çağrı bulguya geçer', async ({}, testInfo) => {
  // İki tema ve üç genişlikteki taramalar CI'da yerele göre yaklaşık on kat yavaştır.
  test.setTimeout(120_000);
  const temp = mkdtempSync(join(tmpdir(), 'qa-network-details-'));
  const extensionPath = join(temp, 'extension');
  const syntheticKey = ['test', 'network', 'private-value'].join('-');
  let releaseStale!: () => void;
  const staleGate = new Promise<void>((done) => { releaseStale = done; });
  let context: BrowserContext | undefined;
  try {
    cpSync(resolve(import.meta.dirname, '../dist'), extensionPath, { recursive: true });
    const manifestPath = join(extensionPath, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { optional_host_permissions: string[] };
    const origin = 'http://127.0.0.1/*';
    writeFileSync(manifestPath, JSON.stringify({
      ...manifest, host_permissions: [origin],
      optional_host_permissions: manifest.optional_host_permissions.filter((entry) => entry !== origin),
    }));
    context = await launchExtension(join(temp, 'profile'), {
      channel: 'chromium', headless: true, acceptDownloads: true,
      args: ['--disable-extensions-except=' + extensionPath, '--load-extension=' + extensionPath],
    });
    await context.route('http://127.0.0.1/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/large') return route.fulfill({ contentType: 'text/plain', body: 'x'.repeat(40_000) });
      if (pathname === '/api/list') return route.fulfill({ json: { items: Array.from({ length: 400 }, (_, id) => ({ id, name: `Ürün ${id}` })), last: 'son-kayıt' } });
      if (pathname === '/api/soap') return route.fulfill({ status: 500, contentType: 'text/xml; charset=utf-8', body: '<hata><parola>test-xml-sirri</parola><mesaj>Kargo hesaplanamadı</mesaj></hata>' });
      if (pathname === '/api/empty') return route.fulfill({ status: 204 });
      if (pathname === '/api/redirect') return route.fulfill({ status: 302, headers: { location: '/checkout' } });
      if (pathname === '/api/error') return route.fulfill({ status: 422, json: { problem: 'Stok yetersiz' } });
      if (pathname === '/api/stale') {
        await staleGate;
        return route.fulfill({ status: 422, json: { problem: 'Önceki kayıttan geciken hata' } });
      }
      if (pathname === '/api/form') {
        return route.fulfill({
          contentType: 'application/x-www-form-urlencoded',
          body: new URLSearchParams([['şifre', 'test-form-donus-sirri'], ['order', '12345678901']]).toString(),
        });
      }
      if (pathname.startsWith('/api/')) {
        return route.fulfill({
          headers: { 'x-request-id': 'qa-order-42', 'x-owner': 'testci@example.test' },
          json: { result: 'stok yok', internal: 'TEAM-TEST-42', email: 'testci@example.test' },
        });
      }
      return route.fulfill({ contentType: 'text/html', body: '<title>Stok testi</title><h1>Stok testi</h1>' });
    });

    // Kapsam dışı servis: ayrıntılı kayıt almaz ama hata kanıtı mod kapalıyken olduğu gibi kalır.
    await context.route('http://localhost/**', async (route) => {
      const cors = { 'access-control-allow-origin': '*' };
      if (new URL(route.request().url()).pathname === '/graphql') {
        return route.fulfill({ headers: cors, json: { data: null, errors: [{ message: 'Kupon servisi çöktü' }] } });
      }
      if (new URL(route.request().url()).pathname === '/api/partner') {
        return route.fulfill({ headers: cors, json: { partner: 'kargo hazır', email: 'testci@example.test' } });
      }
      return route.fulfill({ status: 503, headers: cors, json: { problem: 'Dış servis yanıt vermiyor' } });
    });

    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 900 });
    await panel.goto(`chrome-extension://${new URL(sw.url()).host}/sidepanel.html`);
    await panel.evaluate(() => chrome.storage.local.set({
      qa_copilot_storage_redaction_rules_v1: [{ name: 'Ekip referansı', pattern: 'TEAM-TEST-42', placeholderPrefix: 'TEAM' }],
    }));
    const optIn = panel.getByRole('checkbox', { name: 'Ağ ayrıntılarını kaydet' });
    await expect(optIn).not.toBeChecked();
    const recorded = await context.newPage();
    await recorded.goto('http://127.0.0.1/checkout');

    // Kayıt kapalı modda yalnızca özet saklanır.
    await recorded.bringToFront();
    const rpc = (type: string) => panel.evaluate((type) => chrome.runtime.sendMessage({ type }), type);
    const basic = await rpc('START_SESSION');
    await recorded.evaluate(() => fetch('/api/basic').then((res) => res.text()));
    await expect.poll(async () => (await rpc('GET_SESSION_STATE')).networkRequestsCount).toBe(1);
    const basicEntries = await panel.evaluate((startedAt) => chrome.runtime.sendMessage({ type: 'GET_LIVE_NETWORK', startedAt }), basic.startedAt);
    expect(basicEntries.requests[0]).not.toHaveProperty('responseBody');
    // Hatada başlık ve gövde ayrıntı kapalıyken de kalır: XHR başlıkları ve Request nesnesinin gövdesi dahil
    await recorded.evaluate(async (key) => {
      await new Promise<void>((done) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/error?xhr');
        xhr.setRequestHeader('x-client', 'ayrintisiz-kayit');
        xhr.setRequestHeader('x-api-key', key);
        xhr.onloadend = () => done();
        xhr.send('{}');
      });
      await fetch(new Request('/api/error?request', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kupon: 'INDIRIM25' }),
      }));
    }, syntheticKey);
    await expect.poll(async () => (await panel.evaluate((startedAt) => chrome.runtime.sendMessage({ type: 'GET_LIVE_NETWORK', startedAt }),
      basic.startedAt)).errors).toEqual([
      expect.objectContaining({ requestHeaders: { 'x-client': 'ayrintisiz-kayit', 'x-api-key': expect.stringContaining('[REDACTED:') } }),
      expect.objectContaining({ requestBody: expect.stringContaining('INDIRIM25'), responseBody: expect.stringContaining('Stok yetersiz') }),
    ]);
    const staleRequest = recorded.waitForRequest('**/api/stale');
    await recorded.evaluate(() => { void fetch('/api/stale').catch(() => undefined); });
    await staleRequest;
    await rpc('STOP_SESSION');
    await rpc('CLEAR_PENDING_BUNDLE');

    await optIn.check();
    await recorded.bringToFront();
    await panel.getByRole('button', { name: 'Kaydı başlat', exact: true }).evaluate((button) => (button as HTMLButtonElement).click());
    await expect(panel.getByText('Kayıt açık', { exact: true })).toBeVisible();
    await expect.poll(async () => recorded.evaluate(() => Boolean((window as Window & { __qaCopilotNetworkScope?: unknown }).__qaCopilotNetworkScope)))
      .toBe(true);
    const staleResponse = recorded.waitForResponse('**/api/stale');
    releaseStale();
    await (await staleResponse).finished();

    const statuses = await recorded.evaluate(async (key) => {
      const order = await fetch(new Request('/api/orders', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key },
        body: JSON.stringify({ order: '12345678901', password: 'test-form-parolasi' }),
      }));
      await order.json();
      const error = await new Promise<number>((done) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/error');
        xhr.setRequestHeader('content-type', 'application/json');
        xhr.setRequestHeader('x-client', 'test-uygulamasi');
        xhr.setRequestHeader(123 as unknown as string, true as unknown as string);
        xhr.onloadend = () => done(xhr.status);
        xhr.send('{"field":"amount"}');
      });
      await fetch('/api/large').then((res) => res.text());
      await fetch('/api/form', { method: 'POST', body: new URLSearchParams([['pass', 'test-form-gidis-sirri'], ['order', '12345678901']]) })
        .then((res) => res.text());
      await fetch('/api/list').then((res) => res.text());
      await fetch('/api/soap').then((res) => res.text());
      await fetch('/api/empty', { method: 'DELETE' });
      // Sonucu tarayıcı gizler: hata kanıtına girmemeli
      await fetch('/api/redirect', { redirect: 'manual' });
      return [order.status, error];
    }, syntheticKey);
    expect(statuses).toEqual([200, 422]);
    await recorded.evaluate(async () => {
      await fetch('http://localhost/api/outside').then((res) => res.text());
      await fetch('http://localhost/graphql').then((res) => res.text());
    });
    const detailedStartedAt = (await rpc('GET_SESSION_STATE')).startedAt as string;
    await expect.poll(async () => {
      const live = await panel.evaluate((startedAt) => chrome.runtime.sendMessage({ type: 'GET_LIVE_NETWORK', startedAt }), detailedStartedAt);
      return (live?.errors ?? [])
        .filter((entry: { url: string }) => entry.url.startsWith('http://localhost/'))
        .map((entry: { status: number; responseBody?: string; errorText?: string; bodyCapture?: unknown }) => ({
          status: entry.status, body: entry.responseBody ?? '', errorText: entry.errorText ?? '', detailed: Boolean(entry.bodyCapture),
        }))
        .sort((a: { status: number }, b: { status: number }) => a.status - b.status);
    }).toEqual([
      { status: 200, body: expect.stringContaining('Kupon servisi çöktü'), errorText: 'GraphQL errors', detailed: false },
      { status: 503, body: expect.stringContaining('Dış servis yanıt vermiyor'), errorText: '', detailed: false },
    ]);

    await panel.getByRole('button', { name: 'Ağ isteklerini incele' }).click();
    const list = panel.getByRole('list', { name: 'Kaydedilen ağ istekleri' });
    await expect(list.getByRole('button', { name: /GET.*\/graphql.*HTTP 200, GraphQL hatası/ })).toBeVisible();
    const order = list.getByRole('button', { name: /POST.*\/api\/orders.*200/ });
    await order.focus();
    await order.press('Enter');
    const tab = (name: string) => list.getByRole('tab', { name, exact: true });
    const shown = list.getByRole('tabpanel');
    await expect(tab('Yanıt')).toHaveAttribute('aria-selected', 'true');
    await expect(shown).toContainText('[REDACTED:TEAM_1]');
    await tab('Yanıt').press('ArrowLeft');
    await expect(tab('İstek')).toBeFocused();
    await expect(shown).toContainText('"order": "12345678901"');
    await tab('Başlıklar').click();
    await expect(shown).toContainText('x-api-key: [REDACTED:');
    await expect(shown).toContainText('x-request-id: qa-order-42');
    await expect(list).not.toContainText(/testci@example\.test|test-form-parolasi|TEAM-TEST-42/);
    const chosen = list.getByRole('checkbox', { name: /POST.*\/api\/orders/ });
    await chosen.check();
    await expect(chosen).toBeChecked();

    await list.getByRole('button', { name: /POST.*\/api\/error.*422/ }).click();
    await expect(shown).toContainText('Stok yetersiz');
    await tab('İstek').click();
    await expect(shown).toContainText('amount');
    await tab('Başlıklar').click();
    await expect(shown).toContainText('x-client: test-uygulamasi');
    await list.getByRole('button', { name: /GET.*\/api\/large.*200/ }).click();
    await tab('Yanıt').click();
    await expect(shown).toContainText('Gövde boyut sınırını aştı.');
    await list.getByRole('button', { name: /POST.*\/api\/form.*200/ }).click();
    await expect(shown).toContainText('order=12345678901');
    await tab('İstek').click();
    await expect(shown).toContainText('pass=[REDACTED:');
    await list.getByRole('button', { name: /GET.*\/api\/list.*200/ }).click();
    await expect(shown).toContainText('"last": "son-kayıt"');
    await list.getByRole('button', { name: /GET.*\/api\/soap.*500/ }).click();
    await expect(shown).toContainText('Kargo hesaplanamadı');
    await expect(shown).toContainText('<parola>[REDACTED:');
    await list.getByRole('button', { name: /DELETE.*\/api\/empty.*204/ }).click();
    await tab('Yanıt').click();
    await expect(shown).toContainText('Gövde boş.');
    await expect(list.getByRole('button', { name: /\/api\/redirect/ })).toHaveCount(0);
    const persisted = await sw.evaluate(async () => (await chrome.storage.session.get('qa_copilot_live_session_v1')).qa_copilot_live_session_v1);
    expect(JSON.stringify(persisted)).not.toContain(syntheticKey);
    expect(JSON.stringify(persisted)).not.toMatch(/testci@example\.test|test-form-(?:parolasi|gidis-sirri|donus-sirri)|test-xml-sirri|TEAM-TEST-42|api\/stale/);
    await expect(panel.getByText('Kayıt açık', { exact: true })).toBeVisible();

    // Kapsam dışı servis listeden tek tıkla eklenir; kayıt sürerken yeni çağrıları hemen ayrıntılı kaydedilir.
    await recorded.evaluate(() => fetch('http://localhost/api/partner').then((res) => res.text()));
    const partner = list.getByRole('button', { name: /GET http:\/\/localhost\/api\/partner.*HTTP 200/ });
    await partner.click();
    const partnerItem = list.getByRole('listitem').filter({ hasText: 'localhost/api/partner' });
    await expect(partnerItem).toContainText('Bu servis kayıt kapsamı dışında.');
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((theme) => document.documentElement.setAttribute('data-theme', theme), theme);
      await panel.setViewportSize({ width: 320, height: 900 });
      expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      const axe = await new AxeBuilder({ page: panel }).include('#live-network-list').withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(axe.violations).toEqual([]);
      await partnerItem.scrollIntoViewIfNeeded();
      await panel.screenshot({ path: testInfo.outputPath(`ag-ayrinti-ipucu-320-${theme}.png`) });
    }
    await panel.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    await panel.setViewportSize({ width: 420, height: 900 });
    await partnerItem.getByRole('button', { name: 'Bu servisin ayrıntılarını kaydet' }).click();
    await expect(partnerItem.getByRole('status')).toHaveText('Bu servisin yeni çağrıları ayrıntılı kaydedilir.');
    await expect.poll(() => recorded.evaluate(() =>
      (window as Window & { __qaCopilotNetworkScope?: { detailOrigins?: string[] } }).__qaCopilotNetworkScope?.detailOrigins))
      .toEqual(['http://localhost']);
    await recorded.evaluate(() => fetch('http://localhost/api/partner').then((res) => res.text()));
    await expect(partner).toHaveCount(2);
    await partner.first().click();
    await expect(shown).toContainText('kargo hazır');
    await expect(list).not.toContainText('testci@example.test');
    // "Ağ ayrıntılarını kaydet" seçimi hatırlanır: sonraki kayıt da ayrıntılı başlar
    expect(await panel.evaluate(() => JSON.parse(localStorage.getItem('qa-copilot:ext-prefs:v1') ?? '{}').recordNetworkDetails))
      .toBe(true);

    await panel.reload();
    await panel.getByRole('button', { name: 'Ağ isteklerini incele' }).click();
    await order.click();
    await expect(chosen).toBeChecked();
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((theme) => document.documentElement.setAttribute('data-theme', theme), theme);
      for (const width of [320, 420, 1280]) {
        await panel.setViewportSize({ width, height: 900 });
        expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        const axe = await new AxeBuilder({ page: panel }).include('#live-network-list').withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(axe.violations).toEqual([]);
        // Sekmeler her genişlikte tek satırda ve ayrıntı kutusunun içinde kalır
        expect(await list.evaluate((element) => {
          const strip = element.querySelector('[role="tablist"]')!.getBoundingClientRect();
          const drawer = element.querySelector('.qc-inspector-drawer')!.getBoundingClientRect();
          const tabs = [...element.querySelectorAll('[role="tab"]')].map((tab) => tab.getBoundingClientRect());
          return strip.height < 44 && strip.right <= drawer.right && tabs.length === 3 && tabs.every((tab) => tab.right <= strip.right);
        })).toBe(true);
        await order.scrollIntoViewIfNeeded();
        await panel.screenshot({ path: testInfo.outputPath(`canli-ag-${width}-${theme}.png`) });
      }
    }

    await panel.getByRole('button', { name: 'Kaydı durdur' }).click();
    await panel.getByRole('button', { name: 'Ağ isteklerini incele' }).click();
    const reviewList = panel.getByRole('list', { name: 'Ağ istekleri', exact: true });
    await expect(reviewList.getByRole('checkbox', { name: /POST.*\/api\/orders/ })).toBeChecked();
    await expect(reviewList.getByRole('checkbox', { name: /GET.*\/api\/large/ })).not.toBeChecked();
    await panel.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
    const download = panel.waitForEvent('download');
    await panel.getByRole('button', { name: /\.zip indir/i }).click();
    const entries = unzipSync(readFileSync(await (await download).path()));
    const evidence = JSON.parse(new TextDecoder().decode(entries['evidence-bundle-redacted.json']));
    expect(evidence.networkRequests).toEqual([expect.objectContaining({
      method: 'POST', status: 200, requestBody: expect.stringContaining('12345678901'), responseBody: expect.stringContaining('stok yok'),
    })]);
    expect(JSON.stringify(evidence)).not.toMatch(/testci@example\.test|test-form-parolasi|TEAM-TEST-42/);
  } finally {
    releaseStale();
    await context?.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
