import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from './test.js';

/**
 * Düzen (layout) kapıları: piksel karşılaştırması yerine ÖLÇÜM yapar; bu yüzden işletim sistemi/font render farkından
 * etkilenmez ve CI'da çalışır. Tasarım analizinden (420px Side Panel) çıkan somut sorunları korur.
 */

async function openJiraExport(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
  await page.getByRole('button', { name: 'Ayarlar' }).click();
  await page.getByRole('button', { name: "Jira'yı bağla" }).click();
  await page.locator('#pref-jira-url').fill('https://jira.example.test');
  await page.getByRole('button', { name: /Teste dön/i }).click();
  await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click(); // Jira geçişi Adım 3'tedir
  await page.getByRole('button', { name: /Jira'ya aktar/i }).click();
  await expect(page.getByRole('heading', { name: "Jira'ya aktar" })).toBeVisible();
}

const box = async (loc: import('@playwright/test').Locator) => {
  const b = await loc.boundingBox();
  if (!b) throw new Error('öğe görünür değil');
  return b;
};

test.describe('420px Side Panel düzeni', () => {
  test.use({ viewport: { width: 420, height: 780 } });

  test('dar ekranda (rehber paneli yok) adım satırı görünür kalır', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('.qc-steps-hint')).toBeVisible();
  });

  test('Jira footer: en fazla 2 eylem, hiçbiri 3 satıra kırılmaz; bağlan bağlantısı sayfa içinde', async ({ page }) => {
    await openJiraExport(page);
    const footer = page.locator('.qc-footer');
    const actions = footer.locator('button, a');
    expect(await actions.count(), 'footer: 1 birincil + 1 ikincil (AGENTS.md §4.1/§4.4)').toBeLessThanOrEqual(2);
    for (const el of await actions.all()) {
      expect((await box(el)).height, 'footer eylemi çok satıra kırılmamalı').toBeLessThanOrEqual(44);
    }
    // PAT yokken doğrudan aktarım yolu sayfa içinde, Ayarlar'a götüren bağlantı olarak durur
    const connect = page.locator('main').getByRole('button', { name: /Ayarlar.*bağlan|bağlan/i });
    await expect(connect).toBeVisible();
    await connect.click();
    await expect(page.getByRole('heading', { name: 'Ayarlar' })).toBeVisible();
  });

  test('Toast: sabit footer üzerine binmez ve ekran dışına taşmaz', async ({ page }) => {
    await openJiraExport(page);
    await page.evaluate(() => {
      const region = document.querySelector('.qc-toast-region')!;
      region.innerHTML = '<div class="qc-toast">Uzunca bir bildirim metni örneği burada görünür</div>';
    });
    const toast = await box(page.locator('.qc-toast'));
    const footer = await box(page.locator('.qc-footer'));
    expect(toast.y + toast.height, 'toast footerın üstünde kalmalı').toBeLessThanOrEqual(footer.y);
    expect(toast.x).toBeGreaterThanOrEqual(0);
    expect(toast.x + toast.width).toBeLessThanOrEqual(420);
  });

  test('Dokunma hedefleri: link-buton, segmentli kontrol ve stepper öğeleri en az 32px yüksek', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    for (const el of await page.locator('.qc-link-btn, .qc-step-item').all()) {
      expect((await box(el)).height, await el.innerText()).toBeGreaterThanOrEqual(32);
    }
    await page.getByRole('button', { name: 'Bulgu Kaydı', exact: false }).first().click();
    await page.getByRole('button', { name: /^Biçim ve yazım tonu/ }).click(); // ton seçimi bu katlanır bölümün içinde
    const seg = page.locator('.qc-seg button');
    expect(await seg.count()).toBeGreaterThan(0);
    for (const el of await seg.all()) expect((await box(el)).height).toBeGreaterThanOrEqual(32);
  });

  test('Stepper: tamamlanma konumdan ayrıdır; atlanan Kontrol Et "tamamlandı" sayılmaz (yalnızca renk/ikon değil)', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    // Adım 2 görülmeden doğrudan Bulgu Kaydı'na atla
    await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    await expect(page.getByRole('button', { name: /Yakala.*tamamlandı/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Kontrol Et.*tamamlandı/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Kontrol Et.*henüz kontrol edilmedi/ })).toBeVisible();
    // Adım 2'yi gör ve ilerle: artık tamamlandı
    await page.getByRole('button', { name: /Kontrol Et/ }).first().click();
    await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
    await expect(page.getByRole('button', { name: /Kontrol Et.*tamamlandı/ })).toBeVisible();
  });
});

test.describe('Koyu tema metin hiyerarşisi', () => {
  test.use({ colorScheme: 'dark', viewport: { width: 420, height: 780 } });

  test('--text-muted, --text-secondary ile aynı değildir ve ≥ 4.5:1 kontrast verir', async ({ page }) => {
    await page.goto('/');
    const v = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      const g = (n: string) => cs.getPropertyValue(n).trim();
      return { secondary: g('--text-secondary'), muted: g('--text-muted'), surface: g('--bg-surface'), subtle: g('--bg-subtle') };
    });
    expect(v.muted).not.toBe(v.secondary);
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (a: string, b: string) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi! + 0.05) / (lo! + 0.05);
    };
    expect(contrast(v.muted, v.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v.muted, v.subtle)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(v.secondary, v.surface)).toBeGreaterThan(contrast(v.muted, v.surface)); // hiyerarşi: secondary daha belirgin
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`çift halkalı odak (focus-ring vs focus-ring-gap) ${scheme} temada ≥ 7:1 kontrast verir`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/');
      const ring = await page.evaluate(() => {
        const cs = getComputedStyle(document.documentElement);
        return {
          ring: cs.getPropertyValue('--focus-ring').trim(),
          gap: cs.getPropertyValue('--focus-ring-gap').trim(),
        };
      });
      const lum = (hex: string) => {
        const [r, g, b] = [1, 3, 5]
          .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
          .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
      };
      const [hi, lo] = [lum(ring.ring), lum(ring.gap)].sort((a, b) => b - a);
      expect((hi! + 0.05) / (lo! + 0.05)).toBeGreaterThanOrEqual(7);
    });
  }
});

test.describe('1280px Masaüstü düzeni ve hiza rayı', () => {
  test.use({ viewport: { width: 1280, height: 840 } });

  test('ilk açılış iki kolonlu düzenle görünür ve üst bar + ana başlık aynı sol eksende hizalanır', async ({ page }) => {
    await page.goto('/');
    const mainCol = await box(page.locator('.qc-onboarding-main'));
    const asideCol = await box(page.locator('.qc-onboarding-aside'));
    expect(asideCol.x, 'sağ rehber paneli ana bırakma alanının sağında olmalı').toBeGreaterThan(mainCol.x + 200);
    expect(Math.abs(asideCol.y - mainCol.y), 'iki kolon aynı üst hizada başlamalı').toBeLessThanOrEqual(4);

    const brand = await box(page.locator('.qc-brand'));
    const heading = await box(page.getByRole('heading', { name: 'Yeni bulgu kaydı oluştur' }));
    expect(Math.abs(brand.x - heading.x), 'marka ve ana başlık aynı sol rayda olmalı').toBeLessThanOrEqual(2);
  });

  test('sağ rehber paneli adımları anlatırken ana kolondaki tekrar eden adım satırı gizlenir', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('complementary', { name: 'Bulgu akışı' })).toBeVisible();
    await expect(page.locator('.qc-steps-hint')).toBeHidden();
  });

  test('aktif akışta üst bar, stepper ve sayfa başlığı aynı sol raydadır; Paket özeti görünürdür', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();

    const brand = await box(page.locator('.qc-brand'));
    const stepper = await box(page.locator('.qc-stepper-inner'));
    const heading = await box(page.getByRole('heading', { name: 'Pakete dahil edilecek kanıtları seç' }));
    expect(Math.abs(brand.x - stepper.x), 'marka ve stepper aynı sol rayda olmalı').toBeLessThanOrEqual(2);
    expect(Math.abs(brand.x - heading.x), 'marka ve adım başlığı aynı sol rayda olmalı').toBeLessThanOrEqual(2);
    await expect(page.getByRole('complementary', { name: 'Paket özeti' })).toBeVisible();
  });
});

