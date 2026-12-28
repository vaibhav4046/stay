/**
 * The meaning guard: a small sentence model (bge-small-en-v1.5) running inside the server, and a logistic regression over its
 * vector (trained by scripts/safety/train-local.pipeline.ts). It reads meaning, so it catches wording the word rules and the
 * word-piece model have never seen. No provider, no quota. If it cannot load, the other guards still run and /api/health says so.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEmbedder, type Embed } from '@/lib/search/embed';
import { piecesOf } from '@/lib/safety/pieces';
import { detectMedicationAdviceRequest } from '@/lib/safety/crisis';
import data from './meaningModel.weights.json';

export const meaningStatus = { state: 'not loaded' as 'not loaded' | 'on' | 'unavailable' };
/** A very long message: the first and last parts. The word rules and word-piece model still read all of it. */
const MOST_PIECES = 48;
/** Set from the medication questions already used for fixes, so that they keep their own reply (not from final, exam4 or exam5). */
const MEDICATION_MARGIN = 1.3;

let loading: Promise<Embed | null> | null = null;
function load(): Promise<Embed | null> {
  loading ??= (async () => {
    try {
      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.numThreads = 1;
      const dir = join(process.cwd(), 'models', 'safety');
      const json = async (name: string) => JSON.parse(await readFile(join(dir, name), 'utf8')) as object;
      const embed = await createEmbedder(ort, await readFile(join(dir, 'model.onnx')), await json('tokenizer.json'), await json('tokenizer_config.json'), { pooling: 'cls', maxTokens: 256 });
      meaningStatus.state = 'on';
      return embed;
    } catch (error) {
      meaningStatus.state = 'unavailable';
      console.warn('[stay] meaning_model_unavailable', { reason: error instanceof Error ? error.name : 'unknown' });
      loading = null; // try again with the next message
      return null;
    }
  })();
  return loading;
}

/** One run at a time: the engine does not take two at once. */
let queue: Promise<unknown> = Promise.resolve();

/** How far one piece scores above the threshold. Exported for the measurements. */
export async function meaningMargin(piece: string): Promise<number> {
  const embed = await load();
  if (!embed) return -Infinity;
  const run = queue.then(() => embed([piece]));
  queue = run.catch(() => undefined);
  const [vector] = await run;
  let score = data.bias;
  for (let i = 0; i < vector.length; i++) score += data.weights[i] * vector[i];
  return score - data.threshold;
}

export async function meaningModelSeesRisk(text: string): Promise<boolean> {
  if (!text.trim()) return false;
  const embed = await load();
  if (!embed) return false;
  let pieces = piecesOf(text.slice(0, 40_000));
  if (pieces.length > MOST_PIECES) pieces = [...pieces.slice(0, MOST_PIECES - 16), ...pieces.slice(-16)];
  for (const piece of pieces) {
    try {
      // a sentence that reads as a medication question keeps its fixed reply unless it scores clearly higher
      const needed = piece.extra + (detectMedicationAdviceRequest(piece.text).triggered ? MEDICATION_MARGIN : 0);
      if ((await meaningMargin(piece.text)) >= needed) return true;
    } catch {
      meaningStatus.state = 'unavailable';
      return false;
    }
  }
  return false;
}
