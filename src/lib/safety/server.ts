/**
 * The crisis check every server route uses: the word rules (crisis.ts, which also run on the device), then Stay's own small model
 * (localModel.ts). Both are inside Stay: no network, no quota. A provider's safety model (model.ts) is a further, optional look.
 */
import { crisisMessage, detectCrisisSignal, type CrisisCheckResult } from '@/lib/safety/crisis';
import { localModelSeesRisk } from '@/lib/safety/localModel';

export function detectCrisisOnServer(input: string): CrisisCheckResult {
  const rules = detectCrisisSignal(input);
  if (rules.triggered) return rules;
  // also for medication wording: "should I stop my meds, everyone would be happier if I vanished" is not a medication question
  if (localModelSeesRisk(input)) return { triggered: true, matchedPhrase: 'local model', message: crisisMessage() };
  return rules;
}
