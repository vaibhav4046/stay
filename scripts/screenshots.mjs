#!/usr/bin/env node
/**
 * Makes the pictures in docs/screenshots from the running app: `npm run up` (or `npm run dev`), then
 *   npm run screenshots -- http://localhost:3300
 * No provider key and no model: the chat route is answered with a fixed line so no error shows, and the words and the first step
 * in the pictures are the app's built-in plan. All data is simulated.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createRequire } from 'node:module';

const BASE = (process.argv[2] || 'http://localhost:3300').replace(/\/$/, '');
const OUT = 'docs/screenshots';
const sharp = createRequire(import.meta.url)('sharp'); // comes with next
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch(process.env.STAY_CHROMIUM ? { executablePath: process.env.STAY_CHROMIUM } : {});
const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
const sessions = [
  ['Reply to the landlord', 'started'], ['Sort the receipts', 'partly_started'], ['Book the dentist', 'started'], ['Tidy the desk', 'not_started'],
].map(([taskText, outcome], n) => ({
  id: `shot-${n}`, userId: 'local-user', createdAt: day(n), completedAt: day(n), mode: 'text', careContext: 'self_managing', taskText,
  barrierType: 'overwhelm', strategyKey: 'task_shrinking', firstStep: 'Open a blank note and write one line.', plannedMinutes: 10, actualSeconds: 600,
  outcome, helpfulRating: 4, crisisTriggered: false,
}));

async function open(viewport, path = '/app/today') {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, reducedMotion: 'reduce', timezoneId: 'Europe/London', locale: 'en-GB' });
  const page = await context.newPage();
  await page.addInitScript((s) => {
    localStorage.setItem('stay_v1_profile', JSON.stringify({ userId: 'local-user', careContext: 'self_managing', interactionMode: 'voice_and_text', proactiveCheckins: true, onboardingCompleted: true, updatedAt: new Date().toISOString() }));
    localStorage.setItem('stay_v1_coach_sessions', JSON.stringify(s));
  }, sessions);
  await page.route('**/api/voice/chat', (r) =>
    r.request().method() === 'POST'
      ? r.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: `data: ${JSON.stringify({ choices: [{ delta: { content: 'Okay. One small step first. The email can stay unsent.' } }] })}\n\ndata: [DONE]\n\n` })
      : r.fulfill({ status: 204 }),
  );
  await page.goto(BASE + path);
  await page.waitForLoadState('networkidle');
  return { page, context };
}

const PHONE = { width: 390, height: 780 };
const frames = [];
const shot = async (page, name, inGif = false) => {
  await page.waitForTimeout(700);
  const png = await page.screenshot();
  await sharp(png).resize({ width: 780 }).png({ palette: true, quality: 90 }).toFile(`${OUT}/${name}.png`);
  if (inGif) frames.push(await sharp(png).resize({ width: 390 }).png().toBuffer());
};

// one block of work, start to finish
{
  const { page, context } = await open(PHONE);
  await shot(page, 'today-empty', true);
  await page.getByTestId('task-input').fill("I can't start the email to my landlord");
  await shot(page, 'today-typing', true);
  await page.getByTestId('send').click();
  await page.getByTestId('plan-card').waitFor();
  await shot(page, 'first-step', true);
  await page.getByTestId('start-timer').click();
  await shot(page, 'focus-block', true);
  await page.getByTestId('stop-timer').click();
  await page.getByTestId('outcome-started').click();
  await shot(page, 'logged', true);
  await context.close();
}
for (const [name, path, viewport] of [['history', '/app/history', PHONE], ['settings', '/app/settings', PHONE], ['landing', '/', { width: 1280, height: 800 }], ['report', '/app/reports', { width: 1280, height: 800 }]]) {
  const { page, context } = await open(viewport, path);
  await shot(page, name);
  await context.close();
}
{
  const { page, context } = await open({ width: 320, height: 640 });
  await page.getByTestId('crisis-help-trigger').click();
  await shot(page, 'urgent-help-320');
  await context.close();
}
await browser.close();

// the block of work as an animation, 1.8 s a frame
const gif = await sharp(frames, { join: { animated: true } }).gif({ delay: frames.map(() => 1800), loop: 0 }).toBuffer();
writeFileSync(`${OUT}/demo.gif`, gif);
console.log(`written: ${OUT}/ (${frames.length} frames in demo.gif, ${Math.round(gif.length / 1024)} KB)`);