test('320px karşılama ekranında dosya seçici klavyeyle açılır ve bırakılan kanıt alınır', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await page.goto('/');
  const picker = page.getByRole('button', { name: 'Dosya seç', exact: true });
  const sample = page.getByRole('button', { name: 'Örnek vakayla dene' });
  await expect(picker.locator('.qc-btn-primary')).toBeVisible();
  await expect(page.locator('main .qc-btn-primary')).toHaveCount(1);
  expect((await box(picker)).y).toBeLessThan((await box(sample)).y);
  await expect(sample).toBeInViewport();
  const chooser = page.waitForEvent('filechooser');
  await picker.press('Enter');
  const fileChooser = await chooser;
  expect(fileChooser.isMultiple()).toBe(true);
  await fileChooser.setFiles([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  const dataTransfer = await page.evaluateHandle(() => {
    const entries = [{
      request: { method: 'POST', url: 'https://shop.example.test/api/payment' },
      response: { status: 503 },
    }];
    const transfer = new DataTransfer();
    transfer.items.add(new File([JSON.stringify({ log: { entries } })], 'odeme.har', { type: 'application/json' }));
    return transfer;
  });
  await picker.dispatchEvent('dragover', { dataTransfer });
  await expect(picker).toHaveAccessibleDescription(/Eklemek için dosyayı bırak/);
  await picker.dispatchEvent('drop', { dataTransfer });
  await expect(page.getByRole('heading', { name: 'Pakete dahil edilecek kanıtları seç' })).toBeVisible();
  await expect(page.getByText('1 hata yakalandı')).toBeVisible();
});

test.describe('Bulgu kaydı ekranı: hizalama ve ölçek (320–1280px)', () => {
  for (const width of [320, 360, 420, 768, 1280]) {
    test(`${width}px: biçim seçenekleri aynı hizada, sayaçlar eşit, hiçbir şey taşmaz ve görsel kartın içinde kalır`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: /Bulgu kaydını hazırla|Kontrol Et/ }).first().click();
      await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
      await expect(page.getByRole('heading', { name: 'Bulgu kaydı' })).toBeVisible();
      await page.getByRole('button', { name: 'Kanıtı göster' }).click();
      await expect(page.getByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toBeVisible();
      await page.getByRole('button', { name: /^Biçim ve yazım tonu/ }).click();

      const problems = await page.evaluate(() => {
        const out: string[] = [];
        for (const group of document.querySelectorAll('#format-section-body .qc-seg')) {
          const opts = [...group.querySelectorAll('button')];
          const name = group.getAttribute('aria-label');
          if (new Set(opts.map((b) => Math.round(b.getBoundingClientRect().top))).size > 1) out.push(`${name}: seçenekler aynı satırda değil`);
          if (new Set(opts.map((b) => Math.round(b.getBoundingClientRect().height))).size > 1) out.push(`${name}: seçenekler farklı yükseklikte`);
          for (const b of opts) if (b.scrollWidth > b.clientWidth + 1) out.push(`${name}: seçenek kırpılıyor: ${b.textContent}`);
          const g = group.getBoundingClientRect();
          const card = group.closest('.qc-card')!.getBoundingClientRect();
          if (g.right > card.right + 0.5) out.push(`${name}: karttan taşıyor`);
        }
        // Biçim ve ton satırları her genişlikte aynı düzende: etiket üstte, seçenekler altta, ortak sol kenar
        const rows = [...document.querySelectorAll('#format-section-body .qc-report-tools')].map((row) => ({
          label: row.querySelector('.qc-report-tools-label')!.getBoundingClientRect(),
          seg: row.querySelector('.qc-seg')!.getBoundingClientRect(),
        }));
        if (rows.length !== 2) out.push(`biçim paneli satır sayısı ${rows.length}`);
        for (const r of rows) if (r.seg.top < r.label.bottom - 0.5) out.push('seçenekler etiketin altında değil');
        if (new Set(rows.flatMap((r) => [Math.round(r.label.left), Math.round(r.seg.left)])).size > 1) out.push('biçim ve ton satırları ortak sol kenarda değil');
        const facts = [...document.querySelectorAll('.qc-facts li')];
        for (const f of facts) {
          for (const s of f.querySelectorAll('span')) {
            if (s.scrollWidth > s.clientWidth + 1) out.push(`sayaç etiketi kırpılıyor: ${s.textContent}`);
          }
        }
        const fig = document.querySelector('.qc-evidence-figure')!.getBoundingClientRect();
        const img = document.querySelector('.qc-evidence-img')!.getBoundingClientRect();
        if (img.right > fig.right + 0.5 || img.left < fig.left - 0.5) out.push('görsel kartından taşıyor');
        const card = document.querySelector('.qc-evidence')!.getBoundingClientRect();
        if (fig.right > card.right || fig.left < card.left) out.push('görsel çerçevesi karttan taşıyor');
        const nodes = [...document.querySelectorAll('.qc-timeline-node')].map((n) => Math.round(n.getBoundingClientRect().left));
        if (new Set(nodes).size > 1) out.push('zaman çizgisi düğümleri aynı eksende değil');
        const times = [...document.querySelectorAll('.qc-timeline-time')].map((n) => Math.round(n.getBoundingClientRect().left));
        if (new Set(times).size > 1) out.push('saat sütunu hizasız');
        for (const n of document.querySelectorAll('.qc-timeline-node')) {
          const r = n.getBoundingClientRect();
          const icon = n.querySelector('svg')?.getBoundingClientRect();
          if (!icon) out.push('zaman çizgisi düğümünde simge yok');
          else if (Math.abs(icon.left + icon.width / 2 - (r.left + r.width / 2)) > 1 || Math.abs(icon.top + icon.height / 2 - (r.top + r.height / 2)) > 1) out.push('düğüm simgesi ortalı değil');
          if (Math.round(r.width) !== 20 || Math.round(r.height) !== 20) out.push(`düğüm 20px değil: ${r.width}x${r.height}`);
        }
        const chips = [...document.querySelectorAll('.qc-timeline')].flatMap(() => [...(document.querySelector('[aria-label="Olay türüne göre süz"]')?.querySelectorAll('button') ?? [])]);
        if (new Set(chips.map((c) => Math.round(c.getBoundingClientRect().height))).size > 1) out.push('süzgeç düğmeleri farklı yükseklikte');
        for (const c of chips) if (c.scrollWidth > c.clientWidth + 1) out.push(`süzgeç düğmesi kırpılıyor: ${c.textContent}`);
        if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('yatay taşma');
        return out;
      });
      expect(problems).toEqual([]);

      // Kopyalanacak metin istenince ayrı açılır; seçili biçimi (Markdown) gösterir
      await page.getByRole('button', { name: 'Kopyalanacak metni göster' }).click();
      await expect(page.getByRole('region', { name: 'Kopyalanacak metin' })).toContainText('# [WEB]');

      // Kanıt kartından görsel gizleme açılır ve Escape ile kapanır (odak yönetimi BlurModal testlerinde)
      await page.getByRole('button', { name: 'Görseli düzenle' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }
});

test.describe('Üst çubuk eylemleri: anlamlı hedef boyutu (320–1280px)', () => {
  for (const width of [320, 360, 420, 768, 1280]) {
    test(`${width}px: Yeni kayıt / Kılavuz / Ayarlar rahat hedef ve okunur ikon, taşma yok`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const minTarget = width < 360 ? 32 : 40; // 320px'te yatay sığma için 32px (WCAG 2.5.8 ≥ 24px)
      const minIcon = width < 360 ? 18 : 20;
      const check = async (label: string) => {
        const actions = page.locator('.qc-header-actions .qc-btn-collapse');
        expect(await actions.count(), `${label}: üst çubukta eylem var`).toBeGreaterThan(0);
        for (const el of await actions.all()) {
          const name = (await el.getAttribute('aria-label')) ?? '?';
          const b = await box(el);
          expect(b.height, `${label} · ${name} yüksekliği @ ${width}px`).toBeGreaterThanOrEqual(minTarget);
          if (width < 560) expect(b.width, `${label} · ${name} genişliği @ ${width}px`).toBeGreaterThanOrEqual(minTarget);
          const icon = await box(el.locator('svg').first());
          expect(icon.width, `${label} · ${name} ikonu @ ${width}px`).toBeGreaterThanOrEqual(minIcon);
          expect(b.x, `${name} ekran dışında`).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width, `${name} ekran dışında`).toBeLessThanOrEqual(width);
        }
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${label}: yatay taşma`).toBeLessThanOrEqual(0);
      };
      await page.goto('/');
      await check('ilk açılış');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await check('bulgu kaydı (Yeni kayıt görünür)');
    });
  }
});

test.describe('Tüm ekranlar: taşma ve düğme etiketi taraması (320–1280px)', () => {
  const widths = [320, 360, 420, 768, 1280];
  for (const width of widths) {
    test(`${width}px: hiçbir ekranda yatay taşma, kırılan ya da kırpılan düğme/sekme/başlık yok`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const sweep = async (label: string) => {
        await page.waitForTimeout(120);
        const problems = await page.evaluate(() => {
          const out: string[] = [];
          if (document.documentElement.scrollWidth > document.documentElement.clientWidth) out.push('yatay taşma');
          const sel = '.qc-btn, .qc-seg button, .qc-tab, .qc-step-item, .qc-header .qc-brand, .qc-footer *, .qc-pill';
          for (const el of document.querySelectorAll(sel)) {
            if (!(el as HTMLElement).offsetParent && getComputedStyle(el).position !== 'fixed') continue;
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            for (let n = walker.nextNode(); n; n = walker.nextNode()) {
              const text = n.textContent?.trim();
              if (!text) continue;
              const range = document.createRange();
              range.selectNodeContents(n);
              const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
              if (tops.size > 1) out.push(`satır kırılıyor: "${text.slice(0, 28)}"`);
            }
            if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow === 'visible') {
              out.push(`içerik taşıyor: ${el.className} "${(el.textContent ?? '').trim().slice(0, 24)}"`);
            }
          }
          return out;
        });
        expect(problems, `${label} @ ${width}px`).toEqual([]);
      };

      await page.goto('/');
      await sweep('ilk açılış');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await sweep('adım 1');
      await page.getByRole('button', { name: /Kontrol Et/ }).first().click();
      await sweep('adım 2');
      await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
      await sweep('adım 3');
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await sweep('ayarlar');
      await page.getByRole('button', { name: "Jira'yı bağla" }).click();
      await page.locator('#pref-jira-url').fill('https://jira.example.test');
      await sweep('ayarlar (Jira açık)');
      await page.getByRole('button', { name: /Teste dön/i }).click();
      await page.getByRole('button', { name: /Jira'ya aktar/i }).click();
      await sweep('Jira aktarımı');
    });
  }

  for (const width of [320, 420, 1280]) {
    test(`${width}px: Takip edilen servisler kartı taşmaz, satırlar ve hedefler ölçüde kalır`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await page.getByRole('switch', { name: 'Yalnızca seçtiğim servisleri izle' }).click();
      const input = page.getByLabel('Servis adresi');
      const longPattern = `cok-uzun-bir-alan-adi-${'x'.repeat(60)}.kurum.internal/v1/odeme/uzun/yol`;
      for (const pattern of ['api.kurum.com', '/graphql', longPattern]) {
        await input.fill(pattern);
        await input.press('Enter');
      }

      const list = page.getByRole('list', { name: 'Takip edilen adresler' });
      await expect(list.getByRole('listitem')).toHaveCount(3);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `Takip edilen servisler @ ${width}px yatay taşma`).toBeLessThanOrEqual(0);

      const card = page.locator('.qc-card', { has: page.getByRole('switch', { name: 'Yalnızca seçtiğim servisleri izle' }) });
      const cardBox = await box(card);
      for (const item of await list.getByRole('listitem').all()) {
        const b = await box(item);
        expect(b.x + b.width, `liste satırı kartın içinde kalmalı @ ${width}px`).toBeLessThanOrEqual(cardBox.x + cardBox.width + 0.5);
        expect(b.height).toBeGreaterThanOrEqual(32);
      }
      for (const btn of await list.getByRole('button').all()) {
        const b = await box(btn);
        expect(b.width, `kaldır düğmesi dokunma hedefi @ ${width}px`).toBeGreaterThanOrEqual(32);
        expect(b.height).toBeGreaterThanOrEqual(32);
      }
      // Giriş ve Ekle düğmesi aynı satırda ve aynı yükseklik hizasında
      const add = card.getByRole('button', { name: /Ekle/ });
      const inputBox = await box(input);
      const addBox = await box(add);
      expect(Math.abs(inputBox.y - addBox.y), `Ekle düğmesi girişle hizalı @ ${width}px`).toBeLessThanOrEqual(2);
      expect(addBox.x + addBox.width).toBeLessThanOrEqual(width);
    });
  }

  /*
   * Gönderilirken "Jira kaydı oluştur" devre dışı kalır ve imleç hâlâ üzerindedir. Genel `.qc-btn:hover`
   * zemini açık griye çeviriyordu: beyaz yazı 1,14:1 (açık), koyu temada 1:1 ile kayboluyordu.
   */
  for (const scheme of ['light', 'dark'] as const) {
    test(`${scheme}: devre dışı Jira footer düğmeleri üzerine gelince zeminini korur, metin okunur kalır`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 420, height: 900 });
      await page.route('https://jira.example.test/**', (route) => route.fulfill({
        status: route.request().method() === 'OPTIONS' ? 204 : 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-Atlassian-Token',
        },
        ...(route.request().method() === 'OPTIONS' ? {} : { json: [] }),
      }));
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await page.getByRole('button', { name: "Jira'yı bağla" }).click();
      await page.locator('#pref-jira-url').fill('https://jira.example.test');
      await page.locator('#pref-jira-pat').fill(['test', 'session', 'jira', 'token'].join('-'));
      await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
      await page.getByRole('button', { name: /Teste dön/i }).click();
      await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
      await page.getByRole('button', { name: /Jira'ya aktar/i }).click();

      const buttons = page.locator('.qc-footer .qc-btn');
      await expect(buttons.filter({ hasText: 'Jira kaydı oluştur' })).toBeVisible();
      // Gönderim anındaki durum: düğmeler `disabled` (JiraExportView `disabled={submitting}`)
      await buttons.evaluateAll((els) => els.forEach((el) => ((el as HTMLButtonElement).disabled = true)));
      const colors = (el: Element) => {
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, fg: cs.color };
      };
      for (const btn of await buttons.all()) {
        await page.mouse.move(0, 0);
        const rest = await btn.evaluate(colors);
        await btn.hover({ force: true });
        await expect.poll(() => btn.evaluate(colors), 'devre dışı düğmenin zemini üzerine gelince değişmez').toEqual(rest);
        const ratio = await btn.evaluate((el) => {
          const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
          const lum = ([r, g, b]: number[]) =>
            [r!, g!, b!]
              .map((v) => v / 255)
              .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
              .reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i]!, 0);
          // Saydam zeminde (ghost) arkadaki alt çubuk rengi esas alınır
          let node: Element | null = el;
          let bg = rgb(getComputedStyle(el).backgroundColor);
          while (node && (bg[3] ?? 1) === 0) {
            node = node.parentElement;
            if (node) bg = rgb(getComputedStyle(node).backgroundColor);
          }
          const a = lum(rgb(getComputedStyle(el).color));
          const b = lum(bg);
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
        expect(ratio, `${scheme}: devre dışı düğmede metin/zemin kontrastı`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  for (const width of [320, 360, 400, 420, 480]) {
    test(`${width}px: PAT bağlı Jira footer tek satırda kalır ve yatay taşma üretmez`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route('https://jira.example.test/**', (route) => route.fulfill({
        status: route.request().method() === 'OPTIONS' ? 204 : 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-Atlassian-Token',
        },
        ...(route.request().method() === 'OPTIONS' ? {} : { json: [] }),
      }));
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await page.getByRole('button', { name: "Jira'yı bağla" }).click();
      await page.locator('#pref-jira-url').fill('https://jira.example.test');
      const syntheticPat = ['test', 'session', 'jira', 'token'].join('-');
      await page.locator('#pref-jira-pat').fill(syntheticPat);
      await page.getByRole('button', { name: 'Kaydet', exact: true }).click();
      await page.getByRole('button', { name: /Teste dön/i }).click();
      await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
      await page.getByRole('button', { name: /Jira'ya aktar/i }).click();
      await expect(page.getByRole('heading', { name: "Jira'ya aktar" })).toBeVisible();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `PAT bağlı Jira @ ${width}px yatay taşma`).toBeLessThanOrEqual(0);

      const footer = page.locator('.qc-footer');
      const primary = footer.getByRole('button', { name: /Jira kaydı oluştur/i });
      await expect(primary).toBeVisible();
      for (const el of await footer.locator('button, a').all()) {
        const b = await box(el);
        expect(b.height, `PAT bağlı Jira footer eylemi @ ${width}px`).toBeLessThanOrEqual(44);
        // Sabit alt çubuk sayfa taşması üretmez; düğmenin ekran içinde kaldığı ayrıca ölçülür
        expect(b.x + b.width, `footer eylemi ekran dışına taşmamalı @ ${width}px`).toBeLessThanOrEqual(width);
        expect(b.x).toBeGreaterThanOrEqual(0);
      }
      // Simgeye inen düğmede simge ezilmemeli (dolgu, düğme genişliğini yemesin)
      for (const icon of await footer.locator('button svg').all()) {
        expect((await box(icon)).width, `footer simgesi ezilmemeli @ ${width}px`).toBeGreaterThanOrEqual(12);
      }
    });
  }
});

test.describe('Tasarım hizalama ve sunum bekçisi (Dalga 10: 320px, 420px, 1280px)', () => {
  for (const width of [320, 420, 1280]) {
    test(`${width}px: stepper simetrik, Adım 1 checkbox-başlık ve sağ aksiyonlar hizalı, Adım 2 rozetleri tek eksende, Adım 3 raporu ilk ekranda`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 840 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();

      // 1. Stepper simetrisi: 2. adım tam ortada, 1. ve 3. adım kenarlardan eşit uzaklıkta
      const stepperCheck = await page.evaluate(() => {
        const out: string[] = [];
        const inner = document.querySelector('.qc-stepper-inner')!.getBoundingClientRect();
        const dots = [...document.querySelectorAll('.qc-step-num')].map((el) => el.getBoundingClientRect());
        if (dots.length !== 3) return ['3 adım düğümü yok'];
        const centers = dots.map((r) => r.left + r.width / 2);
        const innerCenter = inner.left + inner.width / 2;
        if (Math.abs(centers[1]! - innerCenter) > 2) {
          out.push(`2. adım ortalı değil: ${Math.round(centers[1]!)} vs ${Math.round(innerCenter)}`);
        }
        const leftGap = centers[0]! - inner.left;
        const rightGap = inner.right - centers[2]!;
        if (Math.abs(leftGap - rightGap) > 2) {
          out.push(`1. ve 3. adım simetrik değil: sol=${Math.round(leftGap)} sağ=${Math.round(rightGap)}`);
        }
        const tops = new Set(dots.map((r) => Math.round(r.top)));
        if (tops.size > 1) out.push('adım düğümleri aynı dikey eksende değil');
        return out;
      });
      expect(stepperCheck, `stepper @ ${width}px`).toEqual([]);

      // 2. Adım 1: tüm 4 seçilebilir satırda checkbox dikey merkezi = başlık dikey merkezi (±2px) ve sağ aksiyonlar aynı sağ kenarda
      const step1Check = await page.evaluate(() => {
        const out: string[] = [];
        const rows = [...document.querySelectorAll('.qc-list-row.is-selectable')];
        if (rows.length !== 4) return [`4 kanıt satırı bekleniyordu, ${rows.length} bulundu`];
        const actionRights: number[] = [];
        for (const row of rows) {
          const chk = row.querySelector('.qc-checkbox')!.getBoundingClientRect();
          const title = row.querySelector('.qc-row-title')!.getBoundingClientRect();
          const chkCy = chk.top + chk.height / 2;
          const titleCy = title.top + title.height / 2;
          if (Math.abs(chkCy - titleCy) > 2) {
            out.push(`checkbox hizasız (${title.top.toFixed(1)}): "${row.querySelector('.qc-row-title')?.textContent?.trim()}" fark=${(chkCy - titleCy).toFixed(1)}px`);
          }
          const action = row.querySelector('.qc-row-head .qc-link-btn');
          if (action) actionRights.push(Math.round(action.getBoundingClientRect().right));
        }
        if (actionRights.length !== 4) out.push(`4 sağ aksiyon bekleniyordu, ${actionRights.length} bulundu`);
        if (Math.max(...actionRights) - Math.min(...actionRights) > 2) {
          out.push(`sağ aksiyonlar aynı hizada değil: ${actionRights.join(',')}`);
        }
        return out;
      });
      expect(step1Check, `Adım 1 hizalama @ ${width}px`).toEqual([]);

      // 3. Adım 2: tüm [REDACTED:...] rozetleri tek sol eksende (sola/sağa zikzak yok)
      await page.getByRole('contentinfo').getByRole('button', { name: /Kontrol Et/i }).click();
      const step2Check = await page.evaluate(() => {
        const pills = [...document.querySelectorAll('.qc-list-row .qc-pill.is-safe')].map((el) =>
          Math.round(el.getBoundingClientRect().left),
        );
        if (pills.length < 2) return ['yeterli maskeleme rozeti yok'];
        return Math.max(...pills) - Math.min(...pills) > 2 ? [`rozetler hizasız: ${pills.join(',')}`] : [];
      });
      expect(step2Check, `Adım 2 rozet hizası @ ${width}px`).toEqual([]);

      // 4. Adım 3: rapor kartı (başlık + sekmeler) kanıt kartından önce gelir ve ilk ekranda görünür
      await page.getByRole('button', { name: /Bulgu kaydını hazırla/i }).click();
      const step3Check = await page.evaluate(() => {
        const out: string[] = [];
        const report = document.querySelector('.qc-report')!.getBoundingClientRect();
        const evidence = document.querySelector('[aria-labelledby="evidence-section-title"]')!.getBoundingClientRect();
        const title = document.getElementById('draft-title')!.getBoundingClientRect();
        if (report.top >= evidence.top) out.push('rapor kartı kanıt bölümünden önce gelmeli');
        if (title.bottom > window.innerHeight) {
          out.push(`bulgu başlığı ilk ekranda değil: bottom=${Math.round(title.bottom)} > ${window.innerHeight}`);
        }
        // Ayrıntı bölümleri (tasarım §2.4): ok ve başlık metni her satırda aynı sol kenarda; kaynak göstergesi
        // başlık metniyle aynı dikey merkezde
        const toggles = [...document.querySelectorAll('.qc-disclosure-toggle')];
        if (toggles.length < 4) out.push(`ayrıntı bölümü sayısı ${toggles.length}`);
        const lefts = (sel: string) => new Set(toggles.map((t) => Math.round(t.querySelector(sel)!.getBoundingClientRect().left)));
        if (lefts('.qc-disclosure-chevron').size > 1) out.push('ayrıntı okları aynı sol kenarda değil');
        if (lefts('.qc-disclosure-label').size > 1) out.push('ayrıntı başlıkları aynı sol kenarda değil');
        for (const head of document.querySelectorAll('.qc-field-head, .qc-disclosure-head')) {
          const source = head.querySelector('.qc-source');
          const label = head.querySelector('label, .qc-disclosure-label');
          if (!source || !label) continue;
          const a = source.getBoundingClientRect();
          // Başlık dar panelde iki satıra inebilir: gösterge ilk satırın ortasına hizalanır
          const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT, (n) =>
            n.textContent!.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP,
          );
          const text = walker.nextNode()!;
          const range = document.createRange();
          range.setStart(text, 0);
          range.setEnd(text, 1);
          const b = range.getClientRects()[0]!;
          if (Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) > 2) {
            out.push(`kaynak göstergesi etiketle hizasız: ${label.textContent}`);
          }
        }
        return out;
      });
      expect(step3Check, `Adım 3 sunumu @ ${width}px`).toEqual([]);
    });
  }
});

test.describe('Çoklu ekran görüntüsü düzeni (320px, 420px, 1280px)', () => {
  const TINY_PNG_B64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  for (const width of [320, 420, 1280]) {
    test(`${width}px: çoklu görsel Adım 1-3'te taşma üretmez, galeri seçicisi çalışır`, async ({ page }) => {
      await page.setViewportSize({ width, height: 840 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();

      await page.evaluate((b64) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const dt = new DataTransfer();
        dt.items.add(new File([bytes], 'hata-adim-2.png', { type: 'image/png' }));
        dt.items.add(new File([bytes], 'hata-adim-3.png', { type: 'image/png' }));
        const input = document.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, TINY_PNG_B64);

      await expect(page.getByText('Ekran görüntüleri (3)')).toBeVisible();
      await expect(page.locator('.qc-thumb-row')).toHaveCount(3);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        `Adım 1 çoklu görsel @ ${width}px`,
      ).toBeLessThanOrEqual(0);

      await page.getByRole('contentinfo').getByRole('button', { name: /Kontrol Et/i }).click();
      await expect(page.getByText('Görsel gizliliği (3 görsel)')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        `Adım 2 çoklu görsel @ ${width}px`,
      ).toBeLessThanOrEqual(0);

      await page.getByRole('button', { name: /Bulgu kaydını hazırla/i }).click();
      await page.getByRole('button', { name: 'Kanıtı göster' }).click();
      await expect(page.getByText('1 / 3')).toBeVisible();
      await page.getByRole('button', { name: 'Ekran görüntüsü 3 / 3' }).click();
      await expect(page.getByText('3 / 3')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        `Adım 3 çoklu görsel @ ${width}px`,
      ).toBeLessThanOrEqual(0);
    });
  }
});

test.describe('Yeni kayıt onayı: her genişlikte sığar, hedefler rahat (320–1280px)', () => {
  for (const width of [320, 420, 1280]) {
    test(`${width}px: onay penceresi ekrana sığar, düğmeler ≥ 32px, Vazgeç odakta`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: 'Yeni kayıt' }).click();
      const dialog = page.getByRole('alertdialog', { name: /Yeni kayıt başlatılsın mı/ });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Vazgeç' })).toBeFocused();
      const modal = await box(dialog.locator('.qc-modal'));
      expect(modal.x, 'sol kenar').toBeGreaterThanOrEqual(0);
      expect(modal.x + modal.width, 'sağ kenar').toBeLessThanOrEqual(width);
      for (const el of await dialog.getByRole('button').all()) {
        expect((await box(el)).height, await el.innerText()).toBeGreaterThanOrEqual(32);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'yatay taşma').toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Yeni kayıt' })).toBeFocused();
    });
  }
});

