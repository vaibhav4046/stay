/**
 * Sentence vectors from a small model run with ONNX: in the browser for search, on the server for the meaning guard. The app
 * and the measurements use this same code, so the number measured is the one people get.
 */
import type * as Ort from 'onnxruntime-web';
import { Tokenizer } from '@huggingface/tokenizers';

export type Embed = (texts: string[]) => Promise<Float32Array[]>;
export interface EmbedOptions {
  /** 'mean' of the token vectors (MiniLM), or the first, 'cls' (bge) */
  pooling?: 'mean' | 'cls';
  /** 128 is plenty for a note, which is a line or two */
  maxTokens?: number;
}

export async function createEmbedder(ort: typeof Ort, model: Uint8Array, tokenizerJson: object, tokenizerConfig: object, { pooling = 'mean', maxTokens = 128 }: EmbedOptions = {}): Promise<Embed> {
  const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);
  const session = await ort.InferenceSession.create(model);
  const tensor = (values: number[]) => new ort.Tensor('int64', BigInt64Array.from(values.map((v) => BigInt(v))), [1, values.length]);

  async function one(text: string): Promise<Float32Array> {
    const enc = tokenizer.encode(text);
    const ids = enc.ids.length > maxTokens ? [...enc.ids.slice(0, maxTokens - 1), enc.ids[enc.ids.length - 1]] : enc.ids;
    const mask = ids.map(() => 1);
    const out = await session.run({ input_ids: tensor(ids), attention_mask: tensor(mask), token_type_ids: tensor(ids.map(() => 0)) });
    const hidden = out.last_hidden_state.data as Float32Array;
    const width = hidden.length / ids.length;
    const vector = new Float32Array(width); // one vector for the whole text, then length 1
    for (let t = 0; t < (pooling === 'cls' ? 1 : ids.length); t++) for (let k = 0; k < width; k++) vector[k] += hidden[t * width + k];
    const norm = Math.hypot(...vector) || 1;
    for (let k = 0; k < width; k++) vector[k] /= norm;
    return vector;
  }

  return async (texts) => {
    const vectors: Float32Array[] = [];
    for (const text of texts) vectors.push(await one(text));
    return vectors;
  };
}
