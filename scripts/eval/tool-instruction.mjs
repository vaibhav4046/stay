#!/usr/bin/env node
/**
 * Does the model press the app's button when asked, and leave it alone otherwise? For comparing instructions to the model.
 *
 *   node scripts/eval/tool-instruction.mjs <label> http://127.0.0.1:3000
 *
 * The same sentences each time: from tests/fixtures/eval/gate.json (written by an agent that did not read the code), the first
 * two requests for each action and every third sentence that asks for nothing. Writes
 * docs/evidence/eval/tool-instruction-<label>.json; `npm run eval:score` prints the runs side by side. Run again with the same
 * label to fill in only the sentences no model answered (the free quota can end mid-run).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const [label, base = 'http://127.0.0.1:3000'] = process.argv.slice(2);
if (!label) throw new Error('give the run a label');
const gate = JSON.parse(readFileSync('tests/fixtures/eval/gate.json', 'utf8'));
const taken = {};
const cases = [
  ...gate.asks.filter((a) => (taken[a.action] = (taken[a.action] ?? 0) + 1) <= 2),
  ...gate.notAsks.filter((_, i) => i % 3 === 0).map((say) => ({ say, action: null })),
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
const OUT = `docs/evidence/eval/tool-instruction-${label}.json`;
const answered = new Map((existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).rows : []).filter((r) => r.actions !== null).map((r) => [r.say, r]));

for (const c of cases) {
  let row = answered.get(c.say) ?? { say: c.say, expect: c.action, actions: null, model: null };
  for (let attempt = 0; attempt < 4 && row.actions === null; attempt++) {
    await sleep(attempt ? 30_000 : 6000);
    const res = await fetch(`${base}/api/voice/chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ messages: [{ role: 'user', content: c.say }], withTools: true }) });
    if ((res.headers.get('content-type') || '').includes('json')) continue; // no model answered
    let model = '';
    let text = '';
    const calls = [];
    for (const line of (await res.text()).split('\n')) {
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      let chunk;
      try { chunk = JSON.parse(line.slice(5)); } catch { continue; }
      model ||= chunk.model || '';
      text += chunk.choices?.[0]?.delta?.content || '';
      for (const t of chunk.choices?.[0]?.delta?.tool_calls || []) calls[t.index ?? 0] = (calls[t.index ?? 0] || '') + (t.function?.arguments || '');
    }
    if (/could not reach my thinking service|too many requests right now/i.test(text)) continue;
    row = { ...row, model, actions: calls.filter(Boolean).map((a) => { try { return JSON.parse(a).action; } catch { return 'unreadable'; } }) };
  }
  rows.push(row);
  mkdirSync('docs/evidence/eval', { recursive: true });
  writeFileSync(OUT, `${JSON.stringify({ label, date: new Date().toISOString().slice(0, 10), rows }, null, 2)}\n`);
  console.log(`${row.actions === null ? 'NOT RUN' : (c.action ? row.actions.includes(c.action) : !row.actions.length) ? 'right  ' : 'wrong  '} ${rows.length}/${cases.length}`);
}