test.describe('Paylaşılacaklar özeti ve mühür (320–1280px)', () => {
  async function toReport(page: import('@playwright/test').Page) {
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await page.getByRole('button', { name: /Kontrol Et/ }).first().click();
    await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
  }

  for (const width of [320, 420, 1280]) {
    test(`${width}px: özet sığar, "Değiştir" hedefleri ≥ 32px, yatay taşma yok`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await toReport(page);
      const region = page.getByRole('region', { name: 'Paylaşılacaklar' });
      await expect(region).toBeVisible();
      const card = await box(region);
      expect(card.x).toBeGreaterThanOrEqual(0);
      expect(card.x + card.width).toBeLessThanOrEqual(width);
      for (const el of await region.getByRole('button', { name: /Değiştir/ }).all()) {
        expect((await box(el)).height).toBeGreaterThanOrEqual(32);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'yatay taşma').toBeLessThanOrEqual(0);
    });
  }

  test('mühür: ≤ 400 ms, yay eğrisi, yalnızca ilk girişte; yeniden gelişte ve reduced-motion\'da hareketsiz', async ({ page }) => {
    await toReport(page);
    const read = () =>
      page.evaluate(() => {
        const el = document.querySelector('.qc-seal-end');
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { name: cs.animationName, dur: parseFloat(cs.animationDuration) * 1000, ease: cs.animationTimingFunction, cls: el.className };
      });
    const first = await read();
    expect(first?.cls).toContain('is-new');
    expect(first?.name).toBe('qc-seal-in');
    expect(first!.dur, 'an süresi (--dur-moment)').toBeLessThanOrEqual(400);
    expect(first!.dur, 'an, anlık geri bildirimden (≤200 ms) ayrı bir süredir').toBeGreaterThan(200);
    expect(first!.ease, 'yay eğrisi (linear())').toMatch(/^linear\(/);

    // Başka adıma gidip dönünce animasyon tekrarlanmaz
    await page.getByRole('button', { name: /Yakala/ }).first().click();
    await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
    const again = await read();
    expect(again?.cls).not.toContain('is-new');
    expect(again?.name).toBe('none');

    // reduced-motion: ilk giriş bile hareketsiz (yenilemede geri gelen bulgu silinir: boş başlangıç)
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => indexedDB.deleteDatabase('qa_copilot_web_findings'));
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await page.getByRole('button', { name: /Kontrol Et/ }).first().click();
    await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
    const reduced = await read();
    expect(reduced?.cls).toContain('is-new');
    expect(reduced!.dur, 'reduced-motion').toBeLessThan(1);
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`Kart ağırlıkları ve stepper çizgisi (${scheme} tema)`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 420, height: 800 } });

    test('odak kart sakin karttan ölçülebilir biçimde ayrışır; mühürlü özet zemin değiştirir', async ({ page }) => {
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: /Kontrol Et/ }).first().click();
      await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
      const m = await page.evaluate(() => {
        const cs = (sel: string) => {
          const el = document.querySelector(sel);
          return el ? getComputedStyle(el) : null;
        };
        const calm = [...document.querySelectorAll('.qc-card')].find((c) => !c.classList.contains('is-focus') && !c.classList.contains('is-sealed'));
        const calmCs = calm ? getComputedStyle(calm) : null;
        const focus = cs('.qc-card.is-focus');
        const sealed = cs('.qc-card.is-sealed');
        const subtle = getComputedStyle(document.documentElement).getPropertyValue('--bg-subtle').trim();
        return {
          focusCount: document.querySelectorAll('.qc-card.is-focus').length,
          calmBorder: calmCs?.borderTopColor, focusBorder: focus?.borderTopColor,
          calmBg: calmCs?.backgroundImage, focusBg: focus?.backgroundImage,
          sealedBg: sealed?.backgroundColor, sealedShadow: sealed?.boxShadow, calmShadow: calmCs?.boxShadow,
          probe: (() => { const d = document.createElement('div'); d.style.background = subtle; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })(),
        };
      });
      expect(m.focusCount, 'ekranda en fazla 1 odak kart').toBe(1);
      expect(m.focusBorder, 'odak kenarlığı sakinden farklı').not.toBe(m.calmBorder);
      expect(m.focusBg, 'odak kartta yıkama (gradyan)').toContain('gradient');
      expect(m.calmBg, 'sakin kartta yıkama yok').toBe('none');
      expect(m.sealedBg, 'mühürlü zemin --bg-subtle').toBe(m.probe);
      expect(m.sealedShadow, 'mühürlü kart gölgesiz').toBe('none');
      expect(m.calmShadow, 'sakin kart gölgeli').not.toBe('none');
    });

    test('atlanan Kontrol Et: kesikli çizgi + "!" simgesi (yalnızca renk değil), 320px\'de taşma yok', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 800 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click(); // Adım 2 atlandı
      const m = await page.evaluate(() => {
        const li = document.querySelectorAll('.qc-stepper-li')[1]!;
        const num = li.querySelector('.qc-step-num')!;
        const line = getComputedStyle(li, '::before');
        const doneNum = getComputedStyle(document.querySelectorAll('.qc-stepper-li')[0]!.querySelector('.qc-step-num')!);
        return {
          attention: li.classList.contains('is-attention'),
          glyph: num.textContent,
          lineImage: line.backgroundImage,
          numBorder: getComputedStyle(num).borderTopColor,
          doneBorder: doneNum.borderTopColor,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(m.attention).toBe(true);
      expect(m.glyph).toBe('!');
      expect(m.lineImage, 'çizgi kesikli').toContain('repeating-linear-gradient');
      expect(m.numBorder, 'uyarı halkası rengi').not.toBe(m.doneBorder);
      expect(m.overflow).toBeLessThanOrEqual(0);
      // Adım 2'yi gör ve ilerle: uyarı kalkar
      await page.getByRole('button', { name: /Kontrol Et/ }).first().click();
      await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
      expect(await page.evaluate(() => document.querySelectorAll('.qc-stepper-li.is-attention').length)).toBe(0);
    });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 420]) {
    test.describe(`Alan durumları (${scheme}, ${width}px)`, () => {
      test.use({ colorScheme: scheme, viewport: { width, height: 900 } });

      test('rozetler sığar, 120 ms geçiş/belirme ölçülür, durumlarda 0 WCAG AA ihlali', async ({ page }) => {
        await page.goto('/');
        await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
        await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
        const expected = page.locator('#draft-expected');
        const actual = page.locator('#draft-actual');
        await expected.fill('a'.repeat(1850)); // sınıra yaklaştı
        await actual.fill('Musteri ayse.demir@kurum.example.test ile denedim'); // maskelenecek veri
        await expect(page.locator('.qc-field-meta .is-limit')).toBeVisible();
        await expect(page.locator('.qc-field-meta .is-masked')).toBeVisible();

        const m = await page.evaluate(() => {
          const metas = [...document.querySelectorAll('.qc-field-meta')].map((el) => {
            const r = el.getBoundingClientRect();
            // Rozet alanın baş satırındadır; kutu baş satırın kardeşidir. Katlanan ayrıntıda baş satırın kendisi sınırdır.
            const head = el.closest('.qc-field-head, .qc-disclosure-head')!;
            const field = (head.classList.contains('qc-field-head')
              ? head.parentElement!.querySelector('textarea, input')!
              : head
            ).getBoundingClientRect();
            return { left: r.left, right: r.right, fieldLeft: field.left, fieldRight: field.right, scrollOver: el.scrollWidth - el.clientWidth };
          });
          const ta = getComputedStyle(document.querySelector('textarea')!);
          const chip = getComputedStyle(document.querySelector('.is-masked')!);
          return {
            metas,
            transition: ta.transitionDuration,
            chipDur: parseFloat(chip.animationDuration) * 1000,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        });
        for (const x of m.metas) {
          expect(x.left).toBeGreaterThanOrEqual(x.fieldLeft - 1);
          expect(x.right).toBeLessThanOrEqual(x.fieldRight + 1);
          expect(x.scrollOver).toBeLessThanOrEqual(0);
        }
        expect(m.transition, 'girişte 120 ms geçiş').toContain('0.12s');
        expect(m.chipDur, 'maskelendi rozeti ≤ 120 ms belirir').toBeLessThanOrEqual(120);
        expect(m.overflow, 'yatay taşma').toBeLessThanOrEqual(0);

        await page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => undefined)),
          ),
        );
        const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(axe.violations, JSON.stringify(axe.violations.map((v) => v.id))).toEqual([]);

        await expected.fill('a'.repeat(2000)); // sınır dolu (tehlike tonu) da AA
        await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
        const full = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(full.violations, JSON.stringify(full.violations.map((v) => v.id))).toEqual([]);
      });
    });
  }
}


