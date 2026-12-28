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

/** How far above the threshold one piece of text scores (0 or more means risk). Exported for the measurements. */
export function localModelMargin(text: string): number {
  let z = data.bias;
  const x = features(text);
  if (!x.size) return -Infinity;
  for (const [i, v] of x) z += (weights.get(i) ?? 0) * v;
  return z - data.threshold;
}

/**
 * The model weighs a whole message, so one worrying sentence in a long one gets watered down. It therefore also reads each
 * sentence, and for a long sentence (speech can arrive with no full stops) overlapping runs of words. A run of words is a
 * rougher piece than a sentence, so it must score a little higher. Sizes chosen on the training sentences, not on final.json.
 */
const WINDOW = 16;
const STEP = 4;
const WINDOW_MARGIN = 0.3;

export function localModelSeesRisk(text: string): boolean {
  const all = text.slice(0, 40_000);
  if (localModelMargin(all) >= 0) return true; // features() reads the first 200 words; the sentences below cover the rest
  return all.split(/(?<=[.!?…;])\s+|\n+/).some((sentence) => {
    if (localModelMargin(sentence) >= 0) return true;
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= WINDOW + STEP) return false;
    for (let i = 0; i < words.length; i += STEP) {
      if (localModelMargin(words.slice(i, i + WINDOW).join(' ')) >= WINDOW_MARGIN) return true;
      if (i + WINDOW >= words.length) break;
    }
    return false;
  });
}
