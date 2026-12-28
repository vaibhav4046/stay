/**
 * Search on the blind sets: is the right note first, or in the first three? The app ships 'meaning'; 'hybrid' and 'second look'
 * were measured and not shipped.
 *   find.json       the first exam (words, meaning, hybrid were compared on it)
 *   find-dev.json   the harder exam used to choose the second look
 *   find-test.json  written with it and only measured: the one to believe
 * `npm run eval:find`
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { createEmbedder } from '@/lib/search/embed';
import { createReranker } from '@/lib/search/rerank';
import { byMeaning, byScore, byWords, candidates, fuse } from '@/lib/search/rank';

interface Person { notes: Array<{ id: string; text: string }>; queries: Array<{ ask: string; want: string; kind: string }> }
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as object;
const SETS = {
  find: '679781e8a060b320d2178e243c690df01471bec8bd8608b1125cf3ccf5fb6a57',
  'find-test': 'd4a841965b79f5d05425c41181c06280c4ec185f23f4ddd5f685d6dda2b0fc15',
};
const WAYS = ['words', 'meaning', 'hybrid', 'second look'] as const;

describe('search on the blind sets', () => {
  it.each(Object.entries(SETS))('%s', async (set, fingerprint) => {
    const raw = readFileSync(`tests/fixtures/eval/${set}.json`);
    expect(createHash('sha256').update(raw).digest('hex'), 'the exam is the one written blind').toBe(fingerprint);
    ort.env.wasm.numThreads = 1;
    const files = (dir: string) => [readFileSync(`${dir}/model.onnx`), json(`${dir}/tokenizer.json`), json(`${dir}/tokenizer_config.json`)] as const;
    const embed = await createEmbedder(ort, ...files('public/models'));
    const rerank = await createReranker(ort, ...files('models/rerank'));
    const { people } = JSON.parse(raw.toString()) as { people: Person[] };
    const places: Array<Record<(typeof WAYS)[number], number> & { kind: string }> = [];
    let ms = 0;
    for (const person of people) {
      const texts = person.notes.map((n) => n.text);
      const vectors = await embed(texts);
      for (const q of person.queries) {
        const want = person.notes.findIndex((n) => n.id === q.want);
        const t0 = performance.now();
        const words = byWords(q.ask, texts);
        const meaning = byMeaning((await embed([q.ask]))[0], vectors);
        const pool = candidates(meaning, words);
        const second = byScore(pool, await rerank(q.ask, pool.map((i) => texts[i])));
        ms += performance.now() - t0;
        places.push({ kind: q.kind, words: words.indexOf(want), meaning: meaning.indexOf(want), hybrid: fuse(words, meaning).indexOf(want), 'second look': second.indexOf(want) });
      }
    }
    const show = (label: string, rows: typeof places) => {
      for (const way of WAYS) {
        const first = rows.filter((r) => r[way] === 0).length;
        const three = rows.filter((r) => r[way] >= 0 && r[way] < 3).length;
        process.stdout.write(`${set.padEnd(10)} ${label.padEnd(13)} ${way.padEnd(12)} first ${first} of ${rows.length}, in the first three ${three} of ${rows.length}\n`);
      }
    };
    show('all', places);
    for (const kind of [...new Set(places.map((p) => p.kind))]) show(kind, places.filter((p) => p.kind === kind));
    process.stdout.write(`${set.padEnd(10)} one search with the second look: ${Math.round(ms / places.length)} ms on average (this machine)\n`);
  }, 1_800_000);
});