for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 420]) {
    test.describe(`Yüksek kontrast (${scheme}, ${width}px)`, () => {
      test.use({ colorScheme: scheme, viewport: { width, height: 900 } });

      const settle = (page: Page) =>
        page.evaluate(() =>
          Promise.all(
            document
              .getAnimations()
              .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
              .map((a) => a.finished.catch(() => undefined)),
          ),
        );
      const enhanced = async (page: Page) => {
        await settle(page);
        const r = await new AxeBuilder({ page }).withRules(['color-contrast-enhanced']).analyze();
        return r.violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ')));
      };

      test('Adım 1–3 `prefers-contrast: more` altında 7:1 (axe AAA), kenarlıklar belirgin, yatay taşma yok; normal modda değişmez', async ({ page }) => {
        // Kontrol: normal modda AAA kuralı ihlal bulur (ölçüm boş geçmiyor) ve ikincil metin birincilden farklıdır.
        await page.goto('/');
        await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
        const normal = await page.evaluate(() => {
          const cs = (sel: string) => getComputedStyle(document.querySelector(sel)!);
          return { secondary: cs('.qc-page-sub').color, primary: cs('.qc-page-title').color, border: cs('.qc-card').borderTopColor };
        });
        expect(normal.secondary, 'normal modda ikincil metin sönük').not.toBe(normal.primary);
        expect((await enhanced(page)).length, 'normal modda AAA ihlali beklenir (ölçüm geçerli)').toBeGreaterThan(0);

        await page.emulateMedia({ contrast: 'more' });
        const hc = await page.evaluate(() => {
          const cs = (sel: string) => getComputedStyle(document.querySelector(sel)!);
          return { secondary: cs('.qc-page-sub').color, primary: cs('.qc-page-title').color, border: cs('.qc-card').borderTopColor };
        });
        expect(hc.secondary, 'yüksek kontrastta ikincil metin = birincil').toBe(hc.primary);
        expect(hc.border).not.toBe(normal.border);
        // Hiçbir kart/rozet kenarlığı yarı saydam kalmaz (yarı saydam vurgu kenarlığı yüksek kontrastta okunmaz)
        const translucent = await page.evaluate(() =>
          [...document.querySelectorAll('.qc-card, .qc-pill, .qc-safe-summary')]
            .map((el) => ({ cls: el.className, c: getComputedStyle(el).borderTopColor }))
            .filter((x) => !x.c.startsWith('rgb(')),
        );
        expect(translucent, 'yarı saydam kenarlık').toEqual([]);
        const calm = await page.evaluate(() => {
          const el = document.querySelector('.qc-card:not(.is-focus)');
          return el ? getComputedStyle(el).borderTopColor : null;
        });
        if (calm) expect(calm, 'sakin kart kenarlığı = mürekkep').toBe(hc.primary);

        // Adım 1
        expect(await enhanced(page), 'Adım 1').toEqual([]);
        // Adım 2
        await page.getByRole('button', { name: /Kontrol Et/ }).first().click();
        expect(await enhanced(page), 'Adım 2').toEqual([]);
        // Adım 3 (alan durumları, sınır dolu ve maske rozetiyle)
        await page.getByRole('button', { name: /Bulgu kaydını hazırla/ }).click();
        await page.locator('#draft-expected').fill('a'.repeat(2000));
        await page.locator('#draft-actual').fill('Musteri ayse.demir@kurum.example.test ile denedim');
        await expect(page.locator('.qc-field-meta .is-masked')).toBeVisible();
        expect(await enhanced(page), 'Adım 3').toEqual([]);

        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, 'yatay taşma').toBeLessThanOrEqual(0);
        // Odak halkası hâlâ görünür (çift halka korunur)
        await page.getByRole('button', { name: /Raporu kopyala/ }).focus();
        const ring = await page.evaluate(() => getComputedStyle(document.activeElement!).boxShadow);
        expect(ring, 'odak halkası').not.toBe('none');
      });
    });
  }
}

