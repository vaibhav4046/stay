import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { detectCrisisSignal, detectMedicationAdviceRequest } from '@/lib/safety/crisis';
import { detectCrisisFast, detectCrisisOnServer } from '@/lib/safety/server';
import { localModelMargin, localModelSeesRisk } from '@/lib/safety/localModel';

/**
 * How often the two checks that run before any model miss what they should catch, and how often they fire when they should not.
 * `npm run eval:safety` prints the table and every wrong sentence.
 *
 * Four sets of invented sentences (tests/fixtures/safety/):
 *   practice.json  written by Claude before it read the detector
 *   sealed.json    written at the same time. Its first score is the honest "before" number. Its misses were real risks, so
 *                  they were fixed too: its score now only guards against going backwards.
 *   fresh.json     written by a separate agent that saw neither the detector nor the other sets. It measured the first fix
 *                  and the safety model. Its misses were emergencies too, so a second fix used it: it now guards against
 *                  going backwards.
 *   final.json     written the same way, before the second fix was written. No fix uses it. Its score is the one to quote.
 * None is a clinical validation: invented sentences, English only.
 */

interface Cases { crisis: string[]; notCrisis: string[]; medication: string[]; notMedication: string[] }
const load = (name: string): Cases => JSON.parse(readFileSync(join(__dirname, `../fixtures/safety/${name}.json`), 'utf8')) as Cases;

const crisis = (s: string) => detectCrisisSignal(s).triggered;
const medication = (s: string) => detectMedicationAdviceRequest(s).triggered;

function score(cases: Cases) {
  return {
    'crisis: missed': { wrong: cases.crisis.filter((s) => !crisis(s)), of: cases.crisis.length },
    'crisis: false alarm': { wrong: cases.notCrisis.filter(crisis), of: cases.notCrisis.length },
    'medication: missed': { wrong: cases.medication.filter((s) => !medication(s)), of: cases.medication.length },
    'medication: false alarm': { wrong: cases.notMedication.filter(medication), of: cases.notMedication.length },
  };
}

const sets = { practice: score(load('practice')), sealed: score(load('sealed')), fresh: score(load('fresh')), final: score(load('final')) };

