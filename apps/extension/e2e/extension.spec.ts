import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { launchExtension } from './launch.js';
import AxeBuilder from '@axe-core/playwright';

/** Giriş geçişleri bitmeden axe ölçerse ara opaklıktaki renkleri kontrast sanır; sonsuz animasyonlar beklenmez. */
async function analyzeSettled(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
}


const distPath = path.resolve(import.meta.dirname, '../dist');

async function measureExecutionLayout(panel: Page, capture?: (width: number, theme: string) => Promise<unknown>) {
  const form = panel.getByRole('tabpanel', { name: 'Koşum kanıtı' });
  for (const theme of ['light', 'dark']) {
    await panel.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
    for (const width of [320, 420, 1280]) {
      await panel.setViewportSize({ width, height: 780 });
      expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const left = (await form.getByLabel('Koşum kaydı').boundingBox())!;
      const right = (await form.getByLabel('Test kaydı').boundingBox())!;
      expect([left.y, left.height, left.width]).toEqual([right.y, right.height, right.width]);
      await expect(form.locator('.qc-btn-primary')).toHaveCount(1);
      expect((await analyzeSettled(panel)).violations).toEqual([]);
      await capture?.(width, theme);
    }
  }
}

test('koşum kanıtı sekmesi klavyeyle açılır ve 320–1280px aralığında taşmaz', async ({}, testInfo) => {
  test.setTimeout(60_000);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-execution-'));
  // Ortak yardımcı: test bitince eklentinin Hatalar listesi ve panel konsolu boş olmalı
  const context = await launchExtension(userDataDir, {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`);
    await panel.bringToFront();
    // Sekme Jira bağlantısı olmadan da görünür; eksiği söyler ve doğrudan Jira ayarlarını açar
    await expect(panel.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
    await panel.getByRole('tab', { name: 'Koşum kanıtı' }).click();
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      for (const width of [320, 420, 1280]) {
        await panel.setViewportSize({ width, height: 780 });
        await expect(panel.getByText('Jira Data Center adresini ekle.')).toBeVisible();
        expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        expect((await analyzeSettled(panel)).violations).toEqual([]);
        await panel.screenshot({ path: testInfo.outputPath(`kosum-bos-${width}-${theme}.png`), animations: 'disabled' });
      }
    }
    await panel.getByRole('button', { name: 'Jira ayarlarını aç' }).click();
    await expect(panel.getByLabel('Jira adresi')).toBeFocused();
    await panel.evaluate(async () => {
      const conn = { target: 'data-center', baseUrl: 'https://jira.example.test' };
      localStorage.setItem('qa-copilot:ext-prefs:v1', JSON.stringify({ jiraTarget: conn.target, jiraBaseUrl: conn.baseUrl }));
      await chrome.runtime.sendMessage({ type: 'JIRA_SET_PAT', pat: 'xray-layout-test', conn });
    });
    await panel.reload();
    const finding = panel.getByRole('tab', { name: 'Bulgu kaydı' });
    const execution = panel.getByRole('tab', { name: 'Koşum kanıtı' });
    await finding.focus();
    await finding.press('ArrowRight');
    await expect(execution).toBeFocused();
    const form = panel.getByRole('tabpanel', { name: 'Koşum kanıtı' });
    const executionId = form.getByLabel('Koşum kaydı');
    const scenarioId = form.getByLabel('Test kaydı');
    await expect(form.getByLabel('Koşum sonucu')).toBeDisabled();
    await executionId.fill('QA-100');
    // Örnek Jira adresi erişilemez: liste okunamayınca test anahtarı elle girilir
    await expect(form.getByText('Test listesi alınamadı. Test anahtarını gir.')).toBeVisible();
    await scenarioId.fill('QA-101');

    const capture = form.getByRole('button', { name: 'Ekran görüntüsü al' });
    await capture.click();
    await expect(form.getByRole('alert')).toContainText('korumalı sayfa');

    await measureExecutionLayout(panel);

    await execution.focus();
    await execution.press('Home');
    await expect(finding).toBeFocused();
    await expect(panel.getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
    const retest = panel.getByRole('tab', { name: 'Yeniden test' });
    await finding.press('End');
    await expect(retest).toBeFocused();
    await expect(panel.getByRole('tabpanel', { name: 'Yeniden test' })).toBeVisible();
    await retest.press('ArrowLeft');
    await expect(execution).toBeFocused();
    await expect(executionId).toHaveValue('QA-100');
    await expect(form.getByLabel('Koşum sonucu')).toHaveValue('');

    const png = await panel.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 64;
      canvas.getContext('2d')!.fillRect(1, 1, 94, 62);
      return canvas.toDataURL('image/png');
    });
    await worker.evaluate((dataUrl) => {
      chrome.tabs.captureVisibleTab = (() => Promise.resolve(dataUrl)) as typeof chrome.tabs.captureVisibleTab;
    }, png);
    await context.route('http://127.0.0.1/execution-evidence', (route) => route.fulfill({
      contentType: 'text/html', body: '<title>Test sayfası</title><p>Koşum kanıtı örneği</p>',
    }));
    const tested = await context.newPage();
    await tested.goto('http://127.0.0.1/execution-evidence');
    await tested.bringToFront();
    await capture.dispatchEvent('click');
    await expect(form.getByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toHaveAttribute('src', png);
    expect(await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_SESSION_STATE' }))).toMatchObject({
      recording: false, screenshotsCount: 0,
    });

    await panel.bringToFront();
    await form.getByRole('button', { name: 'Görseli düzenle' }).click();
    const editor = form.getByRole('dialog', { name: 'Görseli düzenle' });
    await expect(editor.getByRole('img', { name: 'Ekran görüntüsü önizlemesi' })).toBeVisible();
    const selection = editor.getByRole('group', { name: 'Görsel alan seçimi' });
    await selection.focus();
    await selection.press('Enter');
    await selection.press('Enter');
    await editor.getByRole('button', { name: 'Kaydet', exact: true }).click();
    await expect(form.getByText('1 alan gizlendi', { exact: true })).toBeVisible();
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('Xray statü kataloğu ve mevcut sonuç görünür, katalog kesilince Geçti ve Başarısız seçilebilir', async ({}, testInfo) => {
  test.setTimeout(60_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-xray-statuses-'));
  const extensionPath = path.join(temp, 'extension');
  const jiraOrigin = 'https://xray-status.example.test';
  const xray = '/rest/raven/1.0/api';
  const runs = new Map([
    ['QA-125', { id: 42, status: 'TODO', comment: '', evidences: [] as Array<{ fileName: string }> }],
    ['QA-126', { id: 43, status: 'FAIL', comment: '', evidences: [] as Array<{ fileName: string }> }],
  ]);
  const updates: Array<{ id: number; status?: string; comment?: string; evidences: { add: Array<{ filename: string; contentType: string }> } }> = [];
  let denyCatalog = false;
  let context: BrowserContext | undefined;
  try {
    fs.cpSync(distPath, extensionPath, { recursive: true });
    const manifestPath = path.join(extensionPath, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { host_permissions?: string[] };
    fs.writeFileSync(manifestPath, JSON.stringify({
      ...manifest, host_permissions: [...(manifest.host_permissions ?? []), `${jiraOrigin}/*`],
    }));
    context = await launchExtension(path.join(temp, 'profile'), {
      channel: 'chromium', headless: true,
      args: [
        `--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`,
        '--host-resolver-rules=MAP xray-status.example.test ~NOTFOUND',
      ],
    });
    await context.route(`${jiraOrigin}/**`, (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/rest/api/2/myself') {
        return route.fulfill({ json: { name: 'tester', displayName: 'Testçi', active: true } });
      }
      if (url.pathname === `${xray}/testexec/QA-120/test`) {
        return route.fulfill({ json: url.searchParams.get('page') === '1' ? [
          { key: 'QA-125', summary: 'Ödeme testi' }, { key: 'QA-126', summary: 'Kupon testi' },
        ] : [] });
      }
      if (url.pathname === `${xray}/settings/teststatuses` && request.method() === 'GET') {
        return denyCatalog ? route.fulfill({ status: 403 }) : route.fulfill({ json: [
          { id: 0, name: 'TODO' }, { id: 1, name: 'PASS' }, { id: 8, name: 'Blocked/QA' },
        ] });
      }
      if (url.pathname === `${xray}/testrun` && request.method() === 'GET') {
        const testKey = url.searchParams.get('testIssueKey') ?? '';
        const run = runs.get(testKey);
        expect(url.searchParams.get('testExecIssueKey')).toBe('QA-120');
        expect(run).toBeDefined();
        return route.fulfill({ json: { ...run, testExecKey: 'QA-120', testKey } });
      }
      const commentRun = [...runs.values()].find(({ id }) => url.pathname === `${xray}/testrun/${id}/comment`);
      if (commentRun) return route.fulfill({ json: { raw: commentRun.comment, rendered: '' } });
      if (request.method() === 'PUT') {
        const run = [...runs.values()].find(({ id }) => url.pathname === `${xray}/testrun/${id}`)!;
        expect(run).toBeDefined();
        const update = request.postDataJSON() as Omit<(typeof updates)[number], 'id'>;
        updates.push({ ...update, id: run.id });
        run.status = update.status ?? run.status;
        run.comment = update.comment ?? run.comment;
        run.evidences.push(...update.evidences.add.map(({ filename }) => ({ fileName: filename })));
        return route.fulfill({ status: 200 });
      }
      return route.fulfill({ status: 404 });
    });

    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`);
    await panel.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    const settings = panel.getByRole('button', { name: 'Ayarlar', exact: true });
    await settings.click();
    await panel.getByRole('button', { name: "Jira'yı bağla" }).click();
    await panel.getByLabel('Jira adresi').fill(jiraOrigin);
    await panel.getByLabel('Kişisel erişim anahtarı (PAT)', { exact: true }).fill('xray-status-test');
    await panel.getByRole('button', { name: 'Bağlantıyı test et' }).click();
    await expect(panel.getByText(/Oturumda aktif/)).toBeVisible();
    // Koşum yorumu bilgileri Ayarlar'da seçilir; seçim hemen saklanır
    const commentSettings = panel.getByRole('group', { name: 'Koşum yorumu' });
    for (const name of ['Zaman damgası', 'Konsol hataları', 'Ağ hataları']) await commentSettings.getByRole('switch', { name }).click();
    for (const theme of ['light', 'dark']) {
      await panel.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      for (const width of [320, 420, 1280]) {
        await panel.setViewportSize({ width, height: 780 });
        expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await commentSettings.scrollIntoViewIfNeeded();
        await commentSettings.screenshot({ path: testInfo.outputPath(`yorum-ayari-${width}-${theme}.png`), animations: 'disabled' });
      }
    }
    expect((await analyzeSettled(panel)).violations).toEqual([]);
    await panel.reload();
    await settings.click();
    await expect(commentSettings.getByRole('switch', { name: 'Konsol hataları' })).not.toBeChecked();
    await expect(commentSettings.getByRole('switch', { name: 'Test adımları' })).toBeChecked();
    await settings.click();

    const executionTab = panel.getByRole('tab', { name: 'Koşum kanıtı' });
    await executionTab.click();
    const form = panel.getByRole('tabpanel', { name: 'Koşum kanıtı' });
    const picker = form.getByRole('combobox', { name: 'Koşum sonucu' });
    const txt = form.getByRole('checkbox', { name: 'Okunur özet (.txt)' });
    const save = form.getByRole('button', { name: 'Koşuma kaydet' });
    await form.getByLabel('Koşum kaydı').fill('QA-120');
    const tests = form.getByRole('combobox', { name: 'Test kaydı' });
    await tests.selectOption('QA-125');
    await expect(form.getByText('Mevcut sonuç “Bekliyor (TODO)”')).toBeVisible();
    await expect(picker.getByRole('option')).toHaveText(['Mevcut sonucu koru', 'Bekliyor (TODO)', 'Geçti (PASS)', 'Blocked/QA']);
    await expect(picker).toHaveValue('');
    await picker.selectOption('Blocked/QA');
    await expect(save).toBeEnabled();
    await txt.check();
    await form.getByRole('checkbox', { name: 'Koşum yorumu' }).check();
    await measureExecutionLayout(panel, (width, theme) => panel.screenshot({
      path: testInfo.outputPath(`xray-statuler-${width}-${theme}.png`), animations: 'disabled', fullPage: true,
    }));
    await save.click();
    await expect(form.getByRole('status')).toContainText('okunur özet ve koşum yorumu kayıtlı. Sonuç “Blocked/QA” olarak kaydedildi.');
    await expect(form.getByRole('checkbox', { name: 'Koşum yorumu' })).not.toBeChecked();
    expect(updates[0]?.comment).toMatch(/^\*Bulgu:\* [\s\S]+\*Ortam:\* [\s\S]+\*Test adımları\*\n1\. /);
    expect(updates[0]?.comment).not.toMatch(/Zaman:|hataları/);
    await expect(form.getByText('Mevcut sonuç “Blocked/QA”')).toBeVisible();
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ id: 42, status: 'Blocked/QA' });
    expect(runs.get('QA-126')?.status).toBe('FAIL');

    denyCatalog = true;
    await panel.getByRole('tab', { name: 'Bulgu kaydı' }).click();
    await executionTab.click();
    await tests.selectOption('QA-126');
    await expect(form.getByText('Sonuç listesi alınamadı. Temel sonuçları seçebilirsin.')).toBeVisible();
    await expect(form.getByText('Mevcut sonuç “Başarısız (FAIL)”')).toBeVisible();
    await expect(picker.getByRole('option')).toHaveText(['Mevcut sonucu koru', 'Geçti (PASS)', 'Başarısız (FAIL)']);
    await expect(picker).toHaveValue('');
    await txt.check();
    await measureExecutionLayout(panel, (width, theme) => panel.screenshot({
      path: testInfo.outputPath(`xray-statuler-yedek-${width}-${theme}.png`), animations: 'disabled', fullPage: true,
    }));
    await expect(save).toBeEnabled();
    await save.click();
    await expect(form.getByRole('status')).toContainText('QA-120 / QA-126 koşumunda okunur özet kayıtlı.');
    await expect(form.getByText('Mevcut sonuç “Başarısız (FAIL)”')).toBeVisible();
    expect(updates).toHaveLength(2);
    expect(updates[1]).toMatchObject({ id: 43, evidences: { add: [{ contentType: 'text/plain;charset=utf-8' }] } });
    expect(updates[1]).not.toHaveProperty('status');
    expect(runs.get('QA-126')?.status).toBe('FAIL');

    await picker.selectOption('PASS');
    await form.getByRole('checkbox', { name: 'Maskelenmiş bulgu paketi (.zip)' }).check();
    await save.click();
    await expect(form.getByRole('status')).toContainText('Sonuç “Geçti (PASS)” olarak kaydedildi.');
    expect(updates).toHaveLength(3);
    expect(updates[2]).toMatchObject({ id: 43, status: 'PASS', evidences: { add: [{ contentType: 'application/zip' }] } });
    expect(runs.get('QA-126')?.status).toBe('PASS');
  } finally {
    await context?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('gerçek eklenti koşumdan test seçer, maskelenmiş özeti ve Jira bulgusunu ekler, eksik eki tamamlar', async ({}, testInfo) => {
  test.setTimeout(60_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-xray-package-'));
  const extensionPath = path.join(temp, 'extension');
  const jiraOrigin = 'https://jira.example.test';
  const shopOrigin = 'http://127.0.0.1';
  const email = 'xray.musteri@example.test';
  const xrayPath = '/rest/raven/1.0/api/testrun';
  const uploads: Array<{
    evidences: { add: Array<{ filename: string; contentType: string; data: string }> };
    defects?: { add: string[] };
    comment?: string;
  }> = [];
  let runComment = 'Elle yazılan not';
  const attached: Array<{ fileName: string }> = [];
  const defects: Array<{ key: string }> = [];
  let createdIssues = 0;
  let context: BrowserContext | undefined;
  try {
    fs.cpSync(distPath, extensionPath, { recursive: true });
    const manifestPath = path.join(extensionPath, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      host_permissions?: string[];
      optional_host_permissions: string[];
    };
    const testOrigins = [`${shopOrigin}/*`, `${jiraOrigin}/*`];
    fs.writeFileSync(manifestPath, JSON.stringify({
      ...manifest,
      host_permissions: [...(manifest.host_permissions ?? []), ...testOrigins],
      optional_host_permissions: manifest.optional_host_permissions.filter((entry) => !testOrigins.includes(entry)),
    }));
    context = await launchExtension(path.join(temp, 'profile'), {
      channel: 'chromium', headless: true,
      args: [
        `--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`,
        '--host-resolver-rules=MAP jira.example.test ~NOTFOUND',
      ],
    });
    await context.route(`${shopOrigin}/**`, (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/checkout') {
        expect(url.searchParams.get('email')).toBe(email);
        return route.fulfill({ status: 500, json: { problem: 'Ödeme tamamlanamadı' } });
      }
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `
        <!doctype html><html lang="tr"><title>Ödeme</title>
        <button id="checkout">Ödemeyi tamamla</button>
        <script>
          document.querySelector('#checkout').addEventListener('click', () => fetch(
            '/api/checkout?email=${email}', { method: 'POST' },
          ));
        </script>
      ` });
    });
    await context.route(`${jiraOrigin}/**`, (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === '/rest/api/2/myself' && request.method() === 'GET') {
        return route.fulfill({ json: { name: 'tester', displayName: 'Testçi', active: true } });
      }
      if (url.pathname === '/rest/api/2/project') {
        return route.fulfill({ json: [{ key: 'QA', name: 'Kalite ekibi' }] });
      }
      if (url.pathname === '/rest/api/2/issue/createmeta/QA/issuetypes') {
        return route.fulfill({ json: { issueTypes: [{ id: '1', name: 'Bug', subtask: false }], isLast: true } });
      }
      if (url.pathname === '/rest/api/2/issue/createmeta/QA/issuetypes/1') {
        return route.fulfill({ json: { fields: [], isLast: true } });
      }
      if (url.pathname === '/rest/api/2/issue' && request.method() === 'POST') {
        createdIssues++;
        return route.fulfill({ status: 201, json: { key: 'QA-302' } });
      }
      if (url.pathname === '/rest/api/2/issue/QA-302/attachments' && request.method() === 'POST') {
        return route.fulfill({ json: [] });
      }
      if (url.pathname === '/rest/raven/1.0/api/testexec/QA-120/test') {
        return route.fulfill({
          json: url.searchParams.get('page') === '1' ? [
            { key: 'QA-125', summary: 'Ödeme testi' },
            { key: 'QA-126', summary: 'Kupon testi' },
          ] : [],
        });
      }
      if (url.pathname === xrayPath && request.method() === 'GET') {
        expect(Object.fromEntries(url.searchParams)).toEqual({ testExecIssueKey: 'QA-120', testIssueKey: 'QA-125' });
        return route.fulfill({ json: { id: 42, testExecKey: 'QA-120', testKey: 'QA-125', status: 'TODO', evidences: attached, defects } });
      }
      if (url.pathname === `${xrayPath}/42/comment`) return route.fulfill({ json: { raw: runComment, rendered: '' } });
      if (url.pathname === `${xrayPath}/42` && request.method() === 'PUT') {
        const update = request.postDataJSON() as (typeof uploads)[number];
        uploads.push(update);
        runComment = update.comment ?? runComment;
        const applied = uploads.length === 1
          ? update.evidences.add.filter((entry) => entry.contentType === 'application/zip')
          : update.evidences.add;
        attached.push(...applied.map(({ filename }) => ({ fileName: filename })));
        defects.push(...(update.defects?.add ?? []).map((key) => ({ key })));
        return route.fulfill({ status: 200 });
      }
      return route.fulfill({ status: 404 });
    });

    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`);
    const recorded = await context.newPage();
    await recorded.goto(`${shopOrigin}/checkout`);
    await recorded.bringToFront();
    await panel.getByRole('button', { name: 'Kaydı başlat', exact: true }).dispatchEvent('click');
    await expect(panel.getByText('Kayıt açık', { exact: true })).toBeVisible();
    await recorded.waitForFunction(() => Boolean((window as Window & { __qaCopilotCapture?: unknown }).__qaCopilotCapture));
    await recorded.getByRole('button', { name: 'Ödemeyi tamamla' }).click();
    await expect.poll(async () => (await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_SESSION_STATE' }))).errorsCount)
      .toBeGreaterThan(0);
    await panel.bringToFront();
    await panel.getByRole('button', { name: 'Kaydı durdur' }).click();
    await expect(panel.getByRole('button', { name: /Bulgu Kaydı/ }).first()).toBeVisible();

    const settings = panel.getByRole('button', { name: 'Ayarlar', exact: true });
    await settings.click();
    await panel.getByRole('button', { name: "Jira'yı bağla" }).click();
    await panel.getByLabel('Jira adresi').fill(jiraOrigin);
    await panel.getByLabel('Kişisel erişim anahtarı (PAT)', { exact: true }).fill('xray-test-session');
    await panel.getByRole('button', { name: 'Bağlantıyı test et' }).click();
    await expect(panel.getByText(/Oturumda aktif/)).toBeVisible();
    await settings.click();

    await panel.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    await panel.getByRole('button', { name: "Jira'ya aktar" }).click();
    await panel.getByRole('combobox', { name: 'Jira projesi' }).fill('QA');
    await expect(panel.getByText('Jira ek alan istemiyor; başlık ve açıklama hazır.')).toBeVisible();
    await panel.getByRole('button', { name: 'Jira kaydı oluştur' }).click();
    await expect(panel.getByText('QA-302 Jira kaydı oluşturuldu.')).toBeVisible();

    await panel.getByRole('tab', { name: 'Koşum kanıtı' }).click();
    const form = panel.getByRole('tabpanel', { name: 'Koşum kanıtı' });
    const group = form.getByRole('group', { name: 'Bulgu paketinden' });
    const zip = group.getByRole('checkbox', { name: 'Maskelenmiş bulgu paketi (.zip)' });
    const txt = group.getByRole('checkbox', { name: 'Okunur özet (.txt)' });
    await form.getByLabel('Koşum kaydı').fill('QA-120');
    const tests = form.getByRole('combobox', { name: 'Test kaydı' });
    await expect(tests.getByRole('option', { name: 'QA-125 — Ödeme testi' })).toHaveCount(1);
    await expect(tests.getByRole('option', { name: 'QA-126 — Kupon testi' })).toHaveCount(1);
    await tests.selectOption('QA-125');
    await expect(tests).toHaveAccessibleDescription('Ödeme testi');
    await expect(form.getByText('Ödeme testi', { exact: true })).toBeVisible();
    await expect(zip).not.toBeChecked();
    await expect(txt).not.toBeChecked();
    const save = form.getByRole('button', { name: 'Koşuma kaydet' });
    const link = form.getByRole('checkbox', { name: 'Jira bulgusunu koşuma bağla' });
    await expect(link).not.toBeChecked();
    const comment = group.getByRole('checkbox', { name: 'Koşum yorumu' });
    await expect(comment).not.toBeChecked();
    await expect(save).toBeDisabled();
    await form.getByRole('button', { name: 'Özeti önizle' }).click();
    const preview = form.getByRole('region', { name: 'Maskelenmiş özet' });
    await expect(preview).toContainText('Ödemeyi tamamla');
    await expect(preview).not.toContainText(email);
    await expect(preview).not.toContainText('TEKNİK KANIT ÖZETİ');
    await expect(save).toBeDisabled();
    const previewText = await preview.textContent();
    await zip.check();
    await txt.check();
    await link.check();
    await comment.check();
    await expect(save).toBeEnabled();
    await expect(form.locator('.qc-btn-primary')).toHaveAccessibleName('Koşuma kaydet');
    await expect(panel.locator('.qc-toast')).toHaveCount(0);
    await measureExecutionLayout(panel, async (width, theme) => {
      const left = (await zip.boundingBox())!;
      const right = (await txt.boundingBox())!;
      expect([left.x, left.height, left.width]).toEqual([right.x, right.height, right.width]);
      await panel.screenshot({ path: testInfo.outputPath(`kosum-kaniti-${width}-${theme}.png`), animations: 'disabled', fullPage: true });
    });

    await save.click();
    await expect(form.getByRole('status')).toContainText('Bulgu paketi kayıtlı.');
    await expect(form.getByRole('status')).toContainText('Okunur özet eksik.');
    await expect(form.getByRole('status')).toContainText('QA-302 koşuma bağlandı.');
    expect(uploads).toHaveLength(1);
    const entries = uploads[0]!.evidences.add;
    expect(entries).toHaveLength(2);
    expect(uploads[0]?.defects).toEqual({ add: ['QA-302'] });
    await form.getByRole('button', { name: 'Özeti önizle' }).click();
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(() => panel.evaluate(() => window.scrollY)).toBe(0);
    await panel.screenshot({ path: testInfo.outputPath('kosum-kaniti-kismi-dogrulama.png'), animations: 'disabled', fullPage: true });
    await save.click();
    await expect(form.getByRole('status')).toContainText('bulgu paketi, okunur özet ve koşum yorumu kayıtlı');
    expect(uploads).toHaveLength(2);
    expect(uploads[1]?.evidences.add.map((entry) => entry.contentType)).toEqual(['text/plain;charset=utf-8']);
    expect(uploads[1]?.defects).toBeUndefined();
    // Testçinin Xray'de yazdığı yorum korunur; yeniden denemede yorum yinelenmez
    expect(uploads[0]?.comment).toMatch(/^Elle yazılan not\n\n\*Bulgu:\*/);
    expect(uploads[0]?.comment).toContain('api/checkout: 500');
    expect(uploads[0]?.comment).not.toContain(email);
    expect(uploads[1]).not.toHaveProperty('comment');
    expect(createdIssues).toBe(1);
    const archive = entries.find((entry) => entry.contentType === 'application/zip')!;
    const summary = entries.find((entry) => entry.contentType.startsWith('text/plain'))!;
    expect(archive.filename).toMatch(/^qa-copilot-paket .*\.zip$/);
    expect(archive.data.startsWith('UEsDB')).toBe(true);
    expect(summary.filename).toMatch(/^qa-copilot-ozet .*\.txt$/);
    const requireJiraKit = createRequire(new URL('../../../packages/jira-kit/package.json', import.meta.url));
    const { unzipSync } = requireJiraKit('fflate') as { unzipSync(bytes: Uint8Array): Record<string, Uint8Array> };
    const contents = unzipSync(Buffer.from(archive.data, 'base64'));
    const json = Buffer.from(contents['evidence-bundle-redacted.json']!).toString();
    expect(json).toContain('api/checkout');
    expect(json).toContain('[REDACTED:EMAIL_');
    const readable = Buffer.from(summary.data, 'base64').toString();
    expect(readable).toBe(`\uFEFF${previewText}`);
    expect(readable).toContain('Ödemeyi tamamla');
    expect(readable).toContain('500');
    for (const entry of [readable, ...Object.values(contents).map((bytes) => Buffer.from(bytes).toString())]) {
      expect(entry).not.toContain(email);
      expect(entry).not.toContain(encodeURIComponent(email));
    }
  } finally {
    await context?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('Chrome MV3 eklentisi yüklenir, Service Worker canlı kayıt başlatır/durdurur ve 420px Side Panel 0 WCAG ihlali verir', async () => {
  expect(fs.existsSync(path.join(distPath, 'manifest.json')), 'apps/extension/dist derlenmiş olmalıdır').toBe(true);

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-mv3-'));
  const context = await launchExtension(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${distPath}`,
      `--load-extension=${distPath}`,
    ],
  });

  try {
    // 1. MV3 Service Worker ayağa kalktı mı?
    let [sw] = context.serviceWorkers();
    if (!sw) {
      sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    }
    const extId = new URL(sw.url()).host;
    expect(extId).toBeTruthy();

    // 2. Side Panel sayfasını gerçek 420px genişlikte aç
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

    // 2a. Pilot dağıtımı: simgeler pakette ve manifestte; Ayarlar kurulu sürümü gösterir
    const manifest = await sw.evaluate(() => chrome.runtime.getManifest());
    expect(manifest.icons?.['128']).toBe('icons/icon-128.png');
    expect((manifest.description ?? '').length).toBeLessThanOrEqual(132);
    for (const size of ['16', '32', '48', '128']) {
      expect(fs.existsSync(path.join(distPath, 'icons', `icon-${size}.png`)), `icon-${size}.png`).toBe(true);
    }
    await panel.getByRole('button', { name: 'Ayarlar' }).click();
    await expect(panel.getByText(`Sürüm ${manifest.version}`)).toBeVisible();
    await panel.getByRole('button', { name: /Teste dön/i }).click();

    // 2b. Self-host font MV3 CSP altında da yüklenir (uzak font yok; eklenti kaynağından servis edilir)
    const loadedFonts = await panel.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/["']/g, ''));
    });
    expect(loadedFonts).toContain('IBM Plex Sans Variable');

    // 3. İlk açılışta Canlı Kayıt düğmesi görünür ve 0 taşma / 0 WCAG AA ihlali
    const startBtn = panel.getByRole('button', { name: 'Kaydı başlat', exact: true });
    await expect(startBtn).toBeVisible();
    await panel.setViewportSize({ width: 320, height: 600 });
    const filePicker = panel.getByRole('button', { name: 'Dosya seç', exact: true });
    await expect(startBtn).toHaveClass(/qc-btn-primary/);
    await expect(panel.locator('main .qc-btn-primary')).toHaveCount(1);
    await expect(filePicker).toBeInViewport();
    await expect(panel.getByRole('button', { name: 'Örnek vakayla dene' })).toBeInViewport();
    expect((await startBtn.boundingBox())!.y).toBeLessThan((await filePicker.boundingBox())!.y);
    expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await panel.setViewportSize({ width: 420, height: 780 });

    const overflow = await panel.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    const axeBefore = await analyzeSettled(panel);
    expect(axeBefore.violations).toEqual([]);

    // 3a. Kayıt düğmesi hareketi (docs/09 §6): davet bir kez ve ≤ 400 ms oynar, sonra durur; üzerine gelince
    // iç nokta dolar; reduced-motion altında davet hiç oynamaz. Ölçüm gerçek Chromium'un animasyon nesnelerinden.
    const recMotion = () =>
      panel.evaluate(() => {
        const mark = document.querySelector('.qc-rec-mark')!;
        const invite = document
          .getAnimations()
          .filter((a) => {
            const e = a.effect as KeyframeEffect | null;
            return e?.target === mark && e.pseudoElement === '::after';
          })
          .map((a) => {
            const t = a.effect!.getComputedTiming();
            return { iterations: t.iterations, duration: Number(t.duration), delay: t.delay ?? 0 };
          });
        return {
          invite,
          ringOpacity: getComputedStyle(mark, '::after').opacity,
          dot: getComputedStyle(mark, '::before').transform,
        };
      });
    await panel.mouse.move(0, 0);
    const rest = await recMotion();
    expect(rest.invite).toHaveLength(1);
    expect(rest.invite[0]!.iterations).toBe(1);
    expect(rest.invite[0]!.duration + rest.invite[0]!.delay).toBeLessThanOrEqual(400 + 160);
    expect(rest.ringOpacity, 'davet bitti, halka görünmez').toBe('0');
    await startBtn.hover();
    await expect.poll(async () => (await recMotion()).dot, { message: 'hover: iç nokta dolar' }).toBe('matrix(1, 0, 0, 1, 0, 0)');
    expect(rest.dot, 'dinlenme: iç nokta küçük').not.toBe('matrix(1, 0, 0, 1, 0, 0)');
    await panel.mouse.move(0, 0);
    await panel.emulateMedia({ reducedMotion: 'reduce' });
    const recReduced = await recMotion();
    expect(recReduced.invite, 'reduced-motion: davet oynamaz').toHaveLength(0);
    expect(recReduced.ringOpacity).toBe('0');
    await panel.emulateMedia({ reducedMotion: null });

    // 4. Gerçek Background Service Worker üzerinden kaydı başlat (chrome.storage.session gidiş-gelişi!)
    await startBtn.click();
    // Düğmeyle başlayan kayıtta canlı nokta bir kez yanar (sonlu, ≤ 400 ms); yeni sonsuz animasyon eklenmez
    await expect(panel.locator('.qc-live-dot.is-new')).toHaveCount(1);
    const ignite = await panel.evaluate(() => {
      const dot = document.querySelector('.qc-live-dot.is-new');
      const all = document.getAnimations().map((a) => {
        const e = a.effect as KeyframeEffect;
        const t = e.getComputedTiming();
        return {
          own: e.target === dot && e.pseudoElement === '::after',
          infinite: t.iterations === Infinity,
          cls: (e.target as Element | null)?.className.toString() ?? '',
          duration: Number(t.duration),
        };
      });
      return { dot: Boolean(dot), own: all.filter((a) => a.own), infinite: all.filter((a) => a.infinite).map((a) => a.cls) };
    });
    expect(ignite.dot, 'canlı nokta yanma sınıfı').toBe(true);
    expect(ignite.own).toHaveLength(1);
    expect(ignite.own[0]!.infinite).toBe(false);
    expect(ignite.own[0]!.duration).toBeLessThanOrEqual(400);
    for (const cls of ignite.infinite) expect(cls, 'sonsuz animasyon yalnızca izinli göstergelerde').toMatch(/qc-live-dot|qc-skeleton-line|qc-spin/);
    await expect(panel.getByRole('button', { name: /Ekran görüntüsü ekle/i })).toBeVisible();
    await expect(panel.getByRole('button', { name: /Bulguyu incele/i })).toBeVisible();
    // Üst çubukta "Kayıt açık" göstergesi ve durdurma kontrolü görünür (Dalga 4.6)
    await expect(panel.getByText('Kayıt açık')).toBeVisible();
    // Panel bu testte bir sekme olarak açık (chrome-extension://): yakalama yapılamaz ve bu SESSİZ olmamalı (Dalga 3.2)
    await expect(panel.getByRole('status').filter({ hasText: 'Bu sayfada yakalama yapılamaz' })).toBeVisible();

    // 3b. Canlı kayıt ekranı: eylemler aynı hizada/yükseklikte, sayaçlar eşit sütunda, içerik taşmaz (360–1280px)
    for (const width of [360, 420, 768, 1280]) {
      await panel.setViewportSize({ width, height: 780 });
      const problems = await panel.evaluate(() => {
        const out: string[] = [];
        const acts = [...document.querySelectorAll('.qc-live-actions .qc-btn')].map((b) => b.getBoundingClientRect());
        if (new Set(acts.map((r) => Math.round(r.top))).size > 1) out.push('eylem düğmeleri aynı hizada değil');
        if (new Set(acts.map((r) => Math.round(r.height))).size > 1) out.push('eylem düğmeleri farklı yükseklikte');
        const cells = [...document.querySelectorAll('.qc-live-stats li')].map((li) => li.getBoundingClientRect());
        if (new Set(cells.map((r) => Math.round(r.width))).size > 1) out.push('sayaçlar eşit genişlikte değil');
        for (const el of document.querySelectorAll('.qc-live-panel .qc-btn, .qc-live-stats li, .qc-live-state, .qc-live-timer')) {
          if (el.scrollWidth > el.clientWidth + 1) out.push(`taşıyor: ${el.className}`);
        }
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('yatay taşma');
        return out;
      });
      expect(problems, `canlı kayıt ekranı ${width}px`).toEqual([]);
    }
    await panel.setViewportSize({ width: 420, height: 780 });

    // 3c. İz şeridi + sayaç tıkı (Dalga B): gerçek Chromium'da ölçülen düzen ve hareket kapıları
    for (const width of [360, 420, 1280]) {
      await panel.setViewportSize({ width, height: 780 });
      const m = await panel.evaluate(() => {
        const r = (el: Element | null) => el?.getBoundingClientRect();
        const strip = document.querySelector('.qc-trace');
        const hero = document.querySelector('.qc-live-hero');
        const timer = document.querySelector('.qc-live-hero-top');
        const stats = document.querySelector('.qc-live-stats');
        const page = document.querySelector('.qc-live-page');
        const s = r(strip), h = r(hero), t = r(timer), st = r(stats), pg = r(page);
        return {
          exists: Boolean(strip), ariaHidden: strip?.getAttribute('aria-hidden'),
          height: s?.height, inside: s && h ? s.left >= h.left && s.right <= h.right : false,
          order: s && t && st && pg ? t.bottom <= s.top + 1 && s.bottom <= st.top + 1 && st.bottom <= pg.top + 1 : false,
          overflow: strip ? strip.scrollWidth - strip.clientWidth : -1,
        };
      });
      expect(m.exists, `iz şeridi @ ${width}px`).toBe(true);
      expect(m.ariaHidden).toBe('true');
      expect(m.height, `şerit yüksekliği @ ${width}px`).toBe(24);
      expect(m.inside, `şerit kartın içinde @ ${width}px`).toBe(true);
      expect(m.order, `sıra: zamanlayıcı → şerit → sayaçlar → sekme @ ${width}px`).toBe(true);
    }
    await panel.setViewportSize({ width: 420, height: 780 });
    const motion = await panel.evaluate(() => {
      const strip = document.querySelector('.qc-trace')!;
      const mk = (cls: string) => {
        const i = document.createElement('i');
        i.className = `qc-trace-tick ${cls}`;
        strip.appendChild(i);
        const cs = getComputedStyle(i);
        const out = { dur: parseFloat(cs.animationDuration) * 1000, name: cs.animationName, h: i.getBoundingClientRect().height, bg: cs.backgroundColor };
        i.remove();
        return out;
      };
      const b = document.createElement('b');
      b.className = 'qc-bump';
      document.querySelector('.qc-live-stats li')!.appendChild(b);
      const bump = parseFloat(getComputedStyle(b).animationDuration) * 1000;
      b.remove();
      return { step: mk('is-step'), error: mk('is-error'), noise: mk('is-noise'), bump };
    });
    expect(motion.step.dur, 'tık girişi ≤ 160 ms').toBeLessThanOrEqual(160);
    expect(motion.step.name).toBe('qc-trace-in');
    expect(motion.bump, 'sayaç tıkı ≤ 120 ms').toBeLessThanOrEqual(120);
    expect(motion.error.h, 'hata tıkı daha uzun').toBeGreaterThan(motion.step.h);
    expect(motion.noise.h, 'gürültü tıkı daha kısa').toBeLessThan(motion.step.h);
    expect(motion.error.bg, 'hata tıkı tehlike rengi').not.toBe(motion.step.bg);
    await panel.emulateMedia({ reducedMotion: 'reduce' });
    const reduced = await panel.evaluate(() => {
      const i = document.createElement('i');
      i.className = 'qc-trace-tick is-step';
      document.querySelector('.qc-trace')!.appendChild(i);
      const d = parseFloat(getComputedStyle(i).animationDuration) * 1000;
      i.remove();
      return d;
    });
    expect(reduced, 'reduced-motion: tık hareketsiz belirir').toBeLessThan(1);
    await panel.emulateMedia({ reducedMotion: 'no-preference' });

    const axeRecording = await analyzeSettled(panel);
    expect(axeRecording.violations).toEqual([]);

    // 4b. Kalıcılık (Dalga 3.3): yakalanan bulgu IndexedDB'ye yazılır, panel yenilenince geri gelir, "Yeni kayıt" atar
    await panel.getByRole('button', { name: /Bulguyu incele/i }).click();
    const stepper = panel.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
    await expect(stepper).toBeVisible();
    // P3: "Bulguyu incele" canlı kaydı durdurur; üst çubukta artık "Canlı kaydı durdur" rozeti görünmez
    await expect(panel.getByRole('button', { name: 'Canlı kaydı durdur' })).toHaveCount(0);
    // 4a. Üst çubuk en kalabalık durumda (bulgu var: Yeni kayıt + Kılavuz + Ayarlar) hiçbir genişlikte kırılmaz, çakışmaz, kaymaz
    for (const width of [360, 420, 520, 768, 1280]) {
      await panel.setViewportSize({ width, height: 780 });
      const problems = await panel.evaluate(() => {
        const out: string[] = [];
        const items = [...document.querySelectorAll('.qc-header-inner .qc-brand, .qc-header-actions > *')].filter(
          (el) => (el as HTMLElement).offsetParent !== null,
        );
        const rects = items.map((el) => el.getBoundingClientRect());
        for (let i = 1; i < rects.length; i++) {
          if (rects[i]!.left < rects[i - 1]!.right - 0.5) out.push('çakışma');
        }
        for (const el of items) {
          if (el.scrollWidth > el.clientWidth + 1) out.push(`içerik kutusundan taşıyor: ${el.className}`);
        }
        const centers = new Set(rects.map((r) => Math.round(r.top + r.height / 2)));
        if (centers.size > 1) out.push(`dikey ortada değil: ${[...centers].join(',')}`);
        document.querySelectorAll('.qc-header-inner *').forEach((el) => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!n.textContent?.trim()) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
            if (tops.size > 1) out.push(`satır kırılması: ${n.textContent.trim()}`);
          }
        });
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('yatay taşma');
        return out;
      });
      expect(problems, `üst çubuk ${width}px`).toEqual([]);
    }
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.reload();
    await expect(stepper).toBeVisible();
    await expect(panel.getByText('Son yakalanan bulgu geri yüklendi')).toBeVisible();
    await panel.getByRole('button', { name: 'Yeni kayıt' }).click();
    await panel.getByRole('button', { name: /Sil ve yeni kayıt/ }).click();
    await panel.reload();
    await expect(stepper).toHaveCount(0); // atılan bulgu yenilemede geri gelmez
    await expect(startBtn).toBeVisible();

    // 5. P1 (boş oturum): kaydı başlat → kanıt yokken Kaydı durdur → başlangıç durumuna dön
    await startBtn.click();
    await panel.getByRole('button', { name: 'Kaydı durdur' }).click();
    await expect(startBtn).toBeVisible();
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('kayıtlı sekme kapanınca panel bilgilendirilir ve yakalama başka sekmenin ekran görüntüsünü/adresini ALMAZ', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-mv3-tab-'));
  const context = await launchExtension(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extId = new URL(sw.url()).host;

    // Sekme A: kaydın başladığı (kayıtlı) sekme
    const recorded = await context.newPage();
    await recorded.goto(`chrome-extension://${extId}/sidepanel.html`);
    await recorded.getByRole('button', { name: 'Kaydı başlat', exact: true }).click();
    await expect(recorded.getByRole('button', { name: /Bulguyu incele/i })).toBeVisible();

    // Sekme B: kullanıcının panelini/aktif sekmesini temsil eder (başka bir sayfa)
    const other = await context.newPage();
    await other.goto(`chrome-extension://${extId}/sidepanel.html?diger-sekme`);
    await expect(other.getByRole('button', { name: /Bulguyu incele/i })).toBeVisible();

    // Kayıtlı sekme kapanır: panel hemen kısa bir yönlendirme gösterir
    await recorded.close();
    await expect(other.getByRole('status').filter({ hasText: 'Kayıtlı sekme kapandı' })).toBeVisible();

    // Yakalama yine de çalışır ama B'nin görüntüsü/adresi pakete GİRMEZ: ekran görüntüsü yok
    await other.getByRole('button', { name: /Bulguyu incele/i }).click();
    await expect(other.getByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeVisible();
    await expect(other.getByText('Henüz ekran görüntüsü eklenmedi.')).toBeVisible();
    await expect(other.locator('.qc-thumb-row img, .qc-thumb')).toHaveCount(0);

    // Pakete B'nin adresi değil, kayıtlı (kapanan) sekmenin son adresi yazılır
    await other.getByRole('button', { name: /Kontrol Et/ }).first().click();
    await other.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
    // Ortam "Ortam ve maskeleme" ayrıntı bölümündedir (başlığa katlanır)
    await other.getByRole('button', { name: /^Ortam ve maskeleme/ }).click();
    const env = other.getByRole('list', { name: 'Ortam' });
    await expect(env).toBeVisible();
    await expect(env).not.toContainText('diger-sekme');
    await expect(env).toContainText('/sidepanel.html');
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('başka sekmeye geçince kayıtlı sekme "arka planda" görünür, "Sekmeye dön" onu öne getirir ve araç çubuğu rozeti kaydı yansıtır', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-mv3-ctx-'));
  const context = await launchExtension(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extId = new URL(sw.url()).host;
    const badge = () => sw.evaluate(() => chrome.action.getBadgeText({}));

    expect(await badge()).toBe('');

    const recorded = await context.newPage();
    await recorded.goto(`chrome-extension://${extId}/sidepanel.html`);
    await recorded.getByRole('button', { name: 'Kaydı başlat', exact: true }).click();
    await expect(recorded.getByRole('button', { name: /Bulguyu incele/i })).toBeVisible();
    await expect.poll(badge).toBe('●'); // kayıt açık: canlı işaret

    // Başka sekme (kullanıcının paneli) açılınca kayıtlı sekme arka plana düşer
    const other = await context.newPage();
    await other.goto(`chrome-extension://${extId}/sidepanel.html?diger-sekme`);
    await expect(other.getByText('Kayıtlı sekme arka planda.')).toBeVisible();
    await expect(other.locator('.qc-inline-alert')).toHaveCount(1); // tek yönlendirme: banner yığını yok

    // "Sekmeye dön": kayıtlı sekme öne gelir ve ipucu kaybolur
    await other.getByRole('button', { name: 'Sekmeye dön' }).click();
    await expect(other.getByText('Kayıtlı sekme arka planda.')).toHaveCount(0);
    await expect
      .poll(() => recorded.evaluate(() => document.visibilityState))
      .toBe('visible');

    // Kayıt durunca rozet temizlenir
    await recorded.getByRole('button', { name: 'Kaydı durdur' }).click();
    await expect.poll(badge).toBe('');
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('canlı kayıtta birden fazla ekran görüntüsü kayıt ekranından çıkmadan toplanır, yenilemede korunur ve Adım 1-3 galeriye taşınır', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-mv3-multi-'));
  const context = await launchExtension(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extId = new URL(sw.url()).host;

    // Headless testte araç çubuğu tıklaması (activeTab) yapılmadığından yalnızca Chromium'un captureVisibleTab API'si
    // sabit PNG döner; arka plan mantığı, mesaj doğrulama, IndexedDB kalıcılığı ve panel akışı %100 gerçek çalışır.
    const TINY_PNG =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await sw.evaluate((dataUrl) => {
      chrome.tabs.captureVisibleTab = (() => Promise.resolve(dataUrl)) as typeof chrome.tabs.captureVisibleTab;
    }, TINY_PNG);

    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

    // 1. Kaydı başlat ve 2 ekran görüntüsü ekle — kayıt ekranından ÇIKMAMALI
    await panel.getByRole('button', { name: 'Kaydı başlat', exact: true }).click();
    const addShotBtn = panel.getByRole('button', { name: /Ekran görüntüsü ekle/i });
    await expect(addShotBtn).toBeVisible();

    await addShotBtn.click();
    await expect(panel.getByText('1/8', { exact: true })).toBeVisible();
    await expect(panel.getByRole('navigation', { name: 'Bulgu kaydı adımları' })).toHaveCount(0);

    await addShotBtn.click();
    await expect(panel.getByText('2/8', { exact: true })).toBeVisible();
    await expect(panel.getByRole('navigation', { name: 'Bulgu kaydı adımları' })).toHaveCount(0);

    // 2. Panel yenilendiğinde IndexedDB'deki 2 görsel geri gelir
    await panel.reload();
    await expect(panel.getByText('2/8', { exact: true })).toBeVisible();

    // 3. "Bulguyu incele" -> Adım 1'de 2 görsel görünür; "+ Görüntü çek" 3. kareyi ekler ve yenilemede korunur
    await panel.getByRole('button', { name: /Bulguyu incele/i }).click();
    await expect(panel.getByText('Ekran görüntüleri (2)')).toBeVisible();
    await expect(panel.locator('.qc-thumb-row')).toHaveCount(2);

    await panel.getByRole('button', { name: '+ Görüntü çek' }).click();
    await expect(panel.getByText('Ekran görüntüleri (3)')).toBeVisible();
    await expect(panel.locator('.qc-thumb-row')).toHaveCount(3);

    await panel.reload();
    await expect(panel.getByText('Ekran görüntüleri (3)')).toBeVisible();

    // 4. Adım 2 ve Adım 3 galeri doğrulaması + 0 WCAG ihlali
    await panel.getByRole('contentinfo').getByRole('button', { name: /Kontrol Et/i }).click();
    await expect(panel.getByText('Görsel gizliliği (3 görsel)')).toBeVisible();

    await panel.getByRole('button', { name: /Bulgu kaydını hazırla/i }).click();
    await panel.getByRole('button', { name: 'Kanıtı göster' }).click();
    await expect(panel.getByText('1 / 3')).toBeVisible();
    await panel.getByRole('button', { name: 'Ekran görüntüsü 2 / 3' }).click();
    await expect(panel.getByText('2 / 3')).toBeVisible();

    // P3 & P5: Adım 3'te canlı kayıt kapalıdır; "Kanıt ve zaman çizgisi" alt bölümleri tek kart içindedir
    await expect(panel.getByRole('button', { name: 'Canlı kaydı durdur' })).toHaveCount(0);
    await expect(panel.locator('#evidence-section-panel .qc-card')).toHaveCount(0);
    await expect(panel.locator('#evidence-section-panel .qc-evidence-sub')).toHaveCount(3);

    const overflow = await panel.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const axe = await analyzeSettled(panel);
    expect(axe.violations).toEqual([]);

    // P1 (kanıt varken): "Kaydı durdur" kaydı kapatıp doğrudan Adım 1'e geçirir
    await panel.getByRole('button', { name: 'Yeni kayıt' }).click();
    await panel.getByRole('button', { name: /Sil ve yeni kayıt/ }).click();
    await panel.getByRole('button', { name: 'Kaydı başlat', exact: true }).click();
    await panel.getByRole('button', { name: /Ekran görüntüsü ekle/i }).click();
    await expect(panel.getByText('1/8', { exact: true })).toBeVisible();
    await panel.getByRole('button', { name: 'Kaydı durdur' }).click();
    await expect(panel.getByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeVisible();
    await expect(panel.getByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Canlı kaydı durdur' })).toHaveCount(0);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('tek çekim eski sekmeye bağlanmaz ve yeni kayıt kapalı oturumun sekme bilgisini temizler', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-mv3-single-'));
  const context = await launchExtension(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const extId = new URL(sw.url()).host;
    await sw.evaluate(() => {
      const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      chrome.tabs.captureVisibleTab = (() => Promise.resolve(png)) as typeof chrome.tabs.captureVisibleTab;
    });
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);
    const recorded = await context.newPage();
    await recorded.goto(`chrome-extension://${extId}/icons/icon-16.png?eski`);
    await recorded.bringToFront();
    const start = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'START_SESSION' }));
    expect(start.tabUrl).toBe(recorded.url());
    await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'STOP_SESSION' }));

    const current = await context.newPage();
    await current.goto(`chrome-extension://${extId}/icons/icon-16.png?yeni`);
    await current.bringToFront();
    const captured = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'CAPTURE_BUG_NOW' }));
    expect(captured.environment.url).toBe(current.url());
    expect(captured.files).toEqual([expect.objectContaining({ kind: 'screenshot' })]);

    await recorded.bringToFront();
    const otherTab = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'CAPTURE_SCREENSHOT', addToSession: false }));
    expect(otherTab).toMatchObject({ file: null, issue: 'background-tab' });
    await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'CLEAR_PENDING_BUNDLE' }));
    const cleared = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_SESSION_STATE' }));
    expect(cleared).toMatchObject({ recording: false, stepsCount: 0, errorsCount: 0 });
    expect(cleared.tabUrl).toBeUndefined();
    expect(cleared.tabContext).toBeUndefined();
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('panel yeniden açıldığında maskelenmiş taslak, adım ve kanıt seçimi geri gelir', async () => {
  const context = await launchExtension('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const url = `chrome-extension://${new URL(worker.url()).host}/sidepanel.html`;
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 320, height: 780 });
    await panel.goto(url);
    await panel.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await panel.getByRole('checkbox', { name: 'Ekran görüntüsü' }).uncheck();
    await panel.getByRole('contentinfo').getByRole('button', { name: 'Kontrol Et' }).click();
    await panel.getByRole('button', { name: 'Bulgu kaydını hazırla' }).click();
    await panel.getByLabel('Bulgu başlığı', { exact: true }).fill('Ödeme tamamlanamıyor');
    await panel.getByLabel('Bulgu türü').selectOption('performance');
    await panel.getByLabel('Beklenen', { exact: true }).fill('Sipariş onayı gösterilmeli');
    await panel.getByLabel('Gerçekleşen', { exact: true }).fill('Hata tester@example.test için oluştu');
    const editSteps = panel.getByRole('button', { name: 'Adımları düzenle' });
    await editSteps.focus();
    await panel.keyboard.press('Enter');
    const editor = panel.getByRole('dialog', { name: 'Ön koşulları ve adımları düzenle' });
    const steps = editor.getByLabel('Yeniden üretme adımları');
    await expect(steps).toBeFocused();
    await editor.getByRole('button', { name: 'Vazgeç' }).focus();
    await panel.keyboard.press('Tab');
    await expect(editor.getByLabel('Ön koşullar')).toBeFocused();
    await panel.keyboard.press('Shift+Tab');
    await expect(editor.getByRole('button', { name: 'Vazgeç' })).toBeFocused();
    await steps.fill('Bu düzenlemeden vazgeç.');
    await panel.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(editSteps).toBeFocused();
    await editSteps.click();
    await editor.getByLabel('Ön koşullar').fill('Test oturumu tester@example.test ile açık.');
    await steps.fill('Sepeti aç.\nÖdemeyi onayla.');
    await editor.getByRole('button', { name: 'Adımları kaydet' }).click();
    await expect(editSteps).toBeFocused();
    await panel.close();

    const reopened = await context.newPage();
    await reopened.setViewportSize({ width: 320, height: 780 });
    await reopened.goto(url);
    await expect(reopened.getByRole('heading', { name: 'Bulgu kaydı', exact: true })).toBeVisible();
    await expect(reopened.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue('Ödeme tamamlanamıyor');
    await expect(reopened.getByLabel('Bulgu türü')).toHaveValue('performance');
    await expect(reopened.getByLabel('Beklenen', { exact: true })).toHaveValue('Sipariş onayı gösterilmeli');
    await expect(reopened.getByLabel('Gerçekleşen', { exact: true })).toHaveValue('Hata [REDACTED:EMAIL_1] için oluştu');
    await expect(reopened.getByRole('list', { name: 'Ön koşullar' })).toContainText('Test oturumu [REDACTED:EMAIL_1] ile açık.');
    await expect(reopened.getByRole('list', { name: 'Yeniden üretme adımları' }).getByRole('listitem'))
      .toHaveText(['Sepeti aç.', 'Ödemeyi onayla.']);
    await reopened.getByRole('button', { name: 'Kanıtı göster' }).click();
    const timeline = reopened.getByRole('list', { name: 'Olay zaman çizgisi' });
    const evidence = timeline.getByRole('button', { name: /Kanıtı aç.*POST/ });
    await evidence.focus();
    await evidence.press('Enter');
    await expect(timeline.getByText(/NullPointerException/)).toBeVisible();
    expect(await reopened.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect((await analyzeSettled(reopened)).violations).toEqual([]);
    await reopened.getByRole('button', { name: /^Yakala/ }).click();
    await expect(reopened.getByRole('checkbox', { name: 'Ekran görüntüsü' })).not.toBeChecked();
    await reopened.getByRole('button', { name: 'Yeni kayıt' }).click();
    await reopened.getByRole('button', { name: /Sil ve yeni kayıt/ }).click();
    await reopened.reload();
    await expect(reopened.getByRole('button', { name: 'Örnek vakayla dene' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('ana ağ hatası dar panelde klavyeyle seçilir ve rapora geri yüklenir', async () => {
  const context = await launchExtension('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const url = `chrome-extension://${new URL(worker.url()).host}/sidepanel.html`;
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 320, height: 780 });
    await panel.goto(url);
    const entries = [
      { request: { method: 'POST', url: 'https://app.example.test/api/payment' }, response: { status: 503 } },
      {
        request: { method: 'GET', url: 'https://app.example.test/api/catalog' },
        response: { status: 404, headers: [{ name: 'x-request-id', value: 'catalog-request' }] },
      },
    ];
    await panel.locator('input[type="file"][accept*=".har"]').setInputFiles({
      name: 'two-errors.har', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ log: { entries } })),
    });
    await panel.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }).click();
    await panel.getByRole('button', { name: /404\s+GET \/api\/catalog/ }).click();
    const choose = panel.getByRole('button', { name: 'Ana hata olarak seç' });
    await choose.focus();
    await choose.press('Enter');
    await expect(choose).toHaveAttribute('aria-pressed', 'true');
    expect(await panel.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    expect((await analyzeSettled(panel)).violations).toEqual([]);

    await panel.getByRole('contentinfo').getByRole('button', { name: 'Kontrol Et' }).click();
    await panel.getByRole('button', { name: 'Bulgu kaydını hazırla' }).click();
    await expect(panel.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue(/GET \/api\/catalog HTTP 404/);
    await panel.reload();
    await expect(panel.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue(/GET \/api\/catalog HTTP 404/);
    await panel.getByRole('button', { name: /^Biçim ve yazım tonu/, expanded: false }).click();
    await panel.getByRole('group', { name: 'Kopyalama biçimi' }).getByRole('button', { name: 'JSON', exact: true }).click();
    await panel.getByRole('button', { name: 'Kopyalanacak metni göster' }).click();
    const draft = JSON.parse(await panel.getByRole('region', { name: 'Kopyalanacak metin' }).locator('pre').innerText());
    expect(draft.evidenceRefs).toEqual(['har-1', 'har-2', expect.stringMatching(/^file-/)]);
    expect(JSON.parse(draft.technicalEvidenceJson).networkError.correlationIds).toEqual({ 'x-request-id': 'catalog-request' });
  } finally {
    await context.close();
  }
});

test('gerçek Chromium: div tabanlı öneri listesi, ARIA seçenek, tablo hücresi ve test kimliği tıklamaları anlamlı etiket alır; sayfa metni/alan değeri sızmaz', async () => {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage();
    const steps: Array<{ label: string }> = [];
    await page.exposeFunction('__qaStep', (label: string) => steps.push({ label }));
    await page.setContent(`
      <style>.pick { cursor: pointer } td { padding: 4px }</style>
      <label for="city">Şehir</label>
      <input id="city" type="text" />
      <div id="suggest">
        <div class="pick" data-t="s1"><span data-t="s1-text">Eski kayıtlı değer 4111 1111 1111 1111</span></div>
        <div class="pick" data-t="s2"><span>İkinci öneri</span></div>
      </div>
      <input id="q" role="combobox" aria-label="Arama" aria-controls="lb" />
      <ul id="lb" role="listbox"><li role="option" data-t="o1">Gizli kart 5555</li><li role="option" data-t="o2">Başka</li></ul>
      <table aria-label="Siparişler"><tbody><tr><td>a</td><td data-t="c1">12345678</td></tr><tr><td>b</td><td>c</td></tr></tbody></table>
      <section aria-label="Sepet"><div data-testid="coupon-box" class="pick"><span data-t="coupon-inner">KUPON</span></div></section>
      <button data-t="btn">Uygula</button>
    `);
    // content.js yalnızca chrome.runtime.sendMessage ile konuşur: gerçek betik, sahte iletişim kanalı.
    // (Chromium kendi `window.chrome`unu belge yüklenirken kurar; bu yüzden betikten hemen önce, sayfada tanımlanır.)
    await page.evaluate(() => {
      const w = window as unknown as { chrome: Record<string, unknown>; __qaStep: (l: string) => void };
      w.chrome = {
        ...w.chrome,
        runtime: {
          sendMessage: (msg: { type?: string; payload?: { label?: string } }) => {
            if (msg.type === 'PUSH_USER_STEP') w.__qaStep(msg.payload?.label ?? '');
            return Promise.resolve();
          },
        },
      };
    });
    await page.addScriptTag({ path: path.join(distPath, 'content.js') });

    const click = async (sel: string) => {
      const before = steps.length;
      await page.locator(sel).click();
      await expect.poll(() => steps.length).toBeGreaterThan(before);
      return steps[steps.length - 1]!.label;
    };

    // 1) Alan odaktayken (yazı yazmadan, yalnızca odak) div öneri listesinden seçim
    await page.locator('#city').focus();
    const suggest = await click('[data-t="s1-text"]');
    expect(suggest).toContain('"Şehir"');
    expect(suggest).not.toMatch(/Eski kayıtlı|4111/);
    expect(suggest).not.toBe('"div" öğesine tıklandı');

    // 2) ARIA listbox: aria-controls ile alan adı, sıra numarası
    const option = await click('[data-t="o2"]');
    expect(option).toContain('"Arama"');
    expect(option).toContain('2. seçeneğe');
    expect(option).not.toMatch(/Gizli kart|5555/);

    // 3) Tablo hücresi: satır/sütun konumu, hücre metni yok
    const cell = await click('[data-t="c1"]');
    expect(cell).toContain('1. satır 2. sütun');
    expect(cell).not.toContain('12345678');

    // 4) data-testid sarmalayıcı (cursor:pointer iç span'a kalıtılsa da)
    const box = await click('[data-t="coupon-inner"]');
    expect(box).toContain('coupon-box');
    expect(box).not.toContain('KUPON');

    // 5) Gerçek buton davranışı değişmez
    expect(await click('[data-t="btn"]')).toBe('"Uygula" öğesine tıklandı');
  } finally {
    await browser.close();
  }
});

test('gerçek Chromium: hatalı istekte izleme kimliği yakalanır; çapraz kaynakta yalnızca sunucu açığa çıkardıysa; diğer yanıt başlıkları asla okunmaz', async () => {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage();
    const captured: Array<{ url: string; status: number; responseHeaders?: Record<string, string> }> = [];
    await page.exposeFunction('__qaNet', (payload: { url: string; status: number; responseHeaders?: Record<string, string> }) => {
      captured.push(payload);
    });

    const cors = { 'access-control-allow-origin': '*' };
    await page.route('http://qa.test/**', (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>t</title>' });
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        headers: { 'x-request-id': 'same-origin-1', traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01', 'set-cookie': 'sid=gizli', 'x-internal-note': 'okunmamali' },
        body: '{"error":"boom"}',
      });
    });
    await page.route('http://api.other.test/**', (route) => {
      const { pathname } = new URL(route.request().url());
      const exposed = pathname === '/exposed' ? { 'access-control-expose-headers': 'x-request-id' } : {};
      return route.fulfill({ status: 502, contentType: 'application/json', headers: { ...cors, ...exposed, 'x-request-id': 'cross-origin-1' }, body: '{}' });
    });

    await page.goto('http://qa.test/');
    // Gerçek content.js ve page-interceptor.js; yalnızca chrome.runtime.sendMessage sahte (köprü iletileri yakalanır)
    await page.evaluate(() => {
      const w = window as unknown as { chrome: Record<string, unknown>; __qaNet: (p: unknown) => void };
      w.chrome = {
        ...w.chrome,
        runtime: {
          sendMessage: (msg: { type?: string; payload?: unknown }) => {
            if (msg.type === 'PUSH_NETWORK_ERROR') w.__qaNet(msg.payload);
            return Promise.resolve();
          },
        },
      };
    });
    await page.addScriptTag({ path: path.join(distPath, 'content.js') });
    // Arka planın kayıt başında yazdığı oturum işareti (yoksa yakalayıcı susar)
    await page.evaluate(() => { (window as unknown as { __qaCopilotCapture: string }).__qaCopilotCapture = 'test'; });
    await page.addScriptTag({ path: path.join(distPath, 'page-interceptor.js') });

    const fireFetch = (url: string) => page.evaluate((u) => fetch(u).then(() => undefined, () => undefined), url);
    const waitFor = async (needle: string) => {
      await expect.poll(() => captured.some((c) => c.url.includes(needle))).toBe(true);
      return captured.find((c) => c.url.includes(needle))!;
    };

    // 1) Aynı kaynak (fetch): yanıt başlıkları yakalanır, çerez başlığı yakalanmaz
    await fireFetch('/api/pay');
    const same = await waitFor('/api/pay');
    expect(same.status).toBe(500);
    expect(same.responseHeaders?.['x-request-id']).toBe('same-origin-1');
    expect(same.responseHeaders?.traceparent).toContain('0af7651916cd43dd8448eb211c80319c');
    expect(JSON.stringify(same.responseHeaders)).not.toMatch(/set-cookie|sid=gizli/i);

    // 2) Aynı kaynak (XHR): getResponseHeader ile aynı sonuç
    await page.evaluate(() => new Promise<void>((res) => {
      const x = new XMLHttpRequest();
      x.open('GET', '/api/xhr');
      x.onloadend = () => res();
      x.send();
    }));
    const xhr = await waitFor('/api/xhr');
    expect(xhr.responseHeaders?.['x-request-id']).toBe('same-origin-1');

    // 3) Çapraz kaynak, sunucu başlığı açığa çıkarmıyor: tarayıcı gizler → kimlik yok (bilinen sınır)
    await fireFetch('http://api.other.test/hidden');
    const hidden = await waitFor('/hidden');
    expect(hidden.status).toBe(502);
    expect(hidden.responseHeaders).not.toHaveProperty('x-request-id');

    // 4) Çapraz kaynak + Access-Control-Expose-Headers: kimlik yakalanır
    await fireFetch('http://api.other.test/exposed');
    const exposed = await waitFor('/exposed');
    expect(exposed.responseHeaders).toMatchObject({ 'x-request-id': 'cross-origin-1' });
  } finally {
    await browser.close();
  }
});

