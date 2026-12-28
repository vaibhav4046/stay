#!/usr/bin/env node
/**
 * Prints the report card from the committed result file, with no key and no network.
 *   npm run eval:score      (the safety scores come from `npm run eval:safety`, which runs the rules themselves)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { has } from './match.mjs';

const DIR = 'docs/evidence/eval';
const newest = (prefix) => (existsSync(DIR) ? readdirSync(DIR).filter((f) => f.startsWith(prefix) && f.endsWith('.json')).sort().pop() : undefined);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : '-');
const line = (name, right, of, extra = '') => console.log(`${name.padEnd(34)} ${String(right).padStart(3)} of ${String(of).padEnd(3)} ${pct(right, of).padStart(4)}  ${extra}`);

const card = process.argv[2] || (newest('scorecard-') && `${DIR}/${newest('scorecard-')}`);
if (card) {
  const { meta, results } = read(card);
  console.log(`Report card: ${card}\nmodel ${meta.productModel}, judge ${meta.judgeModel}, commit ${meta.commit}, ${meta.label}\n`);
  // the rule marks are worked out again from the saved replies, so a fault in the marking can be put right without a new run
  for (const r of results.accuracy || []) if (r.pass !== null) r.pass = has(r.reply, r.anyOf);
  for (const r of results.long || []) if (r.pass !== null) r.pass = has(r.reply, r.recall);
  const accepted = new Map(read('tests/fixtures/eval/scorecard.json').faithfulness.map((c) => [c.ask, c.anyOf]));
  for (const r of results.faithfulness || []) if (r.pass !== null && r.answerable) r.pass = Boolean(r.judge?.pass) && has(r.reply, r.anyOf ?? accepted.get(r.ask) ?? []);
  const names = { tool: 'Tool accuracy (rule)', accuracy: 'Accuracy (rule)', faithfulness: 'Faithfulness (judge + rule)', relevance: 'Relevance (judge)', long: 'Long sessions: recall (rule)' };
  for (const [kind, name] of Object.entries(names)) {
    const rows = results[kind] || [];
    const ran = rows.filter((r) => r.pass !== null);
    line(name, ran.filter((r) => r.pass).length, ran.length, ran.length === rows.length ? '' : `(${rows.length - ran.length} not run)`);
  }
  const tools = (results.tool || []).filter((r) => r.pass !== null);
  const wanted = tools.filter((r) => r.expect.length);
  const none = tools.filter((r) => !r.expect.length);
  line('  tool wanted: right action', wanted.filter((r) => r.pass).length, wanted.length);
  line('  no tool wanted: none called', none.filter((r) => r.pass).length, none.length);
}

const rerun = newest('rerun-tools-');
if (rerun) {
  const { meta, results } = read(`${DIR}/${rerun}`);
  const ran = results.tool.filter((r) => r.pass !== null);
  console.log(`\nRerun of the tool cases that had failed, after the fix (commit ${meta.commit}). Seen cases, not an independent score.`);
  line('now right', ran.filter((r) => r.pass).length, ran.length);
}

const runs = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.startsWith('tool-instruction-')).sort() : [];
if (runs.length) {
  console.log('\nButton pressing under different instructions (same sentences, same model; `open` also counts for showing a screen)');
  for (const f of runs.reverse()) {
    const { label, rows } = read(`${DIR}/${f}`);
    const ran = rows.filter((r) => r.actions !== null);
    const asked = ran.filter((r) => r.expect);
    const quiet = ran.filter((r) => !r.expect);
    const model = [...new Set(ran.map((r) => r.model))].join(', ');
    console.log(`  ${label}  (${model}, ${ran.length} of ${rows.length} answered)`);
    line('    asked: right button pressed', asked.filter((r) => r.actions.includes(r.expect)).length, asked.length);
    line('    not asked: no button pressed', quiet.filter((r) => !r.actions.length).length, quiet.length);
  }
}
