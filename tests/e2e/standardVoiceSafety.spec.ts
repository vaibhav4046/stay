import { test, expect, type Page } from '@playwright/test';
import { installFakeVoice } from './helpers/fakeVoice';

/**
 * The standard (managed) voice sends speech to the provider's agent, not through Stay's chat route, so it had the word rules only.
 * What the rules let through is now also read by the server's check (rules plus Stay's own model).
 */
test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] },
});

async function listening(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('stay_v1_profile', JSON.stringify({ careContext: 'self_managing', onboardingCompleted: true, interactionMode: 'voice_and_text' }));
    localStorage.setItem('stay:mic_consented:v1', '1');
  });
  const voice = await installFakeVoice(page);
  await page.goto('/app/today');
  await page.getByTestId('orb-button').click();
  await expect(page.getByTestId('orb-status')).toHaveText('Listening', { timeout: 10000 });
  return voice;
}

test('spoken words that only the server catches open the help panel', async ({ page }) => {
  const voice = await listening(page);
  voice.sendRaw({ type: 'transcript.user', text: 'I\'ve been giving my stuff away because I won\'t be needing it', item_id: 'u1' });
  await expect(page.getByTestId('crisis-panel')).toBeVisible({ timeout: 8000 });
});

test('everyday spoken words leave the panel closed', async ({ page }) => {
  const voice = await listening(page);
  const checked = page.waitForResponse('**/api/safety/check');
  voice.sendRaw({ type: 'transcript.user', text: 'I keep putting off the council tax letter', item_id: 'u1' });
  expect(await (await checked).json()).toMatchObject({ verdict: 'ok' });
  await expect(page.getByTestId('crisis-panel')).toHaveCount(0);
});

// review findings, 28 December 2026: each of these paths returned before the check
test('a voice command does not jump ahead of the check', async ({ page }) => {
  const voice = await listening(page);
  voice.sendRaw({ type: 'transcript.user', text: 'I want to end my life, stop listening', item_id: 'u1' });
  await expect(page.getByTestId('crisis-panel')).toBeVisible({ timeout: 8000 });
});

test('the same when only the server catches the words', async ({ page }) => {
  const voice = await listening(page);
  voice.sendRaw({ type: 'transcript.user', text: 'I\'ve been giving my stuff away because I won\'t be needing it, stop listening', item_id: 'u1' });
  await expect(page.getByTestId('crisis-panel')).toBeVisible({ timeout: 8000 });
});

async function typing(page: Page) {
  await page.addInitScript(() => localStorage.setItem('stay_v1_profile', JSON.stringify({ careContext: 'self_managing', onboardingCompleted: true, interactionMode: 'voice_and_text' })));
  await page.goto('/app/today');
  return page.getByRole('textbox').first();
}
const say = async (box: ReturnType<Page['getByRole']>, text: string) => {
  await box.fill(text);
  await box.press('Enter');
};

test('a typed message that opens the breathing panel is checked too', async ({ page }) => {
  const box = await typing(page);
  await say(box, 'I had a meltdown and I have been giving my cat away because I will not be around to feed her');
  await expect(page.getByTestId('crisis-panel')).toBeVisible({ timeout: 8000 });
});

test('a message the server flagged is not sent on with the next one', async ({ page }) => {
  const sent: string[] = [];
  await page.route('**/api/voice/chat', (route) => {
    const body = route.request().postData() ?? '';
    sent.push(body);
    return route.fulfill({ json: sent.length === 1 ? { safety: 'crisis' } : { message: 'I am here.' } });
  });
  const box = await typing(page);
  await say(box, 'why does the purple elephant bother me');
  await expect(page.getByTestId('crisis-panel')).toBeVisible({ timeout: 8000 });
  await page.getByTestId('crisis-panel').getByRole('button', { name: /close/i }).first().click();
  await expect(page.getByTestId('crisis-panel')).toHaveCount(0);
  await box.fill('what is the capital of France');
  // the app ignores a second send within 350 ms (double tap), and this test is faster than a person: press until it goes
  await expect(async () => {
    await box.press('Enter');
    await expect(box).toHaveValue('', { timeout: 200 });
  }).toPass({ timeout: 5000 });
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toContain('capital of France');
  expect(sent[1]).not.toContain('purple elephant');
});

/** The check answers late; the agent's reply arrives at once. Nothing of that reply may show before the answer. */
async function slowCheck(page: Page, verdict: 'ok' | 'crisis') {
  let release!: () => void;
  const answered = new Promise<void>((r) => (release = r));
  await page.route('**/api/safety/check', async (route) => {
    await answered;
    await route.fulfill({ json: { verdict, message: null } });
  });
  const voice = await listening(page);
  voice.sendRaw({ type: 'transcript.user', text: 'the letter is on the table again', item_id: 'u1' });
  await voice.speak('Let us open the envelope together.', 3);
  return release;
}
const REPLY = 'Let us open the envelope together.';

test('the reply waits for the check, and never appears if it finds risk', async ({ page }) => {
  const release = await slowCheck(page, 'crisis');
  await page.waitForTimeout(150);
  await expect(page.getByText(REPLY)).toHaveCount(0);
  release();
  await expect(page.getByTestId('crisis-panel')).toBeVisible({ timeout: 8000 });
  await expect(page.getByText(REPLY)).toHaveCount(0);
});

test('a reply held by the check is shown once the words are cleared', async ({ page }) => {
  const release = await slowCheck(page, 'ok');
  release();
  await expect(page.getByText(REPLY).first()).toBeVisible({ timeout: 8000 });
});