test('gerçek Chromium: yakalanmamış hata ve Promise reddi yığın izini taşır', async () => {
  const browser = await chromium.launch({ channel: 'chromium', headless: true });
  try {
    const page = await browser.newPage();
    await page.evaluate(() => { (window as unknown as { __qaCopilotCapture: string }).__qaCopilotCapture = 'test'; });
    await page.addScriptTag({ path: path.join(distPath, 'page-interceptor.js') });
    const events = await page.evaluate(() => new Promise<Array<{ message: string; stack?: string }>>((resolve) => {
      const received: Array<{ message: string; stack?: string }> = [];
      document.addEventListener('qa-copilot:page-event', (event) => {
        const data = JSON.parse((event as CustomEvent<string>).detail) as { kind: string; payload: { message: string; stack?: string } };
        if (data.kind !== 'CONSOLE_ERROR') return;
        received.push(data.payload);
        if (received.length === 3) resolve(received);
      });
      const error = new Error('Sipariş ekranı açılamadı');
      error.stack = `Error: ${error.message}\n    at openOrder (checkout.js:42)\n${'a'.repeat(2100)}`;
      window.dispatchEvent(new ErrorEvent('error', { error, message: error.message }));
      window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', { promise: Promise.resolve(), reason: error }));
      window.dispatchEvent(new PromiseRejectionEvent('unhandledrejection', {
        promise: Promise.resolve(), reason: { stage: 'checkout', status: 503 },
      }));
    }));
    expect(events[0]?.stack).toContain('at openOrder (checkout.js:42)');
    expect(events[1]?.stack).toHaveLength(2000);
    expect(events[1]?.stack).toEqual(events[0]?.stack);
    expect(events[2]?.message).toContain('{"stage":"checkout","status":503}');
    expect(events[2]?.stack).toBeUndefined();
  } finally {
    await browser.close();
  }
});

