import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backupState, deleteServerHistory, removeFromServer, saveToServer, turnOnBackup } from '@/lib/history/client';
import { toServerSession } from '@/lib/history/schema';
import { deleteAllUserData, deleteCoachSession, recordCoachSession } from '@/lib/storage/repository';
import type { CoachSessionRecord } from '@/types/domain';

class MemStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return Array.from(this.m.keys())[i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, v); }
  removeItem(k: string) { this.m.delete(k); }
}

let storage: MemStorage;
let calls: Array<{ method: string; url: string; body?: unknown }>;
let status: (method: string, url: string) => number;

beforeEach(() => {
  storage = new MemStorage();
  vi.stubGlobal('window', { localStorage: storage });
  calls = [];
  status = () => 200;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url, body: init.body ? JSON.parse(init.body as string) : undefined });
    const s = status(method, url);
    if (s === 0) throw new TypeError('offline');
    return new Response('{}', { status: s });
  }));
});

const record = (over: Partial<CoachSessionRecord> = {}): CoachSessionRecord => ({
  id: 'sess-1', userId: 'local-user', createdAt: '2026-12-01T09:00:00.000Z', completedAt: null, mode: 'voice',
  careContext: 'medicated', taskText: 'Send the form', barrierType: 'overwhelm', strategyKey: 'timeboxing',
  firstStep: 'Open it.', plannedMinutes: 10, actualSeconds: 12.7, outcome: null, helpfulRating: null, crisisTriggered: false, ...over,
});

describe('what leaves the device', () => {
  it('sends only the history fields: no care context, no crisis flag, no audio', () => {
    const sent = toServerSession({ ...record(), audio: 'AAAA' } as CoachSessionRecord)!;
    expect(Object.keys(sent).sort()).toEqual(['actualSeconds', 'barrierType', 'completedAt', 'createdAt', 'firstStep', 'helpfulRating', 'id', 'mode', 'outcome', 'plannedMinutes', 'strategyKey', 'taskText']);
    expect(sent.actualSeconds).toBe(13);
  });

  it('never sends a sample record or one from a crisis', () => {
    expect(toServerSession(record({ crisisTriggered: true }))).toBeNull();
    expect(toServerSession(record({ isSample: true }))).toBeNull();
  });

  it('cuts text to the server limit', () => {
    expect(toServerSession(record({ taskText: 'x'.repeat(400) }))!.taskText).toHaveLength(280);
  });
});

describe('server copy is off until the person turns it on', () => {
  it('calls nothing when off', async () => {
    await recordCoachSession(record());
    await saveToServer([record()]);
    await removeFromServer('sess-1');
    expect(calls).toEqual([]);
  });

  it('asks for consent first, then sends the history, then follows new and deleted entries', async () => {
    await turnOnBackup([record()]);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST /api/history/consent', 'POST /api/history']);
    expect(calls[0].body).toMatchObject({ agree: true });
    calls = [];
    const saved = await recordCoachSession(record({ taskText: 'New one' }));
    await deleteCoachSession(saved.id);
    await vi.waitFor(() => expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['POST /api/history', `DELETE /api/history/${saved.id}`]));
  });

  it('stays off when the server refuses consent', async () => {
    status = () => 503;
    await expect(turnOnBackup([record()])).rejects.toThrow();
    expect(backupState()).toBe('off');
    expect(calls).toHaveLength(1);
  });

  it('retries a delete that failed offline', async () => {
    await turnOnBackup([]);
    status = () => 0;
    await removeFromServer('sess-7');
    status = () => 200;
    calls = [];
    await saveToServer([]);
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['DELETE /api/history/sess-7']);
  });
});

describe('delete all my data', () => {
  it('deletes the server copy and then forgets it had one', async () => {
    await turnOnBackup([record()]);
    calls = [];
    await deleteAllUserData();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['DELETE /api/history']);
    expect(backupState()).toBe('off');
  });

  it('says so when the server copy survives, and can be run again', async () => {
    await turnOnBackup([record()]);
    status = () => 503;
    await expect(deleteAllUserData()).rejects.toThrow(/server copy/);
    expect(backupState()).toBe('delete_pending');
    calls = [];
    await saveToServer([record()]);
    expect(calls, 'a half-deleted copy must not grow again').toEqual([]);
    status = () => 200;
    await deleteAllUserData();
    expect(backupState()).toBe('off');
  });

  it('still asks the server when this device lost the note that it had a copy', async () => {
    await deleteAllUserData();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['DELETE /api/history']);
  });

  it('remembers a delete the server refused, even when this device had no note of a copy', async () => {
    status = () => 503;
    await expect(deleteAllUserData()).rejects.toThrow(/server copy/);
    expect(backupState()).toBe('delete_pending');
  });

  it('does not fail for a person who never had a copy and is offline', async () => {
    status = () => 0;
    await expect(deleteAllUserData()).resolves.toBeUndefined();
    await expect(deleteServerHistory()).rejects.toThrow();
  });
});