test.describe('Başlık simgesi metne yapışmaz (320px, 1280px)', () => {
  for (const width of [320, 1280]) {
    test(`${width}px: Beklenen ve Gerçekleşen kutusu metne göre büyür, kısa metinde küçük kalır`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
      const box = page.locator('#draft-actual');
      const size = () => box.evaluate((el) => ({ shown: el.clientHeight, text: el.scrollHeight }));
      for (const id of ['#draft-expected', '#draft-actual']) {
        const { shown, text } = await page.locator(id).evaluate((el) => ({ shown: el.clientHeight, text: el.scrollHeight }));
        expect(text, `${id} ilk metin`).toBeLessThanOrEqual(shown);
      }
      await box.fill('Sepete dönünce kupon satırı kayboluyor ve toplam tutar eski haliyle kalıyor. '.repeat(5));
      const long = await size();
      expect(long.text).toBeLessThanOrEqual(long.shown);
      await box.fill('x'.repeat(2000).replace(/(.{20})/g, '$1 '));
      expect(await box.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(541);
      await box.fill('Kısa');
      expect((await size()).shown).toBeLessThan(long.shown + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });

    test(`${width}px: Beklenen / Gerçekleşen simgesi ile metin arasında ≥ 4px boşluk, aynı dikey eksen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: /Bulgu Kaydı/ }).first().click();
      await expect(page.locator('#draft-expected')).toBeVisible();

      const gaps = await page.evaluate(() =>
        ['draft-expected', 'draft-actual'].map((id) => {
          const label = document.querySelector(`label[for="${id}"]`)!;
          const heading = label.closest('h2')!;
          const icon = heading.querySelector('svg')!.getBoundingClientRect();
          const textNode = [...label.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim())!;
          const range = document.createRange();
          range.selectNodeContents(textNode);
          const text = range.getBoundingClientRect();
          return { id, gap: text.left - icon.right, centerDelta: Math.abs(text.top + text.height / 2 - (icon.top + icon.height / 2)) };
        }),
      );
      for (const g of gaps) {
        expect(g.gap, `${g.id}: simge-metin boşluğu`).toBeGreaterThanOrEqual(4);
        expect(g.centerDelta, `${g.id}: simge ile metin aynı dikey eksende`).toBeLessThanOrEqual(2);
      }
    });
  }
});

/**
 * Adım 3 odaklı düzen (yön A). Ölçüm 420×900: başlangıç 2654 px ve 21 düğmeydi.
 * Dalga A1 (kanıt + zaman çizgisi + oturum özeti katlanır) sonrası ~1813 px, 14 düğme.
 * Dalga A2 + A3 (biçim/ton katlanır, Paylaşılacaklar çip + tek "Değiştir") sonrası ~1603 px, 5 düğme.
 * Dalga A4 (alan durumu etiket satırında, tekrar eden tür çipi yok, tek satır alt başlık) sonrası ~1482 px
 * (bu test kontrolü atlıyor; Kontrol Et'ten geçen normal akışta uyarı olmadığından ~1412 px).
 * Kabul edilen hedef (kullanıcı kararı, 5 Aralık 2026): ≤ 1500 px ve ≤ 10 düğme. İlk hedef 1350 px idi; kalanı
 * kapatmak içerik gizlemek ya da kartları birleştirmek demekti. Çıta gerilemeyi yakalar; yükselmesi gerekiyorsa gerekçe yaz.
 * Güncelleme (6 Aralık 2026, P6): pilot test gereksinimiyle "Ön değerlendirme" ve boşken de görünen "Doğrulanması önerilen
 * noktalar" doğrudan düzenlenebilir 44 px kompakt metin alanlarına dönüştürüldüğü için yükseklik ~1482 → ~1576 px oldu;
 * iç içe kutu (.qc-subbox) kaldırıldı ve çıta ≤ 1600 px olarak güncellendi. Ön değerlendirme içerik kadar büyüdüğü
 * için (en fazla 4 satır; tek satıra gizlenmez) ölçüm ~1585 px. Boş listeyi katlamak 1500'e indirirdi ama ek bir
 * "+ ekle" düğmesi ≤ 5 düğme bütçesini aşıyor (Zero-Confusion önceliği); alan görünür kalır.
 * Güncelleme (6 Aralık 2026, pilot sonrası tarama): kanıttan tahmin edilen önem ve olası kaynak Jira'ya gidiyor ama
 * görünmüyor ve değiştirilemiyordu (P6 ile aynı sınıf). Önem, Bulgu türünün yanına (aynı satır, +0 px); olası kaynak
 * Ön değerlendirme içine tek satır seçim olarak eklendi (+46 px) → ölçüm ~1631 px, çıta ≤ 1640 px. Düğme sayısı değişmedi.
 * Ön koşul ve adım düzenleyicisi için adım başlığına tek ikincil düğme eklendi (çıta ≤ 6 düğme).
 * Güncelleme (9 Aralık 2026, kullanıcı geri bildirimi "temel alanlar açık, ayrıntılar başlığa katlansın"): Ön değerlendirme,
 * doğrulama noktaları, ortam, biçim/ton ve teknik özet katlanan bölüm oldu (tasarım §2.4) → ölçüm ~1501 px, çıta ≤ 1540 px.
 * Bölüm başlıkları eylem değil ad olduğu için düğme bütçesine girmez.
 * Güncelleme (11 Aralık 2026, onaylı Dalga 3 "metne göre büyüyen kutular"): Gerçekleşen kutusu 72 px'te kırpılan metnin
 * tamamını gösteriyor (144 px) → ölçüm ~1604 px, çıta ≤ 1620 px.
 */
test.describe('Adım 3 odaklı düzen: yükseklik ve kontrol sayısı (420×900)', () => {
  test('kanıt bölümü kapalı açılır, sayfa çıtanın altında kalır, gizlilik uyarısı görünür kalır', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
    await expect(page.getByRole('heading', { name: 'Bulgu kaydı' })).toBeVisible();

    await expect(page.getByRole('button', { name: 'Kanıtı göster' })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('img', { name: 'Yakalanan ekran görüntüsü' })).toHaveCount(0);
    // Görsel katlansa da gizlenmemiş alan uyarısı paylaşım özetinde kalır (yanlış güvence yok)
    await expect(page.getByRole('region', { name: 'Paylaşılacaklar' })).toContainText('Görselde alan gizlenmedi.');

    const m = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      // Katlanan bölüm başlıkları eylem değil, bölüm adıdır (tasarım §2.4); düğme bütçesine girmez
      const buttons = [...main.querySelectorAll('button')].filter(
        (b) => (b as HTMLElement).offsetParent !== null && !b.closest('aside, nav') && !b.classList.contains('qc-disclosure-toggle'),
      );
      return { height: document.scrollingElement!.scrollHeight, buttons: buttons.length };
    });
    expect(m.height, 'Adım 3 sayfa yüksekliği (px)').toBeLessThanOrEqual(1620);
    expect(m.buttons, 'Adım 3 ana alandaki düğme sayısı').toBeLessThanOrEqual(6);
  });
});

/**
 * Canlı AI sağlayıcısıyla Adım 3 (Ollama, yerel uç nokta). Ağ isteği Playwright'ta tutulur:
 * `hang` ise yanıt hiç gelmez (bekleme durumu ölçülür), değilse istek reddedilir. Gerçek ağa çıkılmaz.
 */
async function openStep3WithOllama(page: Page, width: number, opts: { hang?: boolean } = {}) {
  await page.route('http://localhost:11434/**', (route) => (opts.hang ? new Promise<void>(() => {}) : route.abort()));
  await page.setViewportSize({ width, height: 900 });
  await page.goto('/');
  await page.evaluate(() => {
    const key = 'qa-copilot:ui-prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, llmProvider: 'ollama' }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
  await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
  await expect(page.getByRole('heading', { name: 'Bulgu kaydı' })).toBeVisible();
}

test.describe('Bekleme göstergesi: yuvarlak ve satırla ortalı (320px, 420px, 1280px)', () => {
  for (const width of [320, 420, 1280]) {
    test(`${width}px: AI yanıtı beklenirken .qc-spin kare kalır, metinle aynı dikey eksende durur`, async ({ page }) => {
      await openStep3WithOllama(page, width, { hang: true });
      await page.getByRole('button', { name: 'AI ile geliştir' }).click();
      const waiting = page.getByRole('status', { name: 'AI yanıtı bekleniyor' });
      await expect(waiting).toBeVisible();
      const m = await waiting.evaluate((el) => {
        const spinEl = el.querySelector<HTMLElement>('.qc-spin')!;
        const spin = spinEl.getBoundingClientRect();
        const label = [...el.querySelectorAll('span')].find((s) => s.textContent === 'AI yanıtı bekleniyor')!.getBoundingClientRect();
        // Gösterge sürekli döner: dış kutusu (getBoundingClientRect) dönüş açısına göre büyür. Boyut yerleşimden
        // (offset) okunur; dönüş merkezi değiştirmediği için merkez dış kutudan doğru ölçülür.
        return { w: spinEl.offsetWidth, h: spinEl.offsetHeight, centerDelta: Math.abs(spin.top + spin.height / 2 - (label.top + label.height / 2)) };
      });
      expect(m.w, 'gösterge genişliği').toBe(16);
      expect(m.h, 'gösterge yüksekliği (esnek satırda uzamamalı)').toBe(16);
      expect(m.centerDelta, 'gösterge ile metin aynı dikey eksende').toBeLessThanOrEqual(2);

      // İptal durumun önünde değil, aynı satırın sonunda: önce ne olduğu, sonra nasıl durdurulacağı
      const cancel = await page.getByRole('button', { name: 'İptal' }).boundingBox();
      const label = await waiting.getByText('AI yanıtı bekleniyor').boundingBox();
      expect(cancel!.y, 'İptal durum satırının üstünde değil').toBeGreaterThanOrEqual(label!.y - cancel!.height);
      expect(cancel!.x, 'İptal durum metninin sağında').toBeGreaterThan(label!.x + label!.width);
      expect(Math.abs(cancel!.y + cancel!.height / 2 - (label!.y + label!.height / 2)), 'İptal durum metniyle aynı satırda').toBeLessThanOrEqual(8);
    });

    test(`${width}px: Oturum özeti beklerken İptal durum başlığının sağında, aynı satırda`, async ({ page }) => {
      await openStep3WithOllama(page, width, { hang: true });
      await page.getByRole('button', { name: 'Kanıtı göster' }).click();
      await page.getByRole('button', { name: 'Oturum özeti' }).click();
      await page.getByRole('button', { name: 'Özet oluştur' }).click();
      const title = page.getByText('Oturum özeti hazırlanıyor');
      await expect(title).toBeVisible();
      const cancel = await page.getByRole('button', { name: 'İptal' }).boundingBox();
      const t = await title.boundingBox();
      expect(cancel!.x, 'İptal durum başlığının sağında').toBeGreaterThan(t!.x + t!.width);
      expect(Math.abs(cancel!.y + cancel!.height / 2 - (t!.y + t!.height / 2)), 'İptal başlıkla aynı satırda').toBeLessThanOrEqual(8);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), 'yatay taşma').toBe(false);
    });
  }
});

/**
 * Temel 1: bir seçim kullanıcının yazdığı alanı gizlemez. Eskiden "Görünüm biçimi" sekmeleri Markdown / Düz Metin /
 * JSON seçilince Beklenen ve Gerçekleşen kutularını gizleyip salt okunur kod bloğu gösteriyordu.
 */
test.describe('Adım 3: kopyalama biçimi görünümü değiştirmez (320px, 420px, 1280px)', () => {
  for (const width of [320, 420, 1280]) {
    test(`${width}px: her biçimde düzenleme alanları görünür, alt çubuk o biçimi kopyalar, satır tek düzen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
      await page.getByRole('button', { name: /^Biçim ve yazım tonu/ }).click();
      await expect(page.getByRole('main').getByRole('tab')).toHaveCount(0);
      const format = page.getByRole('group', { name: 'Kopyalama biçimi' });
      for (const [name, copy] of [['Düz metin', 'Metin kopyala'], ['JSON', 'JSON kopyala'], ['Markdown', 'Raporu kopyala']] as const) {
        await format.getByRole('button', { name }).click();
        await expect(page.getByLabel('Beklenen'), `${name}: Beklenen`).toBeVisible();
        await expect(page.getByLabel('Gerçekleşen'), `${name}: Gerçekleşen`).toBeVisible();
        await expect(page.locator('footer').getByRole('button', { name: copy })).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), 'yatay taşma').toBe(false);
    });
  }
});

