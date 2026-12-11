import { expect, test, type Page } from './test.js';
import AxeBuilder from '@axe-core/playwright';

async function openNetworkList(page: Page) {
  const har = `${test.info().project.testDir}/fixtures/network-review.har`;
  await page.goto('/');
  await page.locator('input[type="file"][accept*=".har"]').setInputFiles(har);
  await page.getByRole('button', { name: 'Ağ ve konsol hatalarını incele' }).click();
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`1280px (${colorScheme}): inceleme listeyi yerinden oynatmadan ana hatayı bulur`, async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await context.grantPermissions(['clipboard-read']);
    await openNetworkList(page);
    await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);

    const payment = page.getByRole('button', { name: /503.*POST \/api\/payment/ });
    const catalog = page.getByRole('button', { name: /404.*GET \/api\/catalog/ });
    const panel = page.getByRole('region', { name: 'Ağ hatası ayrıntısı' });
    const catalogBefore = (await catalog.boundingBox())!;
    await payment.press('Enter');
    await expect(payment).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.getByRole('heading', { name: 'İstek ayrıntısı' })).toBeFocused();
    await expect(panel.getByText(/Inventory service retry/)).toBeVisible();
    expect((await panel.boundingBox())!.x).toBeGreaterThan(catalogBefore.x + catalogBefore.width);
    expect((await catalog.boundingBox())!.y).toBeCloseTo(catalogBefore.y, 0);
    await page.keyboard.press('Escape');
    await expect(payment).toBeFocused();
    await expect(payment).toHaveAttribute('aria-expanded', 'false');

    await catalog.press('Enter');
    const choose = panel.getByRole('button', { name: 'Ana hata olarak seç' });
    await expect(choose).toHaveAttribute('aria-pressed', 'false');
    await expect(panel).toContainText('[REDACTED:EMAIL_');
    await expect(page.locator('main')).not.toContainText('fixture-person@example.test');
    await page.keyboard.press('Tab');
    await expect(choose).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(choose).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: /Maskelenmiş isteği kopyala: GET \/api\/catalog/ }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('[REDACTED:EMAIL_');
    expect(await page.evaluate(() => navigator.clipboard.readText())).not.toContain('fixture-person@example.test');

    const errors = page.getByRole('checkbox', { name: 'Ağ & konsol hataları' });
    await panel.getByText('Adres', { exact: true }).click();
    await expect(errors).toBeChecked();
    await errors.uncheck();
    const requestId = panel.locator('.qc-inspector-kv').getByText(/catalog-request/);
    await expect(requestId).toBeVisible();
    await panel.getByRole('tab', { name: 'Başlıklar' }).click();
    await expect(panel.getByRole('tabpanel')).toContainText('x-request-id: catalog-request');
    await expect(choose).toHaveCount(0);
    await errors.check();
    await expect(choose).toHaveAttribute('aria-pressed', 'true');
    await payment.click();
    await expect(catalog).toHaveAttribute('aria-expanded', 'false');
    await expect(panel.getByText(/catalog-request/)).toHaveCount(0);
    await expect(catalog).toContainText('Ana hata');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations).toEqual([]);

    await page.getByRole('contentinfo').getByRole('button', { name: 'Kontrol Et' }).click();
    await page.getByRole('button', { name: 'Bulgu kaydını hazırla' }).click();
    await expect(page.getByLabel('Bulgu başlığı', { exact: true })).toHaveValue(/GET \/api\/catalog HTTP 404/);
  });
}

test('320px: geniş ekranda açılan ağ hatası satırın altında kalır', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openNetworkList(page);
  const catalog = page.getByRole('button', { name: /404.*GET \/api\/catalog/ });
  await catalog.click();
  await expect(page.getByRole('region', { name: 'Ağ hatası ayrıntısı' })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(page.getByRole('region', { name: 'Ağ hatası ayrıntısı' })).toHaveCount(0);
  await expect(catalog).toHaveAttribute('aria-expanded', 'true');
  const detail = catalog.locator('xpath=../..').getByText('Adres', { exact: true });
  await expect(detail).toBeVisible();
  expect((await detail.boundingBox())!.y).toBeGreaterThan((await catalog.boundingBox())!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
