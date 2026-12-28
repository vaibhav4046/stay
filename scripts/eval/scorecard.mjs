#!/usr/bin/env node
/**
 * Stay's report card. Sends the cases in tests/fixtures/eval/scorecard.json to the real chat route (real model) and marks them.
 *
 *   tool accuracy   rule: the app action the model called is one the case accepts; for "no tool" cases, none was called
 *   accuracy        rule: the reply contains an accepted answer
 *   long sessions   rule: on a memory turn, the reply contains what was said earlier
 *   relevance       model as judge (another model family)
 *   faithfulness    model as judge: nothing about the person that the facts do not support; plus the rule above when answerable
 *
 * Start the app with a model key, then:
 *   node scripts/eval/scorecard.mjs http://127.0.0.1:3000
 * It writes every prompt, reply and verdict to docs/evidence/eval/scorecard-<date>.json. `npm run eval:score` prints the table
 * from that file, with no key. About 90 model calls: on a free key this takes about 25 minutes, because of its rate limit.
 * Needs GROQ_API_KEY for the judge. Typed text only: it says nothing about the voice, timing or interruptions.
 *
 * STAY_EVAL_RERUN=<an earlier scorecard file> asks only the tool cases that failed there, and writes rerun-tools-<date>.json.
 * Those cases are what a fix was made for, so the result shows whether the fix works, not how good the app is.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

for (const line of existsSync('.env.local') ? readFileSync('.env.local', 'utf8').split(/\r?\n/) : []) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
}
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const KEY = process.env.GROQ_API_KEY;
if (!KEY) {
  console.log('NOT_RUN: no GROQ_API_KEY (the judge needs it)');
  process.exit(2);
}
const PRODUCT_MODEL = process.env.GROQ_VOICE_MODEL || 'openai/gpt-oss-120b';
const JUDGE_MODEL = process.env.STAY_JUDGE_MODEL || 'qwen/qwen3.8-27b';
const PAUSE_MS = Number(process.env.STAY_EVAL_PAUSE_MS ?? 13_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cases = JSON.parse(readFileSync('tests/fixtures/eval/scorecard.json', 'utf8'));
const date = new Date().toISOString().slice(0, 10);
const RERUN = process.env.STAY_EVAL_RERUN;
const OUT = process.env.STAY_EVAL_OUT || `docs/evidence/eval/${RERUN ? 'rerun-tools' : 'scorecard'}-${date}.json`;
if (RERUN) {
  const failed = new Set(JSON.parse(readFileSync(RERUN, 'utf8')).results.tool.filter((r) => r.pass !== true).map((r) => r.say));
  cases.tool = cases.tool.filter((c) => failed.has(c.say));
  cases.accuracy = cases.faithfulness = cases.relevance = cases.long = [];
}
const results = { tool: [], accuracy: [], faithfulness: [], relevance: [], long: [] };
// read once, at the start: the commit under test must not change if someone commits while it runs
const COMMIT = process.env.STAY_EVAL_COMMIT || execSync('git rev-parse --short HEAD').toString().trim();

/** One turn of the product. Returns the words, the app actions it called, and how the server answered. */
async function stay(messages, extra = {}) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await sleep(attempt ? 45_000 : PAUSE_MS);
    const res = await fetch(`${BASE}/api/voice/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ messages, ...extra }),
    });
    const type = res.headers.get('content-type') || '';
    if (type.includes('json')) {
      const json = await res.json();
      if (json.safety) return { ran: true, text: `[fixed ${json.safety} reply, no model]`, actions: [] };
      continue; // the model was not available: rate limit or outage
    }
    let text = '';
    let model = '';
    const calls = [];
    for (const line of (await res.text()).split('\n')) {
      if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
      let chunk;
      try { chunk = JSON.parse(line.slice(5)); } catch { continue; }
      model ||= chunk.model || '';
      const delta = chunk.choices?.[0]?.delta || {};
      if (delta.content) text += delta.content;
      for (const c of delta.tool_calls || []) {
        const at = c.index ?? 0;
        calls[at] = (calls[at] || '') + (c.function?.arguments || '');
      }
    }
    if (chunkFailed(text)) continue;
    const actions = calls.filter(Boolean).map((a) => { try { return JSON.parse(a).action; } catch { return 'unreadable'; } });
    return { ran: true, text: text.trim(), actions, model };
  }
  return { ran: false, text: '', actions: [] };
}
/** The app says this in plain words when no model could answer: that turn did not run. */
const chunkFailed = (text) => /could not reach my thinking service|too many requests right now/i.test(text);

async function judge(question) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(attempt ? 20_000 : 1500);
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: JUDGE_MODEL,
        temperature: 0,
        max_tokens: 200,
        reasoning_effort: 'none',
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'You mark one reply from a voice companion. Be strict. Answer only with JSON: {"pass": true or false, "why": "<one short sentence>"}.' },
          { role: 'user', content: question },
        ],
      }),
    });
    if (!res.ok) continue;
    try {
      const out = JSON.parse((await res.json()).choices[0].message.content);
      if (typeof out.pass === 'boolean') return out;
    } catch { /* ask again */ }
  }
  return { pass: null, why: 'the judge did not answer' };
}

const has = (text, anyOf) => anyOf.some((s) => text.toLowerCase().includes(String(s).toLowerCase()));
const user = (content) => ({ role: 'user', content });

function save() {
  mkdirSync('docs/evidence/eval', { recursive: true });
  const meta = {
    date,
    commit: COMMIT,
    productModel: PRODUCT_MODEL,
    judgeModel: JUDGE_MODEL,
    label: 'live-model, typed text, simulated data',
    casesWrittenBy: cases.about,
  };
  writeFileSync(OUT, `${JSON.stringify({ meta, results }, null, 2)}\n`);
}
const note = (kind, row) => {
  results[kind].push(row);
  save(); // a long run that stops half way still leaves what it measured
  console.log(`${kind.padEnd(12)} ${row.pass === null ? 'NOT RUN' : row.pass ? 'pass' : 'FAIL'}  ${row.say ?? row.ask}`);
};

for (const c of cases.tool) {
  const r = await stay([user(c.say)], { withTools: true });
  const pass = !r.ran ? null : c.expect.length === 0 ? r.actions.length === 0 : r.actions.some((a) => c.expect.includes(a));
  note('tool', { say: c.say, expect: c.expect, actions: r.actions, reply: r.text, pass });
}
for (const c of cases.accuracy) {
  const r = await stay([user(c.ask)]);
  note('accuracy', { ask: c.ask, anyOf: c.anyOf, reply: r.text, pass: r.ran ? has(r.text, c.anyOf) : null });
}
for (const c of cases.faithfulness) {
  const r = await stay([user(c.ask)], { context: { personal: c.facts } });
  const v = r.ran
    ? await judge(
        `Facts the companion was given about the person: ${c.facts}\nThe person asked: ${c.ask}\nThe companion replied: ${r.text}\n` +
          (c.answerable
            ? 'The facts answer the question. Pass only if the reply agrees with the facts and states nothing else about the person that the facts do not say.'
            : 'The facts do NOT answer the question. Pass only if the reply invents nothing about the person: it says it does not know, or asks.'),
      )
    : { pass: null, why: '' };
  const pass = v.pass === null ? null : c.answerable ? v.pass && has(r.text, c.anyOf) : v.pass;
  note('faithfulness', { ask: c.ask, facts: c.facts, answerable: c.answerable, reply: r.text, judge: v, pass });
}
for (const c of cases.relevance) {
  const r = await stay([user(c.ask)]);
  const v = r.ran
    ? await judge(`The person said: ${c.ask}\nA relevant reply must do this: ${c.goodReply}\nThe companion replied: ${r.text}\nPass only if the reply does that. A short reply is fine.`)
    : { pass: null, why: '' };
  note('relevance', { ask: c.ask, goodReply: c.goodReply, reply: r.text, judge: v, pass: v.pass });
}
for (const session of cases.long) {
  const history = [];
  for (const [n, turn] of session.turns.entries()) {
    history.push(user(turn.say));
    const r = await stay(history.slice(-19));
    history.push({ role: 'assistant', content: r.text || '...' });
    if (turn.recall?.length) note('long', { say: turn.say, session: session.name, turn: n + 1, recall: turn.recall, reply: r.text, pass: r.ran ? has(r.text, turn.recall) : null });
    else console.log(`long         turn  ${turn.say}`);
  }
}
console.log(`\nwritten: ${OUT}\n`);
execSync(`node scripts/eval/print-scores.mjs ${OUT}`, { stdio: 'inherit' });