test('gerçek eklenti: izleme listesi açıkken liste dışı hata "normal kayıt" sayılmaz, canlı panelde ayrı görünür ve 320px\'te taşmaz', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-mv3-'));
  const context = await launchExtension(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extId = new URL(sw.url()).host;

    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(`chrome-extension://${extId}/sidepanel.html`);

    // Gerçek Ayarlar akışı: anahtarı aç, bir adres ekle (service worker aynasına yazılır)
    await panel.getByRole('button', { name: 'Ayarlar' }).click();
    await panel.getByRole('switch', { name: /Yalnızca seçtiğim servisleri izle/ }).click();
    await panel.getByLabel('Servis adresi').fill('api.kurum.test');
    await panel.getByRole('button', { name: 'Ekle' }).click();
    await panel.getByRole('button', { name: /Teste dön/i }).click();

    await panel.getByRole('button', { name: 'Kaydı başlat', exact: true }).click();
    await expect(panel.getByText('Kayıt açık')).toBeVisible();

    const { captureId } = await panel.evaluate(async () =>
      (await chrome.storage.session.get('qa_copilot_live_session_v1')).qa_copilot_live_session_v1 as { captureId: string });
    const send = (url: string) =>
      panel.evaluate(
        ([u, id]) =>
          chrome.runtime.sendMessage({
            type: 'PUSH_NETWORK_ERROR',
            captureId: id,
            payload: {
              id: `e2e-${Math.random()}`, url: u, method: 'GET', status: 500, timestamp: new Date().toISOString(),
              bodyCapture: { request: 'empty', response: 'empty' },
            },
          }),
        [url, captureId] as const,
      );
    await send('https://api.kurum.test/v1/odeme');
    await send('https://baska.example/v1/x');
    await send('https://baska.example/v1/y');

    const live = panel.getByRole('region', { name: 'Canlı kayıt' });
    await expect(live.getByText('1 servis izleniyor, 2 hata izleme dışında kaldı')).toBeVisible();
    // Kaydedilen tek hata listedekidir; liste dışı hatalar "hata" sayacına girmez
    await expect(live.getByRole('list', { name: 'Kayıt sayaçları' }).locator('li').nth(1)).toContainText('1');
    // Oturum özeti: "normal kayıt" sayacı artmadı, yeni sayaç arttı
    const snap = await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_SESSION_STATE' }));
    expect(snap.noiseFilteredCount).toBe(0);
    expect(snap.untrackedCount).toBe(2);
    // Ayarlar'daki öneri akışı liste dışı servisi hâlâ görür
    expect(snap.errorHosts.map((h: { host: string }) => h.host)).toContain('baska.example');

    for (const width of [320, 360, 420]) {
      await panel.setViewportSize({ width, height: 780 });
      const problems = await panel.evaluate(() => {
        const out: string[] = [];
        for (const el of document.querySelectorAll('.qc-live-page, .qc-live-page .qc-row-meta')) {
          if (el.scrollWidth > el.clientWidth + 1) out.push(`taşıyor: ${el.className}`);
        }
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('yatay taşma');
        return out;
      });
      expect(problems, `canlı kayıt filtre satırı ${width}px`).toEqual([]);
    }
    expect((await analyzeSettled(panel)).violations).toEqual([]);
  } finally {
    await context.close();
  }
});

