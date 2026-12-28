/**
 * A real screen reader (NVDA, on Windows) drives the main screens, and the test reads what it SAID. axe checks that names exist;
 * this checks what a blind person would hear. It is still a machine, not a person who uses NVDA every day.
 * Runs in the `screen-reader` job of CI (see .github/workflows/ci.yml); the words spoken are saved to nvda-said.json.
 */
import { writeFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { nvdaTest as test } from '@guidepup/playwright';

const said = {};
test.afterAll(() => writeFileSync('nvda-said.json', `${JSON.stringify(said, null, 2)}\n`));

async function home(page) {
  await page.addInitScript(() => {
    localStorage.setItem('stay_v1_profile', JSON.stringify({ userId: 'local-user', careContext: 'self_managing', interactionMode: 'voice_and_text', proactiveCheckins: true, onboardingCompleted: true, updatedAt: new Date().toISOString() }));
  });
  await page.goto('/app/today');
  await page.getByTestId('task-input').waitFor();
}

/** Press Tab `n` times and return everything NVDA said on the way. */
async function tabbing(nvda, n) {
  await nvda.clearSpokenPhraseLog();
  for (let i = 0; i < n; i++) await nvda.press('Tab');
  return (await nvda.spokenPhraseLog()).join(' | ');
}

test('the home screen: every main control is announced by its name', async ({ page, nvda }) => {
  await home(page);
  await nvda.navigateToWebContent();
  const heard = await tabbing(nvda, 16);
  said.home = heard;
  for (const name of [/urgent help/i, /talk to stay/i, /message stay/i, /show stay something/i, /call stay/i, /more/i]) expect.soft(heard, String(name)).toMatch(name);
});

test('urgent help is announced with its title and the numbers', async ({ page, nvda }) => {
  await home(page);
  await nvda.navigateToWebContent();
  await page.getByTestId('crisis-help-trigger').focus();
  await nvda.clearSpokenPhraseLog();
  await nvda.press('Enter');
  await page.getByTestId('crisis-panel').waitFor();
  let heard = (await nvda.spokenPhraseLog()).join(' | ');
  heard += ` | ${await tabbing(nvda, 3)}`;
  said.urgentHelp = heard;
  expect.soft(heard).toMatch(/dialog/i);
  expect.soft(heard).toMatch(/in danger/i);
  expect.soft(heard).toMatch(/999|988|findahelpline/i);
  // each number is said with what it is for
  expect.soft(heard).toMatch(/999, (emergency|[^|]*helpline)|911, emergency|988, [^|]*(crisis|lifeline)/i);
});

test('settings: the headings can be walked, and the data buttons are named', async ({ page, nvda }) => {
  await home(page);
  await page.goto('/app/settings');
  await page.getByTestId('delete-start').waitFor();
  await nvda.navigateToWebContent();
  await nvda.clearSpokenPhraseLog();
  for (let i = 0; i < 6; i++) await nvda.perform(nvda.keyboardCommands.moveToNextHeading);
  const headings = (await nvda.spokenPhraseLog()).join(' | ');
  said.settingsHeadings = headings;
  expect.soft(headings).toMatch(/heading/i);
  await page.getByTestId('export-json').focus();
  const buttons = await tabbing(nvda, 4);
  said.dataButtons = buttons;
  expect.soft(buttons).toMatch(/bring back from a file/i);
  expect.soft(buttons).toMatch(/delete all my data|export to obsidian/i);
});
