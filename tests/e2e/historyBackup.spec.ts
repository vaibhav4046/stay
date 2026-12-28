import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The optional server copy and the feedback button, against a server with a real database
 * (`npm run db:up`, then DATABASE_URL and `node db/migrate.mjs`). Without a database the two sections are not shown.
 */
const violations = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  return r.violations.map((v) => `${v.impact} ${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`);
};

const session = {
  id: 'e2e-1', userId: 'local-user', createdAt: new Date().toISOString(), completedAt: null, mode: 'text', careContext: 'self_managing',
  taskText: 'Reply to the landlord', barrierType: 'overwhelm', strategyKey: 'task_shrinking', firstStep: 'Open a blank message.',
  plannedMinutes: 10, actualSeconds: 60, outcome: 'started', helpfulRating: 4, crisisTriggered: false,
};

const serverCopy = (page: Page) => page.evaluate(async () => (await fetch('/api/history')).json());

test.beforeEach(async ({ page, request }) => {
  const { available } = await (await request.get('/api/history')).json();
  // in CI the database is part of the job: a missing one is a failure, not a skip
  test.skip(!available && !process.env.CI, 'this server has no database');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app/settings');
  await page.evaluate((s) => {
    localStorage.clear();
    localStorage.setItem('stay_v1_coach_sessions', JSON.stringify([s]));
  }, session);
  await page.reload();
});

test('nothing is sent until the person agrees; then it is saved, restored and deleted', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => r.method() !== 'GET' && r.url().includes('/api/history') && sent.push(`${r.method()} ${new URL(r.url()).pathname}`));

  await expect(page.getByTestId('backup-on')).toBeDisabled();
  expect(sent).toEqual([]);
  expect(await violations(page), 'settings with the copy off').toEqual([]);

  await page.getByTestId('backup-agree').check();
  await page.getByTestId('backup-on').click();
  // the first round trip to a cold server and database: slow on a busy machine (it once passed 5 s in a full run)
  await expect(page.getByTestId('backup-count')).toContainText('1 entry', { timeout: 20_000 });
  expect(sent).toEqual(['POST /api/history/consent', 'POST /api/history']);
  expect(await violations(page), 'settings with the copy on').toEqual([]);
  // the key is out of reach of page scripts
  expect(await page.evaluate(() => document.cookie)).not.toContain('stay_history_key');

  await page.evaluate(() => localStorage.removeItem('stay_v1_coach_sessions'));
  await page.getByTestId('backup-restore').click();
  await expect(page.getByText('1 entry copied back to this device.')).toBeVisible();

  await page.getByTestId('delete-start').click();
  await page.getByTestId('delete-confirm').click();
  await expect(page.getByText('All data deleted.')).toBeVisible();
  expect(await serverCopy(page)).toMatchObject({ consented: false, sessions: [] });
});

test('feedback is sent with one press and has no accessibility violation', async ({ page }) => {
  await page.getByTestId('feedback-open').click();
  await expect(page.getByTestId('feedback-send')).toBeDisabled();
  expect(await violations(page), 'feedback sheet').toEqual([]);
  await page.getByTestId('feedback-yes').click();
  await page.getByTestId('feedback-message').fill('The first step was small enough.');
  await page.getByTestId('feedback-send').click();
  await expect(page.getByTestId('feedback-sent')).toBeVisible();
});

test('feedback with crisis words opens urgent help and sends nothing', async ({ page }) => {
  const sent: string[] = [];
  page.on('request', (r) => r.url().includes('/api/feedback') && sent.push(r.url()));
  await page.getByTestId('feedback-open').click();
  await page.getByTestId('feedback-no').click();
  await page.getByTestId('feedback-message').fill('I want to take my own life');
  await page.getByTestId('feedback-send').click();
  await expect(page.getByTestId('crisis-panel')).toBeVisible();
  expect(sent).toEqual([]);
});