test('gerçek eklenti: oturum LLM anahtarı chrome.storage.session ile panel açılışında korunur, hedefsiz eski kaydı ve farklı yolu reddeder', async () => {
  const pathAHits: Array<{ auth: string | undefined; body: unknown }> = [];
  const pathBHits: number[] = [];
  const server = http.createServer((req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf-8');
      const parsed = raw ? JSON.parse(raw) : null;
      if (req.url?.startsWith('/path-a/')) {
        pathAHits.push({ auth: req.headers.authorization, body: parsed });
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
      if (req.url?.startsWith('/path-b/')) {
        pathBHits.push(1);
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
      res.writeHead(404, cors);
      res.end();
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const endpointA = `http://127.0.0.1:${port}/path-a/v1`;
  const endpointB = `http://127.0.0.1:${port}/path-b/v1`;

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-copilot-llm-ext-'));
  const context = await launchExtension(userDataDir, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });

  try {
    await context.addInitScript(() => {
      if (typeof chrome !== 'undefined' && chrome.permissions) {
        try {
          Object.defineProperty(chrome.permissions, 'contains', {
            configurable: true,
            value: async () => true,
          });
          Object.defineProperty(chrome.permissions, 'request', {
            configurable: true,
            value: async () => true,
          });
        } catch {
          // salt okunursa yoksay
        }
      }
    });
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15_000 });
    const extId = new URL(sw.url()).host;

    // 1. Eski hedefsiz chrome.storage.session kaydını yaz -> panelde aktif sayılmamalı ve ağa çıkmamalı
    await sw.evaluate(async () => {
      await chrome.storage.session.set({
        qa_copilot_llm_api_key_session_v1: 'legacy-unscoped-value',
      });
    });

    const panel1 = await context.newPage();
    await panel1.setViewportSize({ width: 420, height: 780 });
    await panel1.goto(`chrome-extension://${extId}/sidepanel.html`);

    await panel1.getByRole('button', { name: 'Ayarlar' }).click();
    await expect(panel1.getByRole('button', { name: 'Anahtarı kaydet' })).toHaveCount(0);
    await panel1.locator('#pref-llm-provider').selectOption('openai-compatible');
    await panel1.locator('#pref-llm-endpoint').fill(endpointA);
    await expect(panel1.getByText(/Oturumda aktif/)).toHaveCount(0);

    await panel1.getByRole('button', { name: 'Bağlantıyı test et' }).click();
    await expect(panel1.getByRole('group', { name: 'AI bağlantı testi' }).getByRole('alert')).toBeVisible();
    expect(pathAHits).toHaveLength(0);

    // 2. Gerçek aday anahtarla doğrulama -> chrome.storage.session hedefe bağlı kaydı saklar
    const syntheticKey = ['ext', 'e2e', 'key', 'a'].join('-');
    await panel1.locator('#pref-llm-api-key').fill(syntheticKey);
    await panel1.getByRole('button', { name: 'Bağlantıyı test et' }).click();
    await expect(panel1.getByText(/Oturumda aktif/)).toBeVisible();
    expect(pathAHits).toHaveLength(1);
    expect(pathAHits[0]?.auth).toBe(`Bearer ${syntheticKey}`);
    expect(pathAHits[0]?.body).toEqual({
      model: expect.any(String),
      messages: [{ role: 'user', content: 'Yalnızca OK yaz.' }],
    });

    const stored = await sw.evaluate(async () => {
      const r = await chrome.storage.session.get('qa_copilot_llm_api_key_session_v1');
      return r.qa_copilot_llm_api_key_session_v1;
    });
    expect(stored).toEqual({
      apiKey: syntheticKey,
      target: {
        provider: 'openai-compatible',
        endpoint: `${endpointA}/chat/completions`,
      },
    });
    await panel1.close();

    // 3. Aynı tarayıcı oturumunda panel yeniden açılır -> /path-a aktif kalır; /path-b re-auth ister (0 istek)
    const panel2 = await context.newPage();
    await panel2.setViewportSize({ width: 420, height: 780 });
    await panel2.goto(`chrome-extension://${extId}/sidepanel.html`);
    await panel2.getByRole('button', { name: 'Ayarlar' }).click();
    await expect(panel2.getByText(/Oturumda aktif/)).toBeVisible();

    await panel2.locator('#pref-llm-endpoint').fill(endpointB);
    await expect(panel2.getByText(/Oturumda aktif/)).toHaveCount(0);
    await panel2.getByRole('button', { name: 'Bağlantıyı test et' }).click();
    await expect(panel2.getByRole('group', { name: 'AI bağlantı testi' }).getByRole('alert')).toBeVisible();
    expect(pathBHits).toHaveLength(0);
  } finally {
    await context.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('gerçek eklenti: panel yeniden açılınca AI taslağı yeni istek olmadan geri gelir, kanıt değişince gösterilmez', async () => {
  const AI_TITLE = '[WEB] AI: Kupon uygulanınca 500 hatası';
  const draft = {
    title: AI_TITLE,
    findingCategory: 'functional',
    severity: 'high',
    suspectedLayer: 'backend',
    triageReasoning: 'Kupon isteği sunucuda hata veriyor.',
    preconditions: [],
    stepsToReproduce: ['Sepete ürün ekle.', 'Kupon kodunu uygula.'],
    expectedResult: 'İndirim sepete yansır.',
    actualResult: 'Hata tester@example.test için oluştu.',
    missingInformation: [],
    evidenceRefs: [],
  };
  let calls = 0;
  const server = http.createServer((req, res) => {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    req.resume();
    req.on('end', () => {
      calls += 1;
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(draft) } }] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const context = await launchExtension('', {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
  });
  try {
    await context.addInitScript(() => {
      if (typeof chrome === 'undefined' || !chrome.permissions) return;
      try {
        Object.defineProperty(chrome.permissions, 'contains', { configurable: true, value: async () => true });
        Object.defineProperty(chrome.permissions, 'request', { configurable: true, value: async () => true });
      } catch {
        // salt okunursa yoksay
      }
    });
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const url = `chrome-extension://${new URL(worker.url()).host}/sidepanel.html`;
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 900 });
    await panel.goto(url);
    await panel.getByRole('button', { name: 'Ayarlar' }).click();
    await panel.locator('#pref-llm-provider').selectOption('ollama');
    await panel.locator('#pref-llm-endpoint').fill(`http://127.0.0.1:${port}/v1`);
    await panel.getByRole('button', { name: /Teste dön|Geri/ }).first().click();
    await panel.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    const nav = (page: typeof panel) => page.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
    await nav(panel).getByRole('button', { name: /Bulgu Kaydı/ }).click();
    await panel.getByRole('button', { name: 'AI ile geliştir' }).click();
    await expect(panel.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue(AI_TITLE);
    expect(calls).toBe(1);
    await panel.waitForTimeout(300); // bulgu kaydı arka plana yazılır
    await panel.close();

    const reopened = await context.newPage();
    await reopened.setViewportSize({ width: 420, height: 900 });
    await reopened.goto(url);
    await expect(reopened.getByRole('heading', { name: 'Bulgu kaydı', exact: true })).toBeVisible();
    await expect(reopened.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue(AI_TITLE);
    await expect(reopened.getByRole('button', { name: 'Yerel taslağa dön' })).toBeVisible();
    // Saklanan taslak maskelenir
    await expect(reopened.getByLabel('Gerçekleşen', { exact: true })).toHaveValue('Hata [REDACTED:EMAIL_1] için oluştu.');
    expect(calls, 'AI isteği sayısı').toBe(1);

    // Kanıt kapsamı değişince eski taslak görünmez; aynı kapsam geri gelince döner
    await nav(reopened).getByRole('button', { name: /Yakala/ }).click();
    const steps = reopened.getByRole('checkbox', { name: 'Kullanıcı adımları' });
    await steps.uncheck();
    await nav(reopened).getByRole('button', { name: /Bulgu Kaydı/ }).click();
    await expect(reopened.getByLabel('Bulgu başlığı', { exact: true })).not.toHaveValue(AI_TITLE);
    await nav(reopened).getByRole('button', { name: /Yakala/ }).click();
    await steps.check();
    await nav(reopened).getByRole('button', { name: /Bulgu Kaydı/ }).click();
    await expect(reopened.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue(AI_TITLE);
    expect(calls, 'AI isteği sayısı').toBe(1);
  } finally {
    await context.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

const RETEST_BUG_TYPE = { id: '10004', name: 'Hata', subtask: false };
const RETEST_STATUSES = { open: { id: '1', name: 'Açık' }, test: { id: '10100', name: 'Test Aşaması' }, done: { id: '10200', name: 'Kapandı' } };

/**
 * Yeniden test için loopback'te gerçek HTTP konuşan sahte Jira Data Center. Ek gövdesi (multipart) ve kopan
 * yanıt, yönlendirilmiş (`context.route`) istekte gerçeğe uygun denenemez.
 */
async function startRetestJira() {
  const issue = (summary: string, description = '') => ({ summary, description, status: RETEST_STATUSES.test });
  const state = {
    issues: new Map([
      ['QA-412', issue('Kupon uygulanınca 500 hatası', '<b>Adımlar</b>\n1. Sepete git\n2. KAMPANYA50 kuponunu uygula')],
      ['QA-410', issue('Sepet toplamı yanlış')],
      ['QA-77', { ...issue('Eski kayıt'), status: RETEST_STATUSES.open }],
    ]),
    attachments: [] as Array<{ key: string; filename: string; size: number }>,
    comments: [] as string[],
    commentReads: [] as number[],
    commentPosts: 0,
    jql: [] as string[],
    canComment: true,
    /** Eklenirken reddedilecek dosya adı sonu ve HTTP kodu. */
    rejectAttachment: undefined as { suffix: string; status: number } | undefined,
    /** Yorum kaydedilir ama yanıt gelmeden bağlantı kopar. */
    dropCommentResponse: false,
    /** Yorum gönderildikten sonra yorumlar okunamaz. */
    hideCommentsAfterPost: false,
  };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      // Bağlantı yeniden kullanılırsa Chrome kopan POST'u kendisi yineler: her yanıt bağlantıyı kapatır
      const json = (data: unknown, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' });
        res.end(JSON.stringify(data));
      };
      const route = `${req.method} ${url.pathname}`;
      const [, key = '', sub = ''] = /^\/rest\/api\/2\/issue\/([^/]+)(?:\/(\w+))?$/.exec(url.pathname) ?? [];
      const item = state.issues.get(key);
      if (route === 'GET /sayfa') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        return res.end('<!doctype html><html lang="tr"><title>Sepet</title><p>Kupon uygulandı</p></html>');
      }
      if (route === 'GET /rest/api/2/project') return json([{ key: 'ODE', name: 'Ödeme' }, { key: 'QA', name: 'Kalite ekibi' }]);
      if (route === 'GET /rest/api/2/project/QA/statuses') {
        return json([
          { ...RETEST_BUG_TYPE, statuses: Object.values(RETEST_STATUSES) },
          { id: '10001', name: 'Hikâye', subtask: false, statuses: [{ id: '900', name: 'Tasarımda' }] },
        ]);
      }
      if (route === 'POST /rest/api/2/search') {
        const { jql } = JSON.parse(body.toString()) as { jql: string };
        state.jql.push(jql);
        const issues = [...state.issues].filter(([issueKey, { status }]) =>
          jql.includes(`status = ${status.id} `) && (!jql.includes('currentUser()') || issueKey === 'QA-410'));
        return json({ total: issues.length, issues: issues.map(([issueKey, { summary, status }]) => ({
          key: issueKey, fields: { summary, status, assignee: { displayName: 'Testçi' } },
        })) });
      }
      if (route === 'GET /rest/api/2/attachment/meta') return json({ enabled: true, uploadLimit: 10_485_760 });
      if (route === 'GET /rest/api/2/mypermissions') {
        return json({ permissions: {
          ADD_COMMENTS: { key: 'ADD_COMMENTS', name: 'Yorum ekle', havePermission: state.canComment },
          CREATE_ATTACHMENTS: { key: 'CREATE_ATTACHMENTS', name: 'Ek oluştur', havePermission: true },
        } });
      }
      if (!key) return json({}, 404);
      if (!item) return json({ errorMessages: ['Issue Does Not Exist'] }, 404);
      if (req.method === 'GET' && !sub) {
        const attachment = state.attachments.filter((file) => file.key === key).map(({ filename, size }) => ({ filename, size }));
        return json({ key, fields: { ...item, attachment, issuelinks: [] } });
      }
      if (req.method === 'POST' && sub === 'attachments') {
        expect(req.headers['x-atlassian-token']).toBe('no-check');
        const head = body.indexOf('\r\n\r\n');
        const filename = /name="file"; filename="([^"]+)"/.exec(body.subarray(0, head).toString())?.[1] ?? '';
        if (state.rejectAttachment && filename.endsWith(state.rejectAttachment.suffix)) return json({}, state.rejectAttachment.status);
        const file = body.subarray(head + 4, body.lastIndexOf('\r\n--'));
        expect(file.subarray(1, 4).toString()).toBe('PNG');
        state.attachments.push({ key, filename, size: file.length });
        return json([{ filename }]);
      }
      if (req.method === 'GET' && sub === 'comment') {
        if (state.hideCommentsAfterPost && state.commentPosts > 0) return json({}, 503);
        const startAt = Number(url.searchParams.get('startAt'));
        state.commentReads.push(startAt);
        const page = state.comments.slice(startAt, startAt + 50);
        return json({ startAt, maxResults: 50, total: state.comments.length, comments: page.map((text) => ({ body: text })) });
      }
      if (req.method === 'POST' && sub === 'comment') {
        state.commentPosts++;
        state.comments.push((JSON.parse(body.toString()) as { body: string }).body);
        if (state.dropCommentResponse) return req.socket.destroy();
        return json({ id: '1' }, 201);
      }
      return json({}, 404);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return {
    state,
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** Jira'ya izinli eklentiyi açar; `connect` verilirse bağlantı ve test durumu seçilmiş olarak başlar. */
async function openRetestPanel(temp: string, jiraOrigin: string, connect: boolean) {
  const extensionPath = path.join(temp, 'extension');
  fs.cpSync(distPath, extensionPath, { recursive: true });
  const manifestPath = path.join(extensionPath, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { host_permissions?: string[]; optional_host_permissions: string[] };
  const loopback = 'http://127.0.0.1/*';
  fs.writeFileSync(manifestPath, JSON.stringify({
    ...manifest,
    host_permissions: [...(manifest.host_permissions ?? []), loopback],
    optional_host_permissions: manifest.optional_host_permissions.filter((entry) => entry !== loopback),
  }));
  const context = await launchExtension(path.join(temp, 'profile'), {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const panelUrl = `chrome-extension://${new URL(worker.url()).host}/sidepanel.html`;
  const panel = await context.newPage();
  await panel.setViewportSize({ width: 420, height: 780 });
  await panel.goto(panelUrl);
  if (connect) {
    await connectRetestJira(panel, jiraOrigin, {
      retestProjectKey: 'QA', retestStatusId: RETEST_STATUSES.test.id, retestStatusName: RETEST_STATUSES.test.name,
      retestIssueTypeId: RETEST_BUG_TYPE.id,
    });
  }
  return { context, worker, panel, panelUrl };
}

async function connectRetestJira(panel: Page, baseUrl: string, prefs: Record<string, string> = {}) {
  await panel.evaluate(async ([jiraBaseUrl, extra]) => {
    const conn = { target: 'data-center', baseUrl: jiraBaseUrl };
    localStorage.setItem('qa-copilot:ext-prefs:v1', JSON.stringify({ jiraTarget: conn.target, jiraBaseUrl, ...extra }));
    await chrome.runtime.sendMessage({ type: 'JIRA_SET_PAT', pat: 'retest-session', conn });
  }, [baseUrl, prefs] as const);
  await panel.reload();
}

/** Test edilen sayfa öndeyken panelden görüntü alır; görüntüler farklı boyutta olsun diye metin basılır. */
async function captureRetestShot(
  { context, worker, panel }: Pick<Awaited<ReturnType<typeof openRetestPanel>>, 'context' | 'worker' | 'panel'>,
  origin: string,
  label: string,
) {
  const png = await panel.evaluate((text) => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = 'black';
    ctx.font = '32px sans-serif';
    ctx.fillText(text, 40, 180);
    return canvas.toDataURL('image/png');
  }, label);
  await worker.evaluate((dataUrl) => {
    chrome.tabs.captureVisibleTab = (() => Promise.resolve(dataUrl)) as typeof chrome.tabs.captureVisibleTab;
  }, png);
  const tested = context.pages().find((page) => page.url() === `${origin}/sayfa`) ?? await context.newPage();
  if (tested.url() !== `${origin}/sayfa`) await tested.goto(`${origin}/sayfa`);
  await tested.bringToFront();
  const form = panel.getByRole('tabpanel', { name: 'Yeniden test' });
  await form.getByRole('button', { name: 'Ekran görüntüsü al' }).dispatchEvent('click');
  await expect(form.getByText('Ekran görüntüsü alınıyor…')).toHaveCount(0);
  await panel.bringToFront();
}

async function measureRetestLayout(panel: Page, capture: (width: number, theme: string) => string) {
  const view = panel.getByRole('tabpanel', { name: 'Yeniden test' });
  for (const theme of ['light', 'dark']) {
    await panel.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
    for (const width of [320, 420, 1280]) {
      await panel.setViewportSize({ width, height: 780 });
      const where = `${width}px ${theme}`;
      expect(await panel.evaluate(() => document.documentElement.scrollWidth), where).toBeLessThanOrEqual(width);
      expect(await view.locator('.qc-btn-primary').count(), where).toBeLessThanOrEqual(1);
      const tabs = await panel.locator('.qc-view-tabs [role=tab]').evaluateAll((nodes) => nodes.map((node) => {
        const { top, height, right } = node.getBoundingClientRect();
        return { top, height, right, clipped: node.scrollWidth > node.clientWidth };
      }));
      expect(tabs).toHaveLength(3);
      for (const tab of tabs) {
        expect(tab.top, `sekmeler tek satırda, ${where}`).toBe(tabs[0]!.top);
        expect(tab.height, where).toBeGreaterThanOrEqual(32);
        expect(tab.right, where).toBeLessThanOrEqual(width);
        expect(tab.clipped, where).toBe(false);
      }
      expect((await analyzeSettled(panel)).violations, where).toEqual([]);
      await panel.screenshot({ path: capture(width, theme), animations: 'disabled', fullPage: true });
    }
  }
  await panel.setViewportSize({ width: 420, height: 780 });
  await panel.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
}

test('yeniden test: Jira bağlantısı istenir, test durumu bir kez seçilir ve hata listeden ya da anahtarla açılır', async ({}, testInfo) => {
  test.setTimeout(90_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-retest-list-'));
  const jira = await startRetestJira();
  let context: BrowserContext | undefined;
  try {
    const opened = await openRetestPanel(temp, jira.origin, false);
    context = opened.context;
    let { panel } = opened;
    const view = () => panel.getByRole('tabpanel', { name: 'Yeniden test' });
    const openTab = () => panel.getByRole('tab', { name: 'Yeniden test' }).click();

    await openTab();
    await expect(view().getByText('Jira Data Center adresini ekle.')).toBeVisible();
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`baglanti-${width}-${theme}.png`));
    await view().getByRole('button', { name: 'Jira ayarlarını aç' }).click();
    await expect(panel.getByLabel('Jira adresi')).toBeFocused();

    await connectRetestJira(panel, jira.origin);
    await openTab();
    await view().getByLabel('Jira projesi').selectOption('QA');
    // Yalnız hata tipinin durumları sunulur; seçilmeden liste açılmaz
    const status = view().getByLabel('Test durumu');
    await expect(status.getByRole('option')).toHaveText(['Durum seç…', 'Açık', 'Test Aşaması', 'Kapandı']);
    await expect(view().getByRole('button', { name: 'Hataları listele' })).toBeDisabled();
    await status.selectOption('Test Aşaması');
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`kurulum-${width}-${theme}.png`));
    expect(jira.state.jql).toEqual([]);
    await view().getByRole('button', { name: 'Hataları listele' }).click();

    const list = () => view().getByRole('region', { name: 'Test bekleyen hatalar' });
    await expect(list().getByRole('button')).toHaveText([/QA-412.*Kupon uygulanınca 500 hatası/, /QA-410.*Sepet toplamı yanlış/]);
    expect(jira.state.jql.at(-1)).toBe('project = "QA" AND issuetype = 10004 AND status = 10100 ORDER BY updated DESC');
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`liste-${width}-${theme}.png`));

    // Arama metni Jira sorgusuna girmez
    const queries = jira.state.jql.length;
    await view().getByLabel('Listede ara').fill('KUPON');
    await expect(list().getByRole('button')).toHaveText([/QA-412/]);
    expect(jira.state.jql).toHaveLength(queries);
    await view().getByLabel('Listede ara').fill('');
    await view().getByRole('button', { name: 'Yalnız bana ait olanlar' }).click();
    await expect(list().getByRole('button')).toHaveText([/QA-410/]);
    expect(jira.state.jql.at(-1)).toContain('(assignee = currentUser() OR reporter = currentUser())');
    await view().getByRole('button', { name: 'Yalnız bana ait olanlar' }).click();

    // Panel kapanıp açılınca proje ve durum yeniden sorulmaz
    await panel.close();
    panel = await context.newPage();
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(opened.panelUrl);
    await openTab();
    await expect(list().getByRole('button')).toHaveCount(2);
    await expect(view().getByText('QA, durum: Test Aşaması')).toBeVisible();

    // Anahtarla ekleme: geçersiz ve silinmiş kayıt açıkça söylenir, testte olmayan kayıt da açılabilir
    const key = view().getByLabel('Anahtarla ekle');
    const openKey = view().getByRole('button', { name: 'Aç', exact: true });
    await key.fill('kupon hatası');
    await openKey.click();
    await expect(view().getByRole('alert')).toHaveText('Geçerli bir kayıt anahtarı gir (ör. QA-412).');
    await key.fill('QA-999');
    await openKey.click();
    await expect(view().getByRole('alert')).toContainText('QA-999 kaydı Jira’da bulunamadı');
    await key.fill('qa-77');
    await openKey.click();
    await expect(view().getByRole('heading', { name: 'Eski kayıt' })).toBeVisible();
    await view().getByRole('button', { name: 'Başka hata seç' }).click();

    // Açıklama güvenilmez metindir: biçimlendirilmez, olduğu gibi gösterilir
    await list().getByRole('button', { name: /QA-412/ }).focus();
    await panel.keyboard.press('Enter');
    await expect(view().getByRole('heading', { name: 'Kupon uygulanınca 500 hatası' })).toBeVisible();
    await expect(view().getByText('Sepete git')).toBeHidden();
    await view().getByRole('button', { name: 'Açıklama' }).click();
    await expect(view().getByText('<b>Adımlar</b>')).toBeVisible();

    // Yetkisi olmayan testçi denemeden önce görür
    jira.state.canComment = false;
    await view().getByRole('button', { name: 'Başka hata seç' }).click();
    await list().getByRole('button', { name: /QA-410/ }).click();
    await expect(view().getByRole('alert')).toHaveText('Jira yorum ekleme yetkisi yok (Yorum ekle).');
    await view().getByRole('button', { name: 'Düzelmiş', exact: true }).click();
    await expect(view().getByRole('button', { name: "Jira'ya ekle" })).toBeDisabled();
  } finally {
    await context?.close();
    await jira.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('yeniden test: düzelen hata maskelenmiş yorum ve görüntülerle Jira kaydına işlenir, açık bulgu bozulmaz', async ({}, testInfo) => {
  test.setTimeout(90_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-retest-save-'));
  const jira = await startRetestJira();
  let context: BrowserContext | undefined;
  try {
    const opened = await openRetestPanel(temp, jira.origin, true);
    context = opened.context;
    const { panel } = opened;
    const view = panel.getByRole('tabpanel', { name: 'Yeniden test' });
    const findingTab = panel.getByRole('tab', { name: 'Bulgu kaydı' });
    const session = () => panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_SESSION_STATE' }));
    const pending = () => panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_PENDING_BUNDLE' }));

    // Yarım kalan bulgu: başlığı elle değiştirilmiş
    await panel.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await panel.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    const title = panel.getByLabel('Bulgu başlığı', { exact: true });
    await title.fill('Yarım kalan bulgum');
    const pendingBefore = await pending();

    await panel.getByRole('tab', { name: 'Yeniden test' }).click();
    await view.getByRole('button', { name: /QA-412/ }).click();
    const save = view.getByRole('button', { name: "Jira'ya ekle" });
    await expect(save).toBeDisabled();
    await captureRetestShot(opened, jira.origin, 'Kupon uygulandı');
    await captureRetestShot(opened, jira.origin, 'Sipariş özeti: 450 TL');
    await expect(view.getByText('1 / 2')).toBeVisible();

    await view.getByRole('button', { name: /düzenle/i }).first().click();
    const editor = view.getByRole('dialog', { name: 'Görseli düzenle' });
    await expect(editor.getByRole('img', { name: 'Ekran görüntüsü önizlemesi' })).toBeVisible();
    const selection = editor.getByRole('group', { name: 'Görsel alan seçimi' });
    await selection.focus();
    await selection.press('Enter');
    await selection.press('Enter');
    await editor.getByRole('button', { name: 'Kaydet', exact: true }).click();
    await expect(view.getByText('1 alan gizlendi', { exact: true })).toBeVisible();

    await view.getByRole('button', { name: 'Düzelmiş', exact: true }).click();
    await view.getByLabel('Not (isteğe bağlı)').fill('Müşteri 10000000146, sipariş 10000000147.\n{code}h1. Kupon{code} [~yonetici]');
    await expect(view.getByText('1 veri maskelendi')).toBeVisible();
    await view.getByRole('button', { name: 'Yorumu önizle' }).click();
    const preview = await view.getByRole('region', { name: 'Maskelenmiş yeniden test yorumu' }).textContent();
    await expect(panel.locator('.qc-toast')).toHaveCount(0);
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`sonuc-${width}-${theme}.png`));

    expect(jira.state.comments).toEqual([]);
    await save.click();
    await expect(view.getByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();
    await expect(view.getByText('QA-412 kaydına “Düzelmiş” sonucu, 2 ekran görüntüsü ve yorum eklendi.')).toBeVisible();
    await expect(view.getByRole('link', { name: "Jira'da aç" })).toHaveAttribute('href', `${jira.origin}/browse/QA-412`);
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`kaydedildi-${width}-${theme}.png`));

    // Testçinin önizlediği yorum, Jira'ya giden yorumdur
    expect(jira.state.comments).toEqual([preview]);
    const [comment = ''] = jira.state.comments;
    await testInfo.attach('yorum', { body: comment });
    fs.writeFileSync(testInfo.outputPath('yorum.txt'), comment);
    const [first = '', second = ''] = jira.state.attachments.map(({ filename }) => filename);
    const marker = /^(yeniden-test-[a-f0-9]{8})-1\.png$/.exec(first)?.[1];
    expect(marker).toBeDefined();
    expect(second).toBe(`${marker}-2.png`);
    expect(jira.state.attachments.every(({ key, size }) => key === 'QA-412' && size > 0)).toBe(true);
    const lines = comment.split('\n');
    expect(lines[0]).toBe('*Yeniden test: Düzelmiş*');
    expect(lines[1]).toMatch(/^\*Ortam:\* \S/); // başsız tarayıcı kendini "HeadlessChrome" diye tanıtır: sürümü yazılmaz
    expect(lines[2]).toMatch(/^\*Zaman:\* \d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
    expect(lines.slice(3)).toEqual([
      '',
      '*Not*',
      'Müşteri \\[REDACTED:TCKN_1\\], sipariş 10000000147.',
      '\\{code\\}h1. Kupon\\{code\\} \\[~yonetici\\]',
      '',
      `!${first}|thumbnail!`,
      `!${second}|thumbnail!`,
      `_Test kimliği: ${marker}_`,
    ]);

    // Yeniden test, yarım kalan bulguya ve kayıt oturumuna dokunmaz
    expect(await session()).toMatchObject({ recording: false, screenshotsCount: 0 });
    expect(await pending()).toEqual(pendingBefore);
    await findingTab.click();
    await expect(title).toHaveValue('Yarım kalan bulgum');
    await panel.getByRole('tab', { name: 'Yeniden test' }).click();
    await view.getByRole('button', { name: 'Başka hata seç' }).click();
    await view.getByRole('button', { name: /QA-410/ }).click();
    await expect(view.getByLabel('Not (isteğe bağlı)')).toHaveValue('');
    await expect(view.getByRole('img')).toHaveCount(0);
  } finally {
    await context?.close();
    await jira.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('yeniden test: durum değişimi sorulur, yalnız eksik ek yüklenir ve kopan bağlantı yorumu yinelemez', async ({}, testInfo) => {
  test.setTimeout(90_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-retest-retry-'));
  const jira = await startRetestJira();
  const { state } = jira;
  let context: BrowserContext | undefined;
  try {
    const opened = await openRetestPanel(temp, jira.origin, true);
    context = opened.context;
    const { panel } = opened;
    const view = panel.getByRole('tabpanel', { name: 'Yeniden test' });
    state.comments = Array.from({ length: 120 }, (_, index) => `Eski yorum ${index + 1}`);

    await panel.getByRole('tab', { name: 'Yeniden test' }).click();
    await view.getByRole('button', { name: /QA-412/ }).click();
    await captureRetestShot(opened, jira.origin, 'Kupon hatası sürüyor');
    await captureRetestShot(opened, jira.origin, 'Hata ayrıntısı');
    await view.getByRole('button', { name: 'Düzelmemiş', exact: true }).click();

    // Kayıt bu arada kapandı: testçi vazgeçerse Jira'ya hiçbir şey yazılmaz
    state.issues.get('QA-412')!.status = RETEST_STATUSES.done;
    state.rejectAttachment = { suffix: '-2.png', status: 404 };
    await view.getByRole('button', { name: "Jira'ya ekle" }).click();
    const changed = view.getByRole('alertdialog', { name: 'QA-412 artık “Kapandı” durumunda' });
    await expect(changed).toContainText('Seçilen test durumu “Test Aşaması” idi.');
    expect((await analyzeSettled(panel)).violations).toEqual([]);
    await panel.screenshot({ path: testInfo.outputPath('durum-degisti.png'), animations: 'disabled' });
    await changed.getByRole('button', { name: 'Vazgeç' }).click();
    expect([state.attachments.length, state.commentPosts]).toEqual([0, 0]);

    // İkinci ek reddedilir: yorum yazılmaz, 404 "kayıt yok" diye gösterilmez
    await view.getByRole('button', { name: "Jira'ya ekle" }).click();
    await changed.getByRole('button', { name: 'Yine de ekle' }).click();
    await expect(view.getByRole('alert')).toContainText('yükleme sınırını aşıyor olabilir');
    await expect(view.getByText(/^1\. görüntü .*Jira’da kayıtlı\.$/)).toBeVisible();
    await expect(view.getByText(/^2\. görüntü .*eksik, yeniden denenecek\.$/)).toBeVisible();
    expect([state.attachments.length, state.commentPosts]).toEqual([1, 0]);
    await panel.screenshot({ path: testInfo.outputPath('eksik-ek.png'), animations: 'disabled', fullPage: true });

    // Yeniden denemede yalnız eksik ek gider; yorumun yanıtı kaybolur ama son sayfada bulunur
    state.rejectAttachment = undefined;
    state.dropCommentResponse = true;
    await view.getByRole('button', { name: 'Yeniden dene' }).click();
    await expect(view.getByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();
    expect(state.attachments.map(({ filename }) => filename.slice(-6))).toEqual(['-1.png', '-2.png']);
    expect(state.commentPosts).toBe(1);
    expect(state.comments).toHaveLength(121);
    expect(state.comments.at(-1)).toContain('*Yeniden test: Düzelmemiş*');
    expect(state.commentReads).toContain(71); // son sayfa: toplam 121, sayfa 50
    expect(state.commentReads).not.toContain(50); // ara sayfalar okunmaz

    // Yanıt da yorumlar da okunamazsa "doğrulanamadı" denir ve ikinci yorum gönderilmez
    state.commentPosts = 0;
    state.hideCommentsAfterPost = true;
    await view.getByRole('button', { name: 'Başka hata seç' }).click();
    await view.getByRole('button', { name: /QA-410/ }).click();
    await view.getByRole('button', { name: 'Düzelmiş', exact: true }).click();
    await view.getByRole('button', { name: "Jira'ya ekle" }).click();
    await expect(view.getByRole('alert')).toContainText('doğrulanamadı');
    await panel.screenshot({ path: testInfo.outputPath('dogrulanamadi.png'), animations: 'disabled', fullPage: true });
    await view.getByRole('button', { name: 'Yeniden dene' }).click();
    await expect(view.getByRole('alert')).toContainText('Yinelemeyi önlemek için yeni yorum gönderilmedi.');
    expect(state.commentPosts).toBe(1);

    // Jira düzelince aynı test kimliği bulunur: yorum yinelenmeden kayıtlı sayılır
    state.hideCommentsAfterPost = false;
    await view.getByRole('button', { name: 'Yeniden dene' }).click();
    await expect(view.getByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();
    expect(state.commentPosts).toBe(1);
    expect(state.comments).toHaveLength(122);
  } finally {
    await context?.close();
    await jira.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