/**
 * Temel 1: teknik yapılandırma (sağlayıcı adı) günlük akışta görünmez, Ayarlar'da yaşar. Eskiden
 * "Ollama / LM Studio (Yerel %100 Offline)" yazısı 320 px'te "AI ile geliştir" düğmesini ikinci satıra itiyordu.
 */
test.describe('AI paneli: sağlayıcı adı akışta yok (320px, 420px, 1280px)', () => {
  for (const width of [320, 420, 1280]) {
    test(`${width}px: akışta sağlayıcı adı görünmez, AI düğmesi satırını tek başına taşır; Ayarlar sağlayıcıyı gösterir`, async ({ page }) => {
      await openStep3WithOllama(page, width);
      const main = page.getByRole('main');
      const ai = main.getByRole('button', { name: 'AI ile geliştir' });
      await expect(ai).toBeVisible();
      await expect(main.getByText(/Ollama|LM Studio|Offline/)).toHaveCount(0);
      const row = await ai.evaluate((btn) => {
        const r = btn.parentElement!.getBoundingClientRect();
        return { rowH: r.height, btnH: btn.getBoundingClientRect().height };
      });
      expect(row.rowH, 'AI satırı kırılmaz').toBeLessThanOrEqual(row.btnH + 1);
      await page.getByRole('button', { name: 'Ayarlar' }).click();
      await expect(page.getByLabel('AI sağlayıcı profili')).toHaveValue('ollama');
    });
  }
});

