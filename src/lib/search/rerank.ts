/**
 * The second look of the search: a cross-encoder (ms-marco-MiniLM-L-6-v2) reads the question and one note together and scores
 * how well the note answers it. Too slow for every note, so it reorders the best candidates of the first look (rank.ts).
 */
import type * as Ort from 'onnxruntime-web';
import { Tokenizer } from '@huggingface/tokenizers';

export type Rerank = (query: string, texts: string[]) => Promise<number[]>;
const MAX_TOKENS = 160;

export async function createReranker(ort: typeof Ort, model: Uint8Array, tokenizerJson: object, tokenizerConfig: object): Promise<Rerank> {
  const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);
  const session = await ort.InferenceSession.create(model);
  const tensor = (values: number[]) => new ort.Tensor('int64', BigInt64Array.from(values.map((v) => BigInt(v))), [1, values.length]);
  return async (query, texts) => {
    const first = tokenizer.encode(query).ids;
    const scores: number[] = [];
    for (const text of texts) {
      const ids = [...first, ...tokenizer.encode(text).ids.slice(1)].slice(0, MAX_TOKENS); // one [CLS] for the pair
      const out = await session.run({ input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)), token_type_ids: tensor(ids.map((_, i) => (i < first.length ? 0 : 1))) });
      scores.push((out.logits.data as Float32Array)[0]);
    }
    return scores;
  };
}
