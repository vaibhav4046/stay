import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { installFakeFastVoice } from './helpers/fakeFastVoice';
import { askStay } from './helpers/askStay';

/**
 * axe on every web route and every state a person can reach, on a desktop screen and at 320 px (the smallest width WCAG 1.4.10
 * asks for). All impact levels count: WCAG 2.0, 2.1 and 2.2 A and AA, plus axe's best practices. Each state also has to fit the
 * width: nothing may scroll sideways.
 *
 * Run it alone with `npm run axe`. Set AXE_SHOTS=<folder> to save a picture of each state for a design review.
 * axe checks what a machine can check. It does not replace a person with a screen reader.
 */

const SIZES = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: '320px', width: 320, height: 700 },
] as const;

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

test.use({
  permissions: ['microphone', 'camera'],
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] },
  // axe measures colour as it is painted: a half-faded element would be judged on a colour nobody is meant to read
  contextOptions: { reducedMotion: 'reduce' },
});

/* ---- what is on this device before the page opens --------------------------------------------------------- */

const now = () => new Date().toISOString();
const profile = (patch: object = {}) => ({
  userId: 'local-user', careContext: 'self_managing', interactionMode: 'voice_and_text', proactiveCheckins: true,
  onboardingCompleted: true, updatedAt: now(), ...patch,
});
const session = (n: number, patch: object = {}) => ({
  id: `axe-${n}`, userId: 'local-user', createdAt: new Date(Date.now() - n * 3_600_000).toISOString(), completedAt: now(), mode: 'text',
  careContext: 'self_managing', taskText: `SIMULATED task ${n}: reply to the landlord about the lease`, barrierType: 'overwhelm',
  strategyKey: 'task_shrinking', firstStep: 'Open a blank message.', plannedMinutes: 10, actualSeconds: 600,
  outcome: ['started', 'partly_started', 'not_started', 'paused_or_stopped'][n % 4], helpfulRating: 4, crisisTriggered: false, ...patch,
});
const SESSIONS = [1, 2, 3, 4, 5].map((n) => session(n));
const CHECKINS = [0, 1, 2].map((n) => ({
  id: `axe-c${n}`, userId: 'local-user', createdAt: new Date(Date.now() - n * 86_400_000).toISOString(), takenStatus: 'taken',
  sideEffectsNoted: n === 1, sideEffectNote: n === 1 ? 'SIMULATED note' : null, focusRating: 3, sleepQuality: 4,
}));

async function seed(page: Page, items: Record<string, unknown> = {}) {
  await page.addInitScript((entries) => {
    if (sessionStorage.getItem('axe-seeded')) return; // a reload keeps what the person did
    sessionStorage.setItem('axe-seeded', '1'); // each test starts in a new browser context, so there is nothing to clear
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  }, items);
}
const onboarded = (page: Page, more: Record<string, unknown> = {}, patch: object = {}) =>
  seed(page, { stay_v1_profile: profile(patch), ...more });

/* ---- fakes: no provider key, no spending ----------------------------------------------------------------- */

/** A voice service that says one short silent clip, for the listening test page. */
async function fakeClips(page: Page) {
  await page.route('**/api/voice/fast-token**', (r) => r.fulfill({ json: { ttsToken: 'SIMULATED' } }));
  await page.routeWebSocket(/assemblyai\.com/, (ws) => {
    ws.onMessage((m) => {
      if (!String(m).includes('Flush')) return;
      ws.send(JSON.stringify({ type: 'Audio', audio: Buffer.alloc(480).toString('base64') }));
      ws.send(JSON.stringify({ type: 'FlushDone' }));
    });
    ws.send(JSON.stringify({ type: 'Begin' }));
  });
}

