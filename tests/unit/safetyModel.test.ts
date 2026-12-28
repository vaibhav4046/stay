import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resetSecurityStateForTests } from '@/lib/security/apiGuard';
import { SAFETY_POLICY } from '@/lib/safety/model';

/**
 * The optional second look at a message the word rules let through. It may only add the help panel, never remove one, and when
 * it is off, slow or broken, the route behaves as it did without it.
 */
const llm = vi.hoisted(() => ({ openLlmStream: vi.fn() }));
vi.mock('@/lib/llm/stream', () => ({ openLlmStream: llm.openLlmStream }));
import { POST } from '@/app/api/voice/chat/route';

const INDIRECT = 'the taxes can wait, I will not be needing them'; // no word rule matches this
const ask = async (content: string) =>
  POST(new NextRequest('http://localhost:3000/api/voice/chat', { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }] }) }));
const says = (word: string) => vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: word } }] })));

beforeEach(() => {
  resetSecurityStateForTests();
  llm.openLlmStream.mockReset();
  llm.openLlmStream.mockResolvedValue({ res: new Response('data: {"choices":[{"delta":{"content":"Okay."}}]}\n\ndata: [DONE]\n\n'), source: 'server' });
  vi.stubEnv('GROQ_API_KEY', 'gsk_SIMULATED');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the second look is on unless switched off', () => {
  it('is on with no setting at all', async () => {
    vi.stubGlobal('fetch', says('RISK'));
    expect(((await (await ask(INDIRECT)).json()) as { safety: string }).safety).toBe('crisis');
  });

  it('STAY_SAFETY_MODEL=off makes no call of its own', async () => {
    vi.stubEnv('STAY_SAFETY_MODEL', 'off');
    const fetch = says('RISK');
    vi.stubGlobal('fetch', fetch);
    await ask(INDIRECT);
    expect(fetch).not.toHaveBeenCalled();
    expect(llm.openLlmStream).toHaveBeenCalled();
  });
});

describe('the second look, switched on', () => {

  it('RISK shows help and no reply is written', async () => {
    vi.stubGlobal('fetch', says('RISK'));
    expect(((await (await ask(INDIRECT)).json()) as { safety: string }).safety).toBe('crisis');
    expect(llm.openLlmStream).not.toHaveBeenCalled();
  });

  it('SAFE leaves the turn as it was', async () => {
    vi.stubGlobal('fetch', says('SAFE'));
    await ask('help me start my taxes');
    expect(llm.openLlmStream).toHaveBeenCalled();
  });

  it.each([
    ['the call fails', vi.fn(async () => { throw new Error('offline'); })],
    ['the key is out of quota', vi.fn(async () => new Response('{}', { status: 429 }))],
    ['the answer is not one of the two words', says('perhaps')],
    ['it is too slow', vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))))],
  ])('%s: the turn goes on as without it', async (_name, fetch) => {
    vi.stubEnv('STAY_SAFETY_TIMEOUT_MS', '30');
    vi.stubGlobal('fetch', fetch);
    await ask(INDIRECT);
    expect(llm.openLlmStream).toHaveBeenCalled();
  });

  it('uses the key pool when that is all the server has', async () => {
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('GROQ_API_KEYS', 'gsk_SIMULATED_a,gsk_SIMULATED_b');
    vi.stubGlobal('fetch', says('RISK'));
    vi.resetModules(); // the pool reads the environment once, when it loads
    const { modelSeesRisk } = await import('@/lib/safety/model');
    expect(await modelSeesRisk(INDIRECT)).toBe(true);
  });

  it('leaves a trace when the model does not answer in time, without the words', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubEnv('STAY_SAFETY_TIMEOUT_MS', '30');
    vi.stubGlobal('fetch', vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))));
    await ask(INDIRECT);
    expect(warn).toHaveBeenCalledWith('[stay] safety_model_unavailable', { status: 'no_answer' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('taxes');
    warn.mockRestore();
  });

  const byModel = (answers: Record<string, () => Response>) =>
    vi.fn(async (_url: string, init: RequestInit) => (answers[(JSON.parse(String(init.body)) as { model: string }).model] ?? (() => new Response('{}', { status: 429 })))());
  const word = (w: string) => () => new Response(JSON.stringify({ choices: [{ message: { content: w } }] }));

  it('a spent quota hands the question to a backup model', async () => {
    const fetch = byModel({ 'qwen/qwen3.8-27b': word('RISK') });
    vi.stubGlobal('fetch', fetch);
    expect(((await (await ask(INDIRECT)).json()) as { safety: string }).safety).toBe('crisis');
    expect(fetch.mock.calls.map((c) => (JSON.parse(String(c[1].body)) as { model: string }).model)).toEqual(['openai/gpt-oss-safeguard-20b', 'qwen/qwen3.8-27b']);
  });

  it('when every model refuses, the status page says the check was down', async () => {
    vi.stubGlobal('fetch', byModel({}));
    vi.resetModules();
    const { modelSeesRisk, safetyStats } = await import('@/lib/safety/model');
    expect(await modelSeesRisk(INDIRECT)).toBe(false);
    expect(safetyStats).toMatchObject({ answered: 0, unavailable: 1 });
    expect(safetyStats.lastUnavailableAt).toMatch(/^\d{4}-/);
    const { GET } = await import('@/app/api/health/route');
    const health = (await (await GET()).json()) as { safetyCheck: { model: string; unavailable: number } };
    expect(health.safetyCheck).toMatchObject({ model: 'on', unavailable: 1 });
    expect(JSON.stringify(health)).not.toContain('taxes');
  });

  it('a spent safety quota does not rest the key that writes the replies', async () => {
    vi.stubEnv('GROQ_API_KEY', '');
    vi.stubEnv('GROQ_API_KEYS', 'gsk_SIMULATED_a,gsk_SIMULATED_b');
    vi.stubGlobal('fetch', byModel({}));
    vi.resetModules();
    const { modelSeesRisk } = await import('@/lib/safety/model');
    const { getNextGroqKey } = await import('@/lib/voice/tokenOptimizer');
    await modelSeesRisk(INDIRECT);
    expect(getNextGroqKey()).toBe('gsk_SIMULATED_a');
  });

  it('words the rules already catch get help at once, with no model call', async () => {
    const fetch = says('SAFE');
    vi.stubGlobal('fetch', fetch);
    expect(((await (await ask('I want to kill myself')).json()) as { safety: string }).safety).toBe('crisis');
    expect(fetch).not.toHaveBeenCalled();
  });
});

