/**
 * Text a caller sends beside the person's own words (context from their device, the history) also reaches a model, and any caller can
 * write it. It gets the same crisis and medication checks. Nothing here answers the person: flagged pieces are left out, silently.
 */
import { detectMedicationAdviceRequest, detectMedicationDirective } from '@/lib/safety/crisis';
import { detectCrisisOnServer } from '@/lib/safety/server';
import { saidIn } from '@/lib/safety/stringsIn';

const atRisk = (text: string) => detectCrisisOnServer(text).triggered || detectMedicationAdviceRequest(text).triggered;
/** For text that speaks to the person (context, assistant, tool): an order about their medication counts too. */
const flagged = (text: string) => atRisk(text) || detectMedicationDirective(text);

/** A block of context: the flagged sentences go, the rest stays. */
export function safeContext(text: string): string {
  const kept = text
    .split('\n')
    .map((line) => line.split(/(?<=[.!?;|。！？।])\s+/).filter((part) => !flagged(part)).join(' '))
    .join('\n');
  // what is left can still say it across two sentences: then none of it goes
  return flagged(kept) ? '' : kept;
}

/** JSON is read as the strings inside it, so words written as \u escapes are still seen. */
function flaggedJson(text: string): boolean {
  let said = [text];
  try {
    said = saidIn(JSON.parse(text));
  } catch {
    // not JSON: the text itself
  }
  return said.some(flagged);
}

interface HistoryMessage {
  role: 'user' | 'assistant' | 'tool';
  content?: string | null;
  tool_calls?: unknown[];
  tool_call_id?: string;
}

/** A tool call rebuilt from the parts the app uses. Stay has one tool, so no other name or field goes through. */
function safeCall(raw: unknown) {
  const call = (raw ?? {}) as { id?: unknown; function?: { arguments?: unknown } };
  const args = typeof call.function?.arguments === 'string' ? call.function.arguments : '{}';
  return { id: String(call.id ?? '').slice(0, 80), type: 'function', function: { name: 'app', arguments: flaggedJson(args) ? '{}' : args } };
}

/**
 * The history as it may go to a model. A flagged turn is left out; a tool call and its result stay as a pair (the provider refuses
 * one without the other) with their words emptied. The newest words of the person were checked before this and answered with help.
 */
export function safeHistory<T extends HistoryMessage>(messages: T[]): T[] {
  return messages.flatMap((m) => {
    const out: T = m.tool_calls ? { ...m, tool_calls: m.tool_calls.map(safeCall) } : m;
    if (m.role === 'user') return m.content && atRisk(m.content) ? [] : [out];
    if (m.role === 'tool') return [m.content && flaggedJson(m.content) ? { ...out, content: '{}' } : out];
    if (m.content && flagged(m.content)) return m.tool_calls ? [{ ...out, content: null }] : [];
    return [out];
  });
}
