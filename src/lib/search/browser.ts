/** Loads the search models and their engine from Stay's own address, once, only when the person asks for search by meaning. */
import type { Embed } from '@/lib/search/embed';
import type { Rerank } from '@/lib/search/rerank';

export interface Models {
  embed: Embed;
  rerank: Rerank;
}

let loading: Promise<Models> | null = null;

export function loadModels(): Promise<Models> {
  loading ??= (async () => {
    const [ort, { createEmbedder }, { createReranker }] = await Promise.all([import('onnxruntime-web/wasm'), import('@/lib/search/embed'), import('@/lib/search/rerank')]);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = '/models/ort/';
    const get = async (name: string) => {
      const res = await fetch(`/models/${name}`);
      if (!res.ok) throw new Error(`${name}: ${res.status}`);
      return res;
    };
    const load = async (dir: string) => {
      const [model, tokenizer, config] = await Promise.all([get(`${dir}model.onnx`), get(`${dir}tokenizer.json`), get(`${dir}tokenizer_config.json`)]);
      return [new Uint8Array(await model.arrayBuffer()), (await tokenizer.json()) as object, (await config.json()) as object] as const;
    };
    const embed = await createEmbedder(ort, ...(await load('')));
    const rerank = await createReranker(ort, ...(await load('rerank/')));
    return { embed, rerank };
  })().catch((error) => {
    loading = null; // a dropped connection can be tried again
    throw error;
  });
  return loading;
}
