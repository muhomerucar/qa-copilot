import { expect, test, type Page } from './test.js';

/**
 * AI taslağı adımlar arasında gidip gelince korunur (maliyet: aynı kanıt için yeniden AI isteği gerekmez).
 * Kanıt kapsamı gerçekten değişirse taslak yine düşer (eski kapsamın taslağı kopyalanmasın).
 * Ollama rotası Playwright'ta tutulur; gerçek ağa çıkılmaz.
 */
const AI_TITLE = '[WEB] AI: Kupon uygulanınca 500 hatası';
const DRAFT = {
  title: AI_TITLE,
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

async function openStep3WithAiDraft(page: Page): Promise<{ calls: () => number }> {
  let calls = 0;
  await page.route('http://localhost:11434/**', (route) => {
    calls += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(DRAFT) } }],
        usage: { prompt_tokens: 1200, completion_tokens: 300 },
      }),
    });
  });
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto('/');
  await page.evaluate(() => {
    const key = 'qa-copilot:ui-prefs:v1';
    const prefs = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...prefs, llmProvider: 'ollama' }));
  });
  await page.reload();
  await page.getByRole('button', { name: 'Örnek vakayla dene' }).click();
  await stepNav(page, /Kontrol Et/);
  await stepNav(page, /Bulgu Kaydı/);
  await page.getByRole('button', { name: 'AI ile geliştir' }).click();
  await expect(page.locator('#draft-title')).toHaveValue(AI_TITLE);
  expect(calls).toBe(1);
  return { calls: () => calls };
}

async function stepNav(page: Page, name: RegExp) {
  await page.getByRole('navigation', { name: 'Bulgu kaydı adımları' }).getByRole('button', { name }).click();
}

test.describe('AI taslağı adım geçişlerinde korunur', () => {
  for (const back of [/Yakala/, /Kontrol Et/]) {
    test(`${back.source} adımına dönüp gelince AI taslağı yerinde, yeni AI isteği yok`, async ({ page }) => {
      const { calls } = await openStep3WithAiDraft(page);
      await stepNav(page, back);
      await stepNav(page, /Bulgu Kaydı/);
      await expect(page.locator('#draft-title')).toHaveValue(AI_TITLE);
      await expect(page.getByRole('button', { name: 'Yerel taslağa dön' })).toBeVisible();
      expect(calls(), 'AI isteği sayısı').toBe(1);
    });
  }

  test('kanıt çıkarılınca eski AI taslağı gösterilmez; aynı kanıt geri konunca yeni istek olmadan geri gelir', async ({ page }) => {
    const { calls } = await openStep3WithAiDraft(page);
    await stepNav(page, /Yakala/);
    const steps = page.locator('main input[type="checkbox"]').nth(2); // Kullanıcı adımları
    await expect(steps).toBeChecked();
    await steps.uncheck();
    await stepNav(page, /Bulgu Kaydı/);
    await expect(page.locator('#draft-title')).not.toHaveValue(AI_TITLE);
    await expect(page.getByRole('button', { name: 'Yerel taslağa dön' })).toHaveCount(0);

    await stepNav(page, /Yakala/);
    await steps.check();
    await stepNav(page, /Bulgu Kaydı/);
    await expect(page.locator('#draft-title')).toHaveValue(AI_TITLE);
    expect(calls(), 'AI isteği sayısı').toBe(1);
  });

  test('sayfa yenilenince AI taslağı yeni istek olmadan geri gelir', async ({ page }) => {
    const { calls } = await openStep3WithAiDraft(page);
    await page.waitForTimeout(300); // bulgu kaydı IndexedDB'ye yazılır
    await page.reload();
    await expect(page.locator('#draft-title')).toHaveValue(AI_TITLE);
    await expect(page.getByRole('button', { name: 'Yerel taslağa dön' })).toBeVisible();
    expect(calls(), 'AI isteği sayısı').toBe(1);
  });

  test('görselde alan gizlenince kapsam değişir, eski AI taslağı gösterilmez', async ({ page }) => {
    await openStep3WithAiDraft(page);
    await stepNav(page, /Yakala/);
    await page.getByRole('button', { name: 'Görseli düzenle' }).click();
    const dialog = page.getByRole('dialog', { name: 'Görseli düzenle' });
    const canvas = dialog.locator('canvas');
    await expect(canvas).toBeVisible();
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 5 });
    await page.mouse.up();
    await expect(dialog.getByText('1 alan gizlenecek')).toBeVisible();
    await dialog.getByRole('button', { name: 'Kaydet' }).click();
    await expect(dialog).toHaveCount(0);
    await stepNav(page, /Bulgu Kaydı/);
    await expect(page.locator('#draft-title')).not.toHaveValue(AI_TITLE);
  });
});
