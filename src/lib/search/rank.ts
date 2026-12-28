/**
 * Search over the person's own notes, on their device: by words until the model is loaded, then by meaning.
 *   words:   BM25, the ranking formula of search engines. Finds the note that shares rare words with the question.
 *   meaning: cosine similarity of sentence vectors from a small model. Finds "money the town wants" → "council tax".
 *   rerank:  a second model reads the question with each candidate (rerank.ts). Measured, not used: on the sealed set it found
 *            exact codes and names better (40 of 40) but reworded searches worse, and doubled the download.
 *   both:    reciprocal rank fusion (measured, not used: on the blind set it lost to meaning alone, 68 against 71 of 72).
 * Measured on a blind set: `npm run eval:find`.
 */
import { terms } from '@/lib/export/vault';

/** Indexes of the documents that share a word with the query, best first. */
export function byWords(query: string, docs: string[]): number[] {
  const q = [...new Set(terms(query))];
  const tokens = docs.map(terms);
  const mean = tokens.reduce((n, d) => n + d.length, 0) / (tokens.length || 1) || 1;
  const df = new Map<string, number>();
  for (const d of tokens) for (const w of new Set(d)) df.set(w, (df.get(w) ?? 0) + 1);
  return tokens
    .map((d, i) => {
      let score = 0;
      for (const t of q) {
        const tf = d.filter((w) => w === t).length;
        if (!tf) continue;
        const n = df.get(t) ?? 0;
        score += (Math.log(1 + (tokens.length - n + 0.5) / (n + 0.5)) * tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (d.length / mean)));
      }
      return { i, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.i);
}

/** Indexes of all documents, closest in meaning first. The vectors have length 1, so the dot product is the cosine. */
export function byMeaning(query: ArrayLike<number>, docs: ArrayLike<number>[]): number[] {
  return docs
    .map((d, i) => {
      let score = 0;
      for (let k = 0; k < query.length; k++) score += query[k] * d[k];
      return { i, score };
    })
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((r) => r.i);
}

/** Reciprocal rank fusion with the usual constant of 60. */
export function fuse(...rankings: number[][]): number[] {
  const score = new Map<number, number>();
  for (const ranking of rankings) ranking.forEach((doc, place) => score.set(doc, (score.get(doc) ?? 0) + 1 / (60 + place + 1)));
  return [...score.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([doc]) => doc);
}

/** What the second look reads: the closest notes by meaning, and the best by words (a code or a name the meaning model blurs). */
export function candidates(meaning: number[], words: number[]): number[] {
  return [...new Set([...meaning.slice(0, 20), ...words.slice(0, 10)])];
}

/** The candidates, best second-look score first. */
export function byScore(docs: number[], scores: number[]): number[] {
  return docs.map((doc, i) => ({ doc, score: scores[i] })).sort((a, b) => b.score - a.score || a.doc - b.doc).map((r) => r.doc);
}
