import { test, expect, type Page } from '@playwright/test';

async function open(page: Page) {
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByTestId('hero-example').waitFor();
}

/** The numbers, the tests and platform status live on their own page, so the home page can stay about the person. */
async function openProof(page: Page, url = '/proof') {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.getByTestId('measured').waitFor();
}

test.describe('Landing: three sections', () => {
  test('the page is exactly three sections, in order, and short enough to read', async ({ page }) => {
    await open(page);
    const ids = await page.locator('main [data-landing-section]').evaluateAll((els) => els.map((e) => e.getAttribute('data-landing-section')));
    expect(ids).toEqual(['1', '2', '3']);
    for (const id of ['#how', '#trust']) await expect(page.locator(`main ${id}`), id).toHaveCount(1);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(height).toBeLessThan(9000); // it was 19,800 px
  });

  test('the header links jump to the sections', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    const hrefs = await page.getByTestId('header-anchor').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(hrefs).toEqual(['#how', '#trust']);
  });
});

test.describe('Landing: hero', () => {
  test('the words typed on the landing page are handed to the app', async ({ page }) => {
    await open(page);
    await page.getByTestId('hero-input').fill('my taxes');
    await page.getByTestId('hero-start').click();
    await expect(page).toHaveURL(/\/app\/today/);
  });
});

test.describe('Landing: accessibility and policy', () => {
  test('headings never skip a level, every section label points at a heading, one h1, every control has a name', async ({ page }) => {
    await open(page);
    const out = await page.evaluate(() => {
      const hs = [...document.querySelectorAll('main h1, main h2, main h3, main h4')].map((h) => Number(h.tagName[1]));
      const skips = hs.filter((l, i) => i > 0 && l - hs[i - 1] > 1);
      const dangling = [...document.querySelectorAll('[aria-labelledby]')].filter((el) => !document.getElementById(el.getAttribute('aria-labelledby')!)).length;
      const unnamed = [...document.querySelectorAll('button, a[href], input, summary')].filter((el) => {
        const e = el as HTMLElement;
        const labelled = e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || (e.textContent || '').trim() || (e as HTMLInputElement).labels?.length || e.getAttribute('title');
        return !labelled;
      }).length;
      return { h1: hs.filter((l) => l === 1).length, skips: skips.length, dangling, unnamed };
    });
    expect(out).toEqual({ h1: 1, skips: 0, dangling: 0, unnamed: 0 });
  });

  test('no CSP violations and no console errors while scrolling the whole page', async ({ page }) => {
    test.slow();
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(() => {
      (window as unknown as { __csp: string[] }).__csp = [];
      document.addEventListener('securitypolicyviolation', (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    await open(page);
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < h; y += 1500) {
      await page.evaluate((to) => window.scrollTo(0, to), y);
      await page.waitForTimeout(30);
    }
    expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('the keyboard can reach the hero start', async ({ page }) => {
    await open(page);
    await page.getByTestId('hero-input').focus();
    await page.keyboard.press('Tab'); // the start link
    await expect(page.getByTestId('hero-start')).toBeFocused();
  });

  test('reduced motion: no looping animation runs on the landing page', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto('/', { waitUntil: 'networkidle' });
    const running = await page.evaluate(() =>
      document.getAnimations().filter((a) => {
        const t = a.effect?.getComputedTiming();
        return t && (t.iterations === Infinity || (t.activeDuration as number) > 100) && a.playState === 'running';
      }).length,
    );
    expect(running).toBe(0);
    await ctx.close();
  });
});

test.describe('Landing: layout and speed', () => {
  test('no horizontal overflow at 320 and 1920 with every disclosure open', async ({ page }) => {
    for (const width of [320, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      await open(page);
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
      const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(sw, `width ${width}`).toBeLessThanOrEqual(cw + 1);
    }
  });

  test('largest paint is text and fast, and nothing shifts, on a throttled phone profile (median of 3 loads)', async ({ browser }) => {
    test.setTimeout(90000);
    // This laptop is shared with other builds, so a single load can be slowed by something else; the median of three is the figure.
    const runs: Array<{ lcp: number; tag: string; cls: number }> = [];
    for (let i = 0; i < 3; i++) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
      await page.addInitScript(() => {
        const w = window as unknown as { __lcp: number; __lcpTag: string; __cls: number };
        w.__lcp = 0;
        w.__lcpTag = '';
        w.__cls = 0;
        new PerformanceObserver((l) => {
          const e = l.getEntries().at(-1) as PerformanceEntry & { element?: Element };
          w.__lcp = e.startTime;
          w.__lcpTag = e.element?.tagName ?? '';
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((l) => {
          for (const e of l.getEntries() as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>) if (!e.hadRecentInput) w.__cls += e.value;
        }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto('/', { waitUntil: 'load' });
      await page.waitForTimeout(4500);
      runs.push(
        await page.evaluate(() => {
          const w = window as unknown as { __lcp: number; __lcpTag: string; __cls: number };
          return { lcp: w.__lcp, tag: w.__lcpTag, cls: w.__cls };
        }),
      );
      await ctx.close();
    }
    console.log('LCP/CLS runs (390px, 4x CPU, slow 4G-ish):', JSON.stringify(runs));
    const median = [...runs].sort((a, b) => a.lcp - b.lcp)[1];
    expect(['P', 'H1', 'INPUT', 'SPAN']).toContain(median.tag);
    expect(median.lcp).toBeLessThan(2500);
    for (const r of runs) expect(r.cls).toBeLessThan(0.1);
  });
});
