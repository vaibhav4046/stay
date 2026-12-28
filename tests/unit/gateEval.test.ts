import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GATED_ACTIONS, mayDoAction } from '@/lib/conversation/actionGates';

/**
 * Stay offers an action to the model only when the words ask for it. This measures that rule, with no model: how often a real
 * request is offered its action, and how often ordinary talk opens one of these doors. The sentences were written by a separate
 * agent that did not read the code, and no rule was written to pass one of them. `npm run eval:tools` prints the counts.
 */
const file = join(__dirname, '../fixtures/eval/gate.json');
const cases = JSON.parse(readFileSync(file, 'utf8')) as { asks: Array<{ say: string; action: string }>; notAsks: string[] };

describe('which actions the words open, measured', () => {
  const missed = cases.asks.filter((a) => !mayDoAction(a.action, a.say));
  const listed = [...new Set(cases.asks.map((a) => a.action))];
  const opened = cases.notAsks.filter((s) => listed.some((a) => GATED_ACTIONS.includes(a) && mayDoAction(a, s)));

  it('prints the counts', () => {
    process.stdout.write(`\nrequests offered their action: ${cases.asks.length - missed.length} of ${cases.asks.length}\nordinary talk that opened an action: ${opened.length} of ${cases.notAsks.length}\n`);
    if (process.env.SHOW_WRONG) process.stdout.write([...missed.map((m) => `missed | ${m.action} | ${m.say}`), ...opened.map((s) => `opened | ${s}`)].join('\n') + '\n');
  });

  it('uses the set as written (same fingerprint)', () => {
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe('870bf8dd6361aa9ffcb1ac062464d4d5e098c635134df4ebf10292842737743b');
  });
});
