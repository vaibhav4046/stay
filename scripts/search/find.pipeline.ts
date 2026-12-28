/**
 * Search on the blind set (tests/fixtures/eval/find.json): is the right note first, or in the first three?
 * Same ranking and model code as the app. `npm run eval:find`
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { createEmbedder } from '@/lib/search/embed';
import { byMeaning, byWords, fuse } from '@/lib/search/rank';

interface Person { notes: Array<{ id: string; text: string }>; queries: Array<{ ask: string; want: string; kind: string }> }
const RAW = readFileSync('tests/fixtures/eval/find.json');
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as object;

describe('search on the blind set', () => {
  it('words, meaning, and both together', async () => {
    expect(createHash('sha256').update(RAW).digest('hex'), 'the exam is the one written blind').toBe('679781e8a060b320d2178e243c690df01471bec8bd8608b1125cf3ccf5fb6a57');
    ort.env.wasm.numThreads = 1;
    const embed = await createEmbedder(ort, readFileSync('public/models/model.onnx'), json('public/models/tokenizer.json'), json('public/models/tokenizer_config.json'));
    const { people } = JSON.parse(RAW.toString()) as { people: Person[] };
    const places: Array<{ kind: string; words: number; meaning: number; both: number }> = [];
    let queryMs = 0;
    for (const person of people) {
      const texts = person.notes.map((n) => n.text);
      const vectors = await embed(texts);
      for (const q of person.queries) {
        const want = person.notes.findIndex((n) => n.id === q.want);
        const t0 = performance.now();
        const [vector] = await embed([q.ask]);
        const words = byWords(q.ask, texts);
        const meaning = byMeaning(vector, vectors);
        const both = fuse(words, meaning);
        queryMs += performance.now() - t0;
        places.push({ kind: q.kind, words: words.indexOf(want), meaning: meaning.indexOf(want), both: both.indexOf(want) });
      }
    }
    const show = (label: string, rows: typeof places) => {
      for (const m of ['words', 'meaning', 'both'] as const) {
        const first = rows.filter((r) => r[m] === 0).length;
        const top3 = rows.filter((r) => r[m] >= 0 && r[m] < 3).length;
        process.stdout.write(`${label.padEnd(12)} ${m.padEnd(8)} first ${first} of ${rows.length}, in the first three ${top3} of ${rows.length}\n`);
      }
    };
    show('all', places);
    show('same-words', places.filter((p) => p.kind === 'same-words'));
    show('other-words', places.filter((p) => p.kind === 'other-words'));
    process.stdout.write(`one search: ${Math.round(queryMs / places.length)} ms on average (this machine, after the notes are read once)\n`);
  }, 600_000);
});
