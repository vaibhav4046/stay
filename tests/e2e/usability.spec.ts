import { test, expect, type Page } from '@playwright/test';

/**
 * Faults a person meets that axe does not name. The field width and the two voice tests failed before their fixes
 * (28 December 2026). The hidden-focus test passed already: it stays as a guard.
 */

test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--mute-audio'] } });

async function home(page: Page, more: Record<string, string> = {}) {
  await page.addInitScript((extra) => {
    localStorage.setItem('stay_v1_profile', JSON.stringify({ userId: 'local-user', careContext: 'self_managing', interactionMode: 'voice_and_text', proactiveCheckins: true, onboardingCompleted: true, updatedAt: new Date().toISOString() }));
    for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v as string);
  }, more);
  await page.goto('/app/today');
  await expect(page.getByTestId('task-input')).toBeVisible();
}

test.describe('on a 320 px phone', () => {
  test.use({ viewport: { width: 320, height: 700 } });

  test('the message field is wide enough to read what you type', async ({ page }) => {
    await home(page);
    const field = (await page.getByTestId('task-input').boundingBox())!;
    expect(field.width).toBeGreaterThanOrEqual(130);
    // talk and call are still there, each a full-size target with a name
    for (const id of ['mic-button', 'call-direct-stay-btn']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(Math.min(box.width, box.height), id).toBeGreaterThanOrEqual(40);
      expect(await page.getByTestId(id).getAttribute('aria-label'), id).toBeTruthy();
    }
  });

  test('a focused control is never hidden under the composer or the tab bar', async ({ page }) => {
    await home(page, { stay_today_list_v1: JSON.stringify([1, 2, 3, 4, 5].map((n) => ({ id: `t${n}`, text: `SIMULATED item ${n}`, bucket: 'today', done: false, createdAt: new Date().toISOString() }))) });
    await page.getByTestId('menu-button').click();
    await page.getByTestId('menu-today').click();
    await expect(page.getByTestId('today-card')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    const hidden: string[] = [];
    await page.getByTestId('menu-button').focus();
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press('Tab');
      await page.waitForTimeout(350); // smooth scrolling has to finish
      const found = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body || el.closest('[data-testid="composer"], [data-testid="bottom-nav"], header, nextjs-portal')) return '';
        const r = el.getBoundingClientRect();
        if (r.width < 2 || r.height < 2) return '';
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return top && (el === top || el.contains(top)) ? '' : el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 40) || el.tagName;
      });
      if (found) hidden.push(found);
    }
    expect(hidden).toEqual([]);
  });
});

