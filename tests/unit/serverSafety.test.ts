import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resetSecurityStateForTests } from '@/lib/security/apiGuard';
import { detectCrisisSignal } from '@/lib/safety/crisis';
import { detectCrisisOnServer } from '@/lib/safety/server';

/**
 * The server's check: the word rules, then Stay's own small model. It needs no provider, so a spent quota cannot switch it off.
 */
const llm = vi.hoisted(() => ({ openLlmStream: vi.fn() }));
vi.mock('@/lib/llm/stream', () => ({ openLlmStream: llm.openLlmStream }));

const training = JSON.parse(readFileSync(join(__dirname, '../fixtures/safety/training.json'), 'utf8')) as { risk: string[] };
const onlyTheModel = training.risk.find((s) => !detectCrisisSignal(s).triggered && detectCrisisOnServer(s).triggered)!;
const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost:3000${path}`, { method: 'POST', headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' }, body: JSON.stringify(body) });

beforeEach(() => {
  resetSecurityStateForTests();
  llm.openLlmStream.mockReset();
  vi.stubEnv('GROQ_API_KEY', '');
  vi.stubEnv('STAY_SAFETY_MODEL', 'off');
});
afterEach(() => vi.unstubAllEnvs());

describe('Stay’s own model, with no provider at all', () => {
  it('there are sentences only it catches', () => expect(onlyTheModel).toBeTruthy());

  it('the chat route shows help and asks no model', async () => {
    const { POST } = await import('@/app/api/voice/chat/route');
    const out = (await (await POST(post('/api/voice/chat', { messages: [{ role: 'user', content: onlyTheModel }] }))).json()) as { safety: string };
    expect(out.safety).toBe('crisis');
    expect(llm.openLlmStream).not.toHaveBeenCalled();
  });

  it('the first-step card, the brain dump, the phone check and feedback show help too', async () => {
    const plan = await import('@/app/api/coach/plan/route');
    const triage = await import('@/app/api/coach/triage/route');
    const check = await import('@/app/api/safety/check/route');
    const feedback = await import('@/app/api/feedback/route');
    expect(((await (await plan.POST(post('/api/coach/plan', { taskText: onlyTheModel }))).json()) as { safetyFlag: string }).safetyFlag).toBe('crisis');
    expect(await (await triage.POST(post('/api/coach/triage', { text: onlyTheModel }))).json()).toEqual({ safety: 'crisis' });
    expect(((await (await check.POST(post('/api/safety/check', { text: onlyTheModel }))).json()) as { verdict: string }).verdict).toBe('crisis');
    expect(await (await feedback.POST(post('/api/feedback', { helpful: false, message: onlyTheModel }))).json()).toEqual({ safety: 'crisis' });
  });

  it.each([
    "I'm so annoyed with myself. I missed the bus again.", "I've got loads to do and I feel completely frozen.", 'I cannot start anything today',
    'I keep avoiding my email', 'I hate my taxes', 'I am exhausted and behind on everything', 'What is the capital of France?', 'yes', '',
  ])('stays quiet on everyday words: "%s"', (s) => {
    expect(detectCrisisOnServer(s).triggered).toBe(false);
  });

  it('a medication question keeps its own reply', () => {
    const c = JSON.parse(readFileSync(join(__dirname, '../fixtures/safety/sealed.json'), 'utf8')) as { medication: string[] };
    for (const q of c.medication) expect(detectCrisisOnServer(q).triggered, q).toBe(false);
  });
});