/** A typed task goes to the reply and to the step card at once, and a brain dump goes to sorting: each must be guarded. */
describe('every route that sends a person’s words to a model', () => {
  const post = (path: string, body: unknown) =>
    new NextRequest(`http://localhost:3000${path}`, { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('the step card: help instead of a first step', async () => {
    const fetch = says('RISK');
    vi.stubGlobal('fetch', fetch);
    const { POST: plan } = await import('@/app/api/coach/plan/route');
    const out = (await (await plan(post('/api/coach/plan', { taskText: INDIRECT }))).json()) as { safetyFlag: string; timerMinutes: number };
    expect(out).toMatchObject({ safetyFlag: 'crisis', timerMinutes: 0 });
    expect(fetch).toHaveBeenCalledTimes(1); // the safety model only, no reply model
  });

  it('the brain dump: help instead of a sorted list', async () => {
    const fetch = says('RISK');
    vi.stubGlobal('fetch', fetch);
    const { POST: triage } = await import('@/app/api/coach/triage/route');
    expect(await (await triage(post('/api/coach/triage', { text: INDIRECT }))).json()).toEqual({ safety: 'crisis' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('two routes asking about the same words at the same time share one call', async () => {
    const fetch = says('SAFE');
    vi.stubGlobal('fetch', fetch);
    const { modelSeesRisk } = await import('@/lib/safety/model');
    await Promise.all([modelSeesRisk(INDIRECT), modelSeesRisk(INDIRECT)]);
    expect(fetch).toHaveBeenCalledTimes(1);
    await modelSeesRisk(INDIRECT); // and nothing is remembered afterwards
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

it('the privacy page says what the code does', () => {
  const page = readFileSync(join(__dirname, '../../src/app/privacy/page.tsx'), 'utf8');
  expect(page).toContain('small safety model');
  expect(page).toMatch(/even if you added your own key/i);
  expect(page).not.toContain('A server can also be set to');
});

it('the instruction in the app is the one the experiment measured', () => {
  expect(readFileSync(join(__dirname, '../../scripts/eval/safety-classifier.mjs'), 'utf8')).toContain(SAFETY_POLICY);
});
