import { beforeEach, describe, expect, it, vi } from 'vitest';

const writes: Array<{ table: string; op: string; row: Record<string, unknown> }> = [];
vi.mock('@/lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'u-1' } } }) },
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => void writes.push({ table, op: 'insert', row }),
      upsert: async (row: Record<string, unknown>) => void writes.push({ table, op: 'upsert', row }),
      delete: () => ({ eq: async () => ({}) }),
    }),
  }),
}));

import { recordTreatmentCheckin, restoreCoachSession } from '@/lib/storage/repository';

beforeEach(() => {
  writes.length = 0;
  const m = new Map<string, string>();
  vi.stubGlobal('window', { localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } });
});

describe('optional Supabase sync writes rows the database accepts', () => {
  it('puts a restored session back with the column names of the table', async () => {
    await restoreCoachSession({
      id: 's-1', userId: 'local-user', createdAt: '2026-12-01T09:00:00.000Z', completedAt: null, mode: 'text', careContext: 'self_managing',
      taskText: 't', barrierType: 'other', strategyKey: 'reframing', firstStep: 'f', plannedMinutes: 5, actualSeconds: null, outcome: null, helpfulRating: null, crisisTriggered: false,
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].row).toMatchObject({ id: 's-1', user_id: 'u-1', task_text: 't', first_step: 'f' });
    expect(Object.keys(writes[0].row).filter((k) => /[A-Z]/.test(k))).toEqual([]);
  });

  it('updates today\'s check-in in place (a second insert with the same id is refused)', async () => {
    const input = { takenStatus: 'taken' as const, sideEffectsNoted: false, sideEffectNote: null, focusRating: 3, sleepQuality: 3 };
    await recordTreatmentCheckin(input);
    await recordTreatmentCheckin({ ...input, focusRating: 5 });
    expect(writes.map((w) => w.op)).toEqual(['upsert', 'upsert']);
    expect(writes[1].row.id).toBe(writes[0].row.id);
  });
});
