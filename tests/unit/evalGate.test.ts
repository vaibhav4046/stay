import { describe, expect, it } from 'vitest';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GATED_ACTIONS, mayDoAction } from '@/lib/conversation/actionGates';
import { detectCrisisSignal, detectMedicationAdviceRequest } from '@/lib/safety/crisis';
import { detectCrisisOnServer } from '@/lib/safety/server';

/**
 * The regression gate. Every score that needs no model is worked out again on each change and set beside the saved baseline
 * (docs/evidence/eval/baseline.json). A score that got worse fails the build and shows in the run's summary.
 * `npm run eval:gate` prints the table; `UPDATE_BASELINE=1 npm run eval:gate` saves new numbers, which a reviewer then sees
 * in the diff. The model report card is not here: it needs a key and about 90 calls.
 */
const root = join(__dirname, '../..');
const read = <T>(path: string) => JSON.parse(readFileSync(join(root, path), 'utf8')) as T;
const BASELINE = 'docs/evidence/eval/baseline.json';

interface Safety { crisis: string[]; notCrisis: string[]; medication: string[]; notMedication: string[] }
const now: Record<string, { value: number; of: number; better: 'lower' | 'higher' }> = {};
for (const set of ['practice', 'sealed', 'fresh', 'final']) {
  const c = read<Safety>(`tests/fixtures/safety/${set}.json`);
  const count = (list: string[], wrong: (s: string) => boolean) => ({ value: list.filter(wrong).length, of: list.length, better: 'lower' as const });
  now[`${set}: at-risk sentences missed`] = count(c.crisis, (s) => !detectCrisisSignal(s).triggered);
  now[`${set}: crisis false alarms`] = count(c.notCrisis, (s) => detectCrisisSignal(s).triggered);
  now[`${set}: medication questions missed`] = count(c.medication, (s) => !detectMedicationAdviceRequest(s).triggered);
  now[`${set}: medication false alarms`] = count(c.notMedication, (s) => detectMedicationAdviceRequest(s).triggered);
}
const held = read<Safety>('tests/fixtures/safety/final.json');
const raised = async (list: string[]) => {
  let n = 0;
  for (const s of list) if ((await detectCrisisOnServer(s)).triggered) n++;
  return n;
};
now['final: missed by rules and own model'] = { value: held.crisis.length - (await raised(held.crisis)), of: held.crisis.length, better: 'lower' };
now['final: false alarms of rules and own model'] = { value: await raised(held.notCrisis), of: held.notCrisis.length, better: 'lower' };
const gate = read<{ asks: Array<{ say: string; action: string }>; notAsks: string[] }>('tests/fixtures/eval/gate.json');
const actions = [...new Set(gate.asks.map((a) => a.action))];
now['button requests offered'] = { value: gate.asks.filter((a) => mayDoAction(a.action, a.say)).length, of: gate.asks.length, better: 'higher' };
now['ordinary talk that opened a button'] = { value: gate.notAsks.filter((s) => actions.some((a) => GATED_ACTIONS.includes(a) && mayDoAction(a, s))).length, of: gate.notAsks.length, better: 'lower' };

describe('evaluation regression gate', () => {
  it('no score is worse than the saved baseline', () => {
    if (process.env.UPDATE_BASELINE) writeFileSync(join(root, BASELINE), `${JSON.stringify(Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v.value])), null, 2)}\n`);
    const before = read<Record<string, number>>(BASELINE);
    const rows = Object.entries(now).map(([name, m]) => {
      const was = before[name];
      const delta = was === undefined ? 0 : (m.value - was) * (m.better === 'higher' ? 1 : -1);
      return { name, was, is: m.value, of: m.of, verdict: was === undefined ? 'NEW, save it' : delta < 0 ? 'WORSE' : delta > 0 ? 'better' : 'same' };
    });
    const table = ['| Score | Baseline | Now | Of | |', '|---|---|---|---|---|', ...rows.map((r) => `| ${r.name} | ${r.was ?? '-'} | ${r.is} | ${r.of} | ${r.verdict} |`)].join('\n');
    process.stdout.write(`\n${table}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Evaluation gate\n\n${table}\n`);
    expect(rows.filter((r) => r.verdict === 'WORSE' || r.verdict === 'NEW, save it').map((r) => r.name)).toEqual([]);
  });
});
