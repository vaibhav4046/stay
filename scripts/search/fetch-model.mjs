/**
 * Puts the small models (and the ONNX engine for the browser) in place before a build, so that neither a person's browser nor the
 * server asks a third party while someone is using Stay. Each is pinned to one revision and checked by fingerprint.
 *   public/models         search by meaning (all-MiniLM-L6-v2, Apache-2.0), fetched by the browser when asked for
 *   models/rerank         a reranker that was measured and not shipped (ms-marco-MiniLM-L-6-v2, Apache-2.0): only with --eval
 *   models/safety         the server's meaning guard (bge-small-en-v1.5, MIT), never sent to a browser
 * If a download fails the build goes on: search uses words only, and the server keeps its other guards (/api/health says so).
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SETS = [
  {
    name: 'search model', out: 'public/models',
    from: 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/751bff37182d3f1213fa05d7196b954e230abad9',
    files: [
      ['onnx/model_quantized.onnx', 'model.onnx', 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'],
      ['tokenizer.json', 'tokenizer.json', 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'],
      ['tokenizer_config.json', 'tokenizer_config.json', '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3'],
    ],
  },
  {
    name: 'reranking model', out: 'models/rerank', evalOnly: true,
    from: 'https://huggingface.co/Xenova/ms-marco-MiniLM-L-6-v2/resolve/a09144355adeed5f58c8ed011d209bf8ee5a1fec',
    files: [
      ['onnx/model_quantized.onnx', 'model.onnx', 'e9d8ebf845c413e981c175bfe49a3bfa9b3dcce2a3ba54875ee5df5a58639fbe'],
      ['tokenizer.json', 'tokenizer.json', 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66'],
      ['tokenizer_config.json', 'tokenizer_config.json', '0b29c7bfc889e53b36d9dd3e686dd4300f6525110eaa98c76a5dafceb2029f53'],
    ],
  },
  {
    name: 'safety model', out: 'models/safety',
    from: 'https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/ea104dacec62c0de699686887e3f920caeb4f3e3',
    files: [
      ['onnx/model_quantized.onnx', 'model.onnx', '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4'],
      ['tokenizer.json', 'tokenizer.json', 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66'],
      ['tokenizer_config.json', 'tokenizer_config.json', '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3'],
    ],
  },
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

mkdirSync('public/models/ort', { recursive: true });
for (const file of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) copyFileSync(join('node_modules/onnxruntime-web/dist', file), join('public/models/ort', file));

for (const set of SETS.filter((s) => !s.evalOnly || process.argv.includes('--eval'))) {
  try {
    mkdirSync(set.out, { recursive: true });
    for (const [from, to, want] of set.files) {
      const path = join(set.out, to);
      if (existsSync(path) && sha(readFileSync(path)) === want) continue;
      const res = await fetch(`${set.from}/${from}`, { signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`${from}: HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      if (sha(bytes) !== want) throw new Error(`${from}: fingerprint does not match`);
      writeFileSync(path, bytes);
    }
    console.log(`${set.name} ready`);
  } catch (error) {
    console.warn(`[stay] ${set.name} not fetched (${error.message})`);
  }
}