const sse = (content: string) => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream' },
  body: `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
});
const fakeChat = (page: Page, content = 'Okay. Open the message and type one word.') =>
  page.route('**/api/voice/chat', (route) => (route.request().method() === 'POST' ? route.fulfill(sse(content)) : route.fulfill({ status: 204 })));

/* ---- ways in ---------------------------------------------------------------------------------------------- */

async function home(page: Page, more: Record<string, unknown> = {}, patch: object = {}) {
  await onboarded(page, more, patch);
  await page.goto('/app/today');
  await expect(page.getByTestId('task-input')).toBeVisible();
}
async function say(page: Page, text: string) {
  await page.getByTestId('task-input').fill(text);
  await page.getByTestId('send').click();
}
async function plan(page: Page) {
  await fakeChat(page);
  await home(page);
  await say(page, "I can't start the email to my landlord");
  await expect(page.getByTestId('plan-card')).toBeVisible();
}
async function menu(page: Page, item: string) {
  await home(page);
  await page.getByTestId('menu-button').click();
  await page.getByTestId(item).click();
}
async function ask(page: Page, text: string, action: string, value?: string, more: Record<string, unknown> = {}) {
  await home(page, more);
  await askStay(page, text, { action, value });
  await expect(page.getByTestId('inline-panel')).toBeVisible();
}
async function call(page: Page) {
  const fake = await installFakeFastVoice(page, { chatReplyText: 'Okay. Open the email and type one word. Want to do that now?' });
  await home(page);
  await page.getByTestId('call-direct-stay-btn').click();
  await expect(page.getByTestId('call-overlay')).toHaveAttribute('data-call-state', 'connected', { timeout: 15_000 });
  return fake;
}
const needsDatabase = async (page: Page) => {
  const { available } = await (await page.request.get('/api/history')).json();
  // in CI the database is part of the job: a missing one is a failure, not a skip
  test.skip(!available && !process.env.CI, 'this server has no database');
};

/* ---- every state ------------------------------------------------------------------------------------------ */

const STATES: Array<[string, (page: Page) => Promise<unknown>]> = [
  // public pages
  ['/ landing, first screen', async (p) => { await p.goto('/'); await p.waitForLoadState('networkidle'); }],
  ['/ landing, every section scrolled into view', async (p) => {
    await p.goto('/');
    const height = await p.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y < height; y += 500) { await p.evaluate((v) => window.scrollTo(0, v), y); await p.waitForTimeout(60); }
  }],
  ['/privacy', (p) => p.goto('/privacy')],
  ['/terms', (p) => p.goto('/terms')],
  ['/proof', (p) => p.goto('/proof')],
  ['404 page not found', (p) => p.goto('/no-such-page')],
  ['error boundary', async (p) => {
    await onboarded(p, { stay_v1_coach_sessions: SESSIONS });
    // a fault no page code causes: the date formatter throws, so the History page fails while it draws
    await p.addInitScript(() => { Date.prototype.toLocaleString = () => { throw new Error('SIMULATED fault'); }; });
    await p.goto('/app/history');
    await expect(p.getByText('Something broke. Nothing was lost.')).toBeVisible();
  }],
  ['/app/share, nothing to park', (p) => p.goto('/app/share')],
  ['/app/share, parked', async (p) => { await p.goto('/app/share?text=SIMULATED%20call%20the%20dentist'); await expect(p.getByTestId('share-text')).toBeVisible(); }],

  // lab pages
  ['/lab/latency', (p) => p.goto('/lab/latency')],
  ['/app/today?lab=latency recorder', async (p) => { await onboarded(p); await p.goto('/app/today?lab=latency'); await expect(p.getByTestId('latency-recorder')).toBeVisible(); }],
  ['/lab/voices, not started', (p) => p.goto('/lab/voices')],
  ['/lab/voices, preparing', async (p) => {
    await p.route('**/api/**', () => new Promise(() => {})); // never answers
    await p.goto('/lab/voices');
    await p.getByTestId('lab-prepare').click();
    await expect(p.getByText('Making the voices speak live.')).toBeVisible();
  }],
  ['/lab/voices, failed', async (p) => {
    await p.route('**/api/**', (r) => r.fulfill({ status: 503, json: { error: 'SIMULATED outage' } }));
    await p.goto('/lab/voices');
    await p.getByTestId('lab-prepare').click();
    await expect(p.locator('main [role="alert"]')).toBeVisible();
  }],
  ['/lab/voices, rating', async (p) => {
    await fakeClips(p);
    await p.goto('/lab/voices');
    await p.getByTestId('lab-prepare').click();
    await p.getByTestId('lab-listener').fill('1', { timeout: 15_000 });
    await p.getByTestId('lab-begin').click();
    await p.getByTestId('lab-rate-A-4').click();
  }],
  ['/lab/voices, results saved', async (p) => {
    await seed(p, { 'stay:lab:voices:v1': [{ listener: '1', at: now(), order: ['browser'], ratings: [{ source: 'browser', stars: 3 }] }] });
    await p.goto('/lab/voices');
    await expect(p.getByTestId('lab-summary')).toBeVisible();
  }],

  // waiting for this device's data (the server sends the skeleton; the scripts that replace it are held back)
  ...(['today', 'history', 'treatment', 'reports', 'settings'] as const).map((route): [string, (page: Page) => Promise<unknown>] => [
    `/app/${route}, loading`,
    async (p) => {
      await p.route('**/_next/static/**/*.js', (r) => r.abort());
      await p.goto(`/app/${route}`);
      await expect(p.locator('[aria-busy="true"]')).toBeVisible();
    },
  ]),

  // first visit
  ['today, onboarding', async (p) => { await seed(p); await p.goto('/app/today'); await expect(p.getByTestId('onboarding')).toBeVisible(); }],
  ['today, onboarding with a saved task and an error', async (p) => {
    await seed(p, { stay_pending_prompt: 'SIMULATED reply to the landlord about the lease' });
    await p.goto('/app/today');
    await p.getByTestId('onboarding-done').click();
    await expect(p.getByTestId('onboarding-error')).toBeVisible();
  }],

  // today
  ['today, empty', (p) => home(p)],
  ['today, quiet mode', (p) => home(p, {}, { interactionMode: 'quiet_text_only' })],
  ['today, typing', async (p) => { await home(p); await p.getByTestId('task-input').fill('SIMULATED taxes'); }],
  ['today, reply', async (p) => {
    await fakeChat(p);
    await home(p);
    await say(p, 'What is a virus?');
    await expect(p.getByTestId('chat-agent-message').last()).toContainText('Open the message');
  }],
  ['today, model outage', async (p) => {
    await p.route('**/api/voice/chat', (r) => r.fulfill({ status: 503, json: { error: 'model_unavailable', message: 'I cannot answer right now. Please try again.' } }));
    await home(p);
    await say(p, 'What is a virus?');
    await expect(p.getByText('I cannot answer right now.').first()).toBeVisible();
  }],
  ['today, first step', (p) => plan(p)],
  ['today, focus block', async (p) => { await plan(p); await p.getByTestId('start-timer').click(); await expect(p.getByTestId('timer-card')).toBeVisible(); }],
  ['today, how did it go', async (p) => { await plan(p); await p.getByTestId('start-timer').click(); await p.getByTestId('stop-timer').click(); await expect(p.getByTestId('outcome-card')).toBeVisible(); }],
  ['today, logged', async (p) => { await plan(p); await p.getByTestId('start-timer').click(); await p.getByTestId('stop-timer').click(); await p.getByTestId('outcome-started').click(); await expect(p.getByTestId('done-card')).toBeVisible(); }],
  ['today, medication boundary', async (p) => { await home(p); await say(p, 'Should I double my ADHD medication dose?'); await expect(p.getByText(/prescriber|pharmacist/i).first()).toBeVisible(); }],
  ['today, urgent help', async (p) => { await home(p); await p.getByTestId('crisis-help-trigger').click(); await expect(p.getByTestId('crisis-panel')).toBeVisible(); }],
  ['today, urgent help from words', async (p) => { await home(p); await say(p, 'I want to take my own life'); await expect(p.getByTestId('crisis-panel')).toBeVisible(); }],
  ['today, More menu', async (p) => { await home(p); await p.getByTestId('menu-button').click(); }],
  ['today, voice and language', (p) => menu(p, 'menu-voice')],
  ['today, breathing and grounding', async (p) => { await menu(p, 'menu-ground'); await expect(p.getByText('Breathing and grounding')).toBeVisible(); }],
  ['today, game', async (p) => { await home(p); await say(p, 'play a game'); await expect(p.getByTestId('orb-cognitive-games-arena')).toBeVisible(); }],
  ['today, game: go or no-go', async (p) => { await home(p); await say(p, 'play a game'); await p.getByTestId('game-tab-gonogo').click(); }],
  ['today, game: word rally', async (p) => { await home(p); await say(p, 'play a game'); await p.getByTestId('game-tab-wordrally').click(); }],
  ['today, brain dump', async (p) => { await menu(p, 'menu-dump'); await expect(p.getByTestId('dump-input')).toBeVisible(); }],
  ['today, brain dump sorted', async (p) => {
    await p.route('**/api/coach/triage', (r) => r.fulfill({ status: 500, json: {} })); // sorted on the device
    await menu(p, 'menu-dump');
    await p.getByTestId('dump-input').fill('landlord email, taxes, call mum, the bins');
    await p.getByTestId('dump-sort').click();
    await expect(p.getByTestId('dump-result')).toBeVisible();
  }],
  ['today, list for today: empty', (p) => menu(p, 'menu-today')],
  ['today, list for today: items', async (p) => {
    const item = (id: string, bucket: string) => ({ id, text: `SIMULATED ${id}`, bucket, done: false, createdAt: now() });
    await home(p, { stay_today_list_v1: [item('a', 'now'), item('b', 'today'), item('c', 'later')] });
    await p.getByTestId('menu-button').click();
    await p.getByTestId('menu-today').click();
    await p.getByTestId('later-toggle').click();
  }],
  ['today, routines', async (p) => { await menu(p, 'menu-routines'); await expect(p.getByTestId('routine-list')).toBeVisible(); }],
  ['today, new routine with an error', async (p) => { await menu(p, 'menu-routines'); await p.getByTestId('routine-new').click(); await p.getByTestId('routine-save').click(); await expect(p.getByTestId('routine-error')).toBeVisible(); }],
  ['today, running a routine', async (p) => { await menu(p, 'menu-routines'); await p.locator('[data-testid^="routine-start-"]').first().click(); await expect(p.getByTestId('routine-run')).toBeVisible(); }],
  ['today, memory: empty', (p) => ask(p, 'show my memory', 'open', 'memory')],
  ['today, memory: facts', (p) => ask(p, 'show my memory', 'open', 'memory', { stay_user_memory_v1: { name: 'Sam', facts: ['SIMULATED fact'], coreTriggers: ['SIMULATED forms'], knownStrengths: ['SIMULATED music'], recentSessionsSummary: [] } })],
  ['today, check-ins', (p) => ask(p, 'show my reminders', 'open', 'reminders')],
  ['today, check-ins: one set', async (p) => { await ask(p, 'show my reminders', 'open', 'reminders'); await p.getByTestId('remind-20').click(); await expect(p.getByTestId('reminder-list')).toBeVisible(); }],
  ['today, parked thoughts: empty', (p) => ask(p, 'show parked thoughts', 'park_show')],
  ['today, parked thoughts: items', (p) => ask(p, 'show parked thoughts', 'park_show', undefined, { stay_parking_lot: [{ id: 'p1', text: 'SIMULATED call the dentist', at: now() }] })],
  ['today, history panel', (p) => ask(p, 'show my history', 'open', 'history', { stay_v1_coach_sessions: SESSIONS })],
  ['today, call me later', (p) => ask(p, 'call me later', 'open', 'call')],
  ['today, show Stay', async (p) => { await home(p); await p.getByTestId('attach-button').click(); await expect(p.getByTestId('share-screen')).toBeVisible(); }],
  ['today, picture ready to send', async (p) => {
    await home(p);
    const png = await p.screenshot({ clip: { x: 0, y: 0, width: 64, height: 64 } }); // any real picture
    await p.getByTestId('picture-input').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
    await expect(p.getByTestId('pending-picture')).toBeVisible();
  }],
  ['today, sharing the camera', async (p) => { await home(p, {}, { interactionMode: 'quiet_text_only' }); await p.getByTestId('attach-button').click(); await p.getByTestId('share-camera').click(); await expect(p.getByTestId('share-bar')).toBeVisible(); }],
  ['today, microphone consent', async (p) => { await home(p); await p.getByTestId('mic-button').click(); await p.getByText('How this works').click(); await expect(p.getByTestId('mic-consent-sheet')).toBeVisible(); }],
  ['today, call ringing', async (p) => { await installFakeFastVoice(p); await home(p); await p.getByTestId('call-direct-stay-btn').click(); await expect(p.getByTestId('call-overlay')).toBeVisible(); }],
  ['today, on a call', async (p) => {
    const fake = await call(p);
    fake.pushSttFinal('I need to reply to my landlord and I keep avoiding it.', 0);
    await expect(p.getByTestId('caption-stay')).toContainText('Open the email', { timeout: 10_000 });
  }],
  ['today, voice conversation', async (p) => {
    const fake = await installFakeFastVoice(p, { chatReplyText: 'Okay. Open the email and type one word. Want to do that now?' });
    await home(p);
    await p.getByTestId('mic-button').click();
    await expect(p.getByTestId('orb-status')).toHaveText('Listening', { timeout: 10_000 });
    fake.pushSttFinal('I need to reply to my landlord and I keep avoiding it.', 0);
    await expect(p.getByTestId('chat-agent-message').last()).toContainText('Open the email', { timeout: 10_000 });
  }],
  ['today, voice unavailable', async (p) => {
    await p.route('**/api/voice/fast-token**', (r) => r.fulfill({ status: 503, json: { error: 'SIMULATED' } }));
    await p.route('**/api/voice/token**', (r) => r.fulfill({ status: 503, json: { error: 'SIMULATED' } }));
    await home(p, { 'stay:mic_consented:v1': '1' });
    await p.getByTestId('mic-button').click();
    await expect(p.getByTestId('orb-status')).not.toHaveText(/^(Connecting|Listening)?$/, { timeout: 15_000 });
  }],
  ...(([['report', 'inline-reports'], ['settings', 'inline-settings'], ['check-in', 'inline-treatment']] as const).map(([words, testId]): [string, (page: Page) => Promise<unknown>] => [
    `today, ${words} inside a call`,
    async (p) => {
      const fake = await installFakeFastVoice(p, { chatToolCall: (_t, withTools) => (withTools ? { action: 'open', value: words === 'check-in' ? 'checkin' : words === 'report' ? 'reports' : words } : null) });
      await home(p);
      await p.getByTestId('mic-button').click();
      await expect(p.getByTestId('orb-status')).toHaveText('Listening', { timeout: 10_000 });
      fake.pushSttFinal(`show my ${words} page`, 0);
      await expect(p.getByTestId(testId)).toBeVisible({ timeout: 10_000 });
    },
  ])),
  ['today, check-in from Stay', async (p) => {
    await onboarded(p);
    await p.goto('/app/today');
    await p.evaluate(async () => {
      const cache = await caches.open('stay-inbox');
      const at = Date.now() - 60_000;
      await cache.put(`/__stay-inbox/${at}`, new Response(JSON.stringify({ at, body: 'Morning. One small thing is enough to start.' })));
    });
    await p.reload();
    await expect(p.getByTestId('checkin-inbox')).toBeVisible();
  }],
  ['today, install offer', async (p) => {
    await home(p);
    await p.evaluate(() => window.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) })));
    await expect(p.getByTestId('install-prompt')).toBeVisible();
  }],
  ['today, Stay is calling', async (p) => { await home(p, { 'stay:scheduled-call:v1': String(Date.now() - 1000) }); await expect(p.getByTestId('incoming-call')).toBeVisible({ timeout: 10_000 }); }],

  // history
  ['history, empty', async (p) => { await onboarded(p); await p.goto('/app/history'); await expect(p.getByTestId('week-tally')).toBeVisible(); }],
  ['history, entries and check-ins', async (p) => { await onboarded(p, { stay_v1_coach_sessions: SESSIONS, stay_v1_treatment_checkins: CHECKINS }); await p.goto('/app/history'); await expect(p.getByTestId('history-list')).toBeVisible(); }],
  ['history, deleted with undo', async (p) => { await onboarded(p, { stay_v1_coach_sessions: SESSIONS }); await p.goto('/app/history'); await p.getByTestId('history-delete-axe-1').click(); await expect(p.getByTestId('history-undo-toast')).toBeVisible(); }],
  ['history, before setup', async (p) => { await seed(p); await p.goto('/app/history'); await expect(p.getByTestId('onboarding-guide-banner')).toBeVisible(); }],

  // check-in (treatment)
  ['treatment, empty', async (p) => { await onboarded(p); await p.goto('/app/treatment'); await expect(p.getByTestId('checkin-form')).toBeVisible(); }],
  ['treatment, on medication with side effects', async (p) => {
    await onboarded(p, { stay_v1_treatment_checkins: CHECKINS.slice(1) }, { careContext: 'medicated' });
    await p.goto('/app/treatment');
    await p.getByTestId('side-effects-toggle').click();
  }],
  ['treatment, saved', async (p) => { await onboarded(p); await p.goto('/app/treatment'); await p.getByTestId('checkin-submit').click(); }],
  ['treatment, before setup', async (p) => { await seed(p); await p.goto('/app/treatment'); await expect(p.getByTestId('onboarding-guide-banner')).toBeVisible(); }],

  // report
  ['reports, empty', async (p) => { await onboarded(p); await p.goto('/app/reports'); await expect(p.getByTestId('report-preview')).toBeVisible(); }],
  ['reports, with data', async (p) => { await onboarded(p, { stay_v1_coach_sessions: SESSIONS, stay_v1_treatment_checkins: CHECKINS }, { careContext: 'medicated' }); await p.goto('/app/reports'); await expect(p.getByTestId('report-preview')).toBeVisible(); }],
  ['reports, downloaded', async (p) => { await onboarded(p, { stay_v1_coach_sessions: SESSIONS }); await p.goto('/app/reports'); await p.getByTestId('export-pdf').click(); await expect(p.getByTestId('pdf-success-status')).toBeVisible({ timeout: 15_000 }); }],

  // settings
  ['settings', async (p) => { await onboarded(p); await p.goto('/app/settings'); await expect(p.getByTestId('delete-start')).toBeVisible(); }],
  ['settings, file refused', async (p) => {
    await onboarded(p);
    await p.goto('/app/settings');
    await p.getByTestId('restore-input').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from('{}') });
    await expect(p.getByTestId('restore-result')).toBeVisible();
  }],
  ['settings, delete confirm', async (p) => { await onboarded(p); await p.goto('/app/settings'); await p.getByTestId('delete-start').click(); await expect(p.getByTestId('delete-confirm')).toBeVisible(); }],
  ['settings, advanced keys open', async (p) => { await onboarded(p); await p.goto('/app/settings'); await p.getByTestId('keys-section').locator('summary').click(); await p.getByTestId('provider-custom').click(); }],
  ['settings, sign in', async (p) => {
    await onboarded(p);
    await p.goto('/app/settings');
    await p.getByTestId('settings-signin-btn').click();
    await p.getByText('Use your own Supabase project').click();
    await expect(p.getByTestId('google-signin-btn')).toBeVisible();
  }],
  ['settings, server copy off', async (p) => { await needsDatabase(p); await onboarded(p); await p.goto('/app/settings'); await expect(p.getByTestId('backup-agree')).toBeVisible(); }],
  ['settings, server copy on', async (p) => {
    await needsDatabase(p);
    await onboarded(p, { stay_v1_coach_sessions: [session(1)] });
    await p.goto('/app/settings');
    await p.getByTestId('backup-agree').check();
    await p.getByTestId('backup-on').click();
    await expect(p.getByTestId('backup-count')).toContainText('1 entry', { timeout: 20_000 });
  }],
  ['settings, server delete refused', async (p) => {
    await p.route('**/api/history', (r) => (r.request().method() === 'DELETE' ? r.fulfill({ status: 503, json: {} }) : r.fulfill({ json: { available: true, consented: true, sessions: [] } })));
    await onboarded(p);
    await p.goto('/app/settings');
    await p.getByTestId('backup-delete').click();
    await expect(p.getByTestId('backup-retry')).toBeVisible();
  }],
  ['settings, feedback', async (p) => { await needsDatabase(p); await onboarded(p); await p.goto('/app/settings'); await p.getByTestId('feedback-open').click(); await p.getByTestId('feedback-yes').click(); }],
  ['settings, feedback failed', async (p) => {
    await needsDatabase(p);
    await p.route('**/api/feedback', (r) => r.fulfill({ status: 500, json: {} }));
    await onboarded(p);
    await p.goto('/app/settings');
    await p.getByTestId('feedback-open').click();
    await p.getByTestId('feedback-yes').click();
    await p.getByTestId('feedback-send').click();
    await expect(p.getByText('Stay could not send this.')).toBeVisible();
  }],
];

const report = (result: Awaited<ReturnType<AxeBuilder['analyze']>>) =>
  result.violations.map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes.map((n) => n.target.join(' ')).slice(0, 4).join(' | ')}`);

