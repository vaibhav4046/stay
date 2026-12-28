import { test, expect, type Page } from '@playwright/test';

const open = async (page: Page) => {
  await page.goto('/');
  await expect(page.getByTestId('features')).toBeAttached();
};

test.describe('Landing: the feature cards', () => {
  test('six plain cards, one family, no cut corners and no blur', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('features').locator('li[data-testid^="feature-"]')).toHaveCount(6);
    const css = await page.getByTestId('feature-pauses').evaluate((el) => {
      const s = getComputedStyle(el);
      return { clip: s.clipPath, blur: s.backdropFilter || (s as unknown as { webkitBackdropFilter?: string }).webkitBackdropFilter };
    });
    expect(css.clip).toBe('none');
    expect(css.blur === 'none' || css.blur === undefined || css.blur === '').toBe(true);
  });

  test('nothing keeps moving with reduced motion', async ({ browser }) => {
    const still = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await still.newPage();
    await open(page);
    await page.locator('#features').scrollIntoViewIfNeeded();
    const loops = await page.evaluate(() =>
      document.getAnimations().filter((a) => a.effect?.getTiming().iterations === Infinity && ((a.effect as KeyframeEffect).target as Element | null)?.closest('#features')).length,
    );
    expect(loops).toBe(0);
    await still.close();
  });

  for (const width of [320, 390, 1440]) {
    test(`no sideways scroll at ${width}px and the cards stay inside the screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const box = await page.getByTestId('features').boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
    });
  }

  test('the headings stay in order: one h1, section titles are h2, cards are h3', async ({ page }) => {
    await open(page);
    expect(await page.locator('h1').count()).toBe(1);
    const bad = await page.evaluate(() => {
      const levels = [...document.querySelectorAll('h1,h2,h3,h4')].map((h) => Number(h.tagName[1]));
      return levels.some((l, i) => i > 0 && l - levels[i - 1] > 1);
    });
    expect(bad).toBe(false);
  });
});