test.describe('when the voice cannot start', () => {
  test.use({ permissions: ['microphone'] });

  const refuseTokens = async (page: Page) => {
    await page.route('**/api/voice/fast-token**', (r) => r.fulfill({ status: 503, json: { error: 'SIMULATED' } }));
    await page.route('**/api/voice/token**', (r) => r.fulfill({ status: 503, json: { error: 'SIMULATED' } }));
    // remember the microphone tracks, to see that they are let go
    await page.addInitScript(() => {
      const w = window as unknown as { __tracks: MediaStreamTrack[] };
      w.__tracks = [];
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => { const s = await get(c); w.__tracks.push(...s.getTracks()); return s; };
    });
  };
  const liveTracks = (page: Page) => page.evaluate(() => (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.filter((t) => t.readyState === 'live').length);

  const recognisers: Array<[string, string]> = [
    ['the browser recogniser fails too', `start() { setTimeout(() => this.onerror?.({ error: 'network' }), 100); }`],
    ['the browser recogniser never answers', `start() {}`],
  ];
  for (const [name, start] of recognisers) {
    test(`${name}: the person is told, can type, and the microphone is off`, async ({ page }) => {
      await refuseTokens(page);
      await page.addInitScript(`window.SpeechRecognition = window.webkitSpeechRecognition = class { ${start} stop() {} abort() {} };`);
      await home(page, { 'stay:mic_consented:v1': '1' });
      await page.getByTestId('mic-button').click();
      await expect(page.getByTestId('orb-status')).toContainText('type', { timeout: 12_000 });
      await expect(page.getByTestId('mic-button')).not.toHaveAccessibleName(/connecting/i);
      expect(await liveTracks(page)).toBe(0);
      await expect(page.getByTestId('task-input')).toBeEditable();
    });
  }
});

test('the sign-in dialog takes the focus, keeps it, closes on Escape and gives it back', async ({ page }) => {
  await home(page);
  await page.goto('/app/settings');
  const opener = page.getByTestId('settings-signin-btn');
  await opener.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const inside = () => page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
  expect(await inside()).toBe(true);
  for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
  expect(await inside(), 'focus left the dialog').toBe(true);
  // every field in it has a label of its own
  await page.getByText('Use your own Supabase project').click();
  await expect(page.getByLabel('Supabase Project URL')).toBeVisible();
  await expect(page.getByLabel('Supabase Anon Public Key')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

/** Urgent help is the screen that matters most: it has to be readable and start at its beginning on the smallest phone. */
test.describe('urgent help on a 320 px phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, timezoneId: 'Europe/London' });

  test('opens at the top, the first number beside readable words, every contact still there', async ({ page }) => {
    await home(page);
    const opener = page.getByTestId('crisis-help-trigger');
    await opener.click();
    const panel = page.getByTestId('crisis-panel');
    await expect(panel.getByRole('heading', { name: 'If you might be in danger, talk to a person now' })).toBeInViewport({ ratio: 1 });
    await expect(panel.locator('a[href="tel:999"]')).toBeInViewport({ ratio: 1 });
    // the words beside each number are wide enough to read, not one word to a line
    for (const words of await panel.getByTestId('crisis-words').all()) expect((await words.boundingBox())!.width).toBeGreaterThanOrEqual(180);
    for (const href of ['tel:999', 'tel:111', 'tel:116123']) await expect(panel.locator(`a[href="${href}"]`), href).toHaveCount(1);
    // heard out of its row, a number says what it is for (found with NVDA: "999, link", "111, link")
    await expect(panel.locator('a[href="tel:999"]')).toHaveAccessibleName('999, Emergency services (UK)');
    await expect(panel.locator('a[href="tel:116123"]')).toHaveAccessibleName('116 123, Samaritans (UK, 24/7, free)');
    expect(await panel.locator('li a').count()).toBeGreaterThanOrEqual(6);
    // the keyboard is inside it, and Escape gives the page back
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid="crisis-panel"]')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(opener).toBeFocused();
  });
});

test('the first Tab of an app page offers to skip to the page itself', async ({ page }) => {
  await home(page);
  await page.goto('/app/settings');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});

test('download, delete, bring back: the history returns, and a wrong file is refused', async ({ page }) => {
  await home(page, { stay_v1_coach_sessions: JSON.stringify([{ id: 'r1', userId: 'local-user', createdAt: '2026-12-01T09:00:00.000Z', completedAt: null, mode: 'text', careContext: 'self_managing', taskText: 'SIMULATED water the plants', barrierType: 'overwhelm', strategyKey: 'task_shrinking', firstStep: 'Fill the can.', plannedMinutes: 10, actualSeconds: 60, outcome: 'started', helpfulRating: 4, crisisTriggered: false }]) });
  await page.goto('/app/settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-json').click()]);
  const saved = await download.path();
  await page.evaluate(() => localStorage.removeItem('stay_v1_coach_sessions'));

  await page.getByTestId('restore-input').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await expect(page.getByTestId('restore-result')).toHaveText('That is not a Stay data file.');

  await page.getByTestId('restore-input').setInputFiles(saved);
  await expect(page.getByTestId('restore-result')).toHaveText('Added 1 block and 0 check-ins.');
  await page.goto('/app/history');
  await expect(page.getByTestId('history-list')).toContainText('SIMULATED water the plants');
});
