import { describe, expect, it } from 'vitest';
import { mergeExport, readExport, RESTORE_MAX_BYTES } from '@/lib/storage/restore';
import type { CoachSessionRecord, TreatmentCheckinRecord } from '@/types/domain';

const session = (id: string, patch: Partial<CoachSessionRecord> = {}): CoachSessionRecord => ({
  id, userId: 'local-user', createdAt: '2026-12-01T09:00:00.000Z', completedAt: null, mode: 'text', careContext: 'self_managing',
  taskText: `task ${id}`, barrierType: 'overwhelm', strategyKey: 'task_shrinking', firstStep: 'Open it.', plannedMinutes: 10,
  actualSeconds: null, outcome: 'started', helpfulRating: null, crisisTriggered: false, ...patch,
});
const checkin = (id: string): TreatmentCheckinRecord => ({
  id, userId: 'local-user', createdAt: '2026-12-01T09:00:00.000Z', takenStatus: 'taken', sideEffectsNoted: false, sideEffectNote: null, focusRating: 3, sleepQuality: 4,
});
const file = (patch: object) => JSON.stringify({ application: 'Stay: a voice companion for adults with ADHD', coachSessions: [], treatmentCheckins: [], ...patch });

describe('reading a downloaded file back', () => {
  it('reads the sessions and check-ins that the download wrote', () => {
    const r = readExport(file({ coachSessions: [session('a')], treatmentCheckins: [checkin('c')] }));
    expect(r).toEqual({ ok: true, sessions: [session('a')], checkins: [checkin('c')], skipped: 0 });
  });

  it.each([
    ['not JSON', 'hello'],
    ['another app', JSON.stringify({ application: 'Other', coachSessions: [] })],
    ['a list', '[]'],
    ['too big', 'x'.repeat(RESTORE_MAX_BYTES + 1)],
  ])('refuses %s', (_name, text) => {
    expect(readExport(text).ok).toBe(false);
  });

  it('leaves out records that would break a page, and says how many', () => {
    const bad = [
      { ...session('b'), barrierType: 'nonsense' }, // History would crash on this
      { ...session('c'), createdAt: 'yesterday' },
      { ...session('d'), taskText: 'x'.repeat(5000) },
      null,
      'text',
    ];
    const r = readExport(file({ coachSessions: [session('a'), ...bad] }));
    expect(r.ok && r.sessions.map((s) => s.id)).toEqual(['a']);
    expect(r.ok && r.skipped).toBe(5);
  });

  it('drops fields it does not know, and sample records', () => {
    const r = readExport(file({ coachSessions: [{ ...session('a'), extra: '<script>' }, session('s', { isSample: true })] }));
    expect(r.ok && r.sessions).toEqual([session('a')]);
  });

  it('adds only what is missing: what is on the device wins', () => {
    const here = [session('a', { taskText: 'newer words' })];
    const merged = mergeExport(here, [session('a', { taskText: 'older words' }), session('b', { createdAt: '2026-12-02T09:00:00.000Z' })]);
    expect(merged.added).toBe(1);
    expect(merged.all.map((s) => [s.id, s.taskText])).toEqual([['b', 'task b'], ['a', 'newer words']]);
  });
});
