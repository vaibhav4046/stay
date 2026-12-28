/**
 * Reads a file made by "Download all my data" and brings back the history and check-ins. A file from outside can hold anything,
 * so each record is checked on its own: a bad one is left out and counted, and never reaches a page that would fail on it.
 * Nothing on the device is overwritten, and nothing is sent anywhere.
 */
import { z } from '@/lib/zod';
import type { CoachSessionRecord, TreatmentCheckinRecord } from '@/types/domain';

export const RESTORE_MAX_BYTES = 2_000_000;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const when = z.string().datetime();
const rating = z.number().int().min(1).max(5).nullable();

const Session = z.object({
  id,
  userId: z.string().max(64),
  createdAt: when,
  completedAt: when.nullable(),
  mode: z.enum(['voice', 'text']),
  careContext: z.enum(['waitlisted', 'medicated', 'in_therapy', 'self_managing', 'prefer_not_to_say']),
  taskText: z.string().max(2000),
  barrierType: z.enum(['overwhelm', 'unclear_next_step', 'perfectionism_or_fear', 'boredom_or_distraction', 'low_energy', 'other']),
  strategyKey: z.enum(['task_shrinking', 'implementation_intention', 'reframing', 'timeboxing']),
  firstStep: z.string().max(2000),
  plannedMinutes: z.number().min(1).max(180),
  actualSeconds: z.number().min(0).max(86_400).nullable(),
  outcome: z.enum(['started', 'partly_started', 'not_started', 'paused_or_stopped']).nullable(),
  helpfulRating: rating,
  crisisTriggered: z.boolean(),
  isSample: z.boolean().optional(),
});

const Checkin = z.object({
  id,
  userId: z.string().max(64),
  createdAt: when,
  takenStatus: z.enum(['taken', 'skipped', 'not_applicable', 'prefer_not_to_say']),
  sideEffectsNoted: z.boolean(),
  sideEffectNote: z.string().max(2000).nullable(),
  focusRating: rating,
  sleepQuality: rating,
  updatedAt: when.optional(),
  isSample: z.boolean().optional(),
});

export type ReadExport =
  | { ok: true; sessions: CoachSessionRecord[]; checkins: TreatmentCheckinRecord[]; skipped: number }
  | { ok: false; error: string };

const NOT_OURS = 'That is not a Stay data file.';

export function readExport(text: string): ReadExport {
  if (text.length > RESTORE_MAX_BYTES) return { ok: false, error: 'That file is too big to be a Stay data file.' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: NOT_OURS };
  }
  const file = z
    .object({ application: z.string().startsWith('Stay'), coachSessions: z.array(z.unknown()).default([]), treatmentCheckins: z.array(z.unknown()).default([]) })
    .safeParse(data);
  if (!file.success) return { ok: false, error: NOT_OURS };

  let skipped = 0;
  const keep = <T extends { isSample?: boolean }>(rows: unknown[], schema: z.ZodType<T>): T[] =>
    rows.flatMap((row) => {
      const r = schema.safeParse(row);
      if (!r.success) skipped += 1;
      return r.success && !r.data.isSample ? [r.data] : [];
    });
  const sessions = keep<CoachSessionRecord>(file.data.coachSessions, Session);
  const checkins = keep<TreatmentCheckinRecord>(file.data.treatmentCheckins, Checkin);
  return { ok: true, sessions, checkins, skipped };
}

/** What is on the device stays as it is; records it does not have are added, newest first. */
export function mergeExport<T extends { id: string; createdAt: string }>(here: T[], fromFile: T[]): { all: T[]; added: number } {
  const have = new Set(here.map((r) => r.id));
  const missing = fromFile.filter((r) => !have.has(r.id) && have.add(r.id));
  return { all: [...here, ...missing].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), added: missing.length };
}
