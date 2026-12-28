import { z } from '@/lib/zod';
import type { CoachSessionRecord } from '@/types/domain';

/** Stored with each yes, to show which text the person saw. Change it with the text; a new yes is then needed for new consents. */
export const CONSENT_VERSION = '2026-12-27';
export const TEXT_MAX = 280;
export const FEEDBACK_MAX = 500;
export const BATCH_MAX = 100;

const text = (max: number) => z.string().min(1).max(max).refine((s) => !s.includes('\u0000'));

/** Everything the server keeps about one block of work. `strict` so that nothing else (audio, care context) can arrive. */
export const SessionSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    createdAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    mode: z.enum(['voice', 'text']),
    taskText: text(TEXT_MAX),
    firstStep: text(TEXT_MAX),
    barrierType: z.enum(['overwhelm', 'unclear_next_step', 'perfectionism_or_fear', 'boredom_or_distraction', 'low_energy', 'other']),
    strategyKey: z.enum(['task_shrinking', 'implementation_intention', 'reframing', 'timeboxing']),
    plannedMinutes: z.number().int().min(1).max(60),
    actualSeconds: z.number().int().min(0).max(86_400).nullable(),
    outcome: z.enum(['started', 'partly_started', 'not_started', 'paused_or_stopped']).nullable(),
    helpfulRating: z.number().int().min(1).max(5).nullable(),
  })
  .strict();

export type ServerSession = z.infer<typeof SessionSchema>;

/** What may leave the device for one record, or null when nothing may (sample data, a crisis, a broken record). */
export function toServerSession(s: CoachSessionRecord): ServerSession | null {
  if (s.isSample || s.crisisTriggered) return null;
  const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(n)));
  const parsed = SessionSchema.safeParse({
    id: s.id,
    createdAt: s.createdAt,
    completedAt: s.completedAt ?? null,
    mode: s.mode,
    taskText: String(s.taskText).slice(0, TEXT_MAX),
    firstStep: String(s.firstStep).slice(0, TEXT_MAX),
    barrierType: s.barrierType,
    strategyKey: s.strategyKey,
    plannedMinutes: clamp(s.plannedMinutes, 1, 60),
    actualSeconds: s.actualSeconds == null ? null : clamp(s.actualSeconds, 0, 86_400),
    outcome: s.outcome ?? null,
    helpfulRating: s.helpfulRating == null ? null : clamp(s.helpfulRating, 1, 5),
  });
  return parsed.success ? parsed.data : null;
}
