/**
 * Sentence vectors from all-MiniLM-L6-v2 (Apache-2.0), run with ONNX on the device. The app and the measurement
 * (scripts/search/find.pipeline.ts) both use this, so the number measured is the one people get.
 */
import type * as Ort from 'onnxruntime-web';
import { Tokenizer } from '@huggingface/tokenizers';

export type Embed = (texts: string[]) => Promise<Float32Array[]>;
const MAX_TOKENS = 128; // a note is a line or two

export async function createEmbedder(ort: typeof Ort, model: Uint8Array, tokenizerJson: object, tokenizerConfig: object): Promise<Embed> {
  const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);
  const session = await ort.InferenceSession.create(model);
  const tensor = (values: number[]) => new ort.Tensor('int64', BigInt64Array.from(values.map((v) => BigInt(v))), [1, values.length]);

  async function one(text: string): Promise<Float32Array> {
    const enc = tokenizer.encode(text);
    const ids = enc.ids.length > MAX_TOKENS ? [...enc.ids.slice(0, MAX_TOKENS - 1), enc.ids[enc.ids.length - 1]] : enc.ids;
    const mask = ids.map(() => 1);
    const out = await session.run({ input_ids: tensor(ids), attention_mask: tensor(mask), token_type_ids: tensor(ids.map(() => 0)) });
    const hidden = out.last_hidden_state.data as Float32Array;
    const width = hidden.length / ids.length;
    const vector = new Float32Array(width); // the mean of the token vectors, then length 1
    for (let t = 0; t < ids.length; t++) for (let k = 0; k < width; k++) vector[k] += hidden[t * width + k];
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