/**
 * Temel 2: kutu içinde kutu ≤ 2 (SKILL §3 DISTILL). Kutu = en az üç kenarı çizgili öğe; kontroller (düğme, alan, rozet,
 * görsel) sayılmaz. Eskiden 320–1099 px'te ağ/konsol ayrıntısı kart → hata satırı → kod kutusu (3) idi.
 */
test.describe('Adım 1 ayrıntısı: kutu içinde kutu en fazla 2 (320px, 420px, 1280px)', () => {
  for (const width of [320, 420, 1280]) {
    test(`${width}px: açık ağ ve konsol ayrıntısında hiçbir öğe üçüncü kutuya girmez`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }).click();
      const closed = page.locator('.qc-inspector-toggle[aria-expanded="false"]');
      while ((await closed.count()) > 0) await closed.first().click();
      await expect(page.locator('main pre.qc-code:visible').first()).toBeVisible();

      const deepest = await page.evaluate(() => {
        const CONTROL = 'button, input, select, textarea, img, kbd, [role="tablist"], .qc-pill, .qc-checkbox, .qc-icon-btn';
        const isBox = (el: Element) => {
          const cs = getComputedStyle(el);
          const sides = ['Top', 'Right', 'Bottom', 'Left'].filter(
            (s) => parseFloat(cs.getPropertyValue(`border-${s.toLowerCase()}-width`)) > 0 && cs.getPropertyValue(`border-${s.toLowerCase()}-style`) !== 'none',
          );
          return sides.length >= 3 && !el.matches(CONTROL) && !el.closest(CONTROL);
        };
        const main = document.querySelector('main')!;
        let worst = { depth: 0, chain: '' };
        for (const el of main.querySelectorAll('*')) {
          if (!isBox(el) || !(el as HTMLElement).offsetParent) continue;
          const chain: string[] = [];
          for (let n: Element | null = el; n && n !== main; n = n.parentElement) if (isBox(n)) chain.unshift(n.className.toString().split(' ')[0]!);
          if (chain.length > worst.depth) worst = { depth: chain.length, chain: chain.join(' > ') };
        }
        return worst;
      });
      expect(deepest.depth, `en derin zincir: ${deepest.chain}`).toBeLessThanOrEqual(2);
    });
  }
});

/**
 * Temel 1 (SKILL §1): boş ekrandan kopyalanmış rapora örnek vakayla ≤ 4 tıklama ve 0 zorunlu karar.
 * Her adımda ilerlemek için tek birincil eylem yeter: başka bir alanı doldurmadan ya da seçim yapmadan etkindir.
 * Gerileme bekçisidir; bütçe artacaksa gerekçesi buraya yazılır.
 */
const CLICK_BUDGET = 4;
test.describe('İlk kullanım: boş ekrandan kopyalanmış rapora tıklama bütçesi (320px, 420px, 1280px)', () => {
  for (const width of [320, 420, 1280]) {
    test(`${width}px: örnek vakayla en fazla ${CLICK_BUDGET} tıklama, her adımda tek birincil eylem ve zorunlu karar yok`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      let clicks = 0;
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      clicks++;
      const primary = page.locator('footer .qc-btn-primary');
      for (let guard = 0; guard < 6; guard++) {
        await expect(primary, 'her adımda tek birincil eylem').toHaveCount(1);
        await expect(primary, 'ilerlemek için önce bir karar gerekmez').toBeEnabled();
        const label = (await primary.innerText()).trim();
        await primary.click();
        clicks++;
        if (/kopyala/i.test(label)) break;
      }
      await expect(primary).toContainText('Kopyalandı');
      expect(clicks, 'boş ekrandan kopyalanmış rapora tıklama').toBeLessThanOrEqual(CLICK_BUDGET);
    });
  }
});

/**
 * AI değişiklik vurgusu (Dalga F): AI'nın değiştirdiği alan kutusu bir kez, "an" süresinde (≤ 400 ms) yanıp söner;
 * bilgiyi rozet ve bildirim taşır. Ollama yanıtı Playwright'ta üretilir, gerçek ağa çıkılmaz.
 */
