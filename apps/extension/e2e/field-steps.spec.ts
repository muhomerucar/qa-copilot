import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test, type BrowserContext } from '@playwright/test';
import { launchExtension } from './launch.js';

const PAGE = `<!doctype html><meta charset="utf-8"><title>Form</title>
<label>Ad Soyad: <input id="ad"></label>
<input aria-label="Şehir ara" id="sehir">
<input placeholder="Posta kodu" id="posta">
<label for="ulke">Ülke</label><select id="ulke"><option>Seç</option><option value="TR">Türkiye</option></select>
<label for="eposta">E-posta</label><input id="eposta">
<label for="sifre">Şifre</label><input id="sifre" type="password">
<button type="button" id="goster" onclick="sifre.type='text'">Göster</button>
<label for="kod">Kod</label><input id="kod" style="-webkit-text-security:disc">
<table><tr><td>TCKN</td><td><input name="f7" id="f7"></td></tr></table>
<label for="not">Not</label><textarea id="not"></textarea>
<label for="maskeli">Tutar</label><input id="maskeli" oninput="this.value = this.value.replace(/[^0-9]/g, '')">
<x-alan></x-alan>
<script>
customElements.define('x-alan', class extends HTMLElement {
  connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<label>Gölge <input></label>'; }
});
</script>`;

test('girilen değer adıma bir kez yazılır; şifre ve hassas alanlar yıldız olur, kişisel veri saklanmadan maskelenir', async () => {
  test.setTimeout(60_000);
  const temp = mkdtempSync(join(tmpdir(), 'qa-field-steps-'));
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
    await context.route('http://127.0.0.1/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: PAGE }));
    const sw = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${new URL(sw.url()).host}/sidepanel.html`);
    const page = await context.newPage();
    await page.goto('http://127.0.0.1/form');
    await page.bringToFront();
    await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'START_SESSION' }));
    await page.waitForFunction(() => Boolean((window as unknown as Record<string, unknown>).__qaCopilotPageInstalled));

    const type = async (selector: string, text: string) => {
      await page.locator(selector).focus();
      await page.keyboard.type(text);
      await page.keyboard.press('Tab');
    };
    await type('#ad', 'Ayşe Öztürk');
    await type('#sehir', 'İstanbul');
    await type('#posta', '34000');
    await page.locator('#ulke').selectOption('TR');
    await type('#eposta', 'musteri@example.test');
    await type('#sifre', 'cokgizli');
    await page.locator('#goster').click();
    await type('#sifre', 'acik');
    await type('#kod', 'örtülü1');
    await type('#f7', 'tabloici');
    await type('#not', 'serbest metin');
    await type('#maskeli', '12a5');
    await type('x-alan input', 'gölgedeki');

    const stored = async () => sw.evaluate(async () => JSON.stringify(await chrome.storage.session.get(null)));
    await expect.poll(stored).toContain('gölgedeki');
    const raw = await stored();
    for (const secret of ['cokgizli', 'acik', 'örtülü1', 'tabloici', 'serbest metin', 'musteri@example.test']) {
      expect(raw, secret).not.toContain(secret);
    }
    const labels = (Object.values(JSON.parse(raw) as Record<string, { steps?: Array<{ action: string; label: string }> }>)
      .find((value) => Array.isArray(value?.steps))!.steps!).filter(({ action }) => action !== 'click' && action !== 'navigate').map(({ label }) => label);
    expect(labels).toEqual([
      "Ad Soyad alanına 'Ayşe Öztürk' değeri girildi",
      "Şehir ara alanına 'İstanbul' değeri girildi",
      "Posta kodu alanına '34000' değeri girildi",
      "Ülke alanına 'Türkiye' değeri girildi",
      "E-posta alanına '[REDACTED:EMAIL_1]' değeri girildi",
      "Şifre alanına '*****' değeri girildi",
      "Şifre alanına '*****' değeri girildi",
      "Kod alanına '*****' değeri girildi",
      "f7 alanına '*****' değeri girildi",
      'Not alanına değer girildi',
      "Tutar alanına '125' değeri girildi",
      "Gölge alanına 'gölgedeki' değeri girildi",
    ]);
  } finally {
    await context?.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
