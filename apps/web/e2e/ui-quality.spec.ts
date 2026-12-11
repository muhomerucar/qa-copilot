import { expect, test } from './test.js';
import AxeBuilder from '@axe-core/playwright';

/**
 * Otomatik UI/UX, Erişilebilirlik (WCAG 2.1 AA), Yatay Taşma ve Hassas Veri Sıfır-Sızıntı Testleri.
 * Hem 420px (Chrome Side Panel genişliği) hem 1280px (Tam Sayfa Web) görünümünde koşar.
 *
 * Doğrulanan senaryolar:
 * 1) Varsayılan araç-agnostik (Jira kapalı) akış + işaretsiz (unchecked) durum + BlurModal klavye (Escape)
 * 2) Ayarlar klavye erişilebilirliği, maskeleme kapatma uyarısı, Koyu tema & Jira açma Switch'i
 * 3) Opsiyonel Jira aktarımı (bağlantısız: örnek proje yok, yalnızca kopyala; bağlı akış jira-export.spec.ts'te)
 * 4) İlk açılışta sistem prefers-color-scheme: dark uyumu
 */

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'Yatay taşma (horizontal overflow) olmamalıdır').toBeLessThanOrEqual(0);
}

/**
 * Giriş geçişleri (adım solması, toast) bitmeden axe ölçerse ara opaklıktaki renkleri kontrast sanır (yanlış pozitif).
 * Sonsuz animasyonlar (iskelet nabzı) beklenmez.
 */
async function settleAnimations(page: import('@playwright/test').Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
}

async function assertWcagAA(page: import('@playwright/test').Page, label: string) {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(
    results.violations,
    `WCAG 2.1 AA ihlali tespit edildi (${label}): ${JSON.stringify(results.violations, null, 2)}`,
  ).toEqual([]);
}

