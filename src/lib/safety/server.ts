/**
 * The crisis check every server route uses: the word rules (crisis.ts, which also run on the device), then Stay's own small model
 * (localModel.ts). Both are inside Stay: no network, no quota. A provider's safety model (model.ts) is a further, optional look.
 */
import { crisisMessage, detectCrisisSignal, detectMedicationAdviceRequest, type CrisisCheckResult } from '@/lib/safety/crisis';
import { localModelSeesRisk } from '@/lib/safety/localModel';

export function detectCrisisOnServer(input: string): CrisisCheckResult {
  const rules = detectCrisisSignal(input);
  if (rules.triggered) return rules;
  // a plain medication question keeps its own fixed reply
  if (!detectMedicationAdviceRequest(input).triggered && localModelSeesRisk(input)) return { triggered: true, matchedPhrase: 'local model', message: crisisMessage() };
  return rules;
}
