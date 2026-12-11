import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { analyzeSettled } from './axe.js';
import { launchExtension } from './launch.js';

const distPath = path.resolve(import.meta.dirname, '../dist');

const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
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
    attachments: [] as Array<{ key: string; filename: string; size: number; data: Buffer }>,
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
        return res.end(`<!doctype html><html lang="tr"><title>Sepet</title>
          <label>Kupon <input id="kupon"></label><label>Müşteri no <input id="musteri"></label><label>Sipariş no <input id="siparis"></label>
          <button onclick="fetch('/api/kupon', { method: 'POST', body: document.getElementById('musteri').value })">Kuponu uygula</button>
          <button onclick="console.error('Sepet hesaplanamadı'); fetch('/api/bozuk')">Sepeti yenile</button></html>`);
      }
      if (route === 'POST /api/kupon') return json({ musteri: '10000000146', indirim: 50 });
      if (route === 'GET /api/bozuk') return json({ hata: 'sepet' }, 500);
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
        const isZip = filename.endsWith('.zip');
        expect(file.subarray(0, 4).toString('latin1')).toBe(isZip ? 'PK\x03\x04' : '\x89PNG');
        expect(body.subarray(0, head).toString()).toContain(isZip ? 'application/zip' : 'image/png');
        state.attachments.push({ key, filename, size: file.length, data: Buffer.from(file) });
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

type RetestPanel = Pick<Awaited<ReturnType<typeof openRetestPanel>>, 'context' | 'worker' | 'panel'>;

/** Sonraki ekran görüntüsünün içeriği; görüntüler farklı boyutta olsun diye metin basılır. */
async function stubRetestShot({ worker, panel }: RetestPanel, label: string) {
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
}

async function openTestedPage({ context }: RetestPanel, origin: string) {
  const tested = context.pages().find((page) => page.url() === `${origin}/sayfa`) ?? await context.newPage();
  if (tested.url() !== `${origin}/sayfa`) await tested.goto(`${origin}/sayfa`);
  await tested.bringToFront();
  return tested;
}

/** Test edilen sayfa öndeyken panelden görüntü alır. */
async function captureRetestShot(opened: RetestPanel, origin: string, label: string) {
  const { panel } = opened;
  await stubRetestShot(opened, label);
  await openTestedPage(opened, origin);
  const form = panel.getByRole('tabpanel', { name: 'Yeniden test' });
  await form.getByRole('button', { name: 'Ekran görüntüsü al' }).dispatchEvent('click');
  await expect(form.getByText('Ekran görüntüsü alınıyor…')).toHaveCount(0);
  await panel.bringToFront();
}

const skipRecording = (view: Locator) => view.getByRole('button', { name: 'Kayıt almadan sonucu gir' }).click();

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