test.describe('AI değişiklik vurgusu: tek sefer, ≤ 400 ms, reduced-motion\'da hiç', () => {
  const AI_DRAFT = {
    title: '[WEB] Kupon uygulanınca ödeme adımı 500 hatası veriyor',
    findingCategory: 'functional',
    severity: 'high',
    suspectedLayer: 'backend',
    triageReasoning: 'Kupon isteği sunucuda hata veriyor.',
    environmentSummary: 'Chrome 131 · macOS 15',
    preconditions: [],
    stepsToReproduce: ['Sepete ürün ekle.', 'Kupon kodunu uygula.'],
    expectedResult: 'İndirim sepete yansır.',
    actualResult: 'Sunucu 500 döner, indirim uygulanmaz.',
    missingInformation: [],
    evidenceRefs: [],
    redactionsApplied: 0,
  };

  async function improveWithAi(page: Page, width: number) {
    await page.route('http://localhost:11434/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(AI_DRAFT) } }] }),
      }),
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.evaluate(() => {
      const key = 'qa-copilot:ui-prefs:v1';
      const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(key, JSON.stringify({ ...prefs, llmProvider: 'ollama' }));
    });
    await page.reload();
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
    await page.getByRole('button', { name: 'AI ile geliştir' }).click();
    await expect(page.getByText(/^AI \d+ alanı güncelledi: .+\.$/)).toBeVisible();
  }

  const readMarks = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll('.is-ai-changed')].map((el) => {
        const cs = getComputedStyle(el, '::after');
        return { name: cs.animationName, dur: parseFloat(cs.animationDuration) * 1000, iter: cs.animationIterationCount };
      }),
    );

  for (const width of [320, 1280]) {
    test(`${width}px: değişen alanlar bir kez vurgulanır, rozet "AI güncelledi" der, yatay taşma yok`, async ({ page }) => {
      await improveWithAi(page, width);
      const marks = await readMarks(page);
      expect(marks.length, 'vurgulanan alan sayısı').toBeGreaterThan(0);
      for (const m of marks) {
        expect(m.name).toBe('qc-ai-mark');
        expect(m.dur, 'an süresi (--dur-moment)').toBeLessThanOrEqual(400);
        expect(m.dur).toBeGreaterThan(200);
        expect(m.iter, 'tek sefer').toBe('1');
      }
      await expect(page.locator('#draft-title-meta')).toContainText('AI güncelledi');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, 'yatay taşma').toBeLessThanOrEqual(0);
    });
  }

  test('reduced-motion: vurgu hiç oynamaz, rozet yine söyler', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await improveWithAi(page, 420);
    const marks = await readMarks(page);
    expect(marks.length).toBeGreaterThan(0);
    for (const m of marks) expect(m.name).toBe('none');
    await expect(page.locator('#draft-title-meta')).toContainText('AI güncelledi');
  });
});

/** Adım çizgisi (Dalga F): tamamlanan adımın çizgisi soldan dolar; geri dönülünce çekilir. Yalnızca transform. */
test('adım çizgisi: ilerleyince soldan dolar, geri dönünce çekilir (≤ 200 ms)', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
  const nav = page.getByRole('navigation', { name: 'Bulgu kaydı adımları' });
  const settle = () =>
    page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const fills = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.qc-stepper-li')].slice(0, 2).map((li) => {
        const cs = getComputedStyle(li, '::after');
        return { transform: cs.transform, origin: cs.transformOrigin, dur: parseFloat(cs.transitionDuration) * 1000 };
      }),
    );

  // Paket var, Adım 1'de: "Yakala" henüz tamamlanmadı, çizgiler boş
  await settle();
  let [first, second] = await fills();
  expect(first!.transform, 'Adım 1 çizgisi boş').toBe('matrix(0, 0, 0, 1, 0, 0)');
  expect(first!.origin.startsWith('0px'), 'soldan dolar').toBe(true);
  expect(first!.dur).toBeGreaterThan(0);
  expect(first!.dur).toBeLessThanOrEqual(200);

  await nav.getByRole('button', { name: /Kontrol Et/ }).click();
  const during = await page.evaluate(() =>
    document.getAnimations().some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement === '::after' && 'transitionProperty' in a),
  );
  expect(during, 'dolgu bir geçişle (anında değil) gelir').toBe(true);
  await settle();
  [first, second] = await fills();
  expect(first!.transform, 'Adım 1 çizgisi dolu').toBe('matrix(1, 0, 0, 1, 0, 0)');
  expect(second!.transform, 'Adım 2 çizgisi henüz boş').toBe('matrix(0, 0, 0, 1, 0, 0)');

  await nav.getByRole('button', { name: /Yakala/ }).click();
  await settle();
  [first] = await fills();
  expect(first!.transform, 'geri dönünce çekilir').toBe('matrix(0, 0, 0, 1, 0, 0)');
});

/** Bulgu türü ve Önem seçimleri seçili değeri kesmeden gösterir; başlık alanı yine okunur genişlikte kalır. */
test.describe('Adım 3 seçimleri kesilmez (600px, 1280px)', () => {
  for (const width of [600, 1280]) {
    test(`${width}px: "Fonksiyonel Bulgu" ve "Yüksek" tam görünür, başlık ≥ 240 px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
      await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
      const m = await page.evaluate(() => {
        // Seçimin doğal genişliği: aynı stilde, genişliği serbest bir kopya (en uzun seçenek + ok + iç boşluk)
        const natural = (sel: HTMLSelectElement) => {
          const clone = sel.cloneNode(true) as HTMLSelectElement;
          clone.style.cssText = 'width:auto;position:absolute;visibility:hidden';
          sel.parentElement!.appendChild(clone);
          const w = clone.getBoundingClientRect().width;
          clone.remove();
          return w;
        };
        const pick = (id: string) => {
          const el = document.getElementById(id) as HTMLSelectElement;
          return { width: el.getBoundingClientRect().width, natural: natural(el) };
        };
        return {
          category: pick('draft-category'),
          severity: pick('draft-severity'),
          title: document.getElementById('draft-title')!.getBoundingClientRect().width,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(m.category.width, 'Bulgu türü kesilmez').toBeGreaterThanOrEqual(m.category.natural - 1);
      expect(m.severity.width, 'Önem kesilmez').toBeGreaterThanOrEqual(m.severity.natural - 1);
      expect(m.title, 'başlık alanı okunur genişlikte').toBeGreaterThanOrEqual(240);
      expect(m.overflow).toBeLessThanOrEqual(0);
    });
  }
});

/**
 * v0.4 T4: AI yanıtının sağlayıcı token kullanımı. Ollama rotası Playwright'ta tutulur; gerçek ağa çıkılmaz.
 * Satır bildirimin altında tek sakin satırdır, dar ekranda yatay taşma yapmaz.
 */
test.describe('AI yanıtında token kullanımı satırı', () => {
  const DRAFT = {
    title: '[WEB] Kupon uygulanınca 500 hatası',
    findingCategory: 'functional',
    severity: 'high',
    suspectedLayer: 'backend',
    triageReasoning: 'Kupon isteği sunucuda hata veriyor.',
    preconditions: [],
    stepsToReproduce: ['Sepete ürün ekle.', 'Kupon kodunu uygula.'],
    expectedResult: 'İndirim sepete yansır.',
    actualResult: 'Sunucu 500 döner, indirim uygulanmaz.',
    missingInformation: [],
    evidenceRefs: [],
  };

  async function improve(page: Page, width: number, usage?: Record<string, unknown>) {
    await page.route('http://localhost:11434/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(DRAFT) } }],
          ...(usage ? { usage } : {}),
        }),
      }),
    );
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.evaluate(() => {
      const key = 'qa-copilot:ui-prefs:v1';
      const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
      localStorage.setItem(key, JSON.stringify({ ...prefs, llmProvider: 'ollama' }));
    });
    await page.reload();
    await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
    await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name: /Bulgu Kaydı/ }).click();
    await page.getByRole('button', { name: 'AI ile geliştir' }).click();
  }

  for (const width of [320, 420, 1280]) {
    test(`${width}px: sağlayıcının saydığı token tek satırda, tahmin ipucunda; yatay taşma yok`, async ({ page }) => {
      await improve(page, width, { prompt_tokens: 1240, completion_tokens: 310, prompt_tokens_details: { cached_tokens: 900 } });
      const line = page.getByTestId('llm-usage');
      await expect(line.locator('span').first()).toHaveText('1.240 giriş (900 önbellekten), 310 çıkış tokenı');
      await line.getByRole('button', { name: 'Token sayısı hakkında' }).click();
      const tip = page.getByRole('tooltip');
      await expect(tip).toHaveText(/Yerel tahmin: ~[\d.]+ token/);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, 'yatay taşma (px)').toBeLessThanOrEqual(0);
      // Balon ekranın içinde ve hiçbir kart tarafından kırpılmıyor: dört köşesinde de en üstteki öğe balonun kendisi
      const fit = await tip.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const inset = 6; // 8px köşe yuvarlaklığının içinde kalır
        const corners: Array<[number, number]> = [
          [r.left + inset, r.top + inset],
          [r.right - inset, r.top + inset],
          [r.left + inset, r.bottom - inset],
          [r.right - inset, r.bottom - inset],
        ];
        return {
          left: r.left,
          right: r.right,
          top: r.top,
          bottom: r.bottom,
          vw: window.innerWidth,
          vh: window.innerHeight,
          covered: corners.filter(([x, y]) => {
            const hit = document.elementFromPoint(x, y);
            return !hit || !el.contains(hit);
          }).length,
        };
      });
      expect(fit.left, 'balon sol kenar').toBeGreaterThanOrEqual(0);
      expect(fit.right, 'balon sağ kenar').toBeLessThanOrEqual(fit.vw);
      expect(fit.top, 'balon üst kenar').toBeGreaterThanOrEqual(0);
      expect(fit.bottom, 'balon alt kenar').toBeLessThanOrEqual(fit.vh);
      expect(fit.covered, 'kırpılan ya da örtülen köşe sayısı').toBe(0);
      // Escape kapatır, odak düğmede kalır
      await page.keyboard.press('Escape');
      await expect(tip).toHaveCount(0);
    });
  }

  test('sağlayıcı sayı göndermezse "bildirmedi" yazar', async ({ page }) => {
    await improve(page, 420);
    await expect(page.getByTestId('llm-usage').locator('span').first()).toHaveText('Sağlayıcı token kullanımını bildirmedi.');
  });
});
