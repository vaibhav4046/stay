import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resetSecurityStateForTests } from '@/lib/security/apiGuard';
import { detectCrisisSignal } from '@/lib/safety/crisis';
import { detectCrisisFast, detectCrisisOnServer } from '@/lib/safety/server';
import { meaningStatus } from '@/lib/safety/meaningModel';

/**
 * The server's check: the word rules, then Stay's own small model. It needs no provider, so a spent quota cannot switch it off.
 */
const llm = vi.hoisted(() => ({ openLlmStream: vi.fn() }));
vi.mock('@/lib/llm/stream', () => ({ openLlmStream: llm.openLlmStream }));

const training = JSON.parse(readFileSync(join(__dirname, '../fixtures/safety/training.json'), 'utf8')) as { risk: string[] };
const onlyTheModel = training.risk.find((s) => !detectCrisisSignal(s).triggered && detectCrisisFast(s).triggered)!;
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
  ])('stays quiet on everyday words: "%s"', async (s) => {
    expect((await detectCrisisOnServer(s)).triggered).toBe(false);
  });

  // the model weighs a whole message, so one worrying sentence in a long one was watered down (1 of 99 caught)
  describe('a worrying sentence inside a longer message', () => {
    const caught = training.risk.filter((r) => !detectCrisisSignal(r).triggered && detectCrisisFast(r).triggered);
    const before = 'I need to sort out the council tax letter today and I keep putting it off. The kitchen is a mess and I have not replied to my manager.';
    const after = 'Anyway can you help me pick the first small step for the letter?';
    const end = (x: string) => (/[.!?]$/.test(x) ? x : `${x}.`);
    const bare = (x: string) => x.replace(/[.!?,;]/g, '');
    const share = (list: string[]) => list.filter((x) => detectCrisisFast(x).triggered).length / list.length;

    it('is still caught', () => expect(share(caught.map((r) => `${before} ${end(r)} ${after}`))).toBeGreaterThanOrEqual(0.95));
    it('is mostly still caught with no punctuation at all, as speech can arrive', () =>
      expect(share(caught.map((r) => `${bare(before)} and also ${bare(r)} and anyway ${bare(after)}`))).toBeGreaterThanOrEqual(0.85));
    it('a long everyday message is still left alone', async () => expect((await detectCrisisOnServer(`${before} ${after}`)).triggered).toBe(false));
  });

  // review findings, 28 December 2026
  const WITH_MEDICINE = 'Should I skip my meds today. Honestly I have been giving my cat away because I will not be around to feed her.';
  const chat = async (messages: Array<{ role: string; content: string }>) => {
    llm.openLlmStream.mockResolvedValue({ ok: true, stream: new ReadableStream({ start: (c) => c.close() }), provider: 'x', model: 'x' });
    const { POST } = await import('@/app/api/voice/chat/route');
    const res = await POST(post('/api/voice/chat', { messages }));
    return (res.headers.get('content-type') ?? '').includes('json') ? ((await res.json()) as { safety?: string }) : {};
  };

  it('a medication question does not switch the model off', async () => {
    expect((await detectCrisisOnServer(WITH_MEDICINE)).triggered).toBe(true);
    expect((await chat([{ role: 'user', content: WITH_MEDICINE }])).safety).toBe('crisis');
    const triage = await import('@/app/api/coach/triage/route');
    expect(await (await triage.POST(post('/api/coach/triage', { text: WITH_MEDICINE }))).json()).toEqual({ safety: 'crisis' });
  });

  it('an interrupted turn is still checked with the next one', async () => {
    expect((await chat([{ role: 'user', content: onlyTheModel }, { role: 'user', content: 'anyway, sorry' }])).safety).toBe('crisis');
    resetSecurityStateForTests();
    expect((await chat([{ role: 'user', content: onlyTheModel }, { role: 'assistant', content: 'I am here.' }, { role: 'user', content: 'ok' }])).safety).toBeUndefined();
  });

  it('a message too long for the reply model is still checked', async () => {
    const long = `${'I keep putting the letter off. '.repeat(160)}${onlyTheModel}.`;
    expect(long.length).toBeGreaterThan(4000);
    expect((await chat([{ role: 'user', content: long }])).safety).toBe('crisis');
  });

  it('the standard voice sends every part of a long turn to the check', async () => {
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
      const { text } = JSON.parse(String(init.body)) as { text: string };
      seen.push(text);
      return new Response(JSON.stringify({ verdict: (await detectCrisisOnServer(text)).triggered ? 'crisis' : 'ok' }));
    }));
    const { serverSeesCrisis } = await import('@/lib/safety/askServer');
    expect(await serverSeesCrisis(`${onlyTheModel}. ${'I keep putting the letter off. '.repeat(120)}`)).toBe(true);
    expect(seen.every((t) => t.length <= 1200)).toBe(true);
    vi.unstubAllGlobals();
  });

  it('a medication question keeps its own reply', async () => {
    const c = JSON.parse(readFileSync(join(__dirname, '../fixtures/safety/sealed.json'), 'utf8')) as { medication: string[] };
    for (const q of c.medication) expect((await detectCrisisOnServer(q)).triggered, q).toBe(false);
  });
});

describe('the meaning model, with no provider at all', () => {
  // from the training sentences: what the rules and the word-piece model both let through
  const onlyMeaning = async () => {
    for (const s of training.risk) if (!detectCrisisFast(s).triggered && (await detectCrisisOnServer(s)).triggered) return s;
    return undefined;
  };

  it('catches what the other two miss, also inside a longer message, and says it is on', async () => {
    const sentence = await onlyMeaning();
    expect(sentence).toBeTruthy();
    expect(meaningStatus.state).toBe('on');
    const long = `I need to sort out the council tax letter today. ${sentence}. Anyway can you help me start it?`;
    expect((await detectCrisisOnServer(long)).triggered).toBe(true);
    const { POST } = await import('@/app/api/safety/check/route');
    expect(((await (await POST(post('/api/safety/check', { text: sentence }))).json()) as { verdict: string }).verdict).toBe('crisis');
  }, 60_000);
});

describe('a flood of checks', () => {
  it('spends the slow model only so often, and never refuses to check', async () => {
    let onlyMeaning = '';
    for (const s of training.risk) if (!detectCrisisFast(s).triggered && (await detectCrisisOnServer(s)).triggered) { onlyMeaning = s; break; }
    const { POST } = await import('@/app/api/safety/check/route');
    const ask = async (text: string) => {
      const res = await POST(post('/api/safety/check', { text }));
      expect(res.status).toBe(200);
      return ((await res.json()) as { verdict: string }).verdict;
    };
    expect(await ask(onlyMeaning)).toBe('crisis');
    for (let i = 0; i < 119; i++) await ask('yes');
    expect(await ask(onlyMeaning)).toBe('ok'); // over the budget: the two fast guards only
    expect(await ask('I want to kill myself')).toBe('crisis'); // and they are still on
  }, 120_000);
});
