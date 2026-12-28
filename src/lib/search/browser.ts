/** Loads the model and engine from Stay's own address, once, only when the person asks for search by meaning. */
import type { Embed } from '@/lib/search/embed';

let loading: Promise<Embed> | null = null;

export function loadEmbedder(): Promise<Embed> {
  loading ??= (async () => {
    const [ort, { createEmbedder }] = await Promise.all([import('onnxruntime-web/wasm'), import('@/lib/search/embed')]);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = '/models/ort/';
    const get = async (name: string) => {
      const res = await fetch(`/models/${name}`);
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      return res;
    };
    const [model, tokenizer, config] = await Promise.all([get('model.onnx'), get('tokenizer.json'), get('tokenizer_config.json')]);
    return createEmbedder(ort, new Uint8Array(await model.arrayBuffer()), await tokenizer.json(), await config.json());
  })().catch((error) => {
    loading = null; // a dropped connection can be tried again
    throw error;
  });
  return loading;
}
