import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReplyHold } from '@/lib/safety/holdReply';

const later = () => {
  let answer!: (risk: boolean) => void;
  return { check: new Promise<boolean>((r) => (answer = r)), answer };
};
const offer = (hold: ReturnType<typeof createReplyHold>, type: string, ran: string[]) => hold.offer(type, () => ran.push(type));

describe('the reply waits for the check', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('holds only the reply, and plays it in order when there is no risk', async () => {
    const hold = createReplyHold();
    const ran: string[] = [];
    expect(offer(hold, 'reply.audio', ran)).toBe(false); // nothing is being checked
    const c = later();
    hold.wait(c.check);
    for (const type of ['reply.started', 'reply.audio', 'tool.call', 'reply.done']) expect(offer(hold, type, ran)).toBe(true);
    expect(offer(hold, 'transcript.user', ran)).toBe(false);
    c.answer(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(ran).toEqual(['reply.started', 'reply.audio', 'tool.call', 'reply.done']);
  });

  it('throws the reply away when there is risk', async () => {
    const hold = createReplyHold();
    const ran: string[] = [];
    const c = later();
    hold.wait(c.check);
    offer(hold, 'reply.audio', ran);
    c.answer(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(ran).toEqual([]);
  });

  it('never stays silent: a slow check stops holding after 2 s', async () => {
    const hold = createReplyHold();
    const ran: string[] = [];
    hold.wait(later().check);
    offer(hold, 'reply.audio', ran);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ran).toEqual(['reply.audio']);
    expect(offer(hold, 'reply.audio', ran)).toBe(false);
  });

  it('drops unheard sound when they start talking again', async () => {
    const hold = createReplyHold();
    const ran: string[] = [];
    const c = later();
    hold.wait(c.check);
    offer(hold, 'reply.audio', ran);
    offer(hold, 'reply.done', ran);
    expect(offer(hold, 'input.speech.started', ran)).toBe(false);
    c.answer(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(ran).toEqual(['reply.done']);
  });
});