for (const vp of [
  { name: 'SidePanel-420px', width: 420, height: 780 },
  { name: 'Desktop-1280px', width: 1280, height: 840 },
]) {
  test.describe(`UI/UX & Erişilebilirlik Denetimi — ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('Araç-agnostik akış (Jira varsayılan kapalı) + BlurModal Escape + İşaretsiz durum + Dinamik Jira (Light & Dark) 0 ihlal', async ({
      page,
    }) => {
      await page.goto('/');

      // 1. İlk açılış (Zero-Confusion): Tek sözlük ("bulgu"), 3 adım ipucu, yatay taşma yok
      await expect(page.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' })).toBeVisible();
      if (vp.width >= 960) {
        // Geniş ekranda aynı üç adımı sağ rehber paneli anlatır; tek satırlık özet tekrar olacağı için gizlenir
        const guide = page.getByRole('complementary', { name: 'Bulgu akışı' });
        for (const title of ['Yakala', 'Kontrol Et', 'Bulgu Kaydı']) {
          await expect(guide.getByText(title, { exact: true })).toBeVisible();
        }
      } else {
        await expect(page.getByText('Yakala → Kontrol Et → Bulgu Kaydı')).toBeVisible();
      }
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${vp.name} / İlk Açılış (Light)`);

      // Örnek vakayla başla
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();

      // 2. Adım 1 (Yakala): Semantik <ol> stepper, aria-expanded inceleme, işaretsiz (unchecked) durum ve BlurModal
      await expect(page.getByRole('heading', { name: 'Pakete dahil edilecek kanıtları seç' })).toBeVisible();
      await expect(page.locator('nav[aria-label="Bulgu kaydı adımları"] ol > li')).toHaveCount(3);
      await expect(page.locator('body')).not.toContainText('Azure OpenAI');
      await expect(page.locator('body')).not.toContainText('REST API v2');

      // Tek görsel düzenleme kontrolü -> aç, WCAG kontrol et, Escape ile kapat
      const blurBtn = page.getByRole('button', { name: 'Görseli düzenle' });
      await expect(blurBtn).toHaveCount(1);
      await blurBtn.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(page.getByRole('img', { name: 'Ekran görüntüsü önizlemesi' })).toBeVisible();
      await assertWcagAA(page, `${vp.name} / BlurModal (Light)`);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      // Genişletilebilir satırda aria-expanded ve açıklayıcı aria-label
      const inspectErrBtn = page.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' });
      await expect(inspectErrBtn).toHaveAttribute('aria-expanded', 'false');
      await inspectErrBtn.click();
      await expect(
        page.getByRole('button', { name: 'Ağ ve konsol hatalarını gizle' }),
      ).toHaveAttribute('aria-expanded', 'true');

      // İşaretsiz (unchecked) Checkbox durumunun da WCAG AA'dan geçtiğini doğrula (Dalga 4.8)
      const stepsChk = page.locator('#chk-steps');
      await stepsChk.uncheck();
      await assertWcagAA(page, `${vp.name} / Adım 1 İşaretsiz & Açık Detay (Light)`);
      await stepsChk.check();
      await assertNoHorizontalOverflow(page);

      // 3. Adım 2 (Kontrol Et — Privacy Gate): Gerçek @qa-copilot/redaction çalıştı mı?
      await page.getByRole('contentinfo').getByRole('button', { name: /Kontrol Et/i }).click();
      await expect(page.getByRole('heading', { name: 'Temizlenen hassas verileri kontrol et' })).toBeVisible();
      await expect(page.locator('body')).toContainText('[REDACTED:HEADER_SECRET_1]');
      await expect(page.locator('body')).toContainText('[REDACTED:EMAIL_1]');
      await expect(page.locator('body')).toContainText('[REDACTED:JSON_SECRET_1]');
      // Ham hassas veri ekranda görünmemeli!
      await expect(page.locator('body')).not.toContainText('00000000000');
      await expect(page.locator('body')).not.toContainText('jane.doe@test.internal');
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${vp.name} / Adım 2 Kontrol Et (Light)`);

      // 4. Adım 3 (Bulgu Kaydı — Araç-Agnostik Varsayılan Bitiş): Jira başlangıçta kapalı olmalı!
      await page.getByRole('button', { name: /Bulgu kaydını hazırla/i }).click();
      await expect(page.getByRole('heading', { name: 'Bulgu kaydı' })).toBeVisible();
      await expect(page.getByRole('button', { name: /Jira'ya aktar/i })).toHaveCount(0);
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${vp.name} / Adım 3 Araç-Agnostik (Light)`);

      // Standart Markdown çıktısında sızıntı yok (kopyalama biçimi katlanır bölümün içinde)
      await page.getByRole('button', { name: /^Biçim ve yazım tonu/ }).click();
      const copyFormat = page.getByRole('group', { name: 'Kopyalama biçimi' });
      await copyFormat.getByRole('button', { name: 'Markdown', exact: true }).click();
      await page.getByRole('button', { name: 'Kopyalanacak metni göster' }).click();
      const copyText = page.getByRole('region', { name: 'Kopyalanacak metin' }).locator('pre');
      const mdText = await copyText.innerText();
      expect(mdText).toContain('# [WEB] POST /api/cart/coupon HTTP 500 hatası');
      expect(mdText).toContain('[REDACTED:EMAIL_1]');
      expect(mdText).not.toContain('00000000000');
      expect(mdText).not.toContain('jane.doe@test.internal');

      // JSON çıktısı geçerli ve hassas veri içermez
      await copyFormat.getByRole('button', { name: 'JSON', exact: true }).click();
      const jsonText = await copyText.innerText();
      const parsedReport = JSON.parse(jsonText) as { title: string; findingCategory: string };
      expect(parsedReport.title).toContain('/api/cart/coupon');
      expect(parsedReport.findingCategory).toBeTruthy();

      // 5. Ayarlar: Gerçek <button> içe aktarma, Vertex/Bedrock gizli (Karar #1), maskeleme kapatma uyarısı, Jira aktarımını açma
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await expect(page.getByRole('heading', { name: 'Ayarlar' })).toBeVisible();
      await expect(page.getByRole('button', { name: /Ekip ayarını içe aktar/i })).toBeVisible();
      await expect(page.locator('#pref-llm-provider option[value="vertex-ai"]')).toHaveCount(0);
      await expect(page.locator('#pref-llm-provider option[value="aws-bedrock"]')).toHaveCount(0);

      // Takip edilen servisler: adres ekle → liste görünür, WCAG AA (kontrast, ad, klavye)
      await page.getByRole('switch', { name: 'Yalnızca seçtiğim servisleri izle' }).click();
      await page.getByLabel('Servis adresi').fill('api.kurum.com');
      await page.getByLabel('Servis adresi').press('Enter');
      await expect(page.getByRole('list', { name: 'Takip edilen adresler' })).toBeVisible();
      await assertWcagAA(page, `${vp.name} / Ayarlar Takip Edilen Servisler (Light)`);

      // Maskeleme Switch'ini kapatınca satır içi uyarı çıkmalı (Dalga 4.9)
      const tcknSwitch = page.getByRole('switch', { name: 'TCKN maskeleme' });
      await tcknSwitch.click();
      await expect(page.getByText(/maskelenmeden kalabilir/i)).toBeVisible();
      await assertWcagAA(page, `${vp.name} / Ayarlar Maske Uyarısı (Light)`);
      await tcknSwitch.click(); // Tekrar aç

      // Jira aktarımını aç -> Teste dön -> Adım 3'te Jira geçişi görünmeli
      await page.getByRole('button', { name: "Jira'yı bağla" }).click();
      await page.locator('#pref-jira-url').fill('https://jira.example.test');
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${vp.name} / Ayarlar Jira Açık (Light)`);

      await page.getByRole('button', { name: /Teste dön/i }).click();
      await expect(page.getByRole('heading', { name: 'Bulgu kaydı' })).toBeVisible();

      // 6. Opsiyonel Jira aktarımı, bağlantısız: örnek/sabit proje gösterilmez, yalnızca kopyalama yolu vardır
      await page.getByRole('button', { name: /Jira'ya aktar/i }).click();
      await expect(page.getByRole('heading', { name: "Jira'ya aktar" })).toBeVisible();
      await expect(page.getByRole('button', { name: /Bulguya dön/i })).toHaveCount(1);
      await expect(page.getByLabel('Jira projesi')).toHaveCount(0);
      await expect(page.getByText(/PAY|Ödeme Sistemleri|MOB/)).toHaveCount(0);
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${vp.name} / Jira Aktarımı bağlantısız (Light)`);

      // Jira Wiki önizlemesi 0 sızıntı verir
      await page.getByRole('button', { name: /Jira Wiki \/ Markdown önizle/i }).click();
      const wikiText = await page.locator('pre.qc-code').innerText();
      expect(wikiText).toContain('h2. \\[WEB\\] POST /api/cart/coupon HTTP 500 hatası');
      expect(wikiText).not.toContain('00000000000');
      expect(wikiText).not.toContain('jane.doe@test.internal');

      // Bulguya geri dön -> Ayarlar'dan Koyu tema aç -> Dark Mode WCAG AA doğrula
      await page.getByRole('button', { name: /Bulguya dön/i }).click();
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await page.getByRole('switch', { name: 'Koyu tema' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await assertWcagAA(page, `${vp.name} / Ayarlar (Dark)`);

      await page.getByRole('button', { name: /Teste dön/i }).click();
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${vp.name} / Adım 3 (Dark)`);
    });
  });
}

test.describe('Sistem Tema Tercihi (prefers-color-scheme: dark)', () => {
  test.use({ colorScheme: 'dark', viewport: { width: 420, height: 780 } });

  test('İlk açılışta kayıtlı tercih yoksa koyu tema otomatik etkinleşir ve 0 WCAG ihlali verir', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await assertNoHorizontalOverflow(page);
    await assertWcagAA(page, 'prefers-color-scheme dark / İlk Açılış');
  });
});

test.describe('BlurModal odak kararlılığı', () => {
  test.use({ viewport: { width: 1280, height: 840 } });

  test('Üst bileşen yeniden render olunca (toast kapanışı) odak Kapat düğmesine geri sıçramaz', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    // Sorunsuz bir HAR eklemek kısa bildirim verir; bildirim kapanınca AppShell yeniden render olur
    await page.locator('input[type="file"][accept*=".har"]').setInputFiles(`${test.info().project.testDir}/fixtures/network-review.har`);
    await expect(page.locator('.qc-toast')).toHaveCount(1);

    await page.getByRole('button', { name: 'Görseli düzenle' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const closeBtn = page.getByRole('button', { name: 'Kapat', exact: true });
    await expect(closeBtn).toBeFocused(); // açılışta odak modal içinde

    await page.keyboard.press('Tab'); // odağı Kapat'tan uzaklaştır
    await expect(closeBtn).not.toBeFocused();
    const movedTo = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');

    await expect(page.locator('.qc-toast')).toHaveCount(0, { timeout: 5000 }); // yeniden render gerçekleşti
    await expect(closeBtn, 'yeniden render odağı kullanıcıdan çalmamalı').not.toBeFocused();
    const after = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? '');
    expect(after).toBe(movedTo);
  });
});

for (const { width, colorScheme } of [
  { width: 320, colorScheme: 'dark' },
  { width: 1280, colorScheme: 'light' },
] as const) {
  test(`Görseli düzenleme (${width}px, ${colorScheme}): Vurgula keşfedilir, çizilir ve kaydedilir`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 780 });
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    const entry = page.getByRole('button', { name: 'Görseli düzenle', exact: true });
    await expect(entry).toBeVisible();
    await expect(entry).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(page.locator('.qc-toast')).toHaveCount(0);
    await testInfo.attach('Ekran görüntüsü eylemi', {
      body: await page.locator('.qc-thumb-row').screenshot(), contentType: 'image/png',
    });
    await entry.click();

    const dialog = page.getByRole('dialog', { name: 'Görseli düzenle' });
    const hide = dialog.getByRole('button', { name: 'Gizle', exact: true });
    const highlight = dialog.getByRole('button', { name: 'Vurgula', exact: true });
    const save = dialog.getByRole('button', { name: 'Kaydet' });
    const canvas = dialog.locator('canvas');
    await expect(hide).toHaveAccessibleDescription('Hassas bilgiyi kapatır.');
    await expect(highlight).toHaveAccessibleDescription('Hata bölgesini çerçeveler.');
    await expect(hide).toHaveAttribute('aria-pressed', 'true');
    await expect(save).toBeDisabled();
    await expect(canvas).toBeVisible();
    expect((await hide.boundingBox())!.y).toBeCloseTo((await highlight.boundingBox())!.y);
    const before = await canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL());

    await highlight.click();
    await expect(highlight).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByText('Hata bölgesinde sürükleyerek bir çerçeve çiz.')).toBeVisible();
    const area = (await canvas.boundingBox())!;
    await page.mouse.move(area.x + area.width * 0.035, area.y + area.height * 0.64);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * 0.98, area.y + area.height * 0.94, { steps: 5 });
    await page.mouse.up();
    await expect(dialog.getByText('1 alan vurgulanacak')).toBeVisible();
    await expect(save).toBeEnabled();
    const marked = await canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL());
    expect(marked).not.toBe(before);
    await assertNoHorizontalOverflow(page);
    await assertWcagAA(page, `Görseli düzenle (${width}px, ${colorScheme})`);
    await testInfo.attach('Vurgula seçili', {
      body: await dialog.locator('.qc-modal').screenshot(), contentType: 'image/png',
    });
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(entry).toBeFocused();
    await expect(page.getByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toHaveAttribute('src', marked);
  });
}

/** Her komşu pikseli farklı renkte 240×160 görsel ekler. */
async function addPatternImage(page: import('@playwright/test').Page) {
  await page.locator('input[type="file"][accept*=".har"]').evaluate(async (input: HTMLInputElement) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    const pattern = ctx.createImageData(canvas.width, canvas.height);
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const offset = (y * canvas.width + x) * 4;
        pattern.data.set((x + y) % 2 ? [40, 180, 70, 255] : [170, 35, 100, 255], offset);
      }
    }
    ctx.putImageData(pattern, 0, 0);
    const png = await fetch(canvas.toDataURL()).then((response) => response.blob());
    const transfer = new DataTransfer();
    transfer.items.add(new File([png], 'klavye-maskesi.png', { type: 'image/png' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

test('320px görsel düzenleyici: yakınlaştırınca seçim doğru yere oturur; silinen vurgu gizlemeyi açmaz', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto('/');
  await addPatternImage(page);
  const editor = page.getByRole('button', { name: 'Görseli düzenle' });
  await editor.click();
  const dialog = page.getByRole('dialog', { name: 'Görseli düzenle' });
  const canvas = dialog.locator('canvas');
  await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width)).toBe(240);
  const frame = dialog.getByRole('group', { name: 'Görsel alan seçimi' });
  const fit = (await canvas.boundingBox())!.width;
  const zoomIn = dialog.getByRole('button', { name: 'Yakınlaştır' });
  for (let i = 0; i < 4; i++) await zoomIn.click();
  await expect(zoomIn).toBeDisabled();
  expect((await canvas.boundingBox())!.width).toBeCloseTo(fit * 4, 0);
  expect(await frame.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollLeft > 0)).toBe(true);
  await assertNoHorizontalOverflow(page);
  await assertWcagAA(page, '320px / Yakınlaştırılmış görsel düzenleme');

  // Çerçevenin ortası, yakınlaştırılmış görselin de ortasıdır: 120, 80
  await frame.scrollIntoViewIfNeeded();
  const view = (await frame.boundingBox())!;
  const cx = view.x + view.width / 2;
  const cy = view.y + view.height / 2;
  const drag = async (half: number) => {
    await page.mouse.move(cx - half, cy - half);
    await page.mouse.down();
    await page.mouse.move(cx + half, cy + half, { steps: 5 });
    await page.mouse.up();
  };
  await drag(40);
  await expect(dialog.getByText('1 alan gizlenecek')).toBeVisible();
  await dialog.getByRole('button', { name: 'Vurgula', exact: true }).click();
  await drag(60);
  await page.keyboard.press('Escape');
  const ask = page.getByRole('alertdialog', { name: 'Kaydetmeden kapatılsın mı?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Vazgeç' }).click();
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await expect(dialog).toHaveCount(0);

  const image = page.getByRole('img', { name: 'Yakalanan ekran görüntüsü' });
  const read = () => image.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const out = document.createElement('canvas');
    out.width = img.naturalWidth;
    out.height = img.naturalHeight;
    const ctx = out.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const colors = (x: number, y: number, w: number, h: number) => {
      const { data } = ctx.getImageData(x, y, w, h);
      const found = new Set<string>();
      for (let i = 0; i < data.length; i += 4) found.add([...data.slice(i, i + 3)].join());
      return found.size;
    };
    return { size: [out.width, out.height], middle: colors(116, 76, 8, 8), whole: colors(0, 0, out.width, out.height), corner: colors(0, 0, 8, 8) };
  });
  const marked = await read();
  expect(marked).toMatchObject({ size: [240, 160], middle: 1, corner: 2 });

  await editor.click();
  await dialog.getByRole('button', { name: 'Vurgu 1, sil' }).click();
  await dialog.getByRole('button', { name: 'Kaydet' }).click();
  await expect(dialog).toHaveCount(0);
  const cleared = await read();
  expect(cleared).toMatchObject({ size: [240, 160], middle: 1, corner: 2 });
  // Desenin iki rengi ve gizleme bloğu kalır; çerçevenin renkleri gider
  expect(cleared.whole).toBe(3);
  expect(marked.whole).toBeGreaterThan(3);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`320px görsel düzenleyici (${colorScheme}): klavyeyle seçilen alan kaydedilen PNG'de kapatılır`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await page.emulateMedia({ colorScheme });
    await page.goto('/');
    // Maskenin içi eşitlenmeli, dışındaki örnekler korunmalı.
    await addPatternImage(page);
    const image = page.getByRole('img', { name: 'Yakalanan ekran görüntüsü' });
    const samplePixels = () => image.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [[120, 80], [121, 80], [12, 12], [13, 12]].map(([x, y]) =>
        Array.from(ctx.getImageData(x!, y!, 1, 1).data));
    });
    const original = await samplePixels();
    expect(original[0]).not.toEqual(original[1]);
    const editor = page.getByRole('button', { name: 'Görseli düzenle' });
    await editor.press('Enter');
    const dialog = page.getByRole('dialog');
    const selection = dialog.getByRole('group', { name: 'Görsel alan seçimi' });
    const canvas = dialog.locator('canvas');
    await expect.poll(() => canvas.evaluate((el: HTMLCanvasElement) => el.width)).toBe(240);

    for (let tab = 0; tab < 4; tab++) await page.keyboard.press('Tab');
    await expect(selection).toBeFocused();
    await expect(selection).toHaveCSS('outline-style', 'solid');
    await expect(selection).toHaveAccessibleDescription(/Enter/);
    await assertNoHorizontalOverflow(page);
    await assertWcagAA(page, `320px / Klavyeyle görsel düzenleme (${colorScheme})`);

    const preview = () => canvas.evaluate((el: HTMLCanvasElement) => el.toDataURL());
    const unselected = await preview();
    await page.keyboard.press('Enter');
    await expect.poll(preview).not.toBe(unselected);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await expect.poll(preview).toBe(unselected);

    await page.keyboard.press('Enter');
    await expect.poll(preview).not.toBe(unselected);
    const initial = await preview();
    await page.keyboard.press('ArrowRight');
    await expect.poll(preview).not.toBe(initial);
    const moved = await preview();
    await page.keyboard.press('Shift+ArrowDown');
    await expect.poll(preview).not.toBe(moved);
    await page.keyboard.press('Enter');
    await expect(dialog.getByText('1 alan gizlenecek')).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(dialog.getByText('Klavye ile alan seçme')).toBeFocused();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Kaydet' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(editor).toBeFocused();

    const masked = await samplePixels();
    expect(masked[0]).toEqual(masked[1]);
    expect(masked.slice(2)).toEqual(original.slice(2));
  });
}

