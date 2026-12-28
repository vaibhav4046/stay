/**
 * Puts the search model and the ONNX engine into public/models before a build, so that a person's browser gets them from Stay
 * itself and never asks a third party. Pinned to one revision and checked by fingerprint. If the download fails the build goes
 * on, and search uses words only.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const REVISION = '751bff37182d3f1213fa05d7196b954e230abad9';
const BASE = `https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/${REVISION}`;
const OUT = 'public/models';
const FILES = [
  ['onnx/model_quantized.onnx', 'model.onnx', 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1'],
  ['tokenizer.json', 'tokenizer.json', 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0'],
  ['tokenizer_config.json', 'tokenizer_config.json', '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3'],
];
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

mkdirSync(join(OUT, 'ort'), { recursive: true });
for (const file of ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs']) copyFileSync(join('node_modules/onnxruntime-web/dist', file), join(OUT, 'ort', file));

try {
  for (const [from, to, want] of FILES) {
    const path = join(OUT, to);
    if (existsSync(path) && sha(readFileSync(path)) === want) continue;
    const res = await fetch(`${BASE}/${from}`, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`${from}: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (sha(bytes) !== want) throw new Error(`${from}: fingerprint does not match`);
    writeFileSync(path, bytes);
  }
  console.log('search model ready');
} catch (error) {
  console.warn(`[stay] search model not fetched (${error.message}); search will use words only`);
}
