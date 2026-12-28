#!/usr/bin/env node
/**
 * Response time of the history API, measured over HTTP against a running server with a real database.
 *
 *   npm run up                      (server and database in Docker on port 3300)
 *   npm run measure                 (or: node scripts/measure-history-api.mjs http://localhost:3300)
 *
 * Each virtual person agrees, saves 30 entries one at a time, reads the list 20 times and deletes everything. It runs once with
 * one person at a time and once with 10 at the same time. It cleans up after itself.
 * The rate limit counts per person and per address, so each virtual person sends its own X-Forwarded-For. A real proxy replaces it.
 */
import os from 'node:os';

const BASE = process.argv[2] || 'http://localhost:3300';
const PEOPLE = 20;
const SAVES = 30;
const READS = 20;

async function person(run, n, times, errors) {
  const headers = { 'x-forwarded-for': `10.${run}.${n}.1`, 'x-stay-session-id': `bench-${run}-${n}`, 'content-type': 'application/json' };
  let cookie = '';
  async function call(name, method, path, body) {
    const start = performance.now();
    const res = await fetch(BASE + path, { method, headers: { ...headers, cookie }, body: body && JSON.stringify(body) });
    await res.arrayBuffer();
    (times[name] ??= []).push(performance.now() - start);
    if (!res.ok) errors.push(`${name} ${res.status}`);
    const key = res.headers.getSetCookie().find((c) => c.startsWith('stay_history_key='));
    if (key) cookie = key.split(';')[0];
  }
  await call('agree', 'POST', '/api/history/consent', { agree: true, version: '2026-12-27' });
  for (let i = 0; i < SAVES; i++) {
    await call('save one entry', 'POST', '/api/history', {
      sessions: [{ id: `b-${i}`, createdAt: new Date(Date.now() - i * 60_000).toISOString(), completedAt: null, mode: 'text', taskText: 'Simulated task for a timing run', firstStep: 'Simulated first step.', barrierType: 'other', strategyKey: 'timeboxing', plannedMinutes: 10, actualSeconds: 60, outcome: 'started', helpfulRating: 4 }],
    });
  }
  for (let i = 0; i < READS; i++) await call(`read ${SAVES} entries`, 'GET', '/api/history');
  await call('delete everything', 'DELETE', '/api/history');
}

const at = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)].toFixed(1);

console.log(`date      ${new Date().toISOString()}`);
console.log(`machine   ${os.cpus()[0].model.trim()}, ${os.cpus().length} logical CPUs, ${(os.totalmem() / 2 ** 30).toFixed(1)} GiB RAM (${(os.freemem() / 2 ** 30).toFixed(1)} GiB free)`);
console.log(`os        ${os.type()} ${os.release()}, client Node ${process.version}`);
console.log(`server    ${BASE} (client and server on the same machine; other programs were not stopped)`);
console.log('data      simulated entries');

let failed = 0;
for (const [run, parallel] of [[1, 1], [2, 10]]) {
  const times = {};
  const errors = [];
  let next = 0;
  const start = performance.now();
  await Promise.all(Array.from({ length: parallel }, async () => {
    while (next < PEOPLE) await person(run, next++, times, errors);
  }));
  const seconds = (performance.now() - start) / 1000;
  const total = Object.values(times).reduce((sum, t) => sum + t.length, 0);
  console.log(`\nload      ${parallel} at a time, ${PEOPLE} people, ${total} requests in ${seconds.toFixed(1)} s (${(total / seconds).toFixed(0)} per second), ${errors.length} errors`);
  console.log('operation              n    p50 ms   p95 ms   max ms');
  for (const [name, t] of Object.entries(times)) {
    t.sort((a, b) => a - b);
    console.log(`${name.padEnd(20)} ${String(t.length).padStart(4)} ${at(t, 50).padStart(9)} ${at(t, 95).padStart(8)} ${at(t, 100).padStart(8)}`);
  }
  if (errors.length) console.log(`errors: ${[...new Set(errors)].join(', ')}`);
  failed += errors.length;
}
process.exit(failed ? 1 : 0);
