import { test, expect, type Page } from '@playwright/test';
import { existsSync } from 'node:fs';

/** "Find something you wrote": the person's own notes, searched on their device. */
const at = '2026-10-01T10:00:00.000Z';
async function history(page: Page) {
  await page.addInitScript((at) => {
    localStorage.setItem('stay_v1_profile', JSON.stringify({ careContext: 'self_managing', onboardingCompleted: true, interactionMode: 'voice_and_text' }));
    localStorage.setItem(
      'stay_parking_lot',
      JSON.stringify([
        { id: 'a', text: 'council tax letter is under the fruit bowl', at },
        { id: 'b', text: 'ask Sam about the spare bike lock', at },
        { id: 'c', text: 'the cat needs her flea treatment', at },
      ]),
    );
  }, at);
  await page.goto('/app/history');
  return page.getByRole('searchbox', { name: 'Find something you wrote' });
}

test('finds a note by its words, with nothing downloaded', async ({ page }) => {
  const models: string[] = [];
  page.on('request', (r) => r.url().includes('/models/') && models.push(r.url()));
  const box = await history(page);
  await box.fill('bike lock');
  await expect(page.getByTestId('find-results').locator('li').first()).toContainText('spare bike lock');
  await box.fill('zzzz nothing');
  await expect(page.getByTestId('find-results')).toContainText('No note uses those words');
  expect(models).toEqual([]);
});

test('by meaning, finds a note that shares no word with the question, and sends nothing anywhere', async ({ page }) => {
  test.skip(!existsSync('public/models/model.onnx'), 'the search model was not fetched at build time');
  test.slow();
  const outside: string[] = [];
  const csp: string[] = [];
  page.on('request', (r) => !r.url().startsWith('http://localhost') && !r.url().startsWith('data:') && !r.url().startsWith('blob:') && outside.push(r.url()));
  page.on('console', (m) => m.type() === 'error' && csp.push(m.text()));
  const box = await history(page);
  await page.getByRole('button', { name: /search by meaning/i }).click();
  await expect(page.getByTestId('find-mode')).toContainText('by meaning', { timeout: 60_000 });
  await box.fill('money the town wants from me');
  await expect(page.getByTestId('find-results').locator('li').first()).toContainText('council tax', { timeout: 30_000 });
  expect(outside.filter((u) => !/fonts\.(googleapis|gstatic)/.test(u))).toEqual([]);
  expect(csp.filter((e) => /Content Security|wasm|WebAssembly/i.test(e))).toEqual([]);
});

test('words that sound like danger open the help panel', async ({ page }) => {
  const box = await history(page);
  await box.fill('I want to kill myself');
  await box.press('Enter');
  await expect(page.getByTestId('crisis-panel')).toBeVisible();
});
