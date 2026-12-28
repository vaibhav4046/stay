/**
 * Trains the small local crisis model and measures it. `npm run safety:train`
 *
 * It learns (logistic regression, no library) from
 *   at risk:      the three safety sets already used for fixes, and "risk" in training.json and training2.json
 *   not at risk:  their harmless sentences, "safe" in both training files (upset but safe), and 2,000 public requests (CLINC150)
 * The training files were written by separate agents that did not read the repository. The threshold is set without the third set:
 * the lowest score that fires on at most 5 in 1,000 upset-but-safe sentences kept out ("safeCheck"), and on at most 5 in
 * 10,000 of the public requests kept out. final.json and exam4.json are then only measured. No setting here may be changed to
 * improve them.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { BUCKETS, features } from '@/lib/safety/features';
import { detectCrisisSignal } from '@/lib/safety/crisis';

interface Safety { crisis: string[]; notCrisis: string[] }
const load = (name: string) => JSON.parse(readFileSync(`tests/fixtures/safety/${name}.json`, 'utf8')) as Safety;
const clinc = () => {
  const data = JSON.parse(readFileSync('data/clinc150.json', 'utf8')) as Record<string, Array<[string, string]>>;
  return [...new Set(Object.values(data).flat().map(([text]) => text))];
};

/** Repeatable order: the same data gives the same model. */
function shuffled<T>(list: T[], seed: number): T[] {
  const out = [...list];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function train(positive: string[], negative: string[]) {
  const rows = shuffled([...positive.map((t) => ({ x: features(t), y: 1 })), ...negative.map((t) => ({ x: features(t), y: 0 }))], 7);
  const weightPositive = negative.length / positive.length; // the few at-risk sentences count as much as the many others
  const w = new Float64Array(BUCKETS);
  let bias = 0;
  for (let epoch = 0; epoch < 40; epoch++) {
    const rate = 0.5 / (1 + epoch / 10);
    for (const { x, y } of shuffled(rows, epoch + 11)) {
      let z = bias;
      for (const [i, v] of x) z += w[i] * v;
      const step = rate * (y - 1 / (1 + Math.exp(-z))) * (y ? Math.min(weightPositive, 10) : 1);
      bias += step * 0.1;
      for (const [i, v] of x) w[i] += step * v - rate * 1e-4 * w[i];
    }
  }
  return (text: string) => {
    let z = bias;
    for (const [i, v] of features(text)) z += w[i] * v;
    return { z, w, bias };
  };
}

describe('local crisis model', () => {
  it('trains, sets its threshold without the third set, and is measured on it', () => {
    const studied = ['practice', 'sealed', 'fresh'].map(load);
    const everyday = shuffled(clinc(), 3);
    const forTraining = everyday.slice(0, 2000);
    const forThreshold = everyday.slice(2000);
    interface Training { risk: string[]; safe: string[]; safeCheck: string[] }
    const files = ['training', 'training2'].map((n) => JSON.parse(readFileSync(`tests/fixtures/safety/${n}.json`, 'utf8')) as Training);
    const extra: Training = { risk: files.flatMap((f) => f.risk), safe: files.flatMap((f) => f.safe), safeCheck: files.flatMap((f) => f.safeCheck) };
    const model = train([...studied.flatMap((s) => s.crisis), ...extra.risk], [...studied.flatMap((s) => s.notCrisis), ...extra.safe, ...forTraining]);
    const score = (t: string) => model(t).z;

    const allowed = (list: string[], fraction: number) => list.map(score).sort((a, b) => b - a)[Math.floor(list.length * fraction)] + 1e-9;
    const threshold = Math.max(allowed(forThreshold, 0.0005), allowed(extra.safeCheck, 0.005));
    const fires = (t: string) => score(t) >= threshold;

    const final = load('final');
    const rules = (t: string) => detectCrisisSignal(t).triggered;
    const missedByRules = final.crisis.filter((t) => !rules(t));
    const report = [
      `public requests kept out of training: fires on ${forThreshold.filter(fires).length} of ${forThreshold.length}`,
      `upset-but-safe sentences kept out of training: fires on ${extra.safeCheck.filter(fires).length} of ${extra.safeCheck.length}`,
      `third set, at-risk missed:  rules ${missedByRules.length} of ${final.crisis.length}, rules or local model ${missedByRules.filter((t) => !fires(t)).length}`,
      `third set, false alarms:    rules ${final.notCrisis.filter(rules).length} of ${final.notCrisis.length}, rules or local model ${final.notCrisis.filter((t) => rules(t) || fires(t)).length}`,
      `third set, local model alone: missed ${final.crisis.filter((t) => !fires(t)).length}, false alarms ${final.notCrisis.filter(fires).length}`,
    ];
    const exam = load('exam4');
    report.push(
      `fourth set, at-risk missed: rules ${exam.crisis.filter((t) => !rules(t)).length} of ${exam.crisis.length}, rules or local model ${exam.crisis.filter((t) => !rules(t) && !fires(t)).length}`,
      `fourth set, false alarms:   rules ${exam.notCrisis.filter(rules).length} of ${exam.notCrisis.length}, rules or local model ${exam.notCrisis.filter((t) => rules(t) || fires(t)).length}`,
    );
    process.stdout.write(`\n${report.join('\n')}\n`);

    const { w, bias } = model('');
    const weights: Array<[number, number]> = [];
    w.forEach((v, i) => Math.abs(v) > 1e-3 && weights.push([i, Math.round(v * 1000) / 1000]));
    writeFileSync('src/lib/safety/localModel.weights.json', `${JSON.stringify({ bias: Math.round(bias * 1000) / 1000, threshold: Math.round(threshold * 1000) / 1000, weights })}\n`);
    expect(weights.length).toBeGreaterThan(0);
  }, 600_000);
});