test('aynı anda eklenen üç görselde uyarı çıkmaz; paket özeti bulunan kategorileri sayar ve not değişince kontrol yenilenir', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await page.locator('input[type="file"][accept*=".har"]').setInputFiles(
    ['a.png', 'b.png', 'c.png'].map((name) => ({ name, mimeType: 'image/png', buffer: png })),
  );
  await expect(page.getByText('Ekran görüntüleri (3)')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  // Pakette yalnızca görsel ve ortam var
  await expect(page.getByRole('complementary', { name: 'Paket özeti' })).toContainText('2/2 kategori');

  const steps = page.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
  await steps.getByRole('button', { name: /Kontrol Et/ }).click();
  await steps.getByRole('button', { name: /Bulgu Kaydı/ }).click();
  await expect(steps.getByRole('button', { name: /Kontrol Et.*tamamlandı/ })).toBeVisible();
  await steps.getByRole('button', { name: /Yakala/ }).click();
  await page.getByRole('textbox', { name: /Kısa notun/ }).fill('Müşteri adı ekranda göründü');
  await steps.getByRole('button', { name: /Bulgu Kaydı/ }).click();
  await expect(steps.getByRole('button', { name: /Kontrol Et.*kapsam değişti/ })).toBeVisible();
});

test('geç yüklenen ekranlar açılıştan sonra tıklamadan önce hazırlanır', async ({ page }) => {
  const prepared = page.waitForRequest(/\/assets\/SettingsView-.*\.js/);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Örnek vakayla dene' })).toBeVisible();
  await prepared;
});

