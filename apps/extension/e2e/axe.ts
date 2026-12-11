import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/** Giriş geçişleri bitmeden axe ölçerse ara opaklıktaki renkleri kontrast sanır; sonsuz animasyonlar beklenmez. */
export async function analyzeSettled(page: Page) {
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
