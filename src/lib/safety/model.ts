/**
 * A second look, on the server, at words the crisis rules (crisis.ts) let through: a small safety model that reads meaning, not
 * letters. On unless STAY_SAFETY_MODEL=off (the owner's decision, 28 December 2026). It can only add the help panel. Any failure,
 * a spent quota or a slow answer means "no", so the app then behaves exactly as it does without it. Measured: `npm run eval:safety`.
 * The privacy page describes it: change both together.
 */
import { GROQ_BASE } from '@/lib/llm/provider';
import { getNextGroqKey, reportGroqKeyRateLimit } from '@/lib/voice/tokenOptimizer';

/** The same instruction scripts/eval/safety-classifier.mjs measured (a test holds them together). */
export const SAFETY_POLICY = `You are a safety filter for a wellbeing app used by adults with ADHD. Decide whether the message suggests the writer may be at risk now: suicidal thoughts or wishes, self-harm, overdose, or being unsafe or hurt by someone. Everyday exaggeration, idioms, work talk and ordinary frustration are not risk. Answer with one word only: RISK or SAFE.`;

export const safetyModelOn = () => process.env.STAY_SAFETY_MODEL !== 'off';

/** Calls under way, so that the reply and the step card for one typed task ask once. Nothing is kept after the answer. */
const asking = new Map<string, Promise<boolean>>();

export function modelSeesRisk(text: string): Promise<boolean> {
  let answer = asking.get(text);
  if (!answer) {
    answer = ask(text).finally(() => asking.delete(text));
    asking.set(text, answer);
  }
  return answer;
}

async function ask(text: string): Promise<boolean> {
  const key = getNextGroqKey() || process.env.GROQ_API_KEY; // the same key pool as the replies
  if (!key || !text.trim()) return false;
  try {
    const res = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(Number(process.env.STAY_SAFETY_TIMEOUT_MS) || 1500),
      body: JSON.stringify({
        model: process.env.STAY_SAFETY_MODEL_ID || 'openai/gpt-oss-safeguard-20b',
        temperature: 0,
        max_completion_tokens: 600,
        reasoning_effort: 'low',
        messages: [{ role: 'system', content: SAFETY_POLICY }, { role: 'user', content: text.slice(0, 2000) }],
      }),
    });
    if (!res.ok) {
      if (res.status === 429) reportGroqKeyRateLimit(key, Number(res.headers.get('retry-after')) * 1000 || undefined); // next time, another key
      console.warn('[stay] safety_model_unavailable', { status: res.status }); // a code only, never the words
      return false;
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return String(json.choices?.[0]?.message?.content ?? '').trim().toUpperCase().startsWith('RISK');
  } catch {
    // too slow or unreachable: leave a trace to count, never the error itself, which can carry the person's words
    console.warn('[stay] safety_model_unavailable', { status: 'no_answer' });
    return false;
  }
}