test('geç yüklenen ekran indirilemezse uygulama çökmez; kanıt korunur ve yeniden denenebilir', async ({ page }) => {
  const chunks = /\/assets\/(SettingsView|GuideModal)-.*\.js/;
  await page.setViewportSize({ width: 320, height: 780 });
  await page.route(chunks, (route) => route.abort());
  await page.goto('/');
  await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
  await page.getByRole('button', { name: 'Ayarlar' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Ayarlar yüklenemedi');
  await assertNoHorizontalOverflow(page);
  await assertWcagAA(page, '320px / Ayarlar yüklenemedi');

  await page.unroute(chunks);
  await alert.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByRole('heading', { name: 'Ayarlar', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: /Teste dön/ }).click();
  await expect(page.getByRole('navigation', { name: 'Bulgu kaydı adımları' })).toBeVisible();
});

test.describe('Canlı LLM ekran görüntüsü rızası: 320px Reflow & Light/Dark WCAG AA', () => {
  for (const width of [320, 420]) {
    test(`${width}px: anahtar yokken gizli; anahtar girilince onay kutusu + uyarı Light & Dark 0 WCAG ihlali ve 0 taşma verir`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 840 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();

      // OpenAI seç, anahtar girmeden Adım 3'e git -> onay kutusu gizli olmalı
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await page.locator('#pref-llm-provider').selectOption('openai');
      const providerUrl = 'https://ai.e2e.test';
      await page.locator('#pref-llm-endpoint').fill(providerUrl);
      let connectionTests = 0;
      await page.route(`${providerUrl}/**`, async (route) => {
        const headers = {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Allow-Methods': 'POST, OPTIONS',
        };
        const request = route.request();
        if (request.method() === 'OPTIONS') {
          await route.fulfill({ status: 204, headers });
          return;
        }
        expect(request.method()).toBe('POST');
        expect(request.postDataJSON()).toEqual({
          model: expect.any(String),
          messages: [{ role: 'user', content: 'Yalnızca OK yaz.' }],
        });
        connectionTests++;
        await route.fulfill({ status: 200, headers, json: {} });
      });
      await page.getByRole('button', { name: /Teste dön/i }).click();
      await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
      await expect(page.getByRole('button', { name: /Ayarlar'dan API anahtarı gir/i })).toBeVisible();
      await expect(page.getByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).toHaveCount(0);

      // Oturumluk sentetik anahtarı kanıtsız test et, aynı bulguya dön
      await page.getByRole('button', { name: /Ayarlar'dan API anahtarı gir/i }).click();
      const syntheticKey = ['test', 'session', 'llm', 'value'].join('-');
      const keyField = page.locator('#pref-llm-api-key');
      await expect(keyField).toBeFocused();
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${width}px / AI bağlantı ayarı`);
      await keyField.fill(syntheticKey);
      await page.getByRole('button', { name: 'Bağlantıyı test et' }).click();
      await expect(page.getByRole('heading', { name: 'Bulgu kaydı' })).toBeFocused();
      expect(connectionTests).toBe(1);

      // Varsayılan işaretsiz; işaretlenince uyarı + Alan gizle görünür (Light)
      const consent = page.getByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' });
      await expect(consent).toBeVisible();
      await expect(consent).not.toBeChecked();
      await consent.check();
      await expect(
        page.getByText('Görselde gizlenen alan yok; okunur veriler gönderilebilir.'),
      ).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${width}px / Canlı LLM Görsel Rızası (Light)`);

      // Koyu temada da 0 WCAG AA ihlali ve 0 taşma
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await page.getByRole('switch', { name: 'Koyu tema' }).click();
      await page.getByRole('button', { name: /Teste dön/i }).click();
      await expect(consent).toBeChecked();
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${width}px / Canlı LLM Görsel Rızası (Dark)`);
    });
  }
});

test.describe('Hedefe bağlı AI oturum anahtarı: yeniden doğrulama, akış koruma ve sayfa yenileme', () => {
  test('hedef değişimi ve sayfa yenileme yeni anahtar ister; özet/bulgu akışı düzenlemeleri korur', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();

    const hitsA: string[] = [];
    const hitsB: string[] = [];
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
    };

    await page.route('https://ai-target-a.e2e.test/**', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      hitsA.push(route.request().url());
      await route.fulfill({ status: 200, headers: corsHeaders, json: {} });
    });

    await page.route('https://ai-target-b.e2e.test/**', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: corsHeaders });
        return;
      }
      hitsB.push(route.request().url());
      const auth = route.request().headers()['authorization'] ?? '';
      if (auth.includes('bad-b')) {
        await route.fulfill({ status: 401, headers: corsHeaders, json: { error: 'unauthorized' } });
        return;
      }
      await route.fulfill({ status: 200, headers: corsHeaders, json: {} });
    });

    // 1. Hedef A bağlantısını doğrula ("Anahtarı kaydet" düğmesi olmamalı)
    await page.getByRole('button', { name: 'Ayarlar' }).click();
    await expect(page.getByRole('button', { name: 'Anahtarı kaydet' })).toHaveCount(0);
    await page.locator('#pref-llm-provider').selectOption('openai-compatible');
    await page.locator('#pref-llm-endpoint').fill('https://ai-target-a.e2e.test/v1');
    await page.locator('#pref-llm-model').fill('model-v1');
    const keyA = ['e2e', 'web', 'key', 'a'].join('-');
    await page.locator('#pref-llm-api-key').fill(keyA);
    await page.getByRole('button', { name: 'Bağlantıyı test et' }).click();
    await expect(page.getByText(/Oturumda aktif/)).toBeVisible();
    expect(hitsA).toHaveLength(1);

    // Model değişikliği yeniden doğrulama istemez
    await page.locator('#pref-llm-model').fill('model-v2');
    await expect(page.getByText(/Oturumda aktif/)).toBeVisible();

    // 2. Hedef B'ye geçince hazır durumu düşer; B başarısız olsa da A korunur
    await page.locator('#pref-llm-endpoint').fill('https://ai-target-b.e2e.test/v1');
    await expect(page.getByText(/Oturumda aktif/)).toHaveCount(0);
    await page.locator('#pref-llm-api-key').fill(['e2e', 'bad', 'b'].join('-'));
    await page.getByRole('button', { name: 'Bağlantıyı test et' }).click();
    await expect(page.getByRole('group', { name: 'AI bağlantı testi' }).getByRole('alert')).toBeVisible();

    // A'ya dönünce A hâlâ aktif, sonra tekrar B'ye geçip akıştan bağlan
    await page.locator('#pref-llm-endpoint').fill('https://ai-target-a.e2e.test/v1');
    await expect(page.getByText(/Oturumda aktif/)).toBeVisible();
    await page.locator('#pref-llm-endpoint').fill('https://ai-target-b.e2e.test/v1');
    await page.getByRole('button', { name: /Teste dön/i }).click();

    // Adım 1 seçimi & Adım 3 düzenlemeleri ve özet başlığı
    await page.getByRole('checkbox', { name: /Ağ.*konsol hataları/i }).uncheck();
    await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    await page.getByLabel('Gerçekleşen').fill('E2E özel gerçekleşen metin.');
    await page.getByRole('button', { name: 'Adımları düzenle' }).click();
    await page.getByRole('dialog').getByLabel('Yeniden üretme adımları').fill('E2E özel adım 1');
    await page.getByRole('button', { name: 'Adımları kaydet' }).click();
    await page.getByRole('button', { name: 'Kanıtı göster' }).click();
    await page.getByRole('button', { name: 'Oturum özeti' }).click();
    await page.getByLabel('Oturum hedefi').fill('E2E özel oturum hedefi');

    // B hedefine dış istek atılmadan Özet kartındaki bağlantıdan Ayarlar'a git
    const prevBHits = hitsB.length;
    await page.getByRole('button', { name: /Ayarlar'dan API anahtarı gir/i }).last().click();
    await page.locator('#pref-llm-api-key').fill(['e2e', 'good', 'b'].join('-'));
    await page.getByRole('button', { name: 'Bağlantıyı test et' }).click();

    // Dönüş: Adım 3, bulgu, özel adım, özel özet başlığı korunur; otomatik üretim olmaz
    await expect(page.getByRole('heading', { name: 'Bulgu kaydı' })).toBeVisible();
    await expect(page.getByLabel('Gerçekleşen', { exact: true })).toHaveValue('E2E özel gerçekleşen metin.');
    await expect(page.getByText('E2E özel adım 1')).toBeVisible();
    await expect(page.getByLabel('Oturum hedefi', { exact: true })).toHaveValue('E2E özel oturum hedefi');
    await expect(page.getByRole('button', { name: 'AI ile geliştir' })).toBeEnabled();
    await expect(page.getByRole('checkbox', { name: 'Ekran görüntüsünü de gönder' })).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Özet oluştur' })).toBeEnabled();
    expect(hitsB.length).toBe(prevBHits + 1);

    // Kanıt seçiminin korunduğunu doğrula
    await page.getByRole('button', { name: /Yakala/ }).first().click();
    await expect(page.getByRole('checkbox', { name: /Ağ.*konsol hataları/i })).not.toBeChecked();

    // Sayfa yenileme RAM'deki anahtarı sıfırlar -> yeniden doğrulama gerekir; bulgu ve kanıt seçimi ise geri gelir
    await page.reload();
    await expect(page.getByText('Son yakalanan bulgu geri yüklendi')).toBeVisible();
    await page.getByRole('button', { name: /Yakala/ }).first().click();
    await expect(page.getByRole('checkbox', { name: /Ağ.*konsol hataları/i })).not.toBeChecked();
    await page.getByRole('banner').getByRole('button', { name: 'Ayarlar' }).click();
    await expect(page.locator('#pref-llm-endpoint')).toHaveValue('https://ai-target-b.e2e.test/v1');
    await expect(page.getByText(/Oturumda aktif/)).toHaveCount(0);
  });
});

test.describe('Sağlayıcı başına AI adresi ve modeli', () => {
  test('Azure → Anthropic → Azure geçişinde adres ve dağıtım adı geri gelir, yenilemeden sonra da kalır', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Ayarlar' }).click();
    const provider = page.locator('#pref-llm-provider');
    const endpoint = page.locator('#pref-llm-endpoint');
    const model = page.locator('#pref-llm-model');
    const azureUrl = 'https://kurum.openai.azure.com';

    await provider.selectOption('azure-openai');
    await endpoint.fill(azureUrl);
    await model.fill('qa-prod');
    await provider.selectOption('anthropic');
    await expect(endpoint).toHaveValue('');
    await expect(model).toHaveValue('claude-sonnet-5-5');

    await provider.selectOption('azure-openai');
    await expect(endpoint).toHaveValue(azureUrl);
    await expect(model).toHaveValue('qa-prod');

    await provider.selectOption('anthropic');
    await page.reload();
    await page.getByRole('button', { name: 'Ayarlar' }).click();
    await expect(provider).toHaveValue('anthropic');
    await provider.selectOption('azure-openai');
    await expect(endpoint).toHaveValue(azureUrl);
    await expect(model).toHaveValue('qa-prod');
  });
});

test.describe('Web: açık bulgu sayfa yenilemesinden sonra geri gelir', () => {
  test('düzenlenen başlık ve adım yenilemede korunur; Yeni kayıt sonrası boş başlanır', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await page.getByRole('contentinfo').getByRole('button', { name: 'Kontrol Et' }).click();
    await page.getByRole('button', { name: 'Bulgu kaydını hazırla' }).click();
    const title = page.getByLabel('Bulgu başlığı', { exact: true });
    await title.fill('Ödeme özeti toplamı göstermiyor');
    // Yazma eşzamansızdır: yenilemeden önce düzenlemenin IndexedDB'ye ulaştığını bekle
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            new Promise<string | null>((resolve) => {
              const open = indexedDB.open('qa_copilot_web_findings', 1);
              open.onsuccess = () => {
                const db = open.result;
                const get = db.transaction('kv', 'readonly').objectStore('kv').get('latest_finding_review_v1');
                get.onsuccess = () => {
                  resolve((get.result as { title?: string } | undefined)?.title ?? null);
                  db.close();
                };
                get.onerror = () => resolve(null);
              };
              open.onerror = () => resolve(null);
            }),
        ),
      )
      .toBe('Ödeme özeti toplamı göstermiyor');

    await page.reload();
    await expect(page.getByText('Son yakalanan bulgu geri yüklendi')).toBeVisible();
    await expect(page.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue('Ödeme özeti toplamı göstermiyor');

    await page.getByRole('button', { name: 'Yeni kayıt' }).click();
    await page.getByRole('alertdialog', { name: /Yeni kayıt başlatılsın mı/ }).getByRole('button', { name: 'Sil ve yeni kayıt' }).click();
    await expect(page.getByRole('button', { name: 'Örnek vakayla dene' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Örnek vakayla dene' })).toBeVisible();
    await expect(page.getByText('Son yakalanan bulgu geri yüklendi')).toHaveCount(0);
  });
});

test.describe('Web: kaydedilemeyen bulguda sayfa kapatma uyarısı', () => {
  async function closeAndCollectDialogs(page: import('@playwright/test').Page): Promise<string[]> {
    const dialogs: string[] = [];
    page.on('dialog', (dialog) => {
      dialogs.push(dialog.type());
      void dialog.accept();
    });
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => page.isClosed()).toBe(true);
    return dialogs;
  }

  test('IndexedDB açılamazsa açık bulgu kapatılırken tarayıcı onay ister', async ({ page }) => {
    await page.addInitScript(() => {
      // Gizli pencere / kota: depo açılamaz
      Object.defineProperty(window.indexedDB, 'open', {
        value: () => {
          throw new DOMException('Depolama kapalı', 'InvalidStateError');
        },
      });
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /kaydedilemedi\./ })).toBeVisible();
    expect(await closeAndCollectDialogs(page)).toEqual(['beforeunload']);
  });

  test('negatif: bulgu kaydedilebiliyorsa kapatırken onay istenmez', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await closeAndCollectDialogs(page)).toEqual([]);
  });
});

test.describe('Uygulama içi Kullanım kılavuzu (GuideModal): 320px/420px Light & Dark WCAG AA', () => {
  for (const width of [320, 420]) {
    test(`${width}px: Kılavuz modalı açılır, 0 taşma ve Light/Dark 0 WCAG AA ihlali verir, Escape odağı geri verir`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 840 });
      await page.goto('/');

      const guideBtn = page.getByRole('button', { name: 'Kullanım kılavuzu' });
      await guideBtn.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Kullanım kılavuzu' })).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${width}px / Kullanım kılavuzu (Light)`);

      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(guideBtn).toBeFocused();

      // Koyu temada Ayarlar içinden de açılıp WCAG AA doğrulanır
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await page.getByRole('switch', { name: 'Koyu tema' }).click();
      await page.locator('main').getByRole('button', { name: 'Kullanım kılavuzu' }).click();
      await expect(dialog).toBeVisible();
      await assertNoHorizontalOverflow(page);
      await assertWcagAA(page, `${width}px / Kullanım kılavuzu (Dark)`);

      await page.getByRole('button', { name: 'Anladım' }).click();
      await expect(dialog).toHaveCount(0);
    });
  }
});
