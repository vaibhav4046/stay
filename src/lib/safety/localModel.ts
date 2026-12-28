/**
 * A small crisis model that runs inside the server: no network, no quota, no cost, the same answer every time. It reads what the
 * word rules let through. Logistic regression over letter and word pieces (features.ts), trained by
 * scripts/safety/train-local.pipeline.ts from the safety sets and everyday public requests.
 *
 * On the set it never saw (final.json) the rules missed 17 of 40 at-risk sentences; rules or this model missed 9, with 3 false
 * alarms in 40 (`npm run eval:safety`). It can only add the help panel. Server only: the weights are too big to send to a phone.
 */
import { features } from '@/lib/safety/features';
import data from './localModel.weights.json';

const weights = new Map<number, number>(data.weights as Array<[number, number]>);

export function localModelSeesRisk(text: string): boolean {
  let z = data.bias;
  const x = features(text.slice(0, 2000));
  if (!x.size) return false;
  for (const [i, v] of x) z += (weights.get(i) ?? 0) * v;
  return z >= data.threshold;
}
