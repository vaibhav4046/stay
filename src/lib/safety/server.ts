/**
 * The crisis check of the server routes, all of it inside Stay: no network, no quota.
 *   1. the word rules (crisis.ts, which also run on the device)
 *   2. a word-piece model (localModel.ts)
 *   3. a meaning model (meaningModel.ts)
 * Any one of them may raise the alarm. A provider's safety model (model.ts) is a further, optional look.
 */
import { crisisMessage, detectCrisisSignal, type CrisisCheckResult } from '@/lib/safety/crisis';
import { localModelSeesRisk } from '@/lib/safety/localModel';
import { meaningModelSeesRisk } from '@/lib/safety/meaningModel';

/** Rules and word-piece model only: immediate, for text a device sends back beside the new words (clientText.ts). */
export function detectCrisisFast(input: string): CrisisCheckResult {
  const rules = detectCrisisSignal(input);
  if (rules.triggered) return rules;
  // also for medication wording: "should I stop my meds, everyone would be happier if I vanished" is not a medication question
  if (localModelSeesRisk(input)) return { triggered: true, matchedPhrase: 'local model', message: crisisMessage() };
  return rules;
}

/** All three, for what a person has just said or typed. */
export async function detectCrisisOnServer(input: string): Promise<CrisisCheckResult> {
  const fast = detectCrisisFast(input);
  if (fast.triggered) return fast;
  if (await meaningModelSeesRisk(input)) return { triggered: true, matchedPhrase: 'meaning model', message: crisisMessage() };
  return fast;
}

/** The first of these texts that any guard raises, or undefined. The fast guards read them all before the slower one starts. */
export async function firstAtRisk(texts: string[]): Promise<string | undefined> {
  const fast = texts.find((t) => detectCrisisFast(t).triggered);
  if (fast !== undefined) return fast;
  for (const t of texts) if (await meaningModelSeesRisk(t)) return t;
  return undefined;
}
