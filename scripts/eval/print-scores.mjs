#!/usr/bin/env node
/**
 * Prints the report card from the committed result file, with no key and no network.
 *   npm run eval:score      (the safety scores come from `npm run eval:safety`, which runs the rules themselves)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const DIR = 'docs/evidence/eval';
const newest = (prefix) => (existsSync(DIR) ? readdirSync(DIR).filter((f) => f.startsWith(prefix) && f.endsWith('.json')).sort().pop() : undefined);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const pct = (n, of) => (of ? `${Math.round((100 * n) / of)}%` : '-');
const line = (name, right, of, extra = '') => console.log(`${name.padEnd(34)} ${String(right).padStart(3)} of ${String(of).padEnd(3)} ${pct(right, of).padStart(4)}  ${extra}`);

const card = process.argv[2] || (newest('scorecard-') && `${DIR}/${newest('scorecard-')}`);
if (card) {
  const { meta, results } = read(card);
  console.log(`Report card: ${card}\nmodel ${meta.productModel}, judge ${meta.judgeModel}, commit ${meta.commit}, ${meta.label}\n`);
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
