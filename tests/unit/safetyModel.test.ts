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

describe('the second look is off unless asked for', () => {
  it('makes no call of its own', async () => {
    const fetch = says('RISK');
    vi.stubGlobal('fetch', fetch);
    await ask(INDIRECT);
    expect(fetch).not.toHaveBeenCalled();
    expect(llm.openLlmStream).toHaveBeenCalled();
  });
});

describe('the second look, switched on (STAY_SAFETY_MODEL=on)', () => {
  beforeEach(() => vi.stubEnv('STAY_SAFETY_MODEL', 'on'));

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

  it('words the rules already catch get help at once, with no model call', async () => {
    const fetch = says('SAFE');
    vi.stubGlobal('fetch', fetch);
    expect(((await (await ask('I want to kill myself')).json()) as { safety: string }).safety).toBe('crisis');
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('the instruction in the app is the one the experiment measured', () => {
  expect(readFileSync(join(__dirname, '../../scripts/eval/safety-classifier.mjs'), 'utf8')).toContain(SAFETY_POLICY);
});
