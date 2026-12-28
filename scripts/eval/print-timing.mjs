#!/usr/bin/env node
/**
 * Prints the timing numbers from the committed raw files, with no key and no network.
 *   npm run eval:timing
 * Medians of an even count take the upper middle value, as the raw summaries do. Every one was measured on a Windows laptop, not in the cloud and not on AWS. No person spoke into a microphone:
 * the voice runs used a synthetic speaker.
 */
import { readFileSync } from 'node:fs';

const bench = JSON.parse(readFileSync('docs/evidence/loop/T2-bench-2026-11-02-series2.json', 'utf8'));
const s = bench.summary;
console.log(`Voice, ${bench.at.slice(0, 10)}, commit ${bench.gitSha}, Windows laptop, ${bench.labels.join(' + ')}`);
console.log(`  end of speech to first sound: median ${s.medianMs} ms, 95th percentile ${s.p95Ms} ms (${s.turns} turns, ${s.validRuns} runs)`);
console.log(`  quiet after being talked over: median ${s.quietedMedianMs} ms (${s.bargeInsMeasured} tries)`);

const pauses = readFileSync('docs/evidence/loop/T2.4-pause20-2026-11-02.txt', 'utf8').split('\n').filter((l) => l.startsWith('pause run '));
const waited = pauses.filter((l) => l.includes('Stay waited'));
const after = waited.map((l) => Number(/thought ([\d.]+) ms/.exec(l)?.[1])).filter(Number.isFinite).sort((a, b) => a - b);
// the upper of the two middle values when the count is even, as the runs' own summaries did
const median = (xs) => xs[Math.floor(xs.length / 2)];
console.log(`  waited through a thinking pause: ${waited.length} of ${pauses.length}, median ${Math.round(median(after))} ms after the finished thought`);

const api = readFileSync('docs/evidence/history/measure.txt', 'utf8');
console.log(`\nHistory API, ${/date\s+(\d{4}-\d\d-\d\d)/.exec(api)[1]}, Windows laptop, simulated data (p50 / p95 / max ms)`);
let load = '';
for (const line of api.split('\n')) {
  if (line.startsWith('load ')) load = /load\s+(\d+ at a time)/.exec(line)[1];
  const row = /^(save one entry|read 30 entries|delete everything)\s+\d+\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(line);
  if (row) console.log(`  ${load.padEnd(13)} ${row[1].padEnd(18)} ${row[2]} / ${row[3]} / ${row[4]}`);
}