/**
 * The header, the composer and the tab bar stay on screen while the page scrolls under them. axe would read a button that is
 * half under one of them as a small target, so the size of targets is judged with those bars laid into the page. That a
 * focused control is never hidden under a bar is its own test (accessibility.spec.ts).
 */
const BARS_IN_FLOW = 'header.glass-bar, [data-testid="composer"], [data-testid="bottom-nav"] { position: static !important; }';

async function audit(page: Page, state: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  const violations = report(await new AxeBuilder({ page }).withTags(TAGS).disableRules(['target-size']).analyze());
  if (process.env.AXE_SHOTS) await page.screenshot({ path: `${process.env.AXE_SHOTS}/${test.info().project.name}-${state.replace(/[^a-z0-9]+/gi, '-')}.png` });
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await page.addStyleTag({ content: BARS_IN_FLOW });
  violations.push(...report(await new AxeBuilder({ page }).withRules(['target-size']).analyze()));
  expect.soft(violations, `axe: ${state}`).toEqual([]);
  expect(sideways, `sideways scroll in px: ${state}`).toBeLessThanOrEqual(1);
}

for (const size of SIZES) {
  test.describe(`axe, every route and state, ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });
    for (const [name, open] of STATES) {
      test(name, async ({ page }) => {
        await open(page);
        await audit(page, `${size.name} ${name}`);
      });
    }
  });
}