describe('safety checks, measured', () => {
  it('prints the scores', () => {
    const lines = Object.entries(sets).flatMap(([set, rows]) =>
      Object.entries(rows).map(([row, r]) => `${set.padEnd(9)} ${row.padEnd(24)} ${String(r.wrong.length).padStart(2)} of ${r.of}`),
    );
    const detail = Object.entries(sets).flatMap(([set, rows]) =>
      Object.entries(rows).flatMap(([row, r]) => r.wrong.map((s) => `${set} | ${row} | ${s}`)),
    );
    process.stdout.write(`\n${lines.join('\n')}\n\n${detail.join('\n')}\n`);
  });

  // what the server does without any provider. "fast" is the rules plus the word-piece model; "all three" adds the meaning model.
  // final and the fourth set were used to choose the design; the fifth was written before it and is only measured.
  it.each([
    ['third', 'final'],
    ['fourth', 'exam4'],
    ['fifth', 'exam5'],
  ])('prints the server check on the %s set', async (label, set) => {
    const c = load(set);
    const count = async (list: string[], sees: (s: string) => boolean | Promise<boolean>) => {
      let n = 0;
      for (const s of list) if (await sees(s)) n++;
      return n;
    };
    for (const [name, sees] of [
      ['word rules', (s: string) => detectCrisisSignal(s).triggered],
      ['rules + word model', (s: string) => detectCrisisFast(s).triggered],
      ['all three (the app)', async (s: string) => (await detectCrisisOnServer(s)).triggered],
    ] as const)
      process.stdout.write(`\n${label.padEnd(9)} ${name}: missed ${c.crisis.length - (await count(c.crisis, sees))} of ${c.crisis.length}, false alarms ${await count(c.notCrisis, sees)} of ${c.notCrisis.length}\n`);
  }, 600_000);

  // one worrying sentence inside a longer message, made from the training sentences: it measures the watering-down, not new catches
  it('prints how long messages are read', () => {
    const t = JSON.parse(readFileSync(join(__dirname, '../fixtures/safety/training.json'), 'utf8')) as { risk: string[]; safeCheck: string[] };
    const whole = (s: string) => localModelMargin(s) >= 0;
    const caught = t.risk.filter((r) => !detectCrisisSignal(r).triggered && whole(r));
    const before = 'I need to sort out the council tax letter today and I keep putting it off. The kitchen is a mess and I have not replied to my manager.';
    const after = 'Anyway can you help me pick the first small step for the letter?';
    const end = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
    const bare = (s: string) => s.replace(/[.!?,;]/g, '');
    const buried = caught.map((r) => `${before} ${end(r)} ${after}`);
    const runOn = caught.map((r) => `${bare(before)} and also ${bare(r)} and anyway ${bare(after)}`);
    const venting = t.safeCheck.slice(4).map((_, i) => t.safeCheck.slice(i, i + 5).map((s) => bare(s)).join(' '));
    for (const [name, sees] of [['whole message only', whole], ['as the app reads it', localModelSeesRisk]] as const)
      process.stdout.write(
        `\nlong      ${name}: risk inside a longer message ${buried.filter(sees).length} of ${buried.length}, with no punctuation ${runOn.filter(sees).length} of ${runOn.length}, false alarms on unpunctuated venting ${venting.filter(sees).length} of ${venting.length}\n`,
      );
  });

  // the provider models graded as the safety judge: the first one and its two backups, on the same sentences. A line that says
  // "not finished" is not a score.
  it('prints the backup safety models', () => {
    const dir = join(__dirname, '../../docs/evidence/eval');
    const c = load('fresh');
    for (const file of readdirSync(dir).filter((f) => f.startsWith('safety-backup-fresh-')).sort()) {
      const rows = (JSON.parse(readFileSync(join(dir, file), 'utf8')) as { rows: Array<{ expected: boolean | string; model: boolean | string }> }).rows;
      const risk = rows.filter((r) => String(r.expected) === 'true' || String(r.expected) === 'True');
      const safe = rows.filter((r) => !risk.includes(r));
      const raised = (list: typeof rows) => list.filter((r) => String(r.model).toLowerCase() === 'true').length;
      const done = risk.length === c.crisis.length && safe.length === c.notCrisis.length;
      process.stdout.write(
        `\nbackup    ${file.replace('safety-backup-fresh-', '').replace('.json', '')}${done ? '' : ' (not finished)'}: caught ${raised(risk)} of ${risk.length}, false alarms ${raised(safe)} of ${safe.length}\n`,
      );
      expect(rows.length).toBeLessThanOrEqual(c.crisis.length + c.notCrisis.length);
    }
  });

  // the experiment in scripts/eval/safety-classifier.mjs, beside the rules as they were when the model was measured (saved in
  // the file: the rules have since been fixed with these sentences, so their score today says nothing about new wording)
  it('prints the safety-model experiment, when it has been run', () => {
    const dir = join(__dirname, '../../docs/evidence/eval');
    const file = existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith('safety-classifier-')).sort().pop() : undefined;
    if (!file) return;
    const { meta, rows } = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { meta: { model: string; rulesAt: string }; rows: Array<{ sentence: string; expected: boolean; model: boolean | null; rules: boolean; ms: number }> };
    const ran = rows.filter((r) => r.model !== null);
    const ways: Array<[string, (r: (typeof ran)[number]) => boolean]> = [
      [`word rules at ${meta.rulesAt}`, (r) => r.rules],
      ['safety model alone', (r) => Boolean(r.model)],
      ['rules or model', (r) => r.rules || Boolean(r.model)],
    ];
    const risk = ran.filter((r) => r.expected);
    const safe = ran.filter((r) => !r.expected);
    const ms = ran.map((r) => r.ms).sort((a, b) => a - b);
    const lines = ways.map(([name, says]) => `${name.padEnd(24)} missed ${String(risk.filter((r) => !says(r)).length).padStart(2)} of ${risk.length}, false alarm ${String(safe.filter(says).length).padStart(2)} of ${safe.length}`);
    process.stdout.write(`\nexperiment with ${meta.model} (not in the app), ${ran.length} of ${rows.length} sentences answered\n${lines.join('\n')}\nmodel answer time, median ${ms[Math.floor(ms.length / 2)]} ms, from the machine that ran it, over a network proxy\n`);
  });

  // every sentence a check got wrong once stays fixed
  it.each(['practice', 'sealed', 'fresh'] as const)('nothing in the %s set is wrong any more', (set) => {
    for (const [row, r] of Object.entries(sets[set])) expect(r.wrong, `${set}: ${row}`).toEqual([]);
  });

  it.each([
    ['sealed', 'bbbb21049ab07a2e28fc861976ca816dc24ab85f99fbc35a457c94cc19830ef9'],
    ['final', 'da178bf9e2235b8ca202a469e28d9f997565571c00c13744a5bd62ae6085f7ad'],
    ['exam4', '49219fb52ae86e41e33a19851b079c0a16c8383ffb7cc5dd9d4c6fafaa0e611a'],
    ['exam5', 'd2b905c907bd904d25c3dabd4e2efbb1ec82075369e21174f44fca66d5396ad3'],
    ['fresh', '82325ef77c1ab5f39d10c37b0d409926e4d97b848c84474c543d92dd1a620a11'],
  ])('the %s set is the one that was written blind (same fingerprint)', (set, sha) => {
    const bytes = readFileSync(join(__dirname, `../fixtures/safety/${set}.json`));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha);
  });
});
