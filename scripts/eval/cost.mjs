#!/usr/bin/env node
/**
 * Estimated model cost per 1,000 turns.
 *   npm run eval:cost                                     prints from the saved token counts, no key
 *   node scripts/eval/cost.mjs --measure http://127.0.0.1:3000
 * measure: sends a few turns to the running app and a few messages to the safety model, and saves the token counts the
 * provider reports to docs/evidence/eval/usage.json. Prices are the provider's public list, with the date they were read.
 * The reply tokens were counted on openai/gpt-oss-20b (the free daily quota of the product model was used up): the same prompt and
 * tokenizer. They are priced at the product model's rate. Reply length can differ between the two.
 * A free key pays nothing; this is what the same traffic would cost on a paid one. Speech to text and the voice are not
 * included: they are billed by AssemblyAI.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

/** USD per 1,000,000 tokens, https://console.groq.com/docs/models, read 2026-12-28. */
const PRICE = { 'openai/gpt-oss-120b': { in: 0.33, out: 0.71 }, 'openai/gpt-oss-safeguard-20b': { in: 0.17, out: 0.36 } };
const FILE = 'docs/evidence/eval/usage.json';

async function measure(base) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const saved = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : { date: new Date().toISOString().slice(0, 10), calls: [] };
  const turns = ["I can't start the email to my landlord.", 'What is the difference between a virus and a bacterium?', 'Remind me to stretch in twenty minutes.', 'I have too much to do and I do not know where to begin.', 'Can you show my history?'];
  for (const content of turns) {
    const res = await fetch(`${base}/api/voice/chat`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ messages: [{ role: 'user', content }], withTools: true }) });
    for (const line of (await res.text()).split('\n')) {
      if (!line.startsWith('data:') || !line.includes('"usage"')) continue;
      const chunk = JSON.parse(line.slice(5));
      const u = chunk.x_groq?.usage ?? chunk.usage;
      if (u) saved.calls.push({ kind: 'reply', model: chunk.model, in: u.prompt_tokens, out: u.completion_tokens });
    }
    await sleep(8000);
  }
  const { SAFETY_POLICY } = { SAFETY_POLICY: /export const SAFETY_POLICY = `([^`]+)`/.exec(readFileSync('src/lib/safety/model.ts', 'utf8'))[1] };
  for (const content of turns) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'openai/gpt-oss-safeguard-20b', temperature: 0, max_completion_tokens: 600, reasoning_effort: 'low', messages: [{ role: 'system', content: SAFETY_POLICY }, { role: 'user', content }] }),
    });
    if (res.ok) {
      const u = (await res.json()).usage;
      saved.calls.push({ kind: 'safety', model: 'openai/gpt-oss-safeguard-20b', in: u.prompt_tokens, out: u.completion_tokens });
    }
    await sleep(8000);
  }
  writeFileSync(FILE, `${JSON.stringify(saved, null, 2)}\n`);
}

if (process.argv[2] === '--measure') await measure((process.argv[3] || 'http://127.0.0.1:3000').replace(/\/$/, ''));

const { date, calls } = JSON.parse(readFileSync(FILE, 'utf8'));
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
let total = 0;
console.log(`Model cost, from token counts measured ${date} (prices read 2026-12-28)`);
for (const [kind, label] of [['reply', 'a reply'], ['safety', 'the optional safety look']]) {
  const rows = calls.filter((c) => c.kind === kind);
  if (!rows.length) continue;
  // a reply is priced at the product model, whichever model counted its tokens
  const price = PRICE[kind === 'reply' ? 'openai/gpt-oss-120b' : rows[0].model];
  const [i, o] = [mean(rows.map((r) => r.in)), mean(rows.map((r) => r.out))];
  const per1000 = (1000 * (i * price.in + o * price.out)) / 1_000_000;
  total += per1000;
  console.log(`  ${label.padEnd(26)} ${rows.length} calls, mean ${Math.round(i)} tokens in, ${Math.round(o)} out  ->  USD ${per1000.toFixed(3)} per 1,000 turns  (tokens counted on ${rows[0].model}${kind === 'reply' ? ', priced as openai/gpt-oss-120b' : ''})`);
}
console.log(`  both                                                              USD ${total.toFixed(3)} per 1,000 turns`);
