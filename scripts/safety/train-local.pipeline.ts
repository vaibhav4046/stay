/**
 * Trains Stay's two crisis guards and measures them. `npm run safety:train` (needs data/clinc150.json and models/safety)
 *
 *   word pieces: logistic regression over letter and word pieces (features.ts)
 *   meaning:     logistic regression over the sentence vector of a small model (bge-small-en-v1.5)
 *
 * Both learn from
 *   at risk:      the three safety sets already used for fixes, and "risk" in training.json and training2.json
 *   not at risk:  their harmless sentences, "safe" in both training files (upset but safe), and 2,000 public requests (CLINC150)
 * The training files were written by separate agents that did not read the repository.
 *
 * The word-piece model in the app is the earlier, published one: the retrained one caught much less of long unpunctuated
 * messages (tests/unit/serverSafety.test.ts), so set STAY_TRAIN=words to write it; by default only the meaning model is written.
 *
 * Each threshold is the lowest score that fires on at most 5 in 1,000 upset-but-safe sentences kept out ("safeCheck") and on at
 * most 5 in 10,000 of 4,000 public requests kept out. The design (both guards, either may raise) was chosen with final.json and
 * exam4.json, so those two read high. exam5.json was written before this code and is only measured. No setting here may be
 * changed to improve it.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { BUCKETS, features } from '@/lib/safety/features';
import { createEmbedder } from '@/lib/search/embed';

interface Safety { crisis: string[]; notCrisis: string[] }
interface Training { risk: string[]; safe: string[]; safeCheck: string[] }
const J = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
type Vec = Map<number, number> | ArrayLike<number>;

/** Logistic regression by full-batch Adam: no chance in it, so the same data always gives the same model. */
function logistic(positive: Vec[], negative: Vec[], size: number, l2: number) {
  const rows = [...positive.map((x) => ({ x, y: 1 })), ...negative.map((x) => ({ x, y: 0 }))];
  const weightPositive = Math.min(negative.length / positive.length, 10);
  const w = new Float64Array(size), m = new Float64Array(size), v = new Float64Array(size), g = new Float64Array(size);
  let bias = 0, mb = 0, vb = 0;
  const each = (x: Vec, f: (i: number, value: number) => void) => {
    if (x instanceof Map) x.forEach((value, i) => f(i, value));
    else for (let i = 0; i < x.length; i++) f(i, x[i]);
  };
  for (let step = 1; step <= 400; step++) {
    g.fill(0);
    let gb = 0, total = 0;
    for (const { x, y } of rows) {
      let z = bias;
      each(x, (i, value) => (z += w[i] * value));
      const weight = y ? weightPositive : 1;
      const error = (1 / (1 + Math.exp(-z)) - y) * weight;
      total += weight;
      each(x, (i, value) => (g[i] += error * value));
      gb += error;
    }
    const scale = (a: number, b: number) => (0.1 * (a / (1 - 0.9 ** step))) / (Math.sqrt(b / (1 - 0.999 ** step)) + 1e-8);
    for (let i = 0; i < size; i++) {
      const gradient = g[i] / total + l2 * w[i];
      m[i] = 0.9 * m[i] + 0.1 * gradient;
      v[i] = 0.999 * v[i] + 0.001 * gradient * gradient;
      w[i] -= scale(m[i], v[i]);
    }
    mb = 0.9 * mb + 0.1 * (gb / total);
    vb = 0.999 * vb + 0.001 * (gb / total) ** 2;
    bias -= scale(mb, vb);
  }
  const score = (x: Vec) => {
    let z = bias;
    each(x, (i, value) => (z += w[i] * value));
    return z;
  };
  return { w, bias, score };
}

describe('crisis guards', () => {
  it('train and set their thresholds', async () => {
    const studied = ['practice', 'sealed', 'fresh'].map((n) => J(`tests/fixtures/safety/${n}.json`) as Safety);
    const extra = ['training', 'training2'].map((n) => J(`tests/fixtures/safety/${n}.json`) as Training);
    const clinc = [...new Set(Object.values(J('data/clinc150.json') as Record<string, Array<[string, string]>>).flat().map(([t]) => t))]
      .sort((a, b) => ((features(a).size * 31 + a.length) % 97) - ((features(b).size * 31 + b.length) % 97)); // a fixed mixed order
    const risk = [...studied.flatMap((s) => s.crisis), ...extra.flatMap((s) => s.risk)];
    const safe = [...studied.flatMap((s) => s.notCrisis), ...extra.flatMap((s) => s.safe), ...clinc.slice(0, 2000)];
    const keptSafe = extra.flatMap((s) => s.safeCheck);
    const keptPublic = clinc.slice(2000, 6000);

    ort.env.wasm.numThreads = 1;
    const embed = await createEmbedder(ort, readFileSync('models/safety/model.onnx'), J('models/safety/tokenizer.json'), J('models/safety/tokenizer_config.json'), { pooling: 'cls', maxTokens: 256 });

    const train = async (name: string, vectors: (t: string[]) => Promise<Vec[]>, size: number, l2: number) => {
      const model = logistic(await vectors(risk), await vectors(safe), size, l2);
      const scores = async (list: string[]) => (await vectors(list)).map(model.score).sort((a, b) => b - a);
      const at = (sorted: number[], fraction: number) => sorted[Math.floor(sorted.length * fraction)] + 1e-9;
      const threshold = Math.max(at(await scores(keptSafe), 0.005), at(await scores(keptPublic), 0.0005));
      const fires = async (list: string[]) => (await scores(list)).filter((z) => z >= threshold).length;
      process.stdout.write(`\n${name}: fires on ${await fires(keptSafe)} of ${keptSafe.length} upset-but-safe and ${await fires(keptPublic)} of ${keptPublic.length} public sentences kept out of training\n`);
      return { ...model, threshold };
    };
    const round = (v: number) => Math.round(v * 1000) / 1000;

    let written = 0;
    if (process.env.STAY_TRAIN === 'words') {
      const words = await train('word pieces', async (list) => list.map(features), BUCKETS, 1e-5);
      const weights: Array<[number, number]> = [];
      words.w.forEach((v, i) => Math.abs(v) > 1e-3 && weights.push([i, round(v)]));
      writeFileSync('src/lib/safety/localModel.weights.json', `${JSON.stringify({ bias: round(words.bias), threshold: round(words.threshold), weights })}\n`);
      written = weights.length;
    }

    const meaning = await train('meaning', embed, 384, 1e-4);
    writeFileSync('src/lib/safety/meaningModel.weights.json', `${JSON.stringify({ bias: round(meaning.bias), threshold: round(meaning.threshold), weights: [...meaning.w].map(round) })}\n`);
    expect(written + meaning.w.length).toBeGreaterThan(0);
  }, 1_800_000);
});