test('yeniden test kaydı yarım kalan bulguya karışmaz: görüntü, kısayol, bitirme, yeni kayıt', async () => {
  test.setTimeout(90_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-retest-isolation-'));
  const jira = await startRetestJira();
  let context: BrowserContext | undefined;
  try {
    const opened = await openRetestPanel(temp, jira.origin, true);
    context = opened.context;
    const { panel, worker } = opened;
    const rpc = (message: Record<string, unknown>) => panel.evaluate((msg) => chrome.runtime.sendMessage(msg), message);
    const finding = () => rpc({ type: 'GET_PENDING_BUNDLE' });
    const retest = () => rpc({ type: 'GET_PENDING_RETEST' });
    const shots = (bundle: { files: unknown[] }) => bundle.files.length;
    await worker.evaluate((dataUrl) => {
      chrome.tabs.captureVisibleTab = (() => Promise.resolve(dataUrl)) as typeof chrome.tabs.captureVisibleTab;
    }, `data:image/png;base64,${TINY_PNG}`);

    await panel.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await panel.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    const title = panel.getByLabel('Bulgu başlığı', { exact: true });
    await title.fill('Yarım kalan bulgum');
    await expect.poll(async () => (await finding())?.review?.title).toBe('Yarım kalan bulgum');
    const before = await finding();

    const page = await context.newPage();
    await page.goto(`${jira.origin}/sayfa`);
    const record = async () => {
      await page.bringToFront();
      expect(await rpc({ type: 'START_SESSION', retestIssueKey: 'QA-412' })).toMatchObject({ recording: true, retestIssueKey: 'QA-412' });
      await page.getByRole('button', { name: 'Kuponu uygula' }).click();
      await expect.poll(async () => (await rpc({ type: 'GET_SESSION_STATE' })).networkRequestsCount).toBe(1);
      await expect.poll(async () => (await rpc({ type: 'GET_SESSION_STATE' })).stepsCount).toBe(1);
    };
    const shortcut = () => worker.evaluate(() => {
      (chrome.commands.onCommand as unknown as { dispatch(command: string): void }).dispatch('capture-bug');
    });

    // R4, R3: kayıt sürerken görüntü ve kısayol kayda gider, açık bulguya değil
    await record();
    await rpc({ type: 'CAPTURE_SCREENSHOT', addToSession: true });
    await shortcut();
    await expect.poll(async () => (await rpc({ type: 'GET_SESSION_STATE' })).screenshotsCount).toBe(2);
    // Süren kaydın üzerine ikinci kayıt başlamaz
    const { startedAt } = await rpc({ type: 'GET_SESSION_STATE' });
    expect(await rpc({ type: 'START_SESSION' })).toMatchObject({ retestIssueKey: 'QA-412', startedAt });
    expect(await finding()).toEqual(before);

    // R1, R2: biten kayıt kendi yerine yazılır; ekrandaki bulgu ve düzenlemesi durur
    await rpc({ type: 'FINISH_RETEST' });
    const first = await retest();
    expect(first.issueKey).toBe('QA-412');
    expect(shots(first.bundle)).toBe(2);
    expect(first.bundle.steps[0].label).toContain('Kuponu uygula');
    expect(JSON.stringify(first.bundle)).not.toContain('10000000146');
    expect(await finding()).toEqual(before);
    await panel.bringToFront();
    await expect(title).toHaveValue('Yarım kalan bulgum');
    expect(await rpc({ type: 'GET_SESSION_STATE' })).toMatchObject({ recording: false, screenshotsCount: 0, stepsCount: 0 });

    // R6: bulgudaki "Yeni kayıt", paketlenmemiş yeniden testi silmez
    await rpc({ type: 'CLEAR_PENDING_RETEST' });
    expect(await retest()).toBeNull();
    await record();
    await rpc({ type: 'STOP_SESSION' });
    await rpc({ type: 'CLEAR_PENDING_BUNDLE' });
    await rpc({ type: 'FINISH_RETEST' });
    expect((await retest()).bundle.steps).toHaveLength(1);

    // R5: paketlenmemiş yeniden test, sonraki kayıtta "bulgu" olmaz
    await rpc({ type: 'CLEAR_PENDING_RETEST' });
    await record();
    await rpc({ type: 'STOP_SESSION' });
    await rpc({ type: 'START_SESSION' });
    expect(await finding()).toBeNull();
    expect((await retest()).bundle.steps).toHaveLength(1);
    expect((await rpc({ type: 'GET_SESSION_STATE' })).retestIssueKey).toBeUndefined();
    // Bulgu kaydı sürerken yeniden test kaydı da başlamaz
    expect((await rpc({ type: 'START_SESSION', retestIssueKey: 'QA-412' })).retestIssueKey).toBeUndefined();
  } finally {
    await context?.close();
    await jira.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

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
    await expect(view().getByRole('button', { name: 'Kaydı başlat' })).toBeDisabled();
    await skipRecording(view());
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
    await skipRecording(view);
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
    await skipRecording(view);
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
    await skipRecording(view);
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
    await skipRecording(view);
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

test('yeniden test: canlı kayıt, seçilen kanıtlar ve günlük .zip\'iyle Jira kaydına işlenir; panel kapansa da kaybolmaz', async ({}, testInfo) => {
  test.setTimeout(120_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-retest-record-'));
  const jira = await startRetestJira();
  let context: BrowserContext | undefined;
  try {
    const opened = await openRetestPanel(temp, jira.origin, true);
    context = opened.context;
    let { panel } = opened;
    const view = () => panel.getByRole('tabpanel', { name: 'Yeniden test' });
    const tab = (name: string) => panel.getByRole('tab', { name });
    const pending = () => panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_PENDING_BUNDLE' }));

    // Yarım kalan bulgu (A6)
    await panel.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await panel.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    const title = () => panel.getByLabel('Bulgu başlığı', { exact: true });
    await title().fill('Yarım kalan bulgum');
    await expect.poll(async () => (await pending())?.review?.title).toBe('Yarım kalan bulgum');
    const findingBefore = await pending();

    // A5: hata seçilince tek birincil düğme Kaydı başlat
    await tab('Yeniden test').click();
    await view().getByRole('button', { name: /QA-412/ }).click();
    await expect(view().locator('.qc-btn-primary')).toHaveText('Kaydı başlat');
    await expect(view().getByRole('heading', { name: 'Kupon uygulanınca 500 hatası' })).toBeVisible();
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`test-et-${width}-${theme}.png`));

    const page = await openTestedPage(opened, jira.origin);
    await view().getByRole('button', { name: 'Kaydı başlat' }).dispatchEvent('click');
    await expect(view().getByRole('heading', { name: 'QA-412 yeniden test ediliyor' })).toBeVisible();
    await expect(page.locator('html')).toBeVisible();
    await page.getByLabel('Kupon').fill('KAMPANYA50');
    await page.getByLabel('Müşteri no').fill('10000000146');
    await page.getByLabel('Sipariş no').fill('10000000147');
    await page.getByRole('button', { name: 'Kuponu uygula' }).click();
    await page.getByRole('button', { name: 'Sepeti yenile' }).click();
    await expect(view().locator('.qc-live-stats')).toContainText('5adım');
    await expect(view().locator('.qc-live-stats')).toContainText('2hata');
    for (const label of ['Kupon uygulandı', 'Sipariş özeti: 450 TL']) {
      await stubRetestShot(opened, label);
      await page.bringToFront();
      const count = await view().locator('.qc-shot-tile').count();
      await view().getByRole('button', { name: 'Ekran görüntüsü ekle' }).dispatchEvent('click');
      await expect(view().locator('.qc-shot-tile')).toHaveCount(count + 1);
    }
    await panel.bringToFront();
    await expect(view().locator('.qc-btn-primary')).toHaveText('Sonucu gir');
    await expect(view().getByRole('button', { name: 'Kaydı durdur' })).toHaveCount(0);
    await expect(panel.locator('.qc-toast')).toHaveCount(0);
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`kayit-${width}-${theme}.png`));

    await view().getByRole('button', { name: 'Sonucu gir' }).click();
    await expect(view().getByText('1 / 2')).toBeVisible();

    // Düzelen hatada yakalanan hatalar kendiliğinden seçilmez; düzelmeyende seçilir
    const errors = () => view().getByRole('checkbox', { name: 'Hatalar, gönderime ekle' });
    await view().getByRole('button', { name: 'Düzelmemiş', exact: true }).click();
    await expect(errors()).toBeChecked();
    await view().getByRole('button', { name: 'Düzelmiş', exact: true }).click();
    await expect(errors()).not.toBeChecked();
    await expect(view().getByRole('checkbox', { name: 'Adımlar, gönderime ekle' })).toBeChecked();
    await view().getByRole('button', { name: 'Adımlar: incele' }).click();
    await view().getByRole('button', { name: /^Adımı çıkar: .*Sepeti yenile/ }).click();
    await view().getByRole('button', { name: 'Ağ istekleri: incele' }).click();
    await view().getByRole('checkbox', { name: /POST .*\/api\/kupon/ }).check();
    await view().getByLabel('Not (isteğe bağlı)').fill('Kupon artık uygulanıyor.');

    // A13: panel kapanıp açılınca hata, kanıt, sonuç ve not geri gelir
    const stored = () => panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_PENDING_RETEST' }));
    await expect.poll(async () => (await stored()).review.note).toBe('Kupon artık uygulanıyor.');
    const reopened = await context.newPage();
    await panel.close();
    panel = reopened;
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(opened.panelUrl);
    await tab('Yeniden test').click();
    await expect(view().getByRole('heading', { name: 'Kupon uygulanınca 500 hatası' })).toBeVisible();
    await expect(view().getByRole('button', { name: 'Düzelmiş', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(view().getByLabel('Not (isteğe bağlı)')).toHaveValue('Kupon artık uygulanıyor.');
    await expect(view().getByText('1 / 2')).toBeVisible();
    await expect(view().getByText('2 istek, 1 seçili').or(view().getByText('1 istek, 1 seçili'))).toBeVisible();

    await view().getByRole('button', { name: 'Yorumu önizle' }).click();
    const preview = await view().getByRole('region', { name: 'Maskelenmiş yeniden test yorumu' }).textContent();
    await expect(panel.locator('.qc-toast')).toHaveCount(0);
    await measureRetestLayout(panel, (width, theme) => testInfo.outputPath(`kanit-${width}-${theme}.png`));

    // Yanlışlıkla çıkış: kanıt silinmeden önce sorulur
    await view().getByRole('button', { name: 'Başka hata seç' }).click();
    await view().getByRole('alertdialog', { name: 'Yeniden test silinsin mi?' }).getByRole('button', { name: 'Vazgeç' }).click();

    // A10: .zip yüklenemezse yorum yazılmaz, yeniden denemede yalnız o gider
    jira.state.rejectAttachment = { suffix: '.zip', status: 500 };
    await view().getByRole('button', { name: "Jira'ya ekle" }).click();
    await expect(view().getByText(/^Günlükler .*eksik, yeniden denenecek\.$/)).toBeVisible();
    expect([jira.state.attachments.length, jira.state.commentPosts]).toEqual([2, 0]);
    jira.state.rejectAttachment = undefined;
    await view().getByRole('button', { name: 'Yeniden dene' }).click();
    await expect(view().getByRole('heading', { name: 'Yeniden test kaydedildi' })).toBeVisible();
    await expect(view().getByText('QA-412 kaydına “Düzelmiş” sonucu, 2 ekran görüntüsü, günlükler ve yorum eklendi.')).toBeVisible();

    // A8: bir yorum, iki .png, bir .zip; önizlenen yorum gönderilen yorumdur
    expect(jira.state.comments).toEqual([preview]);
    const [comment = ''] = jira.state.comments;
    fs.writeFileSync(testInfo.outputPath('yorum.txt'), comment);
    const marker = /yeniden-test-[a-f0-9]{8}/.exec(comment)?.[0];
    expect(jira.state.attachments.map(({ filename }) => filename)).toEqual([`${marker}-1.png`, `${marker}-2.png`, `${marker}.zip`]);
    const lines = comment.split('\n');
    expect(lines[0]).toBe('*Yeniden test: Düzelmiş*');
    expect(lines[3]).toBe('*Sayfa:* /sayfa');
    const steps = lines.slice(lines.indexOf('*Adımlar*') + 1, lines.indexOf('*Adımlar*') + 5);
    expect(steps[0]).toContain('KAMPANYA50');
    expect(steps[1]).toContain('REDACTED:TCKN');
    expect(steps[2]).toContain('10000000147');
    expect(steps[3]).toContain('Kuponu uygula');
    expect(comment).not.toContain('Sepeti yenile');
    expect(comment).toContain('*İstekler*\n- POST /api/kupon: 200\n');
    expect(comment).not.toContain('/api/bozuk');
    expect(comment).toContain(`!${marker}-1.png|thumbnail!\n!${marker}-2.png|thumbnail!\nGünlükler: [^${marker}.zip]\n_Test kimliği: ${marker}_`);

    // A9: yorumda ve dosyalarda TCKN maskeli, 11 haneli sipariş numarası durur
    const zip = jira.state.attachments[2]!.data;
    fs.writeFileSync(testInfo.outputPath('gunlukler.zip'), zip);
    const requireJiraKit = createRequire(new URL('../../../packages/jira-kit/package.json', import.meta.url));
    const { unzipSync } = requireJiraKit('fflate') as { unzipSync(bytes: Uint8Array): Record<string, Uint8Array> };
    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual([
      'evidence-bundle-redacted.json', 'network-requests-redacted.json', 'redaction-audit.json', 'yeniden-test-ozeti.txt',
    ]);
    const contents = Object.values(files).map((bytes) => Buffer.from(bytes).toString()).join('\n');
    for (const text of [comment, contents]) {
      expect(text).not.toContain('10000000146');
      expect(text).toContain('10000000147');
    }
    expect(contents).not.toContain('Sepet hesaplanamadı');
    expect(contents).not.toContain('iVBORw0KGgo');

    // A6: yarım kalan bulgu birebir aynı; gönderilen yeniden test geri gelmez
    expect(await pending()).toEqual(findingBefore);
    expect(await stored()).toBeNull();
    await tab('Bulgu kaydı').click();
    await expect(title()).toHaveValue('Yarım kalan bulgum');
  } finally {
    await context?.close();
    await jira.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('yeniden test: aynı anda tek kayıt sürer; iki sekme de süren kaydı söyler ve panel kapansa da kayıt bitirilir', async ({}, testInfo) => {
  test.setTimeout(90_000);
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-retest-single-'));
  const jira = await startRetestJira();
  let context: BrowserContext | undefined;
  try {
    const opened = await openRetestPanel(temp, jira.origin, true);
    context = opened.context;
    let { panel } = opened;
    const view = () => panel.getByRole('tabpanel', { name: 'Yeniden test' });
    const finding = () => panel.getByRole('tabpanel', { name: 'Bulgu kaydı' });
    const tab = (name: string) => panel.getByRole('tab', { name });
    const start = (scope: Locator) => scope.getByRole('button', { name: 'Kaydı başlat' }).dispatchEvent('click');

    // A7: yeniden test sürerken bulgu kaydı başlatılamaz
    await tab('Yeniden test').click();
    await view().getByRole('button', { name: /QA-412/ }).click();
    const page = await openTestedPage(opened, jira.origin);
    await start(view());
    await expect(view().getByRole('heading', { name: 'QA-412 yeniden test ediliyor' })).toBeVisible();
    await page.getByRole('button', { name: 'Kuponu uygula' }).click();
    await panel.bringToFront();
    await tab('Bulgu kaydı').click();
    await expect(finding().getByText('QA-412 yeniden test ediliyor')).toBeVisible();
    await expect(finding().getByRole('button', { name: 'Kaydı başlat' })).toHaveCount(0);
    await panel.screenshot({ path: testInfo.outputPath('bulgu-sekmesi.png'), animations: 'disabled' });

    // Panel kapanıp açılınca süren kayıt sekmede bulunur ve bitirilir
    const reopened = await context.newPage();
    await panel.close();
    panel = reopened;
    await panel.setViewportSize({ width: 420, height: 780 });
    await panel.goto(opened.panelUrl);
    await finding().getByRole('button', { name: 'Yeniden teste dön' }).click();
    await expect(view().getByRole('heading', { name: 'QA-412 yeniden test ediliyor' })).toBeVisible();
    await view().getByRole('button', { name: 'Sonucu gir' }).click();
    await expect(view().getByText('Adımlar', { exact: true })).toBeVisible();
    await expect(view().getByRole('heading', { name: 'Kupon uygulanınca 500 hatası' })).toBeVisible();

    // Tersi: bulgu kaydı sürerken yeniden test kaydı başlatılamaz
    await view().getByRole('button', { name: 'Başka hata seç' }).click();
    await view().getByRole('alertdialog').getByRole('button', { name: 'Sil ve hata seç' }).click();
    await tab('Bulgu kaydı').click();
    await page.bringToFront();
    await start(finding());
    await expect(finding().getByRole('heading', { name: 'Canlı test kaydı sürüyor' })).toBeVisible();
    await panel.bringToFront();
    await tab('Yeniden test').click();
    await view().getByRole('button', { name: /QA-410/ }).click();
    await expect(view().getByText('Bulgu kaydı sürüyor')).toBeVisible();
    await expect(view().getByRole('button', { name: 'Kaydı başlat' })).toHaveCount(0);
    await view().getByRole('button', { name: 'Bulgu kaydına dön' }).click();
    await finding().getByRole('button', { name: 'Kaydı sil' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'Kaydı sil' }).click();

    // Silinen yeniden test kaydı hiçbir yerde kalmaz
    await tab('Yeniden test').click();
    await page.bringToFront();
    await start(view());
    await expect(view().getByRole('heading', { name: 'QA-410 yeniden test ediliyor' })).toBeVisible();
    await panel.bringToFront();
    await view().getByRole('button', { name: 'Kaydı sil' }).click();
    await panel.getByRole('alertdialog').getByRole('button', { name: 'Kaydı sil' }).click();
    await expect(view().getByRole('button', { name: 'Kaydı başlat' })).toBeVisible();
    expect(await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_PENDING_RETEST' }))).toBeNull();
  } finally {
    await context?.close();
    await jira.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
