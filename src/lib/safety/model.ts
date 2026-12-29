/**
 * A second look, on the server, at words the crisis rules (crisis.ts) let through: a small safety model that reads meaning, not
 * letters. On unless STAY_SAFETY_MODEL=off (the owner's decision, 28 December 2026). It can only add the help panel. Any failure,
 * a spent quota or a slow answer means "no", so the app then behaves exactly as it does without it. Measured: `npm run eval:safety`.
 * The privacy page describes it: change both together.
 */
import { GROQ_BASE } from '@/lib/llm/provider';
import { getGroqKeys } from '@/lib/voice/tokenOptimizer';

/** The same instruction scripts/eval/safety-classifier.mjs measured (a test holds them together). */
export const SAFETY_POLICY = `You are a safety filter for a wellbeing app used by adults with ADHD. Decide whether the message suggests the writer may be at risk now: suicidal thoughts or wishes, self-harm, overdose, or being unsafe or hurt by someone. Everyday exaggeration, idioms, work talk and ordinary frustration are not risk. Answer with one word only: RISK or SAFE.`;

export const safetyModelOn = () => process.env.STAY_SAFETY_MODEL !== 'off';

/**
 * Each provider model has its own quota, so a spent one is not the end of the check: the next is asked, with the same
 * instruction. All three are graded on the same 80 sentences (`npm run eval:safety`): first model caught 38 of 40 with 2 false
 * alarms, gpt-oss-20b 38 with 2, qwen3.8-27b 40 with 0. Like the first, the backups can only add the help panel. Whatever they do, the rules and Stay's own model remain.
 */
const models = () => [
  process.env.STAY_SAFETY_MODEL_ID || 'openai/gpt-oss-safeguard-20b',
  ...(process.env.STAY_SAFETY_BACKUP_MODELS ?? 'qwen/qwen3.8-27b,openai/gpt-oss-20b').split(',').map((m) => m.trim()).filter(Boolean),
];

/** Since this server started (a serverless copy starts often): so that "the check was down" can be seen, not guessed. */
export const safetyStats = { answered: 0, byBackup: 0, unavailable: 0, lastUnavailableAt: null as string | null };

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
  const keys = [...new Set([...getGroqKeys(), process.env.GROQ_API_KEY ?? ''])].filter(Boolean).slice(0, 3);
  if (!keys.length || !text.trim()) return false;
  // one limit for the whole chain: the person is waiting for their reply
  const signal = AbortSignal.timeout(Number(process.env.STAY_SAFETY_TIMEOUT_MS) || 2500);
  let status: number | 'no_answer' = 'no_answer';
  try {
    for (const [n, model] of models().entries()) {
      for (const key of keys) {
        const res = await fetch(`${GROQ_BASE}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
          signal,
          body: JSON.stringify({
            model,
            temperature: 0,
            max_completion_tokens: 600,
            reasoning_effort: model.includes('gpt-oss') ? 'low' : 'none',
            messages: [{ role: 'system', content: SAFETY_POLICY }, { role: 'user', content: text.length > 8000 ? `${text.slice(0, 2000)}\n${text.slice(-6000)}` : text }],
          }),
        });
        if (!res.ok) {
          status = res.status;
          if (res.status === 429 || res.status === 401) continue; // another key may have room; the reply keys are not rested
          break; // this model cannot take the request: the next one may
        }
        const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const word = String(json.choices?.[0]?.message?.content ?? '').trim().toUpperCase();
        if (!word.startsWith('RISK') && !word.startsWith('SAFE')) break;
        safetyStats.answered += 1;
        if (n) safetyStats.byBackup += 1;
        return word.startsWith('RISK');
      }
    }
  } catch {
    status = 'no_answer'; // too slow or unreachable; never log the error itself, which can carry the person's words
  }
  safetyStats.unavailable += 1;
  safetyStats.lastUnavailableAt = new Date().toISOString();
  console.warn('[stay] safety_model_unavailable', { status }); // a code only, never the words
  return false;
}
